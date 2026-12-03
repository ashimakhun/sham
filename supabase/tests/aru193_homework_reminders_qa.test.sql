-- ARU-193 (QA): gaps left by aru193_homework_reminders.test.sql. Rules under test: 0083_homework_reminders.sql.
--   * AC 10: the server rule is canSeeAttendance()'s, checked for can_see_homework_sent(), the list, the status, the
--     reminder rows and the send function, per role: teacher, owner, mentor outside the course, listener mentor,
--     student listener, non-member, pending, another workspace, hidden course. The rule follows membership as it
--     changes (a mentor who becomes a listener loses access; one who is removed gets it back).
--   * AC 6: the 24-hour limit at its edge (23 h 59 min refused), per homework, and two calls at the same moment in
--     two real sessions (dblink): one row, one queued push call, the other gets "too soon".
--   * AC 2 / 3 / 4 / 8 / 9: listeners who sent, didn't send, were removed, were deactivated or deleted their account;
--     nobody missing; a course with no listeners. The list's numbers always equal the tile's.
--   * The app's roles can't write homework_reminders in any way.
-- Fixture (t.seed): teacher T; mentors M (owns A), N (owns B), M2; students S1, S2, S3. Here: course A has listeners
-- S1, S2, S3, the mentor M2 and the Pending account P. Course B (owner N) is hidden, with listeners S1 and S2.
-- Course C (owner M) has no listeners. K is a mentor in no course; Z a deactivated listener of A (added below);
-- W2 has its own teacher XT. Homework for A's assignment 1: S1 only.
select t.seed();
create extension if not exists dblink;
create function t.q(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru193qa-' || name)::uuid) $$;
grant execute on function t.q(text) to anon, authenticated, service_role;
grant usage on schema t to service_role;
grant execute on all functions in schema t to service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  (t.q('P'), 'p193qa@x.test', '{"full_name":"Pending Pat"}'),
  (t.q('K'), 'k193qa@x.test', '{"full_name":"Mentor Kim"}'),
  (t.q('Z'), 'z193qa@x.test', '{"full_name":"Deactivated Zed"}'),
  (t.q('G'), 'g193qa@x.test', '{"full_name":"Going Gus"}'),
  (t.q('XT'), 'xt193qa@x.test', '{"full_name":"Xena Teacher"}');
insert into workspaces (id, name, created_at) values (t.q('W2'), 'Other school', now());
set session_replication_role = replica;
update profiles set access_status = 'approved' where id in (t.q('K'), t.q('Z'), t.q('G'));
update profiles set role = 'mentor' where id = t.q('K');
update profiles set workspace_id = t.q('W2'), access_status = 'approved', role = 'teacher' where id = t.q('XT');
insert into courses (id, title, created_by, created_at) values (t.q('C'), 'Chemistry', t.id('M'), now());
set session_replication_role = origin;
insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')),
  (t.id('A'), t.id('S2'), t.id('M')),
  (t.id('A'), t.id('S3'), t.id('M')),
  (t.id('A'), t.id('M2'), t.id('M')),
  (t.id('A'), t.q('P'), t.id('M')),
  (t.id('B'), t.id('S1'), t.id('N')),
  (t.id('B'), t.id('S2'), t.id('N'));
update courses set hidden = true where id = t.id('B');
select t.make_assignments(t.id('A'));
select t.make_assignments(t.id('B'));
select t.make_assignments(t.q('C'));
set session_replication_role = replica;
insert into homework (student_id, course_id, title, status, assignment_id) values
  (t.id('S1'), t.id('A'), 'S1 on 1', 'submitted', t.assignment(t.id('A'), 1));
set session_replication_role = origin;
insert into vault.decrypted_secrets (name, decrypted_secret) values
  ('homework_reminder_notify_url', 'https://x.supabase.co/functions/v1/homework-reminder-notifications'),
  ('homework_reminder_notify_secret', 's3cret');

create function pg_temp.login(who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.q(who), 'role', 'authenticated')::text, false);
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
create function pg_temp.a(course text, n int) returns uuid language sql as $$ select t.assignment(t.q(course), n) $$;
-- "name:+" (sent) / "name:-" (didn't) in the function's order; '' when the caller gets no rows.
create function pg_temp.list(course text, n int) returns text language sql as $$
  select coalesce(string_agg(split_part(l.full_name, ' ', 2) || case when l.sent then ':+' else ':-' end, ' ' order by l.ord), '')
  from homework_sent_list(pg_temp.a(course, n)) with ordinality as l (user_id, full_name, sent, ord) $$;
-- Everything one caller gets for one homework: can see | list rows | status rows | reminder rows | what sending says.
-- The send is rolled back (a savepoint), so every caller meets the same data.
create function pg_temp.access(course text, n int) returns text language plpgsql as $$
declare can boolean; l bigint; s bigint; r bigint; send text;
begin
  select can_see_homework_sent(t.q(course)) into can;
  select count(*) into l from homework_sent_list(pg_temp.a(course, n));
  select count(*) into s from homework_reminder_status(pg_temp.a(course, n));
  select count(*) into r from homework_reminders where assignment_id = pg_temp.a(course, n);
  begin
    perform remind_missing_homework(pg_temp.a(course, n));
    raise exception 'sent' using errcode = 'QA001';
  exception when others then
    declare code text; hint text;
    begin
      get stacked diagnostics code = returned_sqlstate, hint = pg_exception_hint;
      send := case when code = 'QA001' then 'sent' else concat_ws(' ', code, nullif(hint, '')) end;
    end;
  end;
  return concat_ws(' | ', can::text, l, s, r, send);
end $$;
create function pg_temp.reminders() returns bigint language sql security definer as $$ select count(*) from public.homework_reminders $$;
create function pg_temp.calls() returns bigint language sql security definer as $$ select count(*) from net.requests $$;
-- The tile's "sent of listeners" for one homework, as the caller.
create function pg_temp.tile(course text, n int) returns text language sql as $$
  select c.sent || ' of ' || c.listeners from assignment_sent_counts(array[t.q(course)]) c where c.assignment_id = pg_temp.a(course, n) $$;
create function pg_temp.counts(course text, n int) returns text language sql as $$
  select count(*) filter (where l.sent) || ' of ' || count(*) from homework_sent_list(pg_temp.a(course, n)) l $$;
-- Who the Edge Function would push for the latest reminder of a homework (as the service role).
create function pg_temp.recipients(course text, n int) returns text language plpgsql as $$
declare
  result text;
  rid uuid := (select id from public.homework_reminders where assignment_id = pg_temp.a(course, n) order by sent_at desc limit 1);
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  set role service_role;
  select coalesce(string_agg(split_part(p.full_name, ' ', 2), ',' order by p.full_name), '')
    into result from homework_reminder_recipients(rid) r join profiles p on p.id = r.user_id;
  reset role;
  return result;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- A reminder already exists for A's assignment 2 and B's assignment 2 (as the admin), so "reminder rows" below shows
-- who can read them.
insert into homework_reminders (assignment_id, course_id, sent_by, sent_at) values
  (pg_temp.a('A', 2), t.id('A'), t.id('M'), now() - interval '2 days'),
  (pg_temp.a('B', 2), t.id('B'), t.id('N'), now() - interval '2 days');
select t.eq(pg_temp.calls(), 2::bigint, 'setup: the two seeded reminders queued their calls');

-- AC 10: the whole matrix. can see | list rows | status rows | reminder rows | send.
-- Course A (not hidden): 5 listeners.
select pg_temp.login('T');
select t.eq(pg_temp.access('A', 2), 'true | 5 | 1 | 1 | sent', 'AC10 A: the teacher sees everything and can send');
select t.eq(pg_temp.access('B', 2), 'true | 2 | 1 | 1 | sent', 'AC10 hidden B: the teacher sees everything and can send');
reset role;
select pg_temp.login('M');
select t.eq(pg_temp.access('A', 2), 'true | 5 | 1 | 1 | sent', 'AC10 A: the course owner sees everything and can send');
select t.eq(pg_temp.access('B', 2), 'false | 0 | 0 | 0 | P0002 sham:homework_reminder_not_found',
  'AC10 hidden B: a mentor outside it gets nothing; sending says not found');
reset role;
select pg_temp.login('N');
-- ARU-224: a mentor who is neither the owner nor a checker of the course gets nothing (before: any non-listener mentor could).
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2',
  'ARU-224 A: a mentor who isn''t a listener (owner of another course) gets nothing and is refused');
