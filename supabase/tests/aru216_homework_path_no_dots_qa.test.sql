-- ARU-216 QA (ARU-191 AC 13): the database half, tried from every way in. Rules under test:
-- supabase/migrations/0085_homework_path_no_dots.sql. The dev's own checks are in aru216_homework_path_no_dots.
-- This file adds: every bad shape at every entry point (submit_homework() with photos and with a PDF, an older
-- build's homework.photo_path, an update of photo_path, direct homework_files and homework_pdfs rows) as the sender,
-- a mentor sending as a listener, the checking mentor, the teacher, the service role and the admin; the
-- sham.submitting_homework setting can't switch the check off; the trigger runs first and the 0081 / 0084 triggers
-- are all still there; rows stored before the migration are left alone and still come back from
-- homework_photos_for_zip() (so the Edge Function check is needed too); and what the database does NOT refuse
-- ('%2e', '%2f', '%5c', look-alike characters), which only the Edge Functions refuse.
select t.seed();
select t.make_assignments(t.id('A'));
insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')),
  (t.id('A'), t.id('S2'), t.id('M')),
  (t.id('A'), t.id('N'), t.id('M'));
insert into vault.decrypted_secrets (name, decrypted_secret) values
  ('homework_submitted_notify_url', 'https://x.supabase.co/functions/v1/homework-submitted-notifications'),
  ('homework_submitted_notify_secret', 'k3y');
create function t.calls() returns bigint language sql security definer as $$ select count(*) from net.requests $$;
create function t.h(n text) returns uuid language sql immutable as $$ select md5('aru216qa-' || n)::uuid $$;
create function t.rows() returns text language sql security definer set search_path = public as $$
  select (select count(*) from homework) || '/' || (select count(*) from homework_files) || '/'
      || (select count(*) from homework_pdfs) $$;

-- Every bad shape, as the text after '<sender>/<homework>/'. One more, a leading slash, is added per entry point.
create function t.bad() returns text[] language sql immutable as $$
  select array['../x.jpg', '../../' || t.id('S2') || '/x/1.jpg', '../../../../../auth/v1/admin/users', './1.jpg',
    'a/./1.jpg', 'a/../1.jpg', '..', '.', 'a/..', 'a/.', 'a//1.jpg', '/1.jpg', 'a/', 'a\b.jpg', '..\..\x.jpg',
    E'a\tb.jpg', E'a\nb.jpg', E'a\rb.jpg', E'1.jpg\n', E'.\n./x.jpg', E'.\t./x.jpg', E'.\r./x.jpg', E'a\x01b.jpg',
    E'a\x1bb.jpg', E'a\x1fb.jpg', E'a\x7fb.jpg', E'a\u0085b.jpg'] $$;
-- Runs `stmt` (a format() text with one %L for the path) for every bad path made by `prefix || bad`, plus the same
-- path with a leading slash. Answers the cases that did NOT fail with `expected` ('' when all were refused).
-- `expected` is 'sqlstate|hint'; with only a sqlstate, the hint is not compared.
create function pg_temp.not_refused(stmt text, prefix text, expected text) returns text language plpgsql as $$
declare b text; code text; hint text; got text; wrong text := '';
begin
  foreach b in array t.bad() || array['LEADING'] loop
    begin
      execute format(stmt, case when b = 'LEADING' then '/' || prefix || '1.jpg' else prefix || b end);
      got := 'no error';
    exception when others then
      get stacked diagnostics code = returned_sqlstate, hint = pg_exception_hint;
      got := case when position('|' in expected) > 0 then code || '|' || coalesce(hint, '') else code end;
    end;
    if got <> expected then wrong := wrong || format('[%s -> %s] ', replace(b, E'\n', '\n'), got); end if;
  end loop;
  return wrong;
end $$;
grant usage on schema t to service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;
grant execute on function pg_temp.not_refused(text, text, text) to anon, authenticated, service_role;

create temp table at_start as select t.rows() as r;

-- 0. The trigger: on all three tables, before the row is written, on insert and on an update of the path, enabled,
--    first in name order (before-row triggers fire in name order), and it never reads the submitting setting.
select t.eq((select string_agg(c.relname || ':' || tg.tgname, ' ' order by c.relname, tg.tgname)
  from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
  where c.relname in ('homework', 'homework_files', 'homework_pdfs') and not tg.tgisinternal
    and tg.tgtype & 2 = 2 and tg.tgtype & 1 = 1),
  'homework:a_homework_path_clean homework:homework_keep_pdf_removed_at homework:homework_keep_photo_removed_at '
  'homework:homework_keep_photos_removed_count homework:homework_set_checked_at homework:zz_workspace_guard '
  'homework_files:a_homework_path_clean homework_files:homework_files_limit homework_files:homework_files_no_pdf '
  'homework_files:zz_workspace_guard '
  'homework_pdfs:a_homework_path_clean homework_pdfs:homework_pdfs_check homework_pdfs:zz_workspace_guard',
  'the new trigger is the first before-row trigger of each table, and the older ones are all still there');
select t.eq((select count(*) from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
  where tg.tgname = 'a_homework_path_clean' and c.relname in ('homework', 'homework_files', 'homework_pdfs')
    and tg.tgenabled = 'O' and tg.tgtype = 23), 3::bigint,
  'it is a before-row trigger for insert and update, enabled, on the three tables');
select t.eq((select string_agg(c.relname || ':' || tg.tgname, ' ' order by c.relname, tg.tgname)
  from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
  where c.relname in ('homework', 'homework_files', 'homework_pdfs') and not tg.tgisinternal and tg.tgtype & 2 = 0),
  'homework:homework_notify_submitted homework:homework_photo_path_to_files homework:homework_reviewed_notify',
  'the after triggers of 0081 / 0084 and the notifications are unchanged');
select t.ok((select prosrc !~* 'submitting_homework|current_setting|session_user|current_user'
  from pg_proc where proname = 'homework_photo_path_clean'),
  'the check reads no setting and no role: nothing can switch it off');
select t.ok((select prosrc !~* 'path_is_clean' from pg_proc where proname = 'submit_homework'),
  'submit_homework() itself is not changed by 0085 (the triggers do the work)');

-- 1. submit_homework() with photos: the sender (a student) and a mentor sending as a listener.
select t.login('S1');
select t.eq(pg_temp.not_refused(format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, '
  'title => %L, description => %L, photo_paths => array[%%L])', t.h('s1x'), t.id('A'), t.assignment(t.id('A'), 1), 'x', ''),
  t.id('S1') || '/' || t.h('s1x') || '/', '42501|sham:homework_photo_not_yours'), '',
  'AC13 student: every bad photo path is refused by submit_homework()');
