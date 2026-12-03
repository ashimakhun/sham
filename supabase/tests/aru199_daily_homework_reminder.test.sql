-- ARU-199: the daily homework reminder at 18:00 local time. Rules under test:
-- supabase/migrations/0086_daily_homework_reminder.sql.
--
-- Every date here is fixed (ARU-206): claim_daily_homework_reminders(at_time) is called with a moment built from a
-- local time and a zone name, so nothing depends on today's date or on which time-zone data the server has.
--
-- Fixture (t.seed): teacher T; mentors M (owns A), N (owns B), M2; students S1, S2, S3. Here:
--   * course A (owner M): listeners S1, S2, the mentor M2, the Pending account P and F (Approved, no phone);
--   * course B (owner N), hidden: listeners S1 and the mentor K;
--   * course C (owner N), completed (ARU-197): listener S2;
--   * workspace W2: teacher XT, student XS, course XC (owner XT) with listener XS.
-- Each course has 5 assignments. Homework sent:
--   S1: A1 (not checked), A2 (checked), A3 (not checked); B1–B4 (not checked)      -> S1 still has 2 + 1 = 3 to send
--   S2: C1, C2 (not checked), C3, C4 (checked)                                    -> S2 still has 5 + 1 = 6 to send
--   M2: A1 (not checked)                                                          -> M2 still has 4 to send
--   K: nothing                                                                    -> K still has 5 to send
--   XS: XC1 (not checked)                                                         -> XS still has 4 to send
-- plus the seed's old homework of S1 with no assignment: one not checked in A, one checked in A, one not checked in B.
-- Not checked, by course: A 4 (one of them M2's own), B 5, C 2; W2: 1.
--   to check (ARU-224, migration 0090: a mentor counts only the courses they check, or own when the course has no
--   checkers; no checkers here): T 11 · N (owns B, C) 7 · M (owns A) 4 · K and M2 (own and check nothing) 0 · XT 1.
--   Before ARU-224 every mentor counted all of the workspace's homework: N 11, K 11, M 6, M2 5.
-- Time zones: S2 Europe/Moscow, N America/New_York, K Pacific/Kiritimati (+14), XS Pacific/Pago_Pago (-11),
-- M a bad stored name; everyone else null (Asia/Almaty).
select t.seed();
create function t.x(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru199-' || name)::uuid) $$;
grant usage on schema t to service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  (t.x('P'), 'p199@x.test', '{"full_name":"Pending Pat"}'),
  (t.x('F'), 'f199@x.test', '{"full_name":"Phoneless Fay"}'),
  (t.x('K'), 'k199@x.test', '{"full_name":"Mentor Kim"}'),
  (t.x('R'), 'r199@x.test', '{"full_name":"Rejected Ray"}'),
  (t.x('D'), 'd199@x.test', '{"full_name":"Deactivated Dee"}'),
  (t.x('XT'), 'xt199@x.test', '{"full_name":"Teacher Xena"}'),
  (t.x('XS'), 'xs199@x.test', '{"full_name":"Student Xia"}');
insert into workspaces (id, name, created_at) values (t.x('W2'), 'Other school', now());
create function pg_temp.w1() returns uuid language sql as $$ select workspace_id from public.profiles where id = t.id('T') $$;

set session_replication_role = replica;
update profiles set access_status = 'approved' where id in (t.x('F'), t.x('K'));
update profiles set role = 'mentor' where id in (t.x('K'), t.x('R'), t.x('D'));
update profiles set access_status = 'rejected' where id = t.x('R');
update profiles set access_status = 'deactivated', workspace_id = null where id = t.x('D');
update profiles set workspace_id = t.x('W2'), access_status = 'approved' where id in (t.x('XT'), t.x('XS'));
update profiles set role = 'teacher' where id = t.x('XT');
-- Time zones, written without the app's check (the bad one on purpose).
update profiles set time_zone = 'Europe/Moscow' where id = t.id('S2');
update profiles set time_zone = 'America/New_York' where id = t.id('N');
update profiles set time_zone = 'Pacific/Kiritimati' where id = t.x('K');
update profiles set time_zone = 'Pacific/Pago_Pago' where id = t.x('XS');
update profiles set time_zone = 'Mars/Base' where id = t.id('M');

insert into courses (id, title, created_by, workspace_id) values
  (t.x('C'), 'Chemistry', t.id('N'), pg_temp.w1()),
  (t.x('XC'), 'Xenology', t.x('XT'), t.x('W2'));
update courses set hidden = true where id = t.id('B');
update courses set completed_at = timestamptz '2026-03-01 10:00+00', completed_by = t.id('N') where id = t.x('C');
insert into course_members (course_id, user_id, added_by, workspace_id) values
  (t.id('A'), t.id('S1'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.id('S2'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.id('M2'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.x('P'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.x('F'), t.id('M'), pg_temp.w1()),
  (t.id('B'), t.id('S1'), t.id('N'), pg_temp.w1()),
  (t.id('B'), t.x('K'), t.id('N'), pg_temp.w1()),
  (t.x('C'), t.id('S2'), t.id('N'), pg_temp.w1()),
  (t.x('XC'), t.x('XS'), t.x('XT'), t.x('W2'));
set session_replication_role = origin;
select t.make_assignments(t.id('A'));
select t.make_assignments(t.id('B'));
select t.make_assignments(t.x('C'));
select t.make_assignments(t.x('XC'));
set session_replication_role = replica;
update homework_assignments set workspace_id = t.x('W2') where course_id = t.x('XC');
-- One assignment of A is long overdue and one is due in the future: the due date never matters (AC 2).
update homework_assignments set due_at = timestamptz '2025-01-01 00:00+00' where id = t.assignment(t.id('A'), 4);
update homework_assignments set due_at = timestamptz '2030-01-01 00:00+00' where id = t.assignment(t.id('A'), 5);
insert into homework (id, student_id, course_id, title, status, checked_by, assignment_id, workspace_id) values
  (t.x('S1A1'), t.id('S1'), t.id('A'), 'S1 A1', 'submitted', null, t.assignment(t.id('A'), 1), pg_temp.w1()),
  (t.x('S1A2'), t.id('S1'), t.id('A'), 'S1 A2', 'checked', t.id('M'), t.assignment(t.id('A'), 2), pg_temp.w1()),
  (t.x('S1A3'), t.id('S1'), t.id('A'), 'S1 A3', 'submitted', null, t.assignment(t.id('A'), 3), pg_temp.w1()),
  (t.x('S1B1'), t.id('S1'), t.id('B'), 'S1 B1', 'submitted', null, t.assignment(t.id('B'), 1), pg_temp.w1()),
  (t.x('S1B2'), t.id('S1'), t.id('B'), 'S1 B2', 'submitted', null, t.assignment(t.id('B'), 2), pg_temp.w1()),
  (t.x('S1B3'), t.id('S1'), t.id('B'), 'S1 B3', 'submitted', null, t.assignment(t.id('B'), 3), pg_temp.w1()),
  (t.x('S1B4'), t.id('S1'), t.id('B'), 'S1 B4', 'submitted', null, t.assignment(t.id('B'), 4), pg_temp.w1()),
  (t.x('S2C1'), t.id('S2'), t.x('C'), 'S2 C1', 'submitted', null, t.assignment(t.x('C'), 1), pg_temp.w1()),
  (t.x('S2C2'), t.id('S2'), t.x('C'), 'S2 C2', 'submitted', null, t.assignment(t.x('C'), 2), pg_temp.w1()),
  (t.x('S2C3'), t.id('S2'), t.x('C'), 'S2 C3', 'checked', t.id('N'), t.assignment(t.x('C'), 3), pg_temp.w1()),
  (t.x('S2C4'), t.id('S2'), t.x('C'), 'S2 C4', 'checked', t.id('N'), t.assignment(t.x('C'), 4), pg_temp.w1()),
  (t.x('M2A1'), t.id('M2'), t.id('A'), 'M2 A1', 'submitted', null, t.assignment(t.id('A'), 1), pg_temp.w1()),
  (t.x('XSX1'), t.x('XS'), t.x('XC'), 'XS XC1', 'submitted', null, t.assignment(t.x('XC'), 1), t.x('W2'));
-- A phone for everyone except F (and S3 gets one too: S3 simply has nothing to report).
insert into push_devices (user_id, device_id, token, platform, workspace_id)
  select p.id, 'dev-' || p.id, 'ExponentPushToken[' || p.id || ']', 'ios', coalesce(p.workspace_id, pg_temp.w1())
  from profiles p where p.id <> t.x('F');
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
-- The moment it is `local_time` on the wall clocks of `zone`.
create function pg_temp.at(zone text, local_time text) returns timestamptz language sql as $$
  select local_time::timestamp at time zone zone $$;
-- One run of the job at that moment, as the service role (the Edge Function's call): "Name send/check" by name.
create function pg_temp.run(at_time timestamptz) returns text language plpgsql as $$
declare got jsonb;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  set role service_role;
  select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) into got from claim_daily_homework_reminders(at_time) c;
  reset role;
  return coalesce((
    select string_agg(split_part(p.full_name, ' ', 2) || ' ' || (g ->> 'to_send') || '/' || (g ->> 'to_check'), ', '
      order by split_part(p.full_name, ' ', 2))
    from jsonb_array_elements(got) g join public.profiles p on p.id = (g ->> 'user_id')::uuid), '');
end $$;
create function pg_temp.almaty(local_time text) returns text language sql as $$
  select pg_temp.run(pg_temp.at('Asia/Almaty', local_time)) $$;
create function pg_temp.day_of(who text) returns date language sql as $$
  select local_day from public.daily_homework_reminders where user_id = t.x(who) $$;
create function pg_temp.forget() returns void language sql as $$ delete from public.daily_homework_reminders $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Data: what the migration adds, and nothing else.
select t.eq((select data_type || ' ' || is_nullable from information_schema.columns
  where table_schema = 'public' and table_name = 'profiles' and column_name = 'time_zone'), 'text YES',
  'data: profiles.time_zone is a nullable text column');
select t.eq((select count(*) from profiles where time_zone is not null), 5::bigint,
  'data: an account has no time zone until one is saved (only the five set above have one)');
select t.eq((select data_type || ' ' || is_nullable || ' ' || column_default from information_schema.columns
  where table_schema = 'public' and table_name = 'notification_settings' and column_name = 'notify_daily_homework'),
  'boolean NO true', 'data: notification_settings.notify_daily_homework is not null and on by default');
select t.ok((select relrowsecurity from pg_class where oid = 'public.daily_homework_reminders'::regclass),
  'data: RLS is on for daily_homework_reminders');
select t.eq((select count(*) from pg_policies where schemaname = 'public' and tablename = 'daily_homework_reminders'),
  0::bigint, 'data: daily_homework_reminders has no policy (the app reads no row)');
select t.eq((select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
  where table_schema = 'public' and table_name = 'daily_homework_reminders'), 'user_id,local_day,sent_at',
  'data: the sent-day table holds an account, a local day and a time: no address, no location, no content');
select t.eq((select count(*) from information_schema.columns c where c.table_schema = 'public'
  and c.table_name in ('profiles', 'daily_homework_reminders', 'notification_settings')
  and (c.data_type in ('inet', 'cidr') or c.column_name ~* '(^|_)ip(_|$)|ip_address')), 0::bigint,
  'data: no IP address column on the tables this story touches (ARU-167)');
select t.ok((select prosecdef and 'search_path=public' = any(proconfig) from pg_proc
  where oid = 'public.claim_daily_homework_reminders(timestamptz)'::regprocedure),
  'data: claim_daily_homework_reminders() is security definer with a fixed search_path');
select t.eq((select schedule from cron.job where jobname = 'daily-homework-reminders'), '*/15 * * * *',
  'data: the cron job daily-homework-reminders runs every 15 minutes');
select t.ok((select command like '%daily_reminder_url%' and command like '%daily_reminder_secret%'
  and command like '%x-cron-secret%' and command like '%net.http_post%' from cron.job where jobname = 'daily-homework-reminders'),
  'data: the job posts to the URL from Vault with the secret from Vault in x-cron-secret');
select t.eq((select count(*) from cron.job where jobname = 'photo-deletion'), 1::bigint, 'data: the other cron jobs are still there');

-- The job's own command: nothing is queued until both Vault values exist; then one POST with the secret.
do $$ begin execute (select command from cron.job where jobname = 'daily-homework-reminders'); end $$;
select t.eq((select count(*) from net.requests), 0::bigint, 'job: with nothing in Vault, a run queues no request');
insert into vault.decrypted_secrets (name, decrypted_secret) values
  ('daily_reminder_url', 'https://x.supabase.co/functions/v1/daily-homework-reminder-notifications');
do $$ begin execute (select command from cron.job where jobname = 'daily-homework-reminders'); end $$;
select t.eq((select count(*) from net.requests), 0::bigint, 'job: with only the URL in Vault, a run queues no request');
insert into vault.decrypted_secrets (name, decrypted_secret) values ('daily_reminder_secret', 's3cret');
do $$ begin execute (select command from cron.job where jobname = 'daily-homework-reminders'); end $$;
select t.eq((select url || ' ' || (headers ->> 'x-cron-secret') || ' ' || body::text from net.requests),
  'https://x.supabase.co/functions/v1/daily-homework-reminder-notifications s3cret {}',
  'job: with both in Vault, a run queues one POST to the function with the secret and an empty body');
select t.ok((select command not like '%s3cret%' and command not like '%x.supabase.co%' from cron.job
  where jobname = 'daily-homework-reminders'), 'job: cron.job holds neither the URL nor the secret');
select t.eq((select count(*) from daily_homework_reminders), 0::bigint, 'job: the cron command itself records nothing');

-- Every time zone's 18:00 falls on a quarter hour, so a job every 15 minutes reaches all of them.
select t.eq((select count(*) from pg_timezone_names z
  where extract(second from pg_temp.at(z.name, '2026-03-10 18:00'))::int <> 0
     or extract(minute from pg_temp.at(z.name, '2026-03-10 18:00'))::int % 15 <> 0), 0::bigint,
  'AC1 18:00 in every known time zone is on a quarter hour (Nepal +5:45 and India +5:30 included)');

-- ---------------------------------------------------------------------------------------------------------------
-- Access: service role only.
select pg_temp.login('T');
select t.eq(pg_temp.err('select * from claim_daily_homework_reminders()'), '42501', 'access: the teacher can''t run the claim function');
select t.eq((select count(*) from daily_homework_reminders), 0::bigint, 'access: the teacher reads no row of the sent-day table (checked again below, once it has rows)');
select pg_temp.login('M');
select t.eq(pg_temp.err('select * from claim_daily_homework_reminders(now())'), '42501', 'access: a mentor can''t run the claim function');
select t.eq(pg_temp.err(format('insert into daily_homework_reminders (user_id, local_day) values (%L, current_date)', t.id('M'))),
  '42501', 'access: a mentor can''t insert into the sent-day table');
select pg_temp.login('S1');
select t.eq(pg_temp.err('select * from claim_daily_homework_reminders()'), '42501', 'access: a student can''t run the claim function');
select t.eq(pg_temp.err('update daily_homework_reminders set local_day = current_date'), '42501', 'access: a student can''t update the sent-day table');
select t.eq(pg_temp.err('delete from daily_homework_reminders'), '42501', 'access: a student can''t delete from the sent-day table');
select t.eq(pg_temp.err('select profiles_time_zone_check()'), '42501', 'access: the trigger function can''t be called directly');
reset role;
select t.login(null);
select t.eq(pg_temp.err('select * from claim_daily_homework_reminders()'), '42501', 'access: a signed-out visitor can''t run the claim function');
select t.eq(pg_temp.err('select * from daily_homework_reminders'), '42501', 'access: a signed-out visitor can''t read the sent-day table');
reset role;
select t.ok(has_function_privilege('service_role', 'public.claim_daily_homework_reminders(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_daily_homework_reminders(timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.claim_daily_homework_reminders(timestamptz)', 'execute'),
  'access: only the service role may execute the claim function');

-- ---------------------------------------------------------------------------------------------------------------
-- AC 1, 2, 3, 5, 9: the 18:00 Asia/Almaty window on Tuesday 10 March 2026.
select t.eq(pg_temp.almaty('2026-03-10 17:45'), '', 'AC1 17:45 local: nobody');
select t.eq(pg_temp.almaty('2026-03-10 17:59:59'), '', 'AC1 17:59:59 local: nobody');
select t.eq(pg_temp.almaty('2026-03-10 18:15'), '', 'AC1 18:15 local: nobody (the window is 18:00–18:14)');
select t.eq((select count(*) from daily_homework_reminders), 0::bigint, 'AC5 runs that send nothing record nothing');
select t.eq(pg_temp.almaty('2026-03-10 18:00'), 'Max 0/4, Mo 4/0, Sam 3/0, Tess 0/11, Xena 0/1',
  'AC1-3 18:00 Almaty: the Almaty accounts with their counts (see the header); Max''s bad zone name counts as Almaty');
-- Why each of the others is missing from that run.
select t.eq((select count(*) from daily_homework_reminders), 5::bigint, 'AC5 only the five accounts that were sent are recorded');
select t.eq((select count(distinct local_day) || ' ' || min(local_day) from daily_homework_reminders), '1 2026-03-10',
  'AC1 they are recorded for their local day');
select t.ok(pg_temp.day_of('S3') is null, 'AC5 S3 (a phone, the switch on, nothing to send or check): no push and no record');
select t.ok(pg_temp.day_of('F') is null, 'AC9 F (Approved, 5 to send, no phone registered): no push, no record, no error');
select t.ok(pg_temp.day_of('P') is null, 'AC9 the Pending listener P (a phone, 5 to send): no push');
select t.ok(pg_temp.day_of('R') is null, 'AC9 the declined mentor R (a phone): no push');
select t.ok(pg_temp.day_of('D') is null, 'AC9 the deactivated mentor D (a phone, no workspace): no push');
select t.ok(pg_temp.day_of('S2') is null and pg_temp.day_of('N') is null and pg_temp.day_of('K') is null and pg_temp.day_of('XS') is null,
  'AC1 accounts in Moscow, New York, Kiritimati and Pago Pago are not sent at Almaty''s 18:00');

-- AC 1: never two on the same local day, however often the job runs.
select t.eq(pg_temp.almaty('2026-03-10 18:00'), '', 'AC1 the same run again: nobody twice');
select t.eq(pg_temp.almaty('2026-03-10 18:05'), '', 'AC1 a second run in the same window: nobody');
select t.eq(pg_temp.almaty('2026-03-10 18:14:59'), '', 'AC1 a third run at 18:14:59: nobody');
select t.eq(pg_temp.almaty('2026-03-10 21:00'), '', 'AC1 later that evening: nobody');
select t.eq(pg_temp.almaty('2026-03-11 17:59'), '', 'AC1 the next day before 18:00: nobody');
select t.eq(pg_temp.almaty('2026-03-11 18:00'), 'Max 0/4, Mo 4/0, Sam 3/0, Tess 0/11, Xena 0/1', 'AC1 the next day at 18:00: one push each again');
select t.eq(pg_temp.almaty('2026-03-11 18:10'), '', 'AC1 and again only once that day');
select t.eq((select count(*) || ' ' || min(local_day) from daily_homework_reminders), '5 2026-03-11',
  'AC1 one row per account, moved on to the new local day');

-- AC 1: two runs that overlap. The first run is left uncommitted while a second connection runs the job for the same
-- moment; it has to wait for the first, and then gets nobody.
-- (The second connection is a psql started from this script with the same database, host, port and user; with
-- DATABASE_URL it needs a server that takes that user without a password prompt.)
select pg_temp.forget(); -- no rows yet: both runs try to insert the same accounts' first row
create table t.overlap (n bigint);
\setenv PGDATABASE :DBNAME
\setenv PGHOST :HOST
\setenv PGPORT :PORT
\setenv PGUSER :USER
begin;
select t.eq(pg_temp.almaty('2026-03-12 18:00'), 'Max 0/4, Mo 4/0, Sam 3/0, Tess 0/11, Xena 0/1', 'AC1 overlap: the first run gets the five (not committed yet)');
\! psql -X -q -c "insert into t.overlap select count(*) from public.claim_daily_homework_reminders(timestamp '2026-03-12 18:00' at time zone 'Asia/Almaty')" >/dev/null 2>&1 &
do $$
declare waiting boolean := false;
begin
  for i in 1..200 loop
    -- pg_locks is read fresh each time (pg_stat_activity is cached for the transaction).
    select exists (select 1 from pg_locks l where l.pid <> pg_backend_pid() and not l.granted) into waiting;
    exit when waiting;
    perform pg_sleep(0.05);
  end loop;
  perform t.ok(waiting, 'AC1 overlap: the second run waits for the first instead of sending');
end $$;
commit;
do $$
begin
  for i in 1..200 loop
    exit when exists (select 1 from t.overlap);
    perform pg_sleep(0.05);
  end loop;
end $$;
select t.eq((select string_agg(n::text, ',') from t.overlap), '0', 'AC1 overlap: once the first run commits, the second run gets nobody');
select t.eq((select count(*) || ' ' || min(local_day) || ' ' || max(local_day) from daily_homework_reminders), '5 2026-03-12 2026-03-12',
  'AC1 overlap: still one row per account, for that day');

-- ---------------------------------------------------------------------------------------------------------------
-- AC 1 / AC 7: other time zones, each at its own 18:00.
select pg_temp.forget();
select t.eq(pg_temp.run(pg_temp.at('Europe/Moscow', '2026-03-10 18:00')), 'Sue 6/0',
  'AC1 18:00 Moscow: only the account in Moscow (5 in A + 1 in the completed course C; overdue and future due dates count)');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-03-10 18:00')), 'Nina 0/7', 'AC1 18:00 New York: only the account in New York');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-03-10 18:10')), '', 'AC1 New York again that day: nobody');

-- Across the date line: Kiritimati (UTC+14) and Pago Pago (UTC-11) have the same clock time a day apart.
select pg_temp.forget();
select t.eq(pg_temp.run(pg_temp.at('Pacific/Kiritimati', '2026-03-10 18:00')), 'Kim 5/0',
  'date line: 18:00 on 10 March in Kiritimati: Kim (5 to send in the hidden course she listens to, 11 to check)');
select t.eq(pg_temp.at('Pacific/Kiritimati', '2026-03-10 18:00')::text, (timestamptz '2026-03-10 04:00+00')::text,
  'date line: that moment is 04:00 UTC on the same date');
select t.eq(pg_temp.run(pg_temp.at('Pacific/Pago_Pago', '2026-03-10 18:00')), 'Xia 4/0', 'date line: 18:00 on 10 March in Pago Pago: Xia');
select t.eq(pg_temp.at('Pacific/Pago_Pago', '2026-03-10 18:00')::text, (timestamptz '2026-03-11 05:00+00')::text,
  'date line: that moment is 05:00 UTC on the NEXT date');
select t.eq(pg_temp.day_of('XS')::text || ' ' || pg_temp.day_of('K')::text, '2026-03-10 2026-03-10',
  'date line: both are recorded for 10 March, their own local day (not the UTC date)');
select t.eq(pg_temp.run(pg_temp.at('Pacific/Pago_Pago', '2026-03-11 18:00')) || ' / ' || pg_temp.run(pg_temp.at('Pacific/Kiritimati', '2026-03-12 18:00')),
  'Xia 4/0 / Kim 5/0', 'date line: and each again on their next local day');
-- Travelling west across the date line, the same calendar day comes round again: no second push for it.
select pg_temp.forget();
select t.eq(pg_temp.run(pg_temp.at('Pacific/Kiritimati', '2026-03-10 18:00')), 'Kim 5/0', 'travel: Kim gets 10 March''s push in Kiritimati');
set session_replication_role = replica;
update profiles set time_zone = 'Pacific/Pago_Pago' where id = t.x('K');
set session_replication_role = origin;
select t.eq(pg_temp.run(pg_temp.at('Pacific/Pago_Pago', '2026-03-09 18:00')), 'Xia 4/0',
  'travel: an hour later it is 18:00 on 9 March in Pago Pago: Xia, who lives there, but no second push for Kim');
select t.eq(pg_temp.run(pg_temp.at('Pacific/Pago_Pago', '2026-03-10 18:00')), 'Xia 4/0', 'travel: 10 March in Pago Pago: Xia, but not Kim (she already had 10 March''s)');
select t.eq(pg_temp.run(pg_temp.at('Pacific/Pago_Pago', '2026-03-11 18:00')), 'Kim 5/0, Xia 4/0', 'travel: 11 March in Pago Pago: both');
-- Travelling east: the new zone's next 18:00 is a new local day, so the reminder just moves (AC 7).
set session_replication_role = replica;
update profiles set time_zone = 'Asia/Almaty' where id = t.x('K');
set session_replication_role = origin;
select t.eq(pg_temp.almaty('2026-03-12 18:00'), 'Kim 5/0, Max 0/4, Mo 4/0, Sam 3/0, Tess 0/11, Xena 0/1',
  'AC7 after a move to Almaty the reminder comes at Almaty''s 18:00');
set session_replication_role = replica;
update profiles set time_zone = 'Pacific/Kiritimati' where id = t.x('K');
set session_replication_role = origin;

-- Daylight saving: in New York the clocks go forward on Sunday 8 March 2026 and back on Sunday 1 November 2026.
select pg_temp.forget();
select t.eq(pg_temp.at('America/New_York', '2026-03-08 18:00') - pg_temp.at('America/New_York', '2026-03-07 18:00'), interval '23 hours',
  'DST: 18:00 on the spring change day is 23 hours after the day before''s');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-03-07 18:00')), 'Nina 0/7', 'DST spring: the day before, at 18:00');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-03-07 18:00') + interval '24 hours'), '',
  'DST spring: 24 hours later it is 19:00 on the change day: nobody (not sent by yesterday''s offset)');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-03-07 18:00') + interval '23 hours'), 'Nina 0/7',
  'DST spring: 23 hours later it is 18:00 on the change day: one push');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-03-08 18:14')), '', 'DST spring: and only one that day');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-03-09 18:00')), 'Nina 0/7', 'DST spring: the day after, at 18:00 again');
