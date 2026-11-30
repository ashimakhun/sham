-- ARU-216: a homework file path may not climb out of its folder. Rules under test:
-- supabase/migrations/0085_homework_path_no_dots.sql.
-- Fixture (t.seed): S1 and S2 are listeners of A, A has five assignments, and S1 sends with submit_homework().
select t.seed();
select t.make_assignments(t.id('A'));
insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')),
  (t.id('A'), t.id('S2'), t.id('M')),
  (t.id('A'), t.id('N'), t.id('M'));
-- The "submitted" notification is configured (Vault), so every saved homework queues one request.
insert into vault.decrypted_secrets (name, decrypted_secret) values
  ('homework_submitted_notify_url', 'https://x.supabase.co/functions/v1/homework-submitted-notifications'),
  ('homework_submitted_notify_secret', 'k3y');
create function t.calls() returns bigint language sql security definer as $$ select count(*) from net.requests $$;

create function t.h(n text) returns uuid language sql immutable as $$ select md5('aru216-' || n)::uuid $$;
-- '<who>/<hw>/' followed by `rest`.
create function t.at(who text, hw text, rest text) returns text language sql immutable as $$
  select t.id(who) || '/' || t.h(hw) || '/' || rest $$;
create function t.send(hw text, n int, photos text[], pdf text default null) returns text language sql immutable as $$
  select format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, title => %L, '
                'description => %L, photo_paths => %L, pdf_path => %L, pdf_name => %L)',
                t.h(hw), t.id('A'), t.assignment(t.id('A'), n), 'Homework ' || hw, '', photos, pdf,
                case when pdf is null then null else 'Essay.pdf' end) $$;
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

-- The helper.
select t.ok(homework_path_is_clean('u/h/1.jpg') and homework_path_is_clean('u/h/...jpg')
  and homework_path_is_clean('u/h/..a/.b'), 'ordinary names (dots inside a name included) are clean');
select t.ok(not homework_path_is_clean('u/h/../x') and not homework_path_is_clean('u/h/./x')
  and not homework_path_is_clean('u/h/..') and not homework_path_is_clean('../x') and not homework_path_is_clean('.')
  and not homework_path_is_clean('u//h') and not homework_path_is_clean('/u/h') and not homework_path_is_clean('u/h/')
  and not homework_path_is_clean('u/h\x') and not homework_path_is_clean('') and not homework_path_is_clean(null)
  and not homework_path_is_clean(E'u/h/1.jpg\n'), 'dot, empty, backslash and control parts are not clean');
select t.ok(not homework_path_is_clean(E'u/h/.\t./x') and not homework_path_is_clean(E'u/h/a\rb')
  and not homework_path_is_clean(E'u/h/a\x01b') and not homework_path_is_clean(E'u/h/a\x7Fb')
  and not homework_path_is_clean('u/h/..\x') and not homework_path_is_clean('..')
  and not homework_path_is_clean('u/h/.'), 'tab, CR, 0x01, 0x7F, a backslash after dots, a lone dot part are not clean');
select t.ok(homework_path_is_clean('u/h/Домашняя работа 1.jpg') and homework_path_is_clean('u/h/my photo (2).jpg')
  and homework_path_is_clean('u/h/a..b.jpg'), 'Cyrillic, spaces and dots inside a name are clean');

-- The reproduction: S1 stores a climbing name in their own folder and sends it. Refused, nothing saved.
insert into storage.objects (bucket_id, name, owner)
  values ('homework', t.at('S1', 'climb', '../../../../../auth/v1/admin/users'), t.id('S1')),
         ('homework', t.at('S1', 'climb', '../../../' || t.id('S2') || '/x/1.jpg'), t.id('S1'));