select t.eq(pg_temp.not_refused(format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, '
  'title => %L, description => %L, photo_paths => array[%L, %L, %%L])', t.h('s1x'), t.id('A'),
  t.assignment(t.id('A'), 1), 'x', '', t.id('S1') || '/' || t.h('s1x') || '/1.jpg',
  t.id('S1') || '/' || t.h('s1x') || '/2.jpg'),
  t.id('S1') || '/' || t.h('s1x') || '/', '42501|sham:homework_photo_not_yours'), '',
  'AC13 student: a bad path in the last place, after two good photos, is refused too');
select t.login('N');
select t.eq(pg_temp.not_refused(format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, '
  'title => %L, description => %L, photo_paths => array[%%L])', t.h('nx'), t.id('A'), t.assignment(t.id('A'), 1), 'x', ''),
  t.id('N') || '/' || t.h('nx') || '/', '42501|sham:homework_photo_not_yours'), '',
  'AC13 mentor as a listener: every bad photo path is refused by submit_homework()');
-- 2. submit_homework() with a PDF.
select t.login('S1');
select t.eq(pg_temp.not_refused(format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, '
  'title => %L, description => %L, photo_paths => %L, pdf_path => %%L, pdf_name => %L)', t.h('s1x'), t.id('A'),
  t.assignment(t.id('A'), 1), 'x', '', '{}', 'Essay.pdf'),
  t.id('S1') || '/' || t.h('s1x') || '/', '42501|sham:homework_pdf_not_yours'), '',
  'AC13 student: every bad PDF path is refused by submit_homework()');
-- 3. An older build writes homework.photo_path itself.
select t.eq(pg_temp.not_refused(format('insert into homework (id, student_id, course_id, assignment_id, title, photo_path) '
  'values (%L, %L, %L, %L, %L, %%L)', t.h('s1x'), t.id('S1'), t.id('A'), t.assignment(t.id('A'), 1), 'old build'),
  t.id('S1') || '/', '42501|sham:homework_photo_not_yours'), '',
  'AC13 an older build: every bad photo_path is refused on insert');
reset role;
select t.eq(t.rows(), (select r from at_start), 'nothing was saved by any refused send');
select t.eq((select count(*) from homework where id in (t.h('s1x'), t.h('nx'))), 0::bigint, 'no homework row either');
select t.eq(t.calls(), 0::bigint, 'and no "submitted" notification was queued');