select t.eq(pg_temp.at('America/New_York', '2026-11-01 18:00') - pg_temp.at('America/New_York', '2026-10-31 18:00'), interval '25 hours',
  'DST: 18:00 on the autumn change day is 25 hours after the day before''s');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-10-31 18:00')), 'Nina 0/7', 'DST autumn: the day before, at 18:00');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-10-31 18:00') + interval '24 hours'), '',
  'DST autumn: 24 hours later it is 17:00 on the change day: nobody');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-10-31 18:00') + interval '25 hours'), 'Nina 0/7',
  'DST autumn: 25 hours later it is 18:00 on the change day: one push');
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-11-02 18:00')), 'Nina 0/7', 'DST autumn: the day after, at 18:00 again');
-- A whole change day, run every 15 minutes as the job does: exactly one push for New York, and one for everyone else.
select pg_temp.forget();
select t.eq((select (count(*) filter (where r like '%Nina%')) || ' ' || (count(*) filter (where r <> '')) || ' '
      || (select count(*) from regexp_matches(string_agg(r, ', '), '[A-Z][a-z]+ \d+/\d+', 'g'))
    from (select pg_temp.run(pg_temp.at('America/New_York', '2026-03-08 00:00') + n * interval '15 minutes') as r
          from generate_series(0, 95) n) runs), '1 5 9',
  'DST: 96 runs a quarter hour apart (24 hours) from midnight of the spring change day: New York once; 5 runs send, 9 pushes in all (one per account)');