select t.eq(pg_temp.access('B', 2), 'true | 2 | 1 | 1 | sent', 'AC10 hidden B: its owner can');
reset role;
select pg_temp.login('K');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2',
  'ARU-224 A: a mentor in no course gets nothing and is refused');
select t.eq(pg_temp.access('B', 2), 'false | 0 | 0 | 0 | P0002 sham:homework_reminder_not_found', 'AC10 hidden B: that mentor gets nothing');
reset role;
select pg_temp.login('M2');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2',
  'AC10 A: a mentor who is only a listener gets nothing and is refused (tighter than the attendance policy)');
reset role;
select pg_temp.login('S1');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC10 A: a student listener gets nothing and is refused');
select t.eq(pg_temp.access('B', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC10 hidden B: its student listener gets nothing and is refused');
select t.eq(pg_temp.tile('A', 2), '0 of 5', 'AC10 a listener still gets the count, and only the count');
reset role;
select pg_temp.login('S2');
select t.eq(pg_temp.access('C', 1), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC10 C: a student who isn''t in the course gets nothing and is refused');
reset role;
select pg_temp.login('P');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC10 A: a pending listener gets nothing and is refused');
reset role;
select pg_temp.login('XT');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | P0002 sham:homework_reminder_not_found', 'AC10 A: another workspace''s teacher gets nothing; not found');
select t.eq(pg_temp.access('B', 2), 'false | 0 | 0 | 0 | P0002 sham:homework_reminder_not_found', 'AC10 hidden B: the same');
reset role;
select t.login(null);
select t.eq(pg_temp.err(format('select can_see_homework_sent(%L)', t.id('A'))), '42501', 'AC10 signed out: can_see_homework_sent refused');
select t.eq(pg_temp.err(format('select * from homework_reminder_status(%L)', pg_temp.a('A', 2))), '42501', 'AC10 signed out: status refused');
select t.eq(pg_temp.err('select * from homework_reminders'), '42501', 'AC10 signed out: the table refused');
reset role;
select t.eq(pg_temp.reminders(), 2::bigint, 'AC10 the matrix recorded nothing (every send was rolled back or refused)');

-- AC 10: a pending or deactivated account that owns a course, and a Pending mentor outside it: not approved, so nothing.
set session_replication_role = replica;
update profiles set access_status = 'pending' where id = t.q('K');
set session_replication_role = origin;
select pg_temp.login('K');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC10 a pending mentor outside the course gets nothing');
reset role;
set session_replication_role = replica;
update profiles set access_status = 'approved' where id = t.q('K');
set session_replication_role = origin;

-- AC 10 / ARU-224: the rule follows the checkers. K becomes a listener of A: no access. Picked as a checker: access
-- (6 listeners with K). Unpicked, then removed from the listeners: no access (before ARU-224 a non-listener mentor
-- got it back).
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.q('K'), t.id('M'));
select pg_temp.login('K');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC10 a mentor who becomes a listener loses the list and the reminder');
reset role;
select pg_temp.login('M');
select set_homework_checker(t.id('A'), t.q('K'), true);
reset role;
select pg_temp.login('K');
select t.eq(pg_temp.access('A', 2), 'true | 6 | 1 | 1 | sent', 'ARU-224 a listener mentor picked as a checker gets the list and the reminder');
reset role;
select pg_temp.login('M');
select set_homework_checker(t.id('A'), t.q('K'), false);
reset role;
select pg_temp.login('K');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'ARU-224 and loses them when unpicked');
reset role;
delete from course_members where course_id = t.id('A') and user_id = t.q('K');
select pg_temp.login('K');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'ARU-224 and has no access when removed from the listeners');
reset role;