-- Good homework to attack: S1's photos (with names that must keep working) and S1's PDF.
select t.login('S1');
select t.lives(format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, title => %L, '
  'description => %L, photo_paths => %L)', t.h('ok'), t.id('A'), t.assignment(t.id('A'), 2), 'ok', '',
  array[t.id('S1') || '/' || t.h('ok') || '/1.jpg',
        t.id('S1') || '/' || t.h('ok') || '/Домашняя работа (2) + it''s & co.jpg',
        t.id('S1') || '/' || t.h('ok') || '/my.file.v2.jpg',
        t.id('S1') || '/' || t.h('ok') || '/📚 ..a ...jpg']),
  'Cyrillic, spaces, +, &, an apostrophe, parentheses, an emoji and dots inside a name are still accepted');
reset role;
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('homework-files', t.id('S1') || '/' || t.h('pdf') || '/file.pdf', t.id('S1'), '{"size": 1000, "mimetype": "application/pdf"}');
select t.login('S1');
select t.lives(format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, title => %L, '
  'description => %L, photo_paths => %L, pdf_path => %L, pdf_name => %L)', t.h('pdf'), t.id('A'),
  t.assignment(t.id('A'), 3), 'pdf', '', '{}', t.id('S1') || '/' || t.h('pdf') || '/file.pdf', 'Essay.pdf'),
  'an ordinary PDF send still works');
reset role;
select t.eq(t.calls(), 2::bigint, 'each good send queued its one notification');
create temp table before_attack as select t.rows() as r, (select photo_path from homework where id = t.h('ok')) as p;
grant select on before_attack to authenticated, service_role;

-- 4. Direct rows and updates as each app role: all refused (42501), with or without the submitting setting.
create function pg_temp.direct(who text, expected text) returns text language plpgsql as $$
declare wrong text := ''; pre text := t.id('S1') || '/' || t.h('ok') || '/'; r text;
begin
  r := pg_temp.not_refused(format('insert into homework_files (homework_id, path, position) values (%L, %%L, 5)', t.h('ok')), pre, expected);
  if r <> '' then wrong := wrong || 'files insert: ' || r; end if;
  r := pg_temp.not_refused(format('update homework_files set path = %%L where homework_id = %L and position = 1', t.h('ok')), pre, expected);
  if r <> '' then wrong := wrong || 'files update: ' || r; end if;
  r := pg_temp.not_refused(format('update homework set photo_path = %%L where id = %L', t.h('ok')), pre, expected);
  if r <> '' then wrong := wrong || 'photo_path update: ' || r; end if;
  r := pg_temp.not_refused(format('insert into homework_pdfs (homework_id, path, name) values (%L, %%L, %L)', t.h('ok'), 'a.pdf'), pre, replace(expected, 'photo', 'pdf'));
  if r <> '' then wrong := wrong || 'pdfs insert: ' || r; end if;
  r := pg_temp.not_refused(format('update homework_pdfs set path = %%L where homework_id = %L', t.h('pdf')),
    t.id('S1') || '/' || t.h('pdf') || '/', replace(expected, 'photo', 'pdf'));
  if r <> '' then wrong := wrong || 'pdfs update: ' || r; end if;
  return wrong;
end $$;
grant execute on function pg_temp.direct(text, text) to authenticated, service_role;
select t.login('S1');
select t.eq(pg_temp.direct('S1', '42501'), '', 'AC13 the sender: no direct row or update with a bad path');
select set_config('sham.submitting_homework', t.h('ok')::text, false);
select t.eq(pg_temp.direct('S1', '42501'), '', 'AC13 the sender, with sham.submitting_homework set to the homework: still refused');
select t.eq(pg_temp.not_refused(format('insert into homework_files (homework_id, path, position) values (%L, %%L, 5)', t.h('ok')),
  t.id('S1') || '/' || t.h('ok') || '/', '42501|sham:homework_photo_not_yours'), '',
  'AC13 with the setting on, it is the path check that refuses the row (its own message)');
select set_config('sham.submitting_homework', '', false);
select t.login('M');
select t.eq(pg_temp.direct('M', '42501'), '', 'AC13 the checking mentor: no direct row or update with a bad path');
select t.login('T');
select t.eq(pg_temp.direct('T', '42501'), '', 'AC13 the teacher: no direct row or update with a bad path');
select t.login('S2');
select t.eq(pg_temp.direct('S2', '42501'), '', 'AC13 another student: no direct row or update with a bad path');
reset role;