select pg_temp.forget();
select t.eq((select (count(*) filter (where r like '%Nina%')) || ' ' || (count(*) filter (where r <> '')) || ' '
      || (select count(*) from regexp_matches(string_agg(r, ', '), '[A-Z][a-z]+ \d+/\d+', 'g'))
    from (select pg_temp.run(pg_temp.at('America/New_York', '2026-11-01 00:00') + n * interval '15 minutes') as r
          from generate_series(0, 95) n) runs), '1 5 9',
  'DST: 96 runs a quarter hour apart (24 hours) from midnight of the autumn change day: New York once; 9 pushes in all (one per account)');

-- A missing or unknown time zone means Asia/Almaty, and one bad row never stops the batch.
select pg_temp.forget();
select t.eq((select time_zone from profiles where id = t.id('M')), 'Mars/Base', 'zone: Max''s stored name is one the server doesn''t know');
select t.ok((select time_zone is null from profiles where id = t.id('T')), 'zone: Tess has no time zone saved');
select t.eq(pg_temp.almaty('2026-03-10 18:00'), 'Max 0/4, Mo 4/0, Sam 3/0, Tess 0/11, Xena 0/1',
  'zone: both get theirs at 18:00 Almaty, and the others in the batch still get theirs');
set session_replication_role = replica;
update profiles set time_zone = 'EUROPE/moscow ' where id = t.id('M2');
update profiles set time_zone = 'asia/almaty; drop table profiles' where id = t.id('S1');
set session_replication_role = origin;
select t.eq(pg_temp.almaty('2026-03-11 18:00'), 'Max 0/4, Mo 4/0, Sam 3/0, Tess 0/11, Xena 0/1',
  'zone: a misspelt name and a name with SQL in it are also just Almaty');