-- AC 2 / AC 3: sorted by name; numbers equal the tile's.
select pg_temp.login('M');
select t.eq(pg_temp.list('A', 1), 'Mo:- Pat:- Sam:+ Sid:- Sue:-', 'AC2 current listeners by name, with sent / not sent');
select t.eq(pg_temp.counts('A', 1), pg_temp.tile('A', 1), 'AC3 list = tile (1 of 5)');
-- AC 4: a course with no listeners: empty list, a status row (so the screen can tell "allowed, nobody" from "not
-- allowed"), and nothing to send.
select t.eq(pg_temp.list('C', 1), '', 'AC4 no listeners: the list is empty');
select t.eq((select count(*) from homework_reminder_status(pg_temp.a('C', 1))), 1::bigint, 'AC4 no listeners: the owner still gets a status row');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', pg_temp.a('C', 1))), '55000 | sham:homework_reminder_nobody', 'AC4 no listeners: nothing to remind');
reset role;
select t.eq(pg_temp.reminders(), 2::bigint, 'AC4 "nobody" records nothing');

-- AC 6: two calls at the same moment, in two real sessions. M's call runs first and isn't committed yet; the
-- teacher's call waits for it, then is refused. One row, one queued push call.
create function t.conn(name text, who text) returns void language plpgsql as $$
begin
  perform dblink_connect(name, format('dbname=%s host=%s user=postgres', current_database(),
    split_part(current_setting('unix_socket_directories'), ',', 1)));
  perform dblink_exec(name, format('set request.jwt.claims = %L', json_build_object('sub', t.q(who), 'role', 'authenticated')::text));
  perform dblink_exec(name, 'set role authenticated');
end $$;
create function t.pid(name text) returns int language sql as $$ select p from dblink(name, 'select pg_backend_pid()') as x(p int) $$;
create function t.wait_lock(pid int) returns boolean language plpgsql as $$
begin
  for i in 1..100 loop
    if exists (select 1 from pg_stat_activity a where a.pid = wait_lock.pid and a.wait_event_type = 'Lock') then return true; end if;
    perform pg_sleep(0.05);
  end loop;
  return false;
end $$;
-- The async query's value, or its error message; also drains the connection.
create function t.result(name text) returns text language plpgsql as $$
declare v text; msg text;
begin
  select x.v into v from dblink_get_result(name, false) as x(v text);
  msg := dblink_error_message(name);
  perform * from dblink_get_result(name, false) as x(v text);
  return case when msg is null or msg = 'OK' then v else msg end;
end $$;

select pg_temp.calls() as calls_before \gset
select t.conn('first', 'M');
select t.conn('second', 'T');
select t.pid('second') as second_pid \gset
select dblink_exec('first', 'begin');
select t.eq((select v from dblink('first', format('select remind_missing_homework(%L)::text', pg_temp.a('A', 1))) as x(v text)), '4',
  'race 1: the owner''s reminder runs (4 missing), not committed yet');
select t.ok(dblink_send_query('second', format('select remind_missing_homework(%L)::text', pg_temp.a('A', 1))) = 1, 'race 1: the teacher''s reminder sent at the same moment');
select t.ok(t.wait_lock(:second_pid), 'race 1: it waits for the first one (the lock)');
select dblink_exec('first', 'commit');
select t.ok(t.result('second') like '%already sent for this homework in the last 24 hours%', 'race 1: the second caller is refused with "too soon"');
select t.eq((select count(*) from homework_reminders where assignment_id = pg_temp.a('A', 1)), 1::bigint, 'race 1: one reminder recorded');
select t.eq(pg_temp.calls() - :calls_before, 1::bigint, 'race 1: one push call queued');
select t.eq((select sent_by from homework_reminders where assignment_id = pg_temp.a('A', 1)), t.id('M'), 'race 1: it is the first caller''s');

-- The same when the first call is rolled back (for example its connection drops): the second one then goes through.
select dblink_exec('first', 'begin');
select t.eq((select v from dblink('first', format('select remind_missing_homework(%L)::text', pg_temp.a('A', 3))) as x(v text)), '5', 'race 2: the first reminder runs, not committed');
select t.ok(dblink_send_query('second', format('select remind_missing_homework(%L)::text', pg_temp.a('A', 3))) = 1, 'race 2: the second one sent');
select t.ok(t.wait_lock(:second_pid), 'race 2: it waits');
select dblink_exec('first', 'rollback');
select t.eq(t.result('second'), '5', 'race 2: the first was rolled back, so the second one is sent');
select t.eq((select count(*) from homework_reminders where assignment_id = pg_temp.a('A', 3)), 1::bigint, 'race 2: one reminder recorded');

-- Both sent with no head start, 10 rounds on one homework. Between rounds an admin session (its own connection, so
-- the change is committed) makes the last reminder 25 hours old. Exactly one of the two is recorded every time.
select dblink_connect('admin', format('dbname=%s host=%s user=postgres', current_database(),
  split_part(current_setting('unix_socket_directories'), ',', 1)));
do $$
declare ok_count int := 0; a text; b text; n bigint;
begin
  for i in 1..10 loop
    perform dblink_exec('admin', format('update public.homework_reminders set sent_at = sent_at - interval ''25 hours'' where assignment_id = %L', pg_temp.a('A', 4)));
    select count(*) into n from public.homework_reminders where assignment_id = pg_temp.a('A', 4);
    perform dblink_send_query('first', format('select remind_missing_homework(%L)::text', pg_temp.a('A', 4)));
    perform dblink_send_query('second', format('select remind_missing_homework(%L)::text', pg_temp.a('A', 4)));
    a := t.result('first');
    b := t.result('second');
    if (select count(*) from public.homework_reminders where assignment_id = pg_temp.a('A', 4)) = n + 1
       and ((a = '5' and b like '%last 24 hours%') or (b = '5' and a like '%last 24 hours%')) then
      ok_count := ok_count + 1;
    else
      raise notice 'round %: first=% second=%', i, a, b;
    end if;
  end loop;
  perform t.eq(ok_count, 10, 'race 3: 10 rounds of two calls with no head start: exactly one is sent each time');
end $$;
select t.eq((select count(*) from homework_reminders where assignment_id = pg_temp.a('A', 4)), 10::bigint, 'race 3: 10 reminders recorded in 10 rounds');
select dblink_disconnect('admin');
select dblink_disconnect('first');
select dblink_disconnect('second');

-- AC 6: the edge of the 24 hours, and the limit is per homework.
update homework_reminders set sent_at = now() - interval '23 hours 59 minutes' where assignment_id = pg_temp.a('A', 1);
-- ARU-224: as the owner M (before: N, a non-listener mentor, who can no longer send for A).
select pg_temp.login('M');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', pg_temp.a('A', 1))), '55000 | sham:homework_reminder_too_soon', 'AC6 23 h 59 min after: still refused');
select t.ok((select not can_remind and next_at = sent_at + interval '24 hours' from homework_reminder_status(pg_temp.a('A', 1))), 'AC6 and the status agrees (no button)');
select t.eq((select remind_missing_homework(pg_temp.a('A', 5))), 5, 'AC6 another homework of the same course isn''t blocked');
reset role;
update homework_reminders set sent_at = now() - interval '24 hours 1 second' where assignment_id = pg_temp.a('A', 1);
select pg_temp.login('M');
select t.ok((select can_remind from homework_reminder_status(pg_temp.a('A', 1))), 'AC6 24 h 1 s after: the status offers the button');

-- AC 8 / AC 9 and the edge cases: who is counted, listed and pushed. Z is a deactivated listener, G will delete
-- their account, S3 sends before the reminder, S2 is removed after it.
reset role;
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.q('Z'), t.id('M')), (t.id('A'), t.q('G'), t.id('M'));
set session_replication_role = replica;
update profiles set access_status = 'deactivated', workspace_id = null where id = t.q('Z');
insert into homework (student_id, course_id, title, status, assignment_id) values
  (t.id('S3'), t.id('A'), 'S3 on 1, sent after the screen opened', 'submitted', pg_temp.a('A', 1));
