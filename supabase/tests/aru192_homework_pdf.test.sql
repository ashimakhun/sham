-- ARU-192: a homework has photos or one PDF. Rules under test: supabase/migrations/0084_homework_pdf.sql.
-- Fixture (t.seed): S1 sent HW_A1 (A, photo S1/a1.jpg) and HW_B1 (B); course A is M's, B is N's. Below S1 and S2 are
-- listeners of A, A has five assignments, and S1 sends with submit_homework().
select t.seed();
select t.make_assignments(t.id('A'));
insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')),
  (t.id('A'), t.id('S2'), t.id('M'));

create function t.h(n text) returns uuid language sql immutable as $$ select md5('aru192-' || n)::uuid $$;
-- The fixed PDF path of homework `hw` by `who`, and a photo path.
create function t.pdf(who text, hw text) returns text language sql immutable as $$
  select t.id(who) || '/' || t.h(hw) || '/file.pdf' $$;
create function t.photo(who text, hw text, n int) returns text language sql immutable as $$
  select t.id(who) || '/' || t.h(hw) || '/' || n || '.jpg' $$;
-- submit_homework() as a statement: with a PDF (8 arguments by name), or the six arguments of an older build.
create function t.send_pdf(hw text, n int, path text, name text default 'Essay.pdf', photos text[] default '{}')
  returns text language sql immutable as $$
  select format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, title => %L, '
                'description => %L, photo_paths => %L, pdf_path => %L, pdf_name => %L)',
                t.h(hw), t.id('A'), t.assignment(t.id('A'), n), 'Homework ' || hw, '', photos, path, name) $$;
create function t.send_six(hw text, n int, photos text[]) returns text language sql immutable as $$
  select format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, title => %L, '
                'description => %L, photo_paths => %L)',
                t.h(hw), t.id('A'), t.assignment(t.id('A'), n), 'Homework ' || hw, '', photos) $$;
-- Puts a stored object as the admin (Storage sets metadata.size on upload).
create function t.store(bucket text, name text, owner text, size bigint default 1000) returns void language sql
  security definer as $$
  insert into storage.objects (bucket_id, name, owner, metadata)
    values (bucket, name, t.id(owner), jsonb_build_object('size', size, 'mimetype', 'application/pdf')) $$;
grant execute on all functions in schema t to anon, authenticated, service_role;
create function pg_temp.err(stmt text) returns text language plpgsql as $$
declare code text; hint text;
begin
  execute stmt;
  return 'no error';
exception when others then
  get stacked diagnostics code = returned_sqlstate, hint = pg_exception_hint;
  return code || '|' || coalesce(hint, '');
end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;

-- AC 11: the new bucket takes PDFs up to 25 MB only; the homework bucket stays JPEG up to 10 MB.
select t.ok((select not public and file_size_limit = 26214400 and allowed_mime_types = array['application/pdf']
  from storage.buckets where id = 'homework-files'), 'AC11 homework-files: private, PDF only, 25 MB');
select t.ok((select file_size_limit = 10485760 and allowed_mime_types = array['image/jpeg']
  from storage.buckets where id = 'homework'), 'AC11 homework bucket unchanged (JPEG, 10 MB)');

-- AC 5: S1 uploads into their own folder, then sends; one homework row and one homework_pdfs row.
select t.login('S1');
select t.lives(format('insert into storage.objects (bucket_id, name, owner, metadata) values (%L, %L, %L, %L)',
  'homework-files', t.pdf('S1', 'essay'), t.id('S1'), '{"size": 1234567}'), 'AC5 the sender uploads into their folder');
select t.throws(format('insert into storage.objects (bucket_id, name, owner) values (%L, %L, %L)',
  'homework-files', t.pdf('S2', 'essay'), t.id('S1')), '42501', 'AC11 nobody uploads into another user''s folder');
select t.lives(t.send_pdf('essay', 1, t.pdf('S1', 'essay'), 'Essay.pdf'), 'AC5 S1 sends a homework with a PDF');
reset role;
select t.eq((select count(*) from homework where id = t.h('essay')), 1::bigint, 'AC5 one homework row');
select t.ok((select photo_path is null from homework where id = t.h('essay')), 'photo_path stays null for a PDF homework');
select t.eq((select name || '|' || size from homework_pdfs where homework_id = t.h('essay')), 'Essay.pdf|1234567',
  'AC9 the name is kept and the size comes from Storage');
select t.eq((select count(*) from homework_files where homework_id = t.h('essay')), 0::bigint, 'no photo rows for a PDF homework');
select t.eq((select count(*) from homework_photo_paths where homework_id = t.h('essay')), 0::bigint,
  'photo readers (homework_photo_paths) never see the PDF');