set session_replication_role = replica;
update profiles set time_zone = null where id in (t.id('M2'), t.id('S1'));
set session_replication_role = origin;

-- ---------------------------------------------------------------------------------------------------------------
-- AC 6: the switch, read when the job runs.
select pg_temp.forget();
select pg_temp.login('S1');
select t.lives($$select set_notification('daily_homework', false)$$, 'AC6 S1 turns Daily homework reminder off (at 17:50, say)');
select t.eq((select notify_daily_homework::text || ' ' || notify_homework_due::text || ' ' || notify_new_homework::text
  from notification_settings where user_id = t.id('S1')), 'false true true', 'AC6 only that switch changed');
select t.eq(pg_temp.err($$select set_notification('daily_homeworks', false)$$), '22023 | sham:notification_kind_unknown', 'AC6 an unknown kind is still refused');
select t.eq(pg_temp.err($$select set_notification('daily_homework', null)$$), '22023 | sham:choose_on_off', 'AC6 on or off must be given');
reset role;
select t.eq(pg_temp.almaty('2026-03-10 18:00'), 'Max 0/4, Mo 4/0, Tess 0/11, Xena 0/1', 'AC6 off before 18:00: no push for S1 that day');
select t.ok(pg_temp.day_of('S1') is null, 'AC6 and nothing recorded for S1');
select pg_temp.login('S1');
select t.lives($$select set_notification('daily_homework', true)$$, 'AC6 S1 turns it back on at 18:05');
reset role;
select t.eq(pg_temp.almaty('2026-03-10 18:10'), 'Sam 3/0', 'AC6 a run still inside the window then sends S1 theirs');
-- The other switches don't affect it.
select pg_temp.login('M2');
select set_notification(k, false) from unnest(array['meeting_started', 'new_homework', 'homework_due', 'homework_reviewed',
  'photo_deletion', 'homework_submitted', 'chat_message', 'general_chat', 'new_material', 'meeting_notes']) k;