set session_replication_role = origin;
select pg_temp.login('M');
select t.eq(pg_temp.list('A', 1), 'Zed:- Gus:- Mo:- Pat:- Sam:+ Sid:+ Sue:-', 'AC2 pending and deactivated listeners are listed, as the tile counts them');
select t.eq(pg_temp.counts('A', 1), pg_temp.tile('A', 1), 'AC3 list = tile with a deactivated and a pending listener (2 of 7)');
select t.eq((select remind_missing_homework(pg_temp.a('A', 1))), 5, 'AC8/AC9 the answer counts everyone missing now (Zed, Gus, Mo, Pat, Sue), not Sid who just sent');
reset role;
select t.eq(pg_temp.recipients('A', 1), 'Gus,Mo,Sue', 'AC7/AC9 push: missing listeners with an Approved account only (no Pending, no deactivated, not Sid)');
-- Removed after the reminder: not listed any more, and not pushed if the push hasn't gone yet.
delete from course_members where course_id = t.id('A') and user_id = t.id('S2');
-- A listener deletes their account (ARU-75): gone from the list; the numbers still equal the tile's.
delete from auth.users where id = t.q('G');
select pg_temp.login('M');
select t.eq(pg_temp.list('A', 1), 'Zed:- Mo:- Pat:- Sam:+ Sid:+', 'edge: a removed listener and a deleted account aren''t listed');
select t.eq(pg_temp.counts('A', 1), pg_temp.tile('A', 1), 'AC3 list = tile after the removal and the deletion (2 of 5)');
select t.ok((select not can_remind from homework_reminder_status(pg_temp.a('A', 1))), 'edge: the reminder stays as sent after a listener is removed');
reset role;
select t.eq(pg_temp.recipients('A', 1), 'Mo', 'edge: neither is pushed');
select t.eq((select count(*) from homework_reminders where assignment_id = pg_temp.a('A', 1)), 2::bigint, 'edge: the reminder rows are untouched');