-- AC 11: the database refuses the bad sends, and saves nothing for them.
select t.store('homework-files', t.pdf('S1', 'both'), 'S1');
select t.login('S1');
select t.eq(pg_temp.err(t.send_pdf('both', 2, t.pdf('S1', 'both'), 'x.pdf', array[t.photo('S1', 'both', 1)])),
  '23514|sham:homework_photos_or_pdf', 'AC11 photos and a PDF together are refused');
select t.eq(pg_temp.err(t.send_pdf('mine', 2, t.id('S2') || '/' || t.h('mine') || '/file.pdf')),
  '42501|sham:homework_pdf_not_yours', 'AC11 a PDF in another user''s folder is refused');
select t.eq(pg_temp.err(t.send_pdf('mine', 2, t.pdf('S1', 'essay'))),
  '42501|sham:homework_pdf_not_yours', 'AC11 a PDF in another homework''s folder is refused');
select t.eq(pg_temp.err(t.send_pdf('mine', 2, t.id('S1') || '/' || t.h('mine') || '/other.pdf')),
  '42501|sham:homework_pdf_not_yours', 'AC11 only the fixed name file.pdf');
select t.eq(pg_temp.err(t.send_pdf('missing', 2, t.pdf('S1', 'missing'))),
  '23514|sham:homework_pdf_missing', 'AC11 a PDF that isn''t in Storage is refused');
reset role;
select t.eq((select count(*) from homework where id in (t.h('both'), t.h('mine'), t.h('missing'))), 0::bigint,
  'AC5 no homework saved for a refused send');

-- A second PDF, or a direct row outside submit_homework, is refused.
select t.store('homework-files', t.id('S1') || '/' || t.h('essay') || '/second.pdf', 'S1');
select t.eq(split_part(pg_temp.err(format('insert into homework_pdfs (homework_id, path, name) values (%L, %L, %L)',
  t.h('essay'), t.id('S1') || '/' || t.h('essay') || '/second.pdf', 'b.pdf')), '|', 1), '23505',
  'AC11 a second PDF on one homework is refused (even for the admin)');
select t.store('homework-files', t.id('S1') || '/' || t.id('HW_A2') || '/file.pdf', 'S1');
select t.login('S1');
select t.throws(format('insert into homework_pdfs (homework_id, path, name) values (%L, %L, %L)',
  t.id('HW_A2'), t.id('S1') || '/' || t.id('HW_A2') || '/file.pdf', 'x.pdf'), '42501',
  'AC11 a sender can''t add a PDF outside submit_homework');
select t.throws(format('update homework_pdfs set name = %L where homework_id = %L', 'y.pdf', t.h('essay')), '42501',
  'a sender can''t change the PDF row');
select t.throws(format('delete from homework_pdfs where homework_id = %L', t.h('essay')), '42501',
  'a sender can''t remove the PDF row');
reset role;

-- "Photos or one PDF", both directions, for every way of saving.
select t.eq(pg_temp.err(format('update homework set photo_path = %L where id = %L', t.photo('S1', 'essay', 1), t.h('essay'))),
  '23514|sham:homework_photos_or_pdf', 'AC11 a photo through photo_path on a PDF homework is refused');
select t.eq(pg_temp.err(format('insert into homework_files (homework_id, path, position) values (%L, %L, 1)',
  t.h('essay'), t.photo('S1', 'essay', 1))), '23514|sham:homework_photos_or_pdf',
  'AC11 a photo row on a PDF homework is refused');
select t.store('homework-files', t.id('S1') || '/' || t.id('HW_A1') || '/file.pdf', 'S1');
select t.eq(pg_temp.err(format('insert into homework_pdfs (homework_id, path, name) values (%L, %L, %L)',
  t.id('HW_A1'), t.id('S1') || '/' || t.id('HW_A1') || '/file.pdf', 'x.pdf')), '23514|sham:homework_photos_or_pdf',
  'AC11 a PDF on a photo homework is refused');
select t.store('homework-files', t.id('S2') || '/' || t.id('HW_A2') || '/file.pdf', 'S2');
select t.eq(pg_temp.err(format('insert into homework_pdfs (homework_id, path, name) values (%L, %L, %L)',
  t.id('HW_A2'), t.id('S2') || '/' || t.id('HW_A2') || '/file.pdf', 'x.pdf')), '42501|sham:homework_pdf_not_yours',
  'AC11 the admin too can''t point a homework at another user''s folder');