reset role;
select t.eq(pg_temp.almaty('2026-03-11 18:00'), 'Max 0/4, Mo 4/0, Sam 3/0, Tess 0/11, Xena 0/1', 'AC6 every other switch off: M2 still gets the daily reminder');
select pg_temp.login('P');
select t.eq(pg_temp.err($$select set_notification('daily_homework', false)$$), '42501 | sham:notifications_not_accepted', 'AC6 a Pending account can''t set the switch');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- AC 8: the counts are taken when the job runs. AC 2 / AC 3 details.
select pg_temp.forget();
set session_replication_role = replica;
-- At 17:59 S1 sends A4 and the mentor M checks S1's A1.
insert into homework (id, student_id, course_id, title, status, assignment_id, workspace_id) values
  (t.x('S1A4'), t.id('S1'), t.id('A'), 'S1 A4', 'submitted', t.assignment(t.id('A'), 4), pg_temp.w1());
update homework set status = 'checked', checked_by = t.id('M') where id = t.x('S1A1');
set session_replication_role = origin;
select t.eq(pg_temp.almaty('2026-03-10 18:00'), 'Max 0/4, Mo 4/0, Sam 2/0, Tess 0/11, Xena 0/1',
  'AC8 sent at 17:59: one fewer to send for S1; one new to check and one checked: the owner''s and the teacher''s counts stay');
