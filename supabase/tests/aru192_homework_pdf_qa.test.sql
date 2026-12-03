-- QA ARU-192: gaps in aru192_homework_pdf.test.sql. Rules under test: supabase/migrations/0084_homework_pdf.sql.
--   * AC 10: for every role a homework PDF (file and row) is readable and deletable exactly when that sender's
--     homework photo in the same course is: sender, course owner, teacher, another mentor, a mentor listener, another
--     listener, a non-member, a waiting account, signed out, another workspace's teacher / mentor / student, and all of
--     them again with the course hidden;
--   * who can put a file into homework-files, and that nobody changes one;
--   * AC 11: every way of saving (a mentor as a listener, a non-member, a waiting account, another workspace, a file
--     in the wrong bucket, a long or empty name, a second homework, columns the app can't set, an older build's
--     photo_path insert);
--   * AC 8: what is due and when, marking, and that the photo job (ARU-112, ARU-203 "N photos removed") is unchanged;
--   * AC 10: course, discipline, listener, account and workspace deletion;
--   * AC 9: what the ZIP list returns (waiting account, hidden course, a file that is gone, another user).
-- Fixture (t.seed): course A is M's, B is N's. Here S1, S2 and the mentor M2 are listeners of A (five assignments);
-- W2 has teacher XT, mentor XM (owns XC) and student XS (listener of XC); P is a waiting account.
select t.seed();
select t.make_assignments(t.id('A'));
insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')),
  (t.id('A'), t.id('S2'), t.id('M')),
  (t.id('A'), t.id('M2'), t.id('M'));
grant usage on schema t to service_role;

create function t.h(n text) returns uuid language sql immutable as $$ select md5('aru192qa-' || n)::uuid $$;
create function t.x(n text) returns uuid language sql immutable as $$ select md5('aru192qa-x-' || n)::uuid $$;
create function t.pdf(who uuid, hw uuid) returns text language sql immutable as $$ select who || '/' || hw || '/file.pdf' $$;
create function t.jpg(who uuid, hw uuid, n int) returns text language sql immutable as $$
  select who || '/' || hw || '/' || n || '.jpg' $$;
create function t.send(hw uuid, course uuid, assignment uuid, path text, name text default 'Essay.pdf') returns text
  language sql immutable as $$
  select format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, title => %L, '
                'description => %L, pdf_path => %L, pdf_name => %L)', hw, course, assignment, 'QA ' || hw, '', path, name) $$;
create function t.store(bucket text, name text, owner uuid, size bigint default 1000) returns void language sql
  security definer as $$
  insert into storage.objects (bucket_id, name, owner, metadata)
    values (bucket, name, owner, jsonb_build_object('size', size, 'mimetype', 'application/pdf')) $$;
create function t.as_user(who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, false);
  set role authenticated;
end $$;
-- As the admin: whether a row / file is there at all.
create function t.pdf_rows(hw uuid) returns bigint language sql security definer as $$
  select count(*) from public.homework_pdfs where homework_id = hw $$;
create function t.stored(bucket text, object text) returns bigint language sql security definer as $$
  select count(*) from storage.objects where bucket_id = bucket and name = object $$;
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
-- What the current role sees: the file in a bucket, and the PDF / photo rows of a homework.
create function pg_temp.sees(bucket text, object text) returns bigint language sql as $$
  select count(*) from storage.objects where bucket_id = bucket and name = object $$;
create function pg_temp.pdf_rows(hw uuid) returns bigint language plpgsql as $$
begin
  return (select count(*) from homework_pdfs where homework_id = hw);
exception when insufficient_privilege then return 0;
end $$;
create function pg_temp.photo_rows(hw uuid) returns bigint language plpgsql as $$
begin
  return (select count(*) from homework_files where homework_id = hw);
exception when insufficient_privilege then return 0;
end $$;
-- Whether the current role could delete the file (tried, then rolled back).
create function pg_temp.can_delete(bucket text, object text) returns bigint language plpgsql as $$
declare n bigint;
begin
  begin
    delete from storage.objects where bucket_id = bucket and name = object;
    get diagnostics n = row_count;
    raise exception 'undo' using errcode = 'P0999';
  exception
    when sqlstate 'P0999' then return n;
    when insufficient_privilege then return 0;
  end;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

