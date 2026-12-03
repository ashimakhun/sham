-- QA ARU-199: the daily homework reminder, the gaps the dev test (aru199_daily_homework_reminder) leaves.
-- Rules under test: supabase/migrations/0086_daily_homework_reminder.sql.
--
--   1. The counts are compared with what each account really reads through RLS, which is what the app's lists are
--      built from: "to check" = the To check tab (homework rows the account can read, status submitted, not its own);
--      "to send" = the Homework tab's New list (assignments it can read, of the courses it can read where it has a
--      listener row it can read, with no homework of its own). Hidden, completed (ARU-197) and other-workspace
--      courses and PDF homework (ARU-192) are in the fixture.
--   2. Two real sessions overlapping when every account already has yesterday's row (the UPDATE path; the dev test
--      covers the first-row INSERT path), a late run, and a quarter-hour loop over two days for a half-hour
--      daylight-saving zone and for UTC+14 / UTC-11.
--   3. The time zone column: which columns the app may write (the grant added nothing else), hostile names, own row
--      only.
--   4. The cron job: one job, and scheduling it again doesn't make a second.
-- Every date is fixed.
--
-- Fixture (t.seed): teacher T; mentors M (owns A), N (owns B), M2; students S1, S2, S3. Added here:
--   * B is hidden; course C (owner N) is completed; course H (owner M2) is hidden;
--   * listeners: A: S1, S2, M2 · B: S1 · C: S2, M2 · H: S3;
--   * workspace W2: teacher XT, mentor XM, student XS; course XC (owner XM), listener XS;
--   * 5 assignments per course;
--   * homework not checked: S1 A1 (PDF), S1 A2, S1 B1, S2 C1 (PDF), M2 A1, M2 C1, S3 H1, XS XC1, plus the seed's
--     HW_A1 (A) and HW_B1 (B); checked: S2 A1 and the seed's HW_A2.
select t.seed();
create function t.x(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru199qa-' || name)::uuid) $$;
grant usage on schema t to service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  (t.x('XT'), 'xt199qa@x.test', '{"full_name":"Teacher Xena"}'),
  (t.x('XM'), 'xm199qa@x.test', '{"full_name":"Mentor Xavi"}'),
  (t.x('XS'), 'xs199qa@x.test', '{"full_name":"Student Xia"}');
insert into workspaces (id, name, created_at) values (t.x('W2'), 'Other school', now());
create function pg_temp.w1() returns uuid language sql as $$ select workspace_id from public.profiles where id = t.id('T') $$;

set session_replication_role = replica;
update profiles set workspace_id = t.x('W2'), access_status = 'approved' where id in (t.x('XT'), t.x('XM'), t.x('XS'));
update profiles set role = 'teacher' where id = t.x('XT');
update profiles set role = 'mentor' where id = t.x('XM');
insert into courses (id, title, created_by, workspace_id) values
  (t.x('C'), 'Chemistry', t.id('N'), pg_temp.w1()),
  (t.x('H'), 'History', t.id('M2'), pg_temp.w1()),
  (t.x('XC'), 'Xenology', t.x('XM'), t.x('W2'));
update courses set hidden = true where id in (t.id('B'), t.x('H'));
update courses set completed_at = timestamptz '2026-03-01 10:00+00', completed_by = t.id('N') where id = t.x('C');
insert into course_members (course_id, user_id, added_by, workspace_id) values
  (t.id('A'), t.id('S1'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.id('S2'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.id('M2'), t.id('M'), pg_temp.w1()),
  (t.id('B'), t.id('S1'), t.id('N'), pg_temp.w1()),
  (t.x('C'), t.id('S2'), t.id('N'), pg_temp.w1()),
  (t.x('C'), t.id('M2'), t.id('N'), pg_temp.w1()),
  (t.x('H'), t.id('S3'), t.id('M2'), pg_temp.w1()),
  (t.x('XC'), t.x('XS'), t.x('XM'), t.x('W2'));
set session_replication_role = origin;
select t.make_assignments(t.id('A'));
select t.make_assignments(t.id('B'));
select t.make_assignments(t.x('C'));
select t.make_assignments(t.x('H'));
select t.make_assignments(t.x('XC'));
set session_replication_role = replica;
update homework_assignments set workspace_id = t.x('W2') where course_id = t.x('XC');
update course_meetings set workspace_id = t.x('W2') where course_id = t.x('XC');
insert into homework (id, student_id, course_id, title, status, checked_by, assignment_id, workspace_id) values
  (t.x('S1A1'), t.id('S1'), t.id('A'), 'S1 A1 pdf', 'submitted', null, t.assignment(t.id('A'), 1), pg_temp.w1()),
  (t.x('S1A2'), t.id('S1'), t.id('A'), 'S1 A2', 'submitted', null, t.assignment(t.id('A'), 2), pg_temp.w1()),
  (t.x('S1B1'), t.id('S1'), t.id('B'), 'S1 B1', 'submitted', null, t.assignment(t.id('B'), 1), pg_temp.w1()),
  (t.x('S2C1'), t.id('S2'), t.x('C'), 'S2 C1 pdf', 'submitted', null, t.assignment(t.x('C'), 1), pg_temp.w1()),
  (t.x('S2A1'), t.id('S2'), t.id('A'), 'S2 A1', 'checked', t.id('M'), t.assignment(t.id('A'), 1), pg_temp.w1()),
  (t.x('M2A1'), t.id('M2'), t.id('A'), 'M2 A1', 'submitted', null, t.assignment(t.id('A'), 1), pg_temp.w1()),
  (t.x('M2C1'), t.id('M2'), t.x('C'), 'M2 C1', 'submitted', null, t.assignment(t.x('C'), 1), pg_temp.w1()),
  (t.x('S3H1'), t.id('S3'), t.x('H'), 'S3 H1', 'submitted', null, t.assignment(t.x('H'), 1), pg_temp.w1()),
  (t.x('XSX1'), t.x('XS'), t.x('XC'), 'XS XC1', 'submitted', null, t.assignment(t.x('XC'), 1), t.x('W2'));
-- ARU-192: two of them are a PDF instead of photos.
insert into homework_pdfs (homework_id, path, name, size, workspace_id) values
  (t.x('S1A1'), t.id('S1') || '/' || t.x('S1A1') || '/file.pdf', 'a1.pdf', 1000, pg_temp.w1()),
  (t.x('S2C1'), t.id('S2') || '/' || t.x('S2C1') || '/file.pdf', 'c1.pdf', 1000, pg_temp.w1());
-- Two phones for S1, one for everyone else.
insert into push_devices (user_id, device_id, token, platform, workspace_id)
  select p.id, 'dev-' || p.id, 'ExponentPushToken[' || p.id || ']', 'ios', p.workspace_id from profiles p;
insert into push_devices (user_id, device_id, token, platform, workspace_id)
  values (t.id('S1'), 'dev2-s1', 'ExponentPushToken[s1-second]', 'android', pg_temp.w1());
set session_replication_role = origin;

create function pg_temp.login(who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.x(who), 'role', 'authenticated')::text, false);
  set role authenticated;
end $$;
create function pg_temp.err(stmt text) returns text language plpgsql as $$
declare code text; hint text;
begin
  execute stmt;
  return 'no error';
exception when others then
  get stacked diagnostics code = returned_sqlstate, hint = pg_exception_hint;
  return concat_ws(' | ', code, nullif(hint, ''));
end $$;
create function pg_temp.at(zone text, local_time text) returns timestamptz language sql as $$
  select local_time::timestamp at time zone zone $$;
-- One run of the job at that moment as the service role, kept in t.got (one row per returned row).
create table t.got (run_at timestamptz, user_id uuid, to_send int, to_check int);
grant all on t.got to service_role;
create function pg_temp.run(at_time timestamptz) returns bigint language plpgsql as $$
declare n bigint;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  set role service_role;
  insert into t.got select at_time, c.user_id, c.to_send, c.to_check from public.claim_daily_homework_reminders(at_time) c;
  get diagnostics n = row_count;
  reset role;
  return n;
end $$;
create function pg_temp.forget() returns void language sql as $$ delete from public.daily_homework_reminders; delete from t.got $$;
-- What the app's lists hold for the signed-in account, read through RLS (run after pg_temp.login).
create function pg_temp.app_to_check() returns int language sql as $$
  select count(*)::int from public.homework h
  where h.status = 'submitted' and h.student_id <> auth.uid()
    and (select role from public.profiles where id = auth.uid()) in ('mentor', 'teacher') $$;
create function pg_temp.app_to_send() returns int language sql as $$
  select case when (select role from public.profiles where id = auth.uid()) = 'teacher' then 0 else (
    select count(*)::int from public.homework_assignments a
    where exists (select 1 from public.courses c where c.id = a.course_id)
      and exists (select 1 from public.course_members m where m.course_id = a.course_id and m.user_id = auth.uid())
      and not exists (select 1 from public.homework h where h.assignment_id = a.id and h.student_id = auth.uid())) end $$;
create table t.app (who text primary key, to_send int, to_check int);
grant all on t.app to authenticated;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. The counts against the app's own lists.
do $$
declare w text;
begin
  foreach w in array array['T', 'M', 'N', 'M2', 'S1', 'S2', 'S3', 'XT', 'XM', 'XS'] loop
    perform pg_temp.login(w);
    insert into t.app values (w, pg_temp.app_to_send(), pg_temp.app_to_check());
    reset role;
  end loop;
end $$;
-- The lists by hand, so the comparison below can't pass on two wrong numbers.
--   to check: 9 not checked in the first workspace: A 4 (HW_A1, S1A1, S1A2, M2A1), B 2 (HW_B1, S1B1), C 2 (S2C1,
--   M2C1), H 1 (S3H1).  Since ARU-223 a mentor's To check tab holds only courses they own or check (no checkers
--   here): T all 9 · N (owns B, C) 4 · M (owns A) 4 · M2 (owns H) 1 · XT 1 · XM 1.
--   to send: S1 A 3 + B 4 = 7 · S2 A 4 + C 4 = 8 · M2 A 4 + C 4 = 8 · S3 H 4 · XS 4.
select t.eq((select string_agg(who || ' ' || to_send || '/' || to_check, ', ' order by who) from t.app),
  'M 0/4, M2 8/1, N 0/4, S1 7/0, S2 8/0, S3 4/0, T 0/9, XM 0/1, XS 4/0, XT 0/1',
  'fixture: what each account''s To check tab and New list hold, read through RLS (hidden, completed, PDF and other-workspace rows included)');

-- Everyone is on Asia/Almaty (no zone saved), so one run returns them all.
select t.eq(pg_temp.run(pg_temp.at('Asia/Almaty', '2026-03-10 18:00')), 10::bigint, 'counts: one run at 18:00 Almaty returns the ten accounts');
select t.eq((select string_agg(a.who || ' ' || g.to_send || '/' || g.to_check, ', ' order by a.who)
    from t.app a join t.got g on g.user_id = t.x(a.who)),
  -- Until ARU-224 (part 2 of ARU-223) the server's mentor "to check" count still uses the old rule (every mentor counts
  -- all homework but their own: M 6, N 8, M2 5), while the app's To check tab follows ARU-223 (M 4, N 4, M2 1). This
  -- gap is accepted in ARU-223's analysis (note 5); ARU-224 AC 4 aligns them, and this check must then go back to
  -- comparing with t.app.
  'M 0/6, M2 8/5, N 0/8, S1 7/0, S2 8/0, S3 4/0, T 0/9, XM 0/1, XS 4/0, XT 0/1',
  'AC2 AC3 the server''s counts (old mentor rule until ARU-224): every mentor and the teacher (To check), every listener (to send)');