select t.login('S1');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', '../../../../../auth/v1/admin/users')])),
  '42501|sham:homework_photo_not_yours', 'a first photo with ../ is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', '1.jpg'),
                                                 t.at('S1', 'climb', '../../../' || t.id('S2') || '/x/1.jpg')])),
  '42501|sham:homework_photo_not_yours', 'a later photo with ../ is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', './1.jpg')])),
  '42501|sham:homework_photo_not_yours', 'a ./ part is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', '/1.jpg')])),
  '42501|sham:homework_photo_not_yours', 'an empty part is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', '..')])),
  '42501|sham:homework_photo_not_yours', 'a path that ends in .. is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', 'a/')])),
  '42501|sham:homework_photo_not_yours', 'a trailing slash is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', 'a\b.jpg')])),
  '42501|sham:homework_photo_not_yours', 'a backslash is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', '..\..\x.jpg')])),
  '42501|sham:homework_photo_not_yours', 'backslash dots are refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', E'1.jpg\n')])),
  '42501|sham:homework_photo_not_yours', 'a line break is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', E'.\t./x.jpg')])),
  '42501|sham:homework_photo_not_yours', 'a tab between dots is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', E'a\x7Fb.jpg')])),
  '42501|sham:homework_photo_not_yours', 'a DEL character is refused');
-- The PDF of a send: only the exact '<me>/<homework>/file.pdf' passes, so a climbing one is refused as before.
select t.eq(pg_temp.err(t.send('climb', 1, '{}', t.at('S1', 'climb', '../file.pdf'))),
  '42501|sham:homework_pdf_not_yours', 'a PDF path with ../ is refused');
select t.eq(pg_temp.err(t.send('climb', 1, '{}', t.at('S1', 'climb', './file.pdf'))),
  '42501|sham:homework_pdf_not_yours', 'a PDF path with ./ is refused');
-- An older build writes homework.photo_path itself.
select t.eq(pg_temp.err(format('insert into homework (id, student_id, course_id, assignment_id, title, photo_path) '
  'values (%L, %L, %L, %L, %L, %L)', t.h('climb'), t.id('S1'), t.id('A'), t.assignment(t.id('A'), 1), 'old build',
  t.at('S1', 'climb', '../../' || t.id('S2') || '/a.jpg'))),
  '42501|sham:homework_photo_not_yours', 'an older build''s photo_path with ../ is refused');
select t.eq(pg_temp.err(format('insert into homework (id, student_id, course_id, assignment_id, title, photo_path) '
  'values (%L, %L, %L, %L, %L, %L)', t.h('climb'), t.id('S1'), t.id('A'), t.assignment(t.id('A'), 1), 'old build',
  t.id('S1') || '//a.jpg')),
  '42501|sham:homework_photo_not_yours', 'an older build''s photo_path with an empty part is refused');
-- A mentor sending as a listener is refused the same way.
select t.login('N');
select t.eq(pg_temp.err(format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, '
  'title => %L, description => %L, photo_paths => %L)', t.h('mentor'), t.id('A'), t.assignment(t.id('A'), 1), 'M', '',
  array[t.id('N') || '/' || t.h('mentor') || '/../../' || t.id('S1') || '/a1.jpg'])),
  '42501|sham:homework_photo_not_yours', 'a mentor sending as a listener: ../ is refused');
reset role;
select t.eq((select count(*) from homework where id in (t.h('climb'), t.h('mentor'))), 0::bigint, 'nothing is saved');
select t.eq((select count(*) from homework_files where homework_id in (t.h('climb'), t.h('mentor'))), 0::bigint,
  'no photo row is saved');
select t.eq(t.calls(), 0::bigint, 'no "submitted" notification is queued by a refused send');
select t.eq((select count(*) from homework_photo_paths where not homework_path_is_clean(path)), 0::bigint,
  'no climbing path is in the list');

-- Ordinary photos still go through.
select t.login('S1');
select t.lives(t.send('ok', 2, array[t.at('S1', 'ok', '1.jpg'), t.at('S1', 'ok', '2.jpg')]),
  'ordinary photos are sent');
reset role;
select t.eq((select count(*) from homework_files where homework_id = t.h('ok')), 2::bigint, 'both photos saved');
select t.eq(t.calls(), 1::bigint, 'the ordinary send queues its one notification');
-- An ordinary PDF send still works too.
insert into storage.objects (bucket_id, name, owner, metadata)
  values ('homework-files', t.at('S1', 'pdf', 'file.pdf'), t.id('S1'), '{"size": 1000, "mimetype": "application/pdf"}');