set session_replication_role = replica;
update homework set status = 'checked', checked_by = t.id('M') where id in (t.x('S1A3'), t.x('S1A4'), t.id('HW_A1'));
set session_replication_role = origin;
select t.eq(pg_temp.almaty('2026-03-11 18:00'), 'Max 0/1, Mo 4/0, Sam 2/0, Tess 0/8, Xena 0/1',
  'AC8 three more checked: the owner''s and the teacher''s counts drop by three (M2''s homework is the one left in A; M2 never counts their own)');
-- A listener removed from a course: its assignments stop counting. A removed mentor listener of a hidden course
-- stops seeing its homework.
set session_replication_role = replica;
delete from course_members where course_id = t.id('B') and user_id in (t.id('S1'), t.x('K'));
set session_replication_role = origin;
select t.eq(pg_temp.almaty('2026-03-12 18:00'), 'Max 0/1, Mo 4/0, Sam 1/0, Tess 0/8, Xena 0/1', 'AC2 S1 removed from B: B''s assignment no longer counts');
select t.eq(pg_temp.run(pg_temp.at('Pacific/Kiritimati', '2026-03-12 18:00')), '',
  'AC2/AC3 K removed from the hidden course B: nothing to send and (ARU-224: she owns and checks no course) nothing to check, so no push');