select t.eq((select count(*) from t.got group by user_id order by 1 desc limit 1), 1::bigint,
  'AC4 one row (one push) per account: M2, a mentor who is also a listener, gets both counts in one row; S1 with two phones gets one row');
select t.eq((select to_send || '/' || to_check from t.got where user_id = t.id('M2')), '8/5',
  'AC4 the listener mentor M2: 8 to send and 5 to check in the same row');
-- ARU-192: a PDF homework counts like a photo homework, on both sides.
select t.eq((select count(*) from homework h join homework_pdfs p on p.homework_id = h.id where h.status = 'submitted'), 2::bigint,
  'PDF: two of the homework waiting for checking are PDFs');
set session_replication_role = replica;
delete from homework_pdfs;
set session_replication_role = origin;
select pg_temp.forget();
select pg_temp.run(pg_temp.at('Asia/Almaty', '2026-03-10 18:00'));
select t.eq((select string_agg(a.who || ' ' || g.to_send || '/' || g.to_check, ', ' order by a.who)
    from t.app a join t.got g on g.user_id = t.x(a.who)),
  'M 0/6, M2 8/5, N 0/8, S1 7/0, S2 8/0, S3 4/0, T 0/9, XM 0/1, XS 4/0, XT 0/1',
  'PDF: the same counts with the PDFs taken away (the attachment kind never matters)');