select t.login('S1');
select t.lives(t.send('pdf', 3, '{}', t.at('S1', 'pdf', 'file.pdf')), 'an ordinary PDF is sent');
reset role;
select t.eq((select count(*) from homework_pdfs where homework_id = t.h('pdf')), 1::bigint, 'the PDF row is saved');

-- A direct list row with a climbing path: refused for the sender, the checking mentor and the teacher.
select t.login('S1');
select t.eq(pg_temp.err(format('insert into homework_files (homework_id, path, position) values (%L, %L, 3)',
  t.h('ok'), t.at('S1', 'ok', '../3.jpg'))), '42501|sham:homework_photo_not_yours', 'the sender''s direct row is refused');
select t.login('M');
select t.eq(pg_temp.err(format('insert into homework_files (homework_id, path, position) values (%L, %L, 3)',
  t.h('ok'), t.at('S1', 'ok', '../3.jpg'))), '42501|sham:homework_photo_not_yours', 'the mentor''s direct row is refused');
select t.login('T');
select t.eq(pg_temp.err(format('insert into homework_files (homework_id, path, position) values (%L, %L, 3)',
  t.h('ok'), t.at('S1', 'ok', '../3.jpg'))), '42501|sham:homework_photo_not_yours', 'the teacher''s direct row is refused');
select t.eq(pg_temp.err(format('insert into homework_pdfs (homework_id, path, name) values (%L, %L, %L)',
  t.id('HW_A2'), t.id('S1') || '/' || t.id('HW_A2') || '/../file.pdf', 'a.pdf')), '42501|sham:homework_pdf_not_yours',
  'the teacher''s direct PDF row is refused');
reset role;
select t.eq((select count(*) from homework_files where homework_id = t.h('ok')), 2::bigint, 'the list is unchanged');

-- Even the admin can't write a climbing path later (photo_path, a list row, or a PDF row).
select t.eq(pg_temp.err(format('update homework set photo_path = %L where id = %L',
  t.at('S1', 'ok', '../x.jpg'), t.h('ok'))), '42501|sham:homework_photo_not_yours', 'photo_path update is refused');
select t.eq(pg_temp.err(format('update homework_files set path = %L where homework_id = %L and position = 2',
  t.at('S1', 'ok', '../x.jpg'), t.h('ok'))), '42501|sham:homework_photo_not_yours', 'list row update is refused');
select t.eq(pg_temp.err(format('insert into homework_files (homework_id, path, position) values (%L, %L, 3)',
  t.h('ok'), t.at('S1', 'ok', '..'))), '42501|sham:homework_photo_not_yours', 'list row insert is refused');
select t.eq(pg_temp.err(format('insert into homework_pdfs (homework_id, path, name) values (%L, %L, %L)',
  t.id('HW_A2'), t.id('S1') || '/x/../file.pdf', 'a.pdf')), '42501|sham:homework_pdf_not_yours',
  'a PDF row with ../ is refused');
select t.eq(pg_temp.err(format('insert into homework_pdfs (homework_id, path, name) values (%L, %L, %L)',
  t.id('HW_A2'), t.id('S1') || '/' || t.id('HW_A2') || '//file.pdf', 'a.pdf')), '42501|sham:homework_pdf_not_yours',
  'a PDF row with an empty part is refused');
select t.eq(pg_temp.err(format('update homework_pdfs set path = %L where homework_id = %L',
  t.at('S1', 'pdf', '../file.pdf'), t.h('pdf'))), '42501|sham:homework_pdf_not_yours', 'a PDF row update is refused');

-- Existing rows are left alone: a bad path stored before this migration stays, can still be read and removed, and
-- the README's query finds it.
alter table homework_files disable trigger a_homework_path_clean;
update homework_files set path = t.at('S1', 'ok', '../old.jpg') where homework_id = t.h('ok') and position = 2;
alter table homework_files enable trigger a_homework_path_clean;
select t.eq((select count(*) from homework_photo_paths where not homework_path_is_clean(path)), 1::bigint,
  'an old bad row is found by the check query');
select t.lives(format('update homework set title = %L where id = %L', 'renamed', t.h('ok')),
  'a homework with an old bad row can still be changed');
select t.lives(format('delete from homework_files where homework_id = %L and position = 2', t.h('ok')),
  'an old bad row can still be deleted');