-- The hidden course's own homework: counted for its owner and the teacher only.
select t.eq(pg_temp.run(pg_temp.at('America/New_York', '2026-03-12 18:00')), 'Nina 0/7', 'AC3 the hidden course''s owner still counts its 5 (and the 2 of the completed course she owns)');
-- The teacher never has a "to send" line and a student never has a "to check" line, whatever the data says.
set session_replication_role = replica;
insert into course_members (course_id, user_id, added_by, workspace_id) values (t.id('A'), t.id('T'), t.id('M'), pg_temp.w1());
set session_replication_role = origin;
select t.eq(pg_temp.almaty('2026-03-13 18:00'), 'Max 0/1, Mo 4/0, Sam 1/0, Tess 0/8, Xena 0/1',
  'AC2 the teacher has no "to send" count even with a listener row; AC3 students have no "to check" count');
set session_replication_role = replica;
delete from course_members where user_id = t.id('T');
set session_replication_role = origin;
-- Another workspace's homework is never counted, in either direction.
select t.eq((select count(*) from homework where status = 'submitted' and workspace_id = t.x('W2')), 1::bigint, 'workspace: W2 has one homework to check');
select t.eq((select count(*) from homework where status = 'submitted' and workspace_id = pg_temp.w1()), 8::bigint, 'workspace: the first workspace has 8');
-- Everything sent and checked: no push at all (AC 5).
set session_replication_role = replica;
update homework set status = 'checked', checked_by = t.id('T') where workspace_id = pg_temp.w1();
delete from course_members where user_id in (t.id('S1'), t.id('M2')) ;
set session_replication_role = origin;
select t.eq(pg_temp.almaty('2026-03-14 18:00'), 'Xena 0/1', 'AC5 nothing left to send or check in the first workspace: only W2''s teacher gets a push');
select t.eq((select count(*) from daily_homework_reminders where local_day = date '2026-03-14'), 1::bigint, 'AC5 and only she is recorded for that day');