-- An older build's six-argument call still works (photos), and so does a homework without files.
select t.login('S1');
select t.lives(t.send_six('six', 3, array[t.photo('S1', 'six', 1), t.photo('S1', 'six', 2)]), 'a six-argument call still works');
select t.lives(t.send_six('plain', 4, '{}'), 'a homework without files');
reset role;
select t.eq((select count(*) from homework_files where homework_id = t.h('six')), 2::bigint, 'its 2 photos are saved');

-- AC 8 (Roles): app users can't set pdf_removed_at, on insert or update.
select t.login('S1');
select t.lives(format('insert into homework (id, student_id, course_id, assignment_id, title, pdf_removed_at) values (%L, %L, %L, %L, %L, now())',
  t.h('sneaky'), t.id('S1'), t.id('A'), t.assignment(t.id('A'), 5), 'Sneaky'), 'setup: an older build''s direct insert');
select t.login('M');
select t.throws(format('update homework set pdf_removed_at = now() where id = %L', t.h('essay')), '42501',
  'a checker can''t set pdf_removed_at');
reset role;
select t.ok((select pdf_removed_at is null from homework where id = t.h('sneaky')), 'pdf_removed_at is dropped on an app insert');

-- AC 6 / AC 10: who reads the row and the file.
create function pg_temp.rows(hw uuid) returns bigint language sql as $$ select count(*) from homework_pdfs where homework_id = hw $$;
create function pg_temp.files(hw text) returns bigint language sql as $$
  select count(*) from storage.objects where bucket_id = 'homework-files' and name = t.pdf('S1', hw) $$;
grant execute on function pg_temp.rows(uuid) to authenticated, anon;
grant execute on function pg_temp.files(text) to authenticated, anon;
select t.login('S1');
select t.eq(pg_temp.rows(t.h('essay')) + pg_temp.files('essay'), 2::bigint, 'AC6 the sender reads the row and the file');
select t.login('M');
select t.eq(pg_temp.rows(t.h('essay')) + pg_temp.files('essay'), 2::bigint, 'AC6 a mentor reads the row and the file');
select t.login('T');
select t.eq(pg_temp.rows(t.h('essay')) + pg_temp.files('essay'), 2::bigint, 'AC6 the teacher reads the row and the file');
select t.login('S2');
select t.eq(pg_temp.rows(t.h('essay')) + pg_temp.files('essay'), 0::bigint, 'AC10 another student reads neither');
select t.login(null);
select t.throws(format('select count(*) from homework_pdfs where homework_id = %L', t.h('essay')), '42501', 'AC10 signed out: no rows');
select t.eq(pg_temp.files('essay'), 0::bigint, 'AC10 signed out: no file');
reset role;
update courses set hidden = true where id = t.id('A');
select t.login('N');
select t.eq(pg_temp.rows(t.h('essay')) + pg_temp.files('essay'), 0::bigint, 'AC10 hidden course: a mentor outside it reads neither');
select t.login('M');
select t.eq(pg_temp.files('essay'), 1::bigint, 'AC10 hidden course: its owner still reads the file');
reset role;
update courses set hidden = false where id = t.id('A');
-- Another workspace: the restrictive policies hide the row and the file.
insert into workspaces (id, name) values ('00000000-0000-0000-0000-00000000f192', 'Other school');
update profiles set workspace_id = '00000000-0000-0000-0000-00000000f192' where id = t.id('M2');
select t.login('M2');
select t.eq(pg_temp.rows(t.h('essay')) + pg_temp.files('essay'), 0::bigint, 'AC10 a mentor in another workspace reads neither');
reset role;

-- Leftovers: the sender may delete their own unused PDF, never a sent one.
select t.store('homework-files', t.pdf('S1', 'left'), 'S1');
select t.login('S1');
select t.eq(t.affected(format('delete from storage.objects where bucket_id = %L and name = %L', 'homework-files', t.pdf('S1', 'essay'))),
  0::bigint, 'the sender can''t delete a sent PDF');
select t.eq(t.affected(format('delete from storage.objects where bucket_id = %L and name = %L', 'homework-files', t.pdf('S1', 'left'))),
  1::bigint, 'AC5 the sender deletes a leftover PDF of a failed send');
select t.login('S2');
select t.eq(t.affected(format('delete from storage.objects where bucket_id = %L and name = %L', 'homework-files', t.pdf('S1', 'both'))),
  0::bigint, 'nobody deletes another user''s leftover');
reset role;
update storage.objects set created_at = now() - interval '2 days' where bucket_id = 'homework-files';
select t.ok((select array_agg(name) from leftover_homework_pdfs(100)) @> array[t.pdf('S1', 'both')]
  and not (select array_agg(name) from leftover_homework_pdfs(100)) @> array[t.pdf('S1', 'essay')],
  'AC8 the sweep takes leftovers and keeps sent PDFs');