-- ARU-197: a completed course's homework is in both lists (S2 and M2 listen to C; N owns it).
select t.eq((select count(*) from homework_assignments a where a.course_id = t.x('C')
    and not exists (select 1 from homework h where h.assignment_id = a.id and h.student_id = t.id('S2'))), 4::bigint,
  'completed course: S2 still has 4 of C''s assignments to send, and they are in S2''s count of 8 (as in the app''s New list)');

-- ---------------------------------------------------------------------------------------------------------------
-- 2. One push per local day: late runs, overlapping runs on existing rows, odd zones.
select pg_temp.forget();
select t.eq(pg_temp.run(pg_temp.at('Asia/Almaty', '2026-03-10 18:15')), 0::bigint, 'late: a run that starts at 18:15 sends nothing (nothing is sent late)');
select t.eq(pg_temp.run(pg_temp.at('Asia/Almaty', '2026-03-10 18:14:59.999')), 10::bigint, 'late: a run that starts at 18:14:59.999 still sends');
select t.eq(pg_temp.run(pg_temp.at('Asia/Almaty', '2026-03-10 18:14:59.9995')), 0::bigint, 'late: and its repeat a moment later sends nothing');

-- Two real sessions on the UPDATE path: every account has yesterday's row; the first run (11 March) stays
-- uncommitted while a second connection runs the job for the same moment.
select t.eq((select count(*) || ' ' || max(local_day) from daily_homework_reminders), '10 2026-03-10', 'overlap: ten rows from 10 March');
create table t.overlap (n bigint);
\setenv PGDATABASE :DBNAME
\setenv PGHOST :HOST
\setenv PGPORT :PORT
\setenv PGUSER :USER
begin;
select t.eq(pg_temp.run(pg_temp.at('Asia/Almaty', '2026-03-11 18:00')), 10::bigint, 'overlap: the first run on 11 March gets the ten (not committed yet)');
\! psql -X -q -c "insert into t.overlap select count(*) from public.claim_daily_homework_reminders(timestamp '2026-03-11 18:00:30' at time zone 'Asia/Almaty')" >/dev/null 2>&1 &
do $$
declare waiting boolean := false;
begin
  for i in 1..200 loop
    select exists (select 1 from pg_locks l where l.pid <> pg_backend_pid() and not l.granted) into waiting;
    exit when waiting;
    perform pg_sleep(0.05);
  end loop;
  perform t.ok(waiting, 'overlap: the second session waits on the rows the first one is updating');