-- W2 and a waiting account (as the admin; the guard sets each row's workspace).
insert into workspaces (id, name, created_at) values (t.x('W2'), 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values
  (t.x('XT'), 'q192xt@x.test', '{"full_name":"Xena Teacher"}'),
  (t.x('XM'), 'q192xm@x.test', '{"full_name":"Xavier Mentor"}'),
  (t.x('XS'), 'q192xs@x.test', '{"full_name":"Xia Student"}'),
  (t.x('P'),  'q192p@x.test',  '{"full_name":"Pat Pending"}');
update profiles set workspace_id = t.x('W2'), access_status = 'approved' where id in (t.x('XT'), t.x('XM'), t.x('XS'));
update profiles set role = 'teacher' where id = t.x('XT');
update profiles set role = 'mentor' where id = t.x('XM');
insert into courses (id, title, created_by) values (t.x('XC'), 'Xcourse', t.x('XM'));
insert into course_members (course_id, user_id, added_by) values (t.x('XC'), t.x('XS'), t.x('XM'));
select t.make_assignments(t.x('XC'));
select t.eq((select access_status::text from profiles where id = t.x('P')), 'pending', 'setup: P is a waiting account');

-- 1. Uploading into homework-files. ------------------------------------------------------------------------------------
select t.login('S1');
select t.lives(format('insert into storage.objects (bucket_id, name, owner, metadata) values (%L, %L, %L, %L)',
  'homework-files', t.pdf(t.id('S1'), t.h('pdf1')), t.id('S1'), '{"size": 5000}'), 'S1 uploads their PDF');
select t.as_user(t.x('P'));
select t.throws(format('insert into storage.objects (bucket_id, name, owner) values (%L, %L, %L)',
  'homework-files', t.pdf(t.x('P'), t.h('p1')), t.x('P')), '42501', 'a waiting account can''t upload, even into its own folder');
select t.as_user(t.x('XS'));
select t.throws(format('insert into storage.objects (bucket_id, name, owner) values (%L, %L, %L)',
  'homework-files', t.pdf(t.id('S1'), t.h('x1')), t.x('XS')), '42501', 'another workspace can''t upload into S1''s folder');
select t.lives(format('insert into storage.objects (bucket_id, name, owner, metadata) values (%L, %L, %L, %L)',
  'homework-files', t.pdf(t.x('XS'), t.h('xpdf')), t.x('XS'), '{"size": 7000}'), 'a W2 student uploads into their own folder');
select t.login('T');
select t.throws(format('insert into storage.objects (bucket_id, name, owner) values (%L, %L, %L)',
  'homework-files', t.pdf(t.id('S1'), t.h('t1')), t.id('T')), '42501', 'the teacher can''t upload into S1''s folder');
select t.login(null);
select t.throws(format('insert into storage.objects (bucket_id, name, owner) values (%L, %L, null)',
  'homework-files', t.pdf(t.id('S1'), t.h('anon'))), '42501', 'signed out: no upload');
reset role;

-- 2. Sending. --------------------------------------------------------------------------------------------------------
-- S1: a PDF homework (assignment 1) and a 2-photo homework (assignment 2), to compare access.
select t.login('S1');
select t.lives(t.send(t.h('pdf1'), t.id('A'), t.assignment(t.id('A'), 1), t.pdf(t.id('S1'), t.h('pdf1'))), 'AC5 S1 sends a PDF');
select t.lives(format('select submit_homework(%L, %L, %L, %L, %L, %L)', t.h('ph1'), t.id('A'), t.assignment(t.id('A'), 2),
  'QA photos', '', array[t.jpg(t.id('S1'), t.h('ph1'), 1), t.jpg(t.id('S1'), t.h('ph1'), 2)]), 'S1 sends 2 photos (six arguments)');
-- A second homework for the same assignment, now with a PDF: refused as before, nothing saved.
reset role;
select t.store('homework-files', t.pdf(t.id('S1'), t.h('dup')), t.id('S1'));
select t.store('homework', t.jpg(t.id('S1'), t.h('ph1'), 1), t.id('S1'));
select t.store('homework', t.jpg(t.id('S1'), t.h('ph1'), 2), t.id('S1'));
select t.login('S1');
select t.eq(split_part(pg_temp.err(t.send(t.h('dup'), t.id('A'), t.assignment(t.id('A'), 1), t.pdf(t.id('S1'), t.h('dup')))), '|', 1),
  '23505', 'a second homework for the assignment is refused with a PDF too');
-- Columns the app can't set.
select t.throws(format('insert into homework_pdfs (homework_id, path, name, size) values (%L, %L, %L, 1)',
  t.h('dup'), t.pdf(t.id('S1'), t.h('dup')), 'x.pdf'), '42501', 'AC9 the app can''t send a size');
select t.throws(format('insert into homework_pdfs (homework_id, path, name, workspace_id) values (%L, %L, %L, %L)',
  t.h('dup'), t.pdf(t.id('S1'), t.h('dup')), 'x.pdf', t.x('W2')), '42501', 'the app can''t choose the row''s workspace');
reset role;
select t.eq((select size from homework_pdfs where homework_id = t.h('pdf1')), 5000::bigint, 'AC9 size is the stored file''s');
select t.eq(t.pdf_rows(t.h('dup')), 0::bigint, 'nothing saved for the refused sends');

-- The file is in the photo bucket only: "wasn't uploaded".
select t.store('homework', t.pdf(t.id('S2'), t.h('wrongbucket')), t.id('S2'));
select t.login('S2');
select t.eq(pg_temp.err(t.send(t.h('wrongbucket'), t.id('A'), t.assignment(t.id('A'), 1), t.pdf(t.id('S2'), t.h('wrongbucket')))),
  '23514|sham:homework_pdf_missing', 'AC11 a file in the photo bucket doesn''t count as the PDF');
-- Names: 201 characters refused, 200 kept, an empty one becomes file.pdf.
reset role;
select t.store('homework-files', t.pdf(t.id('S2'), t.h('long')), t.id('S2'));
select t.store('homework-files', t.pdf(t.id('S2'), t.h('blank')), t.id('S2'));
select t.login('S2');
select t.eq(split_part(pg_temp.err(t.send(t.h('long'), t.id('A'), t.assignment(t.id('A'), 1), t.pdf(t.id('S2'), t.h('long')),
  repeat('я', 197) || '.pdf')), '|', 1), '23514', 'a 201-character name is refused');
select t.lives(t.send(t.h('long'), t.id('A'), t.assignment(t.id('A'), 1), t.pdf(t.id('S2'), t.h('long')), repeat('я', 196) || '.pdf'),
  'a 200-character (Cyrillic) name is kept');
select t.lives(t.send(t.h('blank'), t.id('A'), t.assignment(t.id('A'), 2), t.pdf(t.id('S2'), t.h('blank')), '   '),
  'an empty name is accepted');
reset role;
select t.eq((select char_length(name) from homework_pdfs where homework_id = t.h('long')), 200, 'the 200 characters are stored');
select t.eq((select name from homework_pdfs where homework_id = t.h('blank')), 'file.pdf', 'an empty name is stored as file.pdf');

-- A mentor sending as a listener; a non-member; a waiting account; another workspace.
select t.store('homework-files', t.pdf(t.id('M2'), t.h('m2')), t.id('M2'), 26214400);
select t.store('homework-files', t.pdf(t.id('S3'), t.h('s3')), t.id('S3'));
select t.store('homework-files', t.pdf(t.x('P'), t.h('p1')), t.x('P'));
select t.login('M2');
select t.lives(t.send(t.h('m2'), t.id('A'), t.assignment(t.id('A'), 1), t.pdf(t.id('M2'), t.h('m2'))), 'a mentor who is a listener sends a PDF');
select t.login('S3');
select t.eq(split_part(pg_temp.err(t.send(t.h('s3'), t.id('A'), t.assignment(t.id('A'), 1), t.pdf(t.id('S3'), t.h('s3')))), '|', 1),
  '42501', 'a non-member can''t send a PDF homework');
select t.as_user(t.x('P'));
select t.eq(split_part(pg_temp.err(t.send(t.h('p1'), t.id('A'), t.assignment(t.id('A'), 1), t.pdf(t.x('P'), t.h('p1')))), '|', 1),
  '42501', 'a waiting account can''t send a PDF homework');
select t.as_user(t.x('XS'));
select t.eq(split_part(pg_temp.err(t.send(t.h('xa'), t.id('A'), t.assignment(t.id('A'), 1), t.pdf(t.x('XS'), t.h('xpdf')))), '|', 1),
  '42501', 'another workspace can''t send into this workspace''s course');
select t.lives(t.send(t.h('xpdf'), t.x('XC'), t.assignment(t.x('XC'), 1), t.pdf(t.x('XS'), t.h('xpdf'))), 'a W2 student sends a PDF in W2');
reset role;
select t.eq((select size from homework_pdfs where homework_id = t.h('m2')), 26214400::bigint, 'a 25 MB PDF''s size is stored');
select t.eq((select workspace_id from homework_pdfs where homework_id = t.h('xpdf')), t.x('W2'), 'the W2 PDF row is in W2');
select t.eq(t.pdf_rows(t.h('s3')) + t.pdf_rows(t.h('p1')) + t.pdf_rows(t.h('xa'))
  + (select count(*) from homework where id in (t.h('s3'), t.h('p1'), t.h('xa'))), 0::bigint, 'nothing saved for the refused senders');

-- An older build (ARU-191 or before): a direct insert with photo_path still works, and makes it a photo homework.
select t.login('S1');
select t.lives(format('insert into homework (id, student_id, course_id, assignment_id, title, photo_path) values (%L, %L, %L, %L, %L, %L)',
  t.h('old'), t.id('S1'), t.id('A'), t.assignment(t.id('A'), 3), 'old build', t.jpg(t.id('S1'), t.h('old'), 1)),
  'regression: an older build''s photo_path insert still works');
select t.lives(format('insert into homework (id, student_id, course_id, assignment_id, title) values (%L, %L, %L, %L, %L)',
  t.h('oldplain'), t.id('S1'), t.id('A'), t.assignment(t.id('A'), 4), 'old build, no photo'),
  'regression: an older build''s insert without a photo still works');
reset role;
select t.eq((select count(*) from homework_files where homework_id = t.h('old')), 1::bigint, 'its photo is in the list');
select t.ok((select pdf_removed_at is null and photos_removed_count = 0 from homework where id = t.h('old')), 'and its new columns are empty');

-- 3. AC 10: who reads and who could delete, compared with the same sender's photo homework. ---------------------------
create temp table access (who text, uid uuid, reads bigint, deletes bigint);
insert into access values
  ('the sender', t.id('S1'), 1, 0),
  ('the course owner (mentor)', t.id('M'), 1, 1),
  ('the teacher', t.id('T'), 1, 1),
  -- ARU-223 AC 3 / AC 5: other mentors, listeners included, no longer read or delete (before: 1, 1).
  ('another mentor', t.id('N'), 0, 0),
  ('a mentor who is a listener', t.id('M2'), 0, 0),
  ('another listener', t.id('S2'), 0, 0),
  ('a non-member student', t.id('S3'), 0, 0),
  ('a waiting account', t.x('P'), 0, 0),
  ('another workspace''s teacher', t.x('XT'), 0, 0),
  ('another workspace''s mentor', t.x('XM'), 0, 0),
  ('another workspace''s student', t.x('XS'), 0, 0);
grant select on access to authenticated, anon;
create function pg_temp.check_access(label text) returns void language plpgsql as $$
declare r record; pdf_file bigint; pdf_row bigint; photo_file bigint; photo_row bigint; pdf_del bigint; photo_del bigint;
begin
  for r in select * from access loop
    perform t.as_user(r.uid);
    pdf_file := pg_temp.sees('homework-files', t.pdf(t.id('S1'), t.h('pdf1')));
    pdf_row := pg_temp.pdf_rows(t.h('pdf1'));
    photo_file := pg_temp.sees('homework', t.jpg(t.id('S1'), t.h('ph1'), 2));
    photo_row := least(pg_temp.photo_rows(t.h('ph1')), 1);
    pdf_del := pg_temp.can_delete('homework-files', t.pdf(t.id('S1'), t.h('pdf1')));
    photo_del := pg_temp.can_delete('homework', t.jpg(t.id('S1'), t.h('ph1'), 2));
    reset role;
    perform t.eq(pdf_file || '/' || pdf_row || '/' || pdf_del, photo_file || '/' || photo_row || '/' || photo_del,
      format('AC10 %s, %s: the PDF (file/row/delete) is treated as the photo', label, r.who));
    perform t.eq(pdf_file || '/' || pdf_row || '/' || pdf_del, r.reads || '/' || r.reads || '/' || r.deletes,
      format('AC10 %s, %s: reads %s, deletes %s', label, r.who, r.reads, r.deletes));
  end loop;
end $$;
select pg_temp.check_access('open course');
-- ARU-223 AC 4 / AC 5: a checker reads the PDF like the photo, but deletes neither (deleting is the owner's and the
-- teacher's, for Remove listener).
select t.login('M');
select t.lives(format('select set_homework_checker(%L, %L, true)', t.id('A'), t.id('M2')), 'ARU-223: owner M makes M2 a checker of A');
reset role;
update access set reads = 1, deletes = 0 where who = 'a mentor who is a listener';
select pg_temp.check_access('open course, M2 a checker');
select t.login('M');
select t.lives(format('select set_homework_checker(%L, %L, false)', t.id('A'), t.id('M2')), 'ARU-223: owner M turns M2''s checker switch off');
reset role;
update access set reads = 0, deletes = 0 where who = 'a mentor who is a listener';
select t.login(null);
select t.eq(pg_temp.sees('homework-files', t.pdf(t.id('S1'), t.h('pdf1'))) + pg_temp.pdf_rows(t.h('pdf1'))
  + pg_temp.can_delete('homework-files', t.pdf(t.id('S1'), t.h('pdf1'))), 0::bigint, 'AC10 signed out: nothing');
reset role;
-- Hidden course: only its owner, its listeners (their own) and the teacher.
update courses set hidden = true where id = t.id('A');
update access set reads = 0, deletes = 0 where who = 'another mentor';
select pg_temp.check_access('hidden course');
update courses set hidden = false where id = t.id('A');
-- The other way round: this workspace reads nothing of W2's PDF, W2's own people do.
select t.login('T');
select t.eq(pg_temp.sees('homework-files', t.pdf(t.x('XS'), t.h('xpdf'))) + pg_temp.pdf_rows(t.h('xpdf'))
  + pg_temp.can_delete('homework-files', t.pdf(t.x('XS'), t.h('xpdf'))), 0::bigint, 'AC10 this teacher reads and deletes nothing of W2''s PDF');
select t.as_user(t.x('XT'));
select t.eq(pg_temp.sees('homework-files', t.pdf(t.x('XS'), t.h('xpdf'))) + pg_temp.pdf_rows(t.h('xpdf')), 2::bigint,
  'AC10 W2''s teacher reads W2''s PDF');
-- Nobody changes a stored file or the row.
select t.login('S1');
select t.eq(t.affected(format('update storage.objects set name = %L where bucket_id = %L and name = %L',
  t.pdf(t.id('S1'), t.h('moved')), 'homework-files', t.pdf(t.id('S1'), t.h('pdf1')))), 0::bigint, 'the sender can''t move a sent PDF');
select t.login('T');
select t.throws(format('update homework_pdfs set name = %L where homework_id = %L', 'T.pdf', t.h('pdf1')), '42501',
  'the teacher can''t change a PDF row');
select t.throws(format('delete from homework_pdfs where homework_id = %L', t.h('pdf1')), '42501', 'the teacher can''t delete a PDF row');
select t.throws(format('update homework set pdf_removed_at = now() where id = %L', t.h('pdf1')), '42501',
  'the teacher can''t set pdf_removed_at');
reset role;

-- 4. AC 9: the ZIP list. -----------------------------------------------------------------------------------------------
select t.eq((select string_agg(kind || ':' || coalesce(size::text, '?'), ',' order by sent_at, homework_id, position)
  from homework_photos_for_zip(t.id('S1')) where homework_id in (t.h('pdf1'), t.h('ph1'))),
  'pdf:5000,photo:1000,photo:1000', 'AC9 S1''s ZIP list: the PDF and both photos');
select t.eq((select count(*) from homework_photos_for_zip(t.id('S1')) where photo_path like t.id('S2') || '/%' or photo_path like t.id('M2') || '/%'),
  0::bigint, 'AC9 only the user''s own files');
select t.eq((select count(*) from homework_photos_for_zip(t.x('P'))), 0::bigint, 'AC9 nothing for a waiting account');
update profiles set access_status = 'pending' where id = t.id('M2');
select t.eq((select count(*) from homework_photos_for_zip(t.id('M2'))), 0::bigint, 'AC9 nothing once the account is no longer approved');
update profiles set access_status = 'approved' where id = t.id('M2');
select t.eq((select count(*) from homework_photos_for_zip(t.id('M2')) where kind = 'pdf'), 1::bigint, 'AC9 a mentor listener''s PDF is listed');
-- A hidden course the sender is no longer in: left out. A file that is gone: left out.
update courses set hidden = true where id = t.id('A');
set session_replication_role = replica;
delete from course_members where course_id = t.id('A') and user_id = t.id('M2');
set session_replication_role = origin;
select t.eq((select count(*) from homework_photos_for_zip(t.id('M2'))), 0::bigint, 'AC9 a hidden course I left: its PDF is left out');
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('M2'), t.id('M'));
update courses set hidden = false where id = t.id('A');
delete from storage.objects where bucket_id = 'homework-files' and name = t.pdf(t.id('S2'), t.h('blank'));
select t.eq((select string_agg(homework_id::text, ',') from homework_photos_for_zip(t.id('S2'))), t.h('long')::text,
  'AC9 a PDF whose file is gone is left out');
select t.eq((select count(*) from pg_proc where proname = 'submit_homework'), 1::bigint, 'one submit_homework() (the six-argument one was replaced)');

-- 5. AC 8: the daily job. ----------------------------------------------------------------------------------------------
update app_settings set photo_deletion_start = (now() at time zone 'utc')::date - 400;
update storage.objects set created_at = now() - interval '2 days'
  where bucket_id = 'homework-files' and name <> t.pdf(t.id('S1'), t.h('dup'));
select t.eq((select array_agg(name order by name) from leftover_homework_pdfs(100)),
  (select array_agg(n order by n) from unnest(array[t.pdf(t.id('S3'), t.h('s3')), t.pdf(t.x('P'), t.h('p1'))]) n),
  'AC8 the sweep lists unused PDFs older than a day, not a fresh one, not a sent one, no photo');
select t.eq((select count(*) from leftover_homework_photos(100) where name like '%file.pdf' and name not like t.id('S2') || '/%'),
  0::bigint, 'the photo sweep doesn''t list homework-files');
select t.eq((select count(*) from due_homework_pdfs(1000)), 0::bigint, 'AC8 nothing due while unchecked');
update homework set status = 'checked', checked_by = t.id('M'), checked_at = now() - interval '5 months' where id = t.h('pdf1');
update homework set status = 'checked', checked_by = t.id('M'), checked_at = now() - interval '7 months' where id in (t.h('m2'), t.h('ph1'));
select t.eq((select array_agg(homework_id) from due_homework_pdfs(1000)), array[t.h('m2')], 'AC8 due 6 months after checking, not after 5');
select t.eq((select count(*) from due_homework_photos(1000) where homework_id = t.h('ph1')), 2::bigint, 'the photo job lists the 2 photos');
select t.eq(mark_homework_pdfs_removed(array[t.h('m2')], array['someone/else.pdf']), 0, 'AC8 a wrong path marks nothing');
select t.eq(mark_homework_pdfs_removed(array[t.h('pdf1')], array[t.pdf(t.id('M2'), t.h('m2'))]), 0, 'AC8 a path of another homework marks nothing');
select t.ok((select pdf_removed_at is null from homework where id = t.h('m2')) and t.pdf_rows(t.h('m2')) = 1, 'and the row stays');
select t.eq(mark_homework_pdfs_removed(array[t.h('m2')], array[t.pdf(t.id('M2'), t.h('m2'))]), 1, 'AC8 the PDF is marked removed');
create temp table marked as select pdf_removed_at from homework where id = t.h('m2');
select t.eq(mark_homework_pdfs_removed(array[t.h('m2')], array[t.pdf(t.id('M2'), t.h('m2'))]), 0, 'AC8 marking again changes nothing');
select t.ok((select h.pdf_removed_at = m.pdf_removed_at and h.photo_removed_at is null and h.photos_removed_count = 0
  from homework h, marked m where h.id = t.h('m2')), 'AC8 pdf_removed_at kept; no "photo removed" for a PDF homework');
-- ARU-112 / ARU-203 unchanged: a 2-photo homework is marked with its count, and gets no pdf_removed_at.
select t.eq(mark_homework_photos_removed(array[t.h('ph1'), t.h('ph1')],
  array[t.jpg(t.id('S1'), t.h('ph1'), 1), t.jpg(t.id('S1'), t.h('ph1'), 2)]), 2, 'ARU-203 both photos marked');
select t.ok((select photos_removed_count = 2 and photo_removed_at is not null and pdf_removed_at is null
  from homework where id = t.h('ph1')), 'ARU-203 "2 photos removed", and no "file removed"');
-- After its photos were removed, a photo homework still can't get a PDF from the app, and a removed PDF can't come back.
select t.store('homework-files', t.pdf(t.id('S1'), t.h('ph1')), t.id('S1'));
select t.login('S1');
select t.throws(format('insert into homework_pdfs (homework_id, path, name) values (%L, %L, %L)',
  t.h('ph1'), t.pdf(t.id('S1'), t.h('ph1')), 'late.pdf'), '42501', 'no PDF can be added after sending');
reset role;
select t.ok(has_function_privilege('service_role', 'due_homework_pdfs(integer)', 'execute')
  and has_function_privilege('service_role', 'mark_homework_pdfs_removed(uuid[], text[])', 'execute')
  and has_function_privilege('service_role', 'leftover_homework_pdfs(integer)', 'execute')
  and has_function_privilege('service_role', 'homework_photos_for_zip(uuid)', 'execute'), 'the job''s functions are for the service role');
select t.ok(not has_function_privilege('anon', 'course_homework_pdfs(uuid)', 'execute')
  and not has_function_privilege('anon', 'discipline_homework_pdfs(uuid)', 'execute')
  and not has_function_privilege('anon', 'listener_homework_pdfs(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'homework_pdf_in_use(text)', 'execute')
  and not has_function_privilege('authenticated', 'homework_keep_pdf_removed_at()', 'execute'), 'signed out can''t call the helpers');

-- 6. AC 10: clean-ups. ------------------------------------------------------------------------------------------------
-- Lists: who may ask, and for what.
insert into disciplines (id, name, created_by) values (t.h('D'), 'QA discipline', t.id('T'));
update courses set discipline_id = t.h('D') where id = t.id('A');
select t.login('T');
select t.eq((select array_agg(pdf_path order by pdf_path) from discipline_homework_pdfs(t.h('D'))),
  (select array_agg(n order by n) from unnest(array[t.pdf(t.id('S1'), t.h('pdf1')), t.pdf(t.id('S2'), t.h('long'))]) n),
  'AC10 discipline deletion lists the stored PDFs of its courses (not a removed one, not one whose file is gone)');
select t.eq(split_part(pg_temp.err(format('select * from course_homework_pdfs(%L)', t.x('XC'))), '|', 1), 'P0002',
  'AC10 the teacher can''t list another workspace''s course');
select t.login('M');
select t.eq(split_part(pg_temp.err(format('select * from discipline_homework_pdfs(%L)', t.h('D'))), '|', 1), '42501',
  'a mentor can''t list a discipline''s PDFs');
select t.eq((select count(*) from listener_homework_pdfs(t.id('A'), t.id('S2'))), 2::bigint, 'AC10 listener removal lists S2''s 2 PDF homework');
select t.login('S2');
select t.eq(split_part(pg_temp.err(format('select * from listener_homework_pdfs(%L, %L)', t.id('A'), t.id('S1'))), '|', 1), '42501',
  'a student can''t list a listener''s PDFs');
select t.as_user(t.x('XM'));
select t.eq(split_part(pg_temp.err(format('select * from listener_homework_pdfs(%L, %L)', t.id('A'), t.id('S1'))), '|', 1), 'P0002',
  'another workspace''s mentor: Course not found');
reset role;
update courses set hidden = true where id = t.id('A');
select t.login('N');
select t.eq(split_part(pg_temp.err(format('select * from listener_homework_pdfs(%L, %L)', t.id('A'), t.id('S1'))), '|', 1), 'P0002',
  'a mentor outside a hidden course can''t list its PDFs');
reset role;
update courses set hidden = false where id = t.id('A');

-- Account deletion (what Supabase Auth runs): S2's files are listed, then the rows go with the homework.
select t.ok((select array_agg(bucket_id || ':' || name) from account_storage_objects(t.id('S2')))
  @> array['homework-files:' || t.pdf(t.id('S2'), t.h('long'))], 'AC10 account deletion lists S2''s PDF');
select t.eq((select count(*) from account_storage_objects(t.id('S2')) where name like t.id('S1') || '/%'), 0::bigint,
  'AC10 and nobody else''s');
select t.lives(format('delete from auth.users where id = %L', t.id('S2')), 'AC10 S2''s account is deleted');
select t.eq(t.pdf_rows(t.h('long')) + t.pdf_rows(t.h('blank')), 0::bigint, 'AC10 account deletion: S2''s PDF rows are gone');
select t.eq(t.pdf_rows(t.h('pdf1')), 1::bigint, 'and S1''s stays');

-- Workspace deletion: W2's files are listed (and only W2's), and its PDF rows go.
select t.eq((select array_agg(bucket_id || ':' || name) from workspace_storage_objects(t.x('W2')) where bucket_id = 'homework-files'),
  array['homework-files:' || t.pdf(t.x('XS'), t.h('xpdf'))], 'AC10 workspace deletion lists exactly W2''s PDF');
-- With the PDF still stored the deletion waits (as for photos); the Edge Function removes the listed files first.
select t.eq(split_part(pg_temp.err(format('select delete_workspace(%L)', t.x('XT'))), '|', 1), '55000',
  'AC10 W2 isn''t deleted while its PDF is still stored');
delete from storage.objects o using workspace_storage_objects(t.x('W2')) w where o.bucket_id = w.bucket_id and o.name = w.name;
select t.lives(format('select delete_workspace(%L)', t.x('XT')), 'AC10 W2 is deleted');
select t.eq(t.pdf_rows(t.h('xpdf')) + (select count(*) from homework_pdfs where workspace_id = t.x('W2')), 0::bigint,
  'AC10 workspace deletion: W2''s PDF rows are gone');
select t.eq(t.pdf_rows(t.h('pdf1')), 1::bigint, 'and the first workspace''s stay');

-- Listener removal, then course deletion.
select t.login('M');
select t.lives(format('select remove_listener(%L, %L)', t.id('A'), t.id('M2')), 'M removes the mentor listener');
reset role;
select t.eq((select count(*) from homework where id = t.h('m2')), 0::bigint, 'AC10 listener removal: the homework with a removed PDF goes too');
select t.login('T');
select t.eq((select array_agg(pdf_path) from course_homework_pdfs(t.id('A'))), array[t.pdf(t.id('S1'), t.h('pdf1'))],
  'AC10 course deletion lists the PDF');
select t.eq(t.affected(format('delete from storage.objects where bucket_id = %L and name = %L', 'homework-files', t.pdf(t.id('S1'), t.h('pdf1')))),
  1::bigint, 'AC10 the teacher deletes the file');
select t.lives(format('select delete_course(%L)', t.id('A')), 'AC10 the teacher deletes the course');
reset role;
select t.eq((select count(*) from homework_pdfs p join homework h on h.id = p.homework_id where h.course_id = t.id('A'))
  + t.pdf_rows(t.h('pdf1')), 0::bigint, 'AC10 course deletion: the PDF rows are gone');

-- 7. Privacy: the new table and column hold no address or device data. ------------------------------------------------
select t.eq((select string_agg(column_name::text, ',' order by ordinal_position) from information_schema.columns
  where table_schema = 'public' and table_name = 'homework_pdfs'), 'id,homework_id,path,name,size,created_at,workspace_id',
  'homework_pdfs has only these columns (no IP address, no device)');