-- AC 4: everyone sent. Refused, nothing recorded, and the next real reminder isn't blocked.
set session_replication_role = replica;
insert into homework (student_id, course_id, title, status, assignment_id)
  select m.user_id, t.id('B'), 'all on 3', 'submitted', pg_temp.a('B', 3) from course_members m where m.course_id = t.id('B');
set session_replication_role = origin;
select pg_temp.login('N');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', pg_temp.a('B', 3))), '55000 | sham:homework_reminder_nobody', 'AC4 everyone sent: refused');
select t.ok((select can_remind and sent_at is null from homework_reminder_status(pg_temp.a('B', 3))), 'AC4 and nothing recorded');
reset role;
insert into course_members (course_id, user_id, added_by) values (t.id('B'), t.id('S3'), t.id('N'));
select pg_temp.login('N');
select t.eq((select remind_missing_homework(pg_temp.a('B', 3))), 1, 'AC4 a listener who joins later can be reminded straight away');
reset role;

-- The app's roles can't write the table in any way (the 24-hour limit can't be reset or faked).
select pg_temp.reminders() as rows_before \gset
select pg_temp.login('T');
select t.eq(pg_temp.err(format('insert into homework_reminders (assignment_id, course_id, sent_by) values (%L, %L, %L)', pg_temp.a('A', 2), t.id('A'), t.id('T'))), '42501', 'write: the teacher can''t insert');
select t.eq(pg_temp.err(format('insert into homework_reminders (assignment_id, course_id, sent_by, sent_at) values (%L, %L, %L, now() - interval ''3 days'')', pg_temp.a('A', 2), t.id('A'), t.id('T'))), '42501', 'write: nor insert a back-dated row');
select t.eq(pg_temp.err('update homework_reminders set sent_at = now() - interval ''2 days'''), '42501', 'write: the teacher can''t update (no reset of the limit)');
select t.eq(pg_temp.err('update homework_reminders set sent_by = null'), '42501', 'write: nor change the sender');
select t.eq(pg_temp.err('delete from homework_reminders'), '42501', 'write: the teacher can''t delete');
select t.eq(pg_temp.err('truncate homework_reminders'), '42501', 'write: nor truncate');
select t.eq(pg_temp.err('select homework_reminders_notify()'), '42501', 'write: the trigger function can''t be called');
select t.eq(pg_temp.err(format('select * from homework_reminder_recipients(%L)', gen_random_uuid())), '42501', 'write: the recipients function is not for the app');
reset role;
select pg_temp.login('S1');
select t.eq(pg_temp.err(format('insert into homework_reminders (assignment_id, course_id, sent_by) values (%L, %L, %L)', pg_temp.a('A', 2), t.id('A'), t.id('S1'))), '42501', 'write: a listener can''t insert');
select t.eq(pg_temp.err('delete from homework_reminders'), '42501', 'write: a listener can''t delete');
reset role;
select t.login(null);
select t.eq(pg_temp.err(format('insert into homework_reminders (assignment_id, course_id) values (%L, %L)', pg_temp.a('A', 2), t.id('A'))), '42501', 'write: signed out can''t insert');
reset role;
select t.eq(pg_temp.reminders(), :rows_before::bigint, 'write: no row was added, changed or removed');
select t.eq((select string_agg(distinct privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
  where table_name = 'homework_reminders' and grantee in ('anon', 'authenticated')), 'SELECT', 'write: the only grant to the app''s roles is SELECT');
select t.eq((select string_agg(cmd, ',' order by cmd) from pg_policies where tablename = 'homework_reminders'), 'SELECT,SELECT', 'write: the only policies are for select');

-- No change to who can read homework rows (Roles and access): the migration adds no policy on homework, and a
-- student who isn't the sender still reads none of them.
select t.ok(not exists (select 1 from pg_policies where tablename = 'homework' and (policyname ilike '%reminder%' or qual ilike '%can_see_homework_sent%')),
  'homework rows: no homework policy mentions the new rule');
select pg_temp.login('S2');
select t.eq((select count(*) from homework where assignment_id = pg_temp.a('A', 1)), 0::bigint, 'homework rows: a student who didn''t send reads none of the others''');
reset role;