end $$;
commit;
do $$
begin
  for i in 1..200 loop
    exit when exists (select 1 from t.overlap);
    perform pg_sleep(0.05);
  end loop;
end $$;
select t.eq((select string_agg(n::text, ',') from t.overlap), '0', 'overlap: after the first commits, the second session gets nobody (rows that existed from the day before)');
select t.eq((select count(*) || ' ' || min(local_day) || ' ' || max(local_day) || ' ' || count(distinct sent_at) from daily_homework_reminders),
  '10 2026-03-11 2026-03-11 1', 'overlap: one row per account for 11 March, written by the first run only');

-- A quarter-hour loop over 48 hours: exactly one push per local day for a half-hour daylight-saving zone on its
-- change day (Lord Howe: clocks go back 30 minutes on Sunday 5 April 2026), for UTC+14 and for UTC-11.
select pg_temp.forget();
set session_replication_role = replica;
update profiles set time_zone = 'Australia/Lord_Howe' where id = t.id('S1');
update profiles set time_zone = 'Pacific/Kiritimati' where id = t.id('S2');
update profiles set time_zone = 'Pacific/Pago_Pago' where id = t.id('S3');
update profiles set time_zone = 'Europe/London' where id = t.id('N');
set session_replication_role = origin;
select t.eq(pg_temp.at('Australia/Lord_Howe', '2026-04-05 18:00') - pg_temp.at('Australia/Lord_Howe', '2026-04-04 18:00'), interval '24 hours 30 minutes',
  'DST: on Lord Howe 18:00 on the change day is 24.5 hours after the day before''s');