-- Clean-up lists find the PDF: listener removal, course deletion, account and workspace deletion.
select t.login('M');
select t.eq((select array_agg(pdf_path) from listener_homework_pdfs(t.id('A'), t.id('S1'))), array[t.pdf('S1', 'essay')],
  'AC10 listener removal lists the PDF');
select t.login('T');
select t.eq((select array_agg(pdf_path) from course_homework_pdfs(t.id('A'))), array[t.pdf('S1', 'essay')],
  'AC10 course deletion lists the PDF');
select t.login('S1');
select t.throws(format('select * from course_homework_pdfs(%L)', t.id('A')), '42501', 'only the teacher lists a course''s PDFs');
reset role;
select t.ok((select array_agg(bucket_id || ':' || name) from account_storage_objects(t.id('S1')))
  @> array['homework-files:' || t.pdf('S1', 'essay')], 'AC10 account deletion finds the PDF');
select t.ok((select array_agg(bucket_id || ':' || name) from workspace_storage_objects((select workspace_id from profiles where id = t.id('S1'))))
  @> array['homework-files:' || t.pdf('S1', 'essay')], 'AC10 workspace deletion finds the PDF');

-- AC 9: the ZIP lists the PDF with its kind and stored size, next to photos.
select t.store('homework', t.photo('S1', 'six', 1), 'S1', 2000);
select t.store('homework', t.photo('S1', 'six', 2), 'S1', 3000);
select t.eq((select kind || '|' || size || '|' || position || '/' || photo_count from homework_photos_for_zip(t.id('S1'))
  where homework_id = t.h('essay')), 'pdf|1234567|1/1', 'AC9 the ZIP lists the PDF with its size');
select t.eq((select string_agg(kind || ':' || size, ',' order by position) from homework_photos_for_zip(t.id('S1'))
  where homework_id = t.h('six')), 'photo:2000,photo:3000', 'AC9 photos come with kind photo');

-- AC 8: the deletion job removes the PDF of a homework checked 7 months ago and records it.
update homework set status = 'checked', checked_by = t.id('M'), checked_at = now() - interval '7 months' where id = t.h('essay');
update app_settings set photo_deletion_start = (now() at time zone 'utc')::date - 400;
select t.eq((select array_agg(pdf_path) from due_homework_pdfs(1000)), array[t.pdf('S1', 'essay')], 'AC8 the PDF is due');
select t.eq((select count(*) from due_homework_photos(1000) where homework_id = t.h('essay')), 0::bigint,
  'the photo job never lists the PDF');
select t.eq(mark_homework_pdfs_removed(array[t.h('essay')], array[t.pdf('S1', 'essay')]), 1, 'AC8 one PDF marked');
select t.ok((select pdf_removed_at is not null and photo_removed_at is null and photos_removed_count = 0
  from homework where id = t.h('essay')), 'AC8 pdf_removed_at set; the photo fields stay for photos only');
select t.eq((select count(*) from homework_pdfs where homework_id = t.h('essay')), 0::bigint, 'AC8 the row is gone');

-- Removing a listener deletes their homework and its PDF row.
select t.store('homework-files', t.pdf('S1', 'late'), 'S1');
select t.login('S1');
select t.lives(t.send_pdf('late', 2, t.pdf('S1', 'late')), 'setup: another PDF homework');
select t.login('M');
select remove_listener(t.id('A'), t.id('S1'));
reset role;
select t.eq((select count(*) from homework_pdfs where homework_id = t.h('late')), 0::bigint, 'AC10 listener removal: the row is gone');

-- No app user can call the job, the trigger helpers or the ZIP function.
select t.ok(not has_function_privilege('anon', 'submit_homework(uuid, uuid, uuid, text, text, text[], text, text)', 'execute'),
  'signed out can''t call submit_homework');
select t.ok(not has_function_privilege('authenticated', 'homework_pdfs_check()', 'execute')
  and not has_function_privilege('authenticated', 'homework_files_no_pdf()', 'execute'), 'trigger functions are not callable');
select t.ok(not has_function_privilege('authenticated', 'due_homework_pdfs(integer)', 'execute')
  and not has_function_privilege('authenticated', 'mark_homework_pdfs_removed(uuid[], text[])', 'execute')
  and not has_function_privilege('authenticated', 'leftover_homework_pdfs(integer)', 'execute')
  and not has_function_privilege('authenticated', 'homework_photos_for_zip(uuid)', 'execute'), 'job functions are service role only');
select t.ok(not has_table_privilege('anon', 'homework_pdfs', 'select'), 'signed out can''t read homework_pdfs');