-- 5. The service role and the admin are refused too, by the path check itself, setting or no setting.
select t.login(null);
set role service_role;
select t.eq(pg_temp.direct('service', '42501|sham:homework_photo_not_yours'), '',
  'AC13 the service role: every bad path is refused on all three tables');
select set_config('sham.submitting_homework', t.h('ok')::text, false);
select t.eq(pg_temp.direct('service', '42501|sham:homework_photo_not_yours'), '',
  'AC13 the service role with sham.submitting_homework set: still refused');
select set_config('sham.submitting_homework', '', false);
reset role;
select t.eq(pg_temp.direct('admin', '42501|sham:homework_photo_not_yours'), '',
  'AC13 the admin: every bad path is refused on all three tables');
select t.eq(pg_temp.not_refused(format('insert into homework_files (homework_id, path, position) values (%L, %%L, 5) '
  'on conflict (homework_id, position) do update set path = excluded.path', t.h('ok')),
  t.id('S1') || '/' || t.h('ok') || '/', '42501|sham:homework_photo_not_yours'), '',
  'AC13 an upsert is refused the same way');
select t.eq((select t.rows() || '|' || (select photo_path from homework where id = t.h('ok'))),
  (select r || '|' || p from before_attack), 'after all of that, no row was added or changed');

-- 6. What the database does NOT refuse (only the Edge Functions do, storage-path.ts): encoded dots and slashes and
--    look-alike characters are plain names here. Recorded so a change of this boundary is noticed.
select t.ok(homework_path_is_clean('u/h/%2e%2e/x') and homework_path_is_clean('u/h/a%2fb') and homework_path_is_clean('u/h/a%5Cb')
  and homework_path_is_clean('u/h/%252e%252e/x') and homework_path_is_clean(E'u/h/．．/x')
  and homework_path_is_clean(E'u/h/..∕x') and homework_path_is_clean(E'u/h/․․/x')
  and homework_path_is_clean(E'u/h/a b'),
  'boundary: %2e / %2f / %5c, look-alike dots and slashes and U+2028 are saved as names by the database');
select t.login('S1');
select t.lives(format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, title => %L, '
  'description => %L, photo_paths => %L)', t.h('enc'), t.id('A'), t.assignment(t.id('A'), 4), 'enc', '',
  array[t.id('S1') || '/' || t.h('enc') || '/%2e%2e/%2e%2e/x.jpg']),
  'boundary: a send with a %2e%2e path is saved (the ZIP function must leave it out: storage-path-qa.test.ts)');
reset role;
insert into storage.objects (bucket_id, name, owner)
  values ('homework', t.id('S1') || '/' || t.h('enc') || '/%2e%2e/%2e%2e/x.jpg', t.id('S1'));
select t.ok(exists (select 1 from homework_photos_for_zip(t.id('S1')) z where z.photo_path like '%/\%2e\%2e/\%2e\%2e/x.jpg'),
  'boundary: and homework_photos_for_zip() hands that path to the function');

-- 7. Rows stored before the migration: not changed, not deleted, still readable, still removable, and still handed
--    to the ZIP function (which is why it has its own check).
alter table homework_files disable trigger a_homework_path_clean;
alter table homework disable trigger a_homework_path_clean;
update homework_files set path = t.id('S1') || '/' || t.h('ok') || '/../../' || t.id('S2') || '/old.jpg'
  where homework_id = t.h('ok') and position = 2;
alter table homework_files enable trigger a_homework_path_clean;
alter table homework enable trigger a_homework_path_clean;
insert into storage.objects (bucket_id, name, owner)
  values ('homework', t.id('S1') || '/' || t.h('ok') || '/../../' || t.id('S2') || '/old.jpg', t.id('S1'));
select t.eq((select count(*) from homework_photo_paths where not homework_path_is_clean(path)), 1::bigint,
  'the README query finds the old bad row');
select t.ok(exists (select 1 from homework_photos_for_zip(t.id('S1')) z where z.photo_path like '%/../../%'),
  'an old bad row is still handed to the ZIP function');
select t.login('M');
select t.lives(format('update homework set status = %L, checked_by = %L, mentor_comment = %L where id = %L', 'checked',
  t.id('M'), 'ok', t.h('ok')),
  'a homework with an old bad row can still be checked by the mentor');
reset role;
select t.eq((select status::text from homework where id = t.h('ok')), 'checked', 'the check was saved');
select t.eq((select count(*) from homework_files where homework_id = t.h('ok')), 4::bigint, 'its rows are all still there');
select t.lives(format('delete from homework where id = %L', t.h('ok')), 'and it can still be deleted with its rows');