select count(pg_temp.run(timestamptz '2026-04-04 00:00+00' + n * interval '15 minutes')) from generate_series(0, 191) n;
select t.eq((select string_agg(who || ' ' || n, ', ' order by who) from (
    select a.who, count(*) as n from t.got g join t.app a on t.x(a.who) = g.user_id group by a.who) s),
  'M 2, M2 2, N 2, S1 2, S2 2, S3 2, T 2, XM 2, XS 2, XT 2',
  'DST / odd zones: 192 runs a quarter hour apart (48 hours): every account gets exactly two pushes, whatever its zone');
select t.eq((select string_agg(to_char(g.run_at at time zone 'Australia/Lord_Howe', 'YYYY-MM-DD HH24:MI'), ', ' order by g.run_at)
    from t.got g where g.user_id = t.id('S1')), '2026-04-04 18:00, 2026-04-05 18:00',
  'DST: Lord Howe gets them at 18:00 its own time on both days (the 30-minute change included)');
select t.eq((select string_agg(to_char(g.run_at at time zone 'Pacific/Kiritimati', 'YYYY-MM-DD HH24:MI'), ', ' order by g.run_at)
    from t.got g where g.user_id = t.id('S2')), '2026-04-04 18:00, 2026-04-05 18:00', 'UTC+14: at 18:00 Kiritimati time, once per local day');
select t.eq((select string_agg(to_char(g.run_at at time zone 'Pacific/Pago_Pago', 'YYYY-MM-DD HH24:MI'), ', ' order by g.run_at)
    from t.got g where g.user_id = t.id('S3')), '2026-04-03 18:00, 2026-04-04 18:00', 'UTC-11: at 18:00 Pago Pago time, once per local day');
-- London on its change day (clocks forward on Sunday 29 March 2026).
select pg_temp.forget();
select count(pg_temp.run(timestamptz '2026-03-28 00:00+00' + n * interval '15 minutes')) from generate_series(0, 191) n;
select t.eq((select string_agg(to_char(g.run_at at time zone 'Europe/London', 'YYYY-MM-DD HH24:MI') || to_char(g.run_at at time zone 'UTC', ' (HH24:MI UTC)'), ', ' order by g.run_at)
    from t.got g where g.user_id = t.id('N')), '2026-03-28 18:00 (18:00 UTC), 2026-03-29 18:00 (17:00 UTC)',
  'DST: London gets one on the day before and one on the change day, both at 18:00 local');
set session_replication_role = replica;
update profiles set time_zone = null;
set session_replication_role = origin;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Who may write profiles.time_zone, and that the grant opened nothing else.
select t.eq((select string_agg(column_name, ',' order by column_name) from information_schema.column_privileges
  where table_schema = 'public' and table_name = 'profiles' and grantee = 'authenticated' and privilege_type = 'UPDATE'),
  'device_language,full_name,language,time_zone', 'grant: signed-in users may update exactly full_name, language, device_language and time_zone');
select t.eq((select count(*) from information_schema.column_privileges
  where table_schema = 'public' and table_name = 'profiles' and grantee = 'anon' and privilege_type = 'UPDATE'), 0::bigint,
  'grant: a signed-out visitor may update no profile column');
select t.ok(not has_table_privilege('authenticated', 'public.profiles', 'update'), 'grant: no table-wide update on profiles');
select t.ok(not has_table_privilege('anon', 'public.daily_homework_reminders', 'select')
  and not has_table_privilege('authenticated', 'public.daily_homework_reminders', 'insert')
  and not has_table_privilege('authenticated', 'public.daily_homework_reminders', 'update')
  and not has_table_privilege('authenticated', 'public.daily_homework_reminders', 'delete')
  and not has_table_privilege('authenticated', 'public.daily_homework_reminders', 'truncate'),
  'grant: the app roles can''t write the sent-day table, and a signed-out visitor can''t read it');
select t.ok(not has_function_privilege('authenticated', 'public.profiles_time_zone_check()', 'execute')
  and not has_function_privilege('anon', 'public.profiles_time_zone_check()', 'execute')
  and not has_function_privilege('anon', 'public.set_notification(text, boolean)', 'execute'),
  'grant: the trigger function isn''t callable by the app; set_notification() stays closed to signed-out visitors');