-- AC 9: a workspace's accounts stop getting it when they are deactivated; a deleted account's row goes with it.
set session_replication_role = replica;
update profiles set access_status = 'deactivated', workspace_id = null where id = t.x('XT');
set session_replication_role = origin;
select t.eq(pg_temp.almaty('2026-03-15 18:00'), '', 'AC9 a deactivated account (its workspace was deleted) gets nothing');
select t.eq((select count(*) from daily_homework_reminders where user_id = t.x('XS')), 0::bigint, 'data: XS has no row yet');
select pg_temp.run(pg_temp.at('Pacific/Pago_Pago', '2026-03-15 18:00'));
select t.eq((select count(*) from daily_homework_reminders where user_id = t.x('XS')), 1::bigint, 'data: XS has a sent-day row');
delete from profiles where id = t.x('XS');
select t.eq((select count(*) from profiles where id = t.x('XS')), 0::bigint, 'data: the account XS is deleted');
select t.eq((select count(*) from daily_homework_reminders where user_id = t.x('XS')), 0::bigint,
  'data: the sent-day row is deleted with its account (ARU-75)');
select t.ok((select count(*) from daily_homework_reminders) > 0, 'data: the other accounts'' rows are still there');
select pg_temp.login('T');
select t.eq((select count(*) from daily_homework_reminders), 0::bigint, 'access: the teacher reads none of them');
select pg_temp.login('S1');
select t.eq((select count(*) from daily_homework_reminders), 0::bigint, 'access: a student reads none of them, not even their own');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- AC 7: saving the time zone from the app.
select pg_temp.login('S2');
select t.eq(t.affected(format('update profiles set time_zone = %L where id = %L', 'Asia/Tokyo', t.id('S2'))), 1::bigint, 'AC7 a user saves their own time zone');
select t.eq((select time_zone from profiles where id = t.id('S2')), 'Asia/Tokyo', 'AC7 it is stored as sent');
select t.eq(pg_temp.err(format('update profiles set time_zone = %L where id = %L', 'Mars/Base', t.id('S2'))), '22023 | sham:time_zone_unknown',
  'AC7 a name that isn''t a known time zone is refused');
select t.eq(pg_temp.err(format('update profiles set time_zone = %L where id = %L', 'GMT+1', t.id('S2'))), '22023 | sham:time_zone_unknown',
  'AC7 "GMT+1" (not an IANA name) is refused');
select t.eq(pg_temp.err(format('update profiles set time_zone = %L where id = %L', '', t.id('S2'))), '22023 | sham:time_zone_unknown',
  'AC7 an empty name is refused');
select t.eq(pg_temp.err(format('update profiles set time_zone = %L where id = %L', repeat('x', 65), t.id('S2'))), '22023 | sham:time_zone_unknown',
  'AC7 a very long name is refused');
select t.eq((select time_zone from profiles where id = t.id('S2')), 'Asia/Tokyo', 'AC7 a refused save changes nothing');
select t.eq(t.affected(format('update profiles set time_zone = %L where id = %L', 'Europe/London', t.id('S3'))), 0::bigint,
  'access: a user can''t set another user''s time zone (nothing changes)');
select t.eq(t.affected(format('update profiles set time_zone = null where id = %L', t.id('S2'))), 1::bigint, 'AC7 a user may clear it');
select t.eq(t.affected(format('update profiles set time_zone = %L, full_name = %L where id = %L', 'Europe/Moscow', 'Student Sue', t.id('S2'))), 1::bigint,
  'AC7 saved together with another own column');
select t.eq(pg_temp.err(format('update profiles set role = %L where id = %L', 'mentor', t.id('S2'))), '42501', 'access: the other columns stay locked');
reset role;
select t.eq((select time_zone from profiles where id = t.id('S3')), null::text, 'access: S3''s time zone is untouched');
select pg_temp.login('P');
select t.ok(pg_temp.err(format('update profiles set time_zone = %L where id = %L', 'Asia/Tokyo', t.x('P'))) <> 'no error'
  or (select time_zone is null from profiles where id = t.x('P')), 'access: a Pending account can''t save a time zone (as today for its other columns)');
reset role;
select t.login(null);
select t.eq(pg_temp.err(format('update profiles set time_zone = %L where id = %L', 'Asia/Tokyo', t.id('S2'))), '42501', 'access: a signed-out visitor can''t save a time zone');
reset role;
-- A sign-up (no time zone yet) and a service-role write are not stopped by the check.
select t.lives($$insert into auth.users (id, email, raw_user_meta_data) values (t.x('NEW'), 'new199@x.test', '{"full_name":"New Ned"}')$$,
  'AC7 a new account is created with no time zone');
select t.ok((select time_zone is null from profiles where id = t.x('NEW')), 'AC7 its time zone is null (Asia/Almaty until the app saves one)');

-- Who can read homework and assignments is unchanged: a student still reads only their own homework.
select pg_temp.login('S3');
select t.eq((select count(*) from homework), 0::bigint, 'regression: a student with no homework still reads none');
reset role;