select pg_temp.login('S1');
select t.eq((select string_agg(z || ' ' || pg_temp.err(format('update profiles set time_zone = %L where id = %L', z, t.id('S1'))), ' ; ' order by ord)
  from unnest(array[
    $z$Asia/Almaty'; drop table profiles; --$z$,
    $z$Asia/Almaty' or '1'='1$z$,
    'asia/almaty',
    'Asia/Almaty ',
    'UTC+14',
    '+05:00',
    '../../etc/passwd',
    '<script>'
  ]) with ordinality u(z, ord)),
  $e$Asia/Almaty'; drop table profiles; -- 22023 | sham:time_zone_unknown ; Asia/Almaty' or '1'='1 22023 | sham:time_zone_unknown ; asia/almaty 22023 | sham:time_zone_unknown ; Asia/Almaty  22023 | sham:time_zone_unknown ; UTC+14 22023 | sham:time_zone_unknown ; +05:00 22023 | sham:time_zone_unknown ; ../../etc/passwd 22023 | sham:time_zone_unknown ; <script> 22023 | sham:time_zone_unknown$e$,
  'time zone: hostile and near-miss names are all refused from the app (exact names of pg_timezone_names only)');
select t.ok((select time_zone is null from profiles where id = t.id('S1')), 'time zone: nothing was stored by the refused saves');
select t.eq((select string_agg(z || ' ' || pg_temp.err(format('update profiles set time_zone = %L where id = %L', z, t.id('S1'))), ', ' order by ord)
  from unnest(array['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'UTC', 'Asia/Almaty']) with ordinality u(z, ord)),
  'Pacific/Kiritimati no error, Pacific/Pago_Pago no error, Asia/Kathmandu no error, Australia/Lord_Howe no error, UTC no error, Asia/Almaty no error',
  'time zone: real names are accepted, UTC+14, UTC-11 and a 45-minute zone included');
select t.eq(t.affected(format('update profiles set time_zone = %L where id <> %L', 'Asia/Tokyo', t.id('S1'))), 0::bigint,
  'time zone: a student changes nobody else''s time zone');
select t.eq(pg_temp.err(format('update profiles set time_zone = %L, access_status = %L where id = %L', 'Asia/Tokyo', 'approved', t.id('S1'))), '42501',
  'time zone: it can''t be saved together with a locked column');
select pg_temp.login('T');
select t.eq(t.affected(format('update profiles set time_zone = %L where id = %L', 'Asia/Tokyo', t.id('S1'))), 0::bigint,
  'time zone: the teacher can''t set a student''s time zone either');
select pg_temp.login('XT');
select t.eq(t.affected(format('update profiles set time_zone = %L where id = %L', 'Asia/Tokyo', t.id('S1'))), 0::bigint,
  'time zone: nor can another workspace''s teacher');
reset role;
select t.eq((select count(*) from profiles where time_zone is not null), 1::bigint, 'time zone: only S1''s own row has one');
-- A hostile name stored without the app's check never reaches a statement as code, and the run goes on.
set session_replication_role = replica;
update profiles set time_zone = $z$UTC'; delete from public.homework; --$z$ where id = t.id('S1');
update profiles set time_zone = repeat('é', 64) where id = t.id('M');
set session_replication_role = origin;
select pg_temp.forget();
select t.eq(pg_temp.run(pg_temp.at('Asia/Almaty', '2026-03-12 18:00')), 10::bigint, 'time zone: with two bad stored names the run still returns all ten (both count as Almaty)');
select t.eq((select count(*) from homework), 12::bigint, 'time zone: and no homework row was touched');

-- ---------------------------------------------------------------------------------------------------------------
-- 4. The cron job.
select t.eq((select count(*) || ' ' || min(schedule) from cron.job where jobname like '%daily%'), '1 */15 * * * *',
  'cron: one job with "daily" in its name, every 15 minutes');
select t.eq((select jobname from cron.job where command like '%daily_reminder_secret%'), 'daily-homework-reminders', 'cron: its name is daily-homework-reminders');
select cron.schedule('daily-homework-reminders', '*/15 * * * *', (select command from cron.job where jobname = 'daily-homework-reminders'));
select t.eq((select count(*) from cron.job where jobname = 'daily-homework-reminders'), 1::bigint, 'cron: scheduling it again under the same name leaves one job');
select t.ok((select command ~ 'vault\.decrypted_secrets' and command !~* 'https?://' and command !~* 'bearer|eyJ' from cron.job
  where jobname = 'daily-homework-reminders'), 'cron: the command reads Vault and holds no URL, token or key');
