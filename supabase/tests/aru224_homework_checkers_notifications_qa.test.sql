-- ARU-224 QA: independent probes of migration 0090 that the story's own test doesn't make. Raw data the app can't
-- create (a checker row of another workspace's mentor, a checker who was deactivated) must never receive or see
-- anything, and the owner of a course WITH checkers keeps the sent list but has no push and no daily count (AC 1, 3, 5).
-- Fixture (t.seed): teacher T, mentors M (owns A), N, M2, students S1, S2. Here: C1 is A's checker; XM is a mentor of
-- workspace W2 with a raw checker row for A; Z is a checker of A who is then deactivated.
select t.seed();
create function t.x(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru224qa-' || name)::uuid) $$;
grant usage on schema t to service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;
insert into auth.users (id, email, raw_user_meta_data) values
  (t.x('C1'), 'c1-224qa@x.test', '{"full_name":"Checker Cal"}'),
  (t.x('Z'), 'z-224qa@x.test', '{"full_name":"Checker Zed"}'),
  (t.x('XM'), 'xm-224qa@x.test', '{"full_name":"Mentor Xavi"}');
insert into workspaces (id, name, created_at) values (t.x('W2'), 'Other school', now());
create function pg_temp.w1() returns uuid language sql as $$ select workspace_id from public.profiles where id = t.id('T') $$;
set session_replication_role = replica;
update profiles set access_status = 'approved', role = 'mentor' where id in (t.x('C1'), t.x('Z'));
update profiles set workspace_id = t.x('W2'), access_status = 'approved', role = 'mentor' where id = t.x('XM');
insert into course_members (course_id, user_id, added_by, workspace_id) values
  (t.id('A'), t.x('C1'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.x('Z'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.id('S1'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.id('S2'), t.id('M'), pg_temp.w1())
  on conflict do nothing;
insert into course_homework_checkers (course_id, user_id, added_by, workspace_id) values
  (t.id('A'), t.x('C1'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.x('Z'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.x('XM'), t.id('M'), pg_temp.w1());
set session_replication_role = origin;
select t.make_assignments(t.id('A'));
set session_replication_role = replica;
delete from homework;
insert into homework (id, student_id, course_id, title, status, checked_by, assignment_id, workspace_id) values
  (t.x('H1'), t.id('S1'), t.id('A'), 'S1 A1', 'submitted', null, t.assignment(t.id('A'), 1), pg_temp.w1());
insert into push_devices (user_id, device_id, token, platform, workspace_id)
  select p.id, 'dev-' || p.id, 'ExponentPushToken[' || p.id || ']', 'ios', p.workspace_id from profiles p
  where p.workspace_id is not null on conflict do nothing;
set session_replication_role = origin;

create function pg_temp.login(who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.x(who), 'role', 'authenticated')::text, false);
  set role authenticated;
end $$;
create function pg_temp.service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  set role service_role;
end $$;
create function pg_temp.rcp() returns text language plpgsql as $$
declare result text;
begin
  perform pg_temp.service();
  select coalesce(string_agg(split_part(p.full_name, ' ', 2), ',' order by split_part(p.full_name, ' ', 2)), '')
    into result from homework_submitted_recipient(t.x('H1')) r join profiles p on p.id = r.user_id;
  reset role;
  return result;
end $$;
create function pg_temp.daily(day text) returns text language plpgsql as $$
declare result text;
begin
  perform pg_temp.service();
  select coalesce(string_agg(split_part(p.full_name, ' ', 2) || ' ' || c.to_check, ', ' order by split_part(p.full_name, ' ', 2)), '') into result
    from claim_daily_homework_reminders((day || ' 18:00')::timestamp at time zone 'Asia/Almaty') c
    join profiles p on p.id = c.user_id where c.to_check > 0;
  reset role;
  return result;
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

-- AC 1: another workspace's mentor with a (raw) checker row is never a recipient; the owner isn't either.
select t.eq(pg_temp.rcp(), 'Cal,Zed', 'AC1 push: the two checkers of the workspace; not W2''s mentor (raw checker row), not the owner');
-- AC 3 / AC 4: the daily count. The owner of a course with checkers has no count for it; W2's mentor has none.
select t.eq(pg_temp.daily('2026-03-10'), 'Cal 1, Tess 1, Zed 1',
  'AC3 AC4 daily: each checker and the teacher count the homework; the owner (course has checkers) and W2''s mentor get nothing');
-- AC 5: W2's mentor with a raw checker row neither reads the list nor reminds.
select pg_temp.login('XM');
select t.ok(not can_see_homework_sent(t.id('A')), 'AC5 W2''s mentor (raw checker row): the rule says no');
select t.eq((select count(*) from homework_sent_list(t.assignment(t.id('A'), 1))), 0::bigint, 'AC5 and gets no list rows');
select t.eq((select count(*) from homework_reminder_status(t.assignment(t.id('A'), 1))), 0::bigint, 'AC5 and no reminder status');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', t.assignment(t.id('A'), 1))), 'P0002 | sham:homework_reminder_not_found',
  'AC5 and Remind is refused (not found: another workspace)');
reset role;
-- AC 5: the owner of a course with checkers still reads the list and reminds, and gets no push from their own Remind.
select pg_temp.login('M');
select t.ok(can_see_homework_sent(t.id('A')), 'AC5 the owner of a course with checkers still sees the sent list');
reset role;

-- A deactivated checker (the row survives as raw data): no push, no count, no list, no Remind.
set session_replication_role = replica;
update profiles set access_status = 'deactivated', workspace_id = null where id = t.x('Z');
set session_replication_role = origin;
select t.eq(pg_temp.rcp(), 'Cal', 'AC1 push: a deactivated checker is not a recipient');
select t.eq(pg_temp.daily('2026-03-11'), 'Cal 1, Tess 1', 'AC3 daily: a deactivated checker gets no count');
select pg_temp.login('Z');
select t.ok(not can_see_homework_sent(t.id('A')), 'AC5 a deactivated checker: the rule says no');
select t.eq((select count(*) from homework_sent_list(t.assignment(t.id('A'), 1))), 0::bigint, 'AC5 and gets no list rows');
select t.ok(pg_temp.err(format('select remind_missing_homework(%L)', t.assignment(t.id('A'), 1))) <> 'no error', 'AC5 and Remind is refused');
reset role;
select t.eq((select count(*) from homework_reminders), 0::bigint, 'AC5 no refused call recorded a reminder');

-- AC 5: Remind as the checker C1. Missing for A1: C1, S2 (Z is deactivated but still a listener row). The sender is not
-- counted and not pushed; a second Remind within 24 hours is refused, also for the owner.
select pg_temp.login('C1');
select t.eq((select remind_missing_homework(t.assignment(t.id('A'), 1))),
  (select count(*)::int from course_members m where m.course_id = t.id('A') and m.user_id not in (t.x('C1'), t.id('S1'))),
  'AC5 a checker reminds: every missing listener but the sender is counted');
reset role;
select pg_temp.service();
select t.ok((select bool_and(r.user_id <> t.x('C1')) and bool_or(r.user_id = t.id('S2')) and bool_and(r.user_id <> t.x('Z'))
  from homework_reminder_recipients((select id from homework_reminders limit 1)) r),
  'AC5 the push: the missing student, never the sender, never the deactivated account');
reset role;
select pg_temp.login('M');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', t.assignment(t.id('A'), 1))), '55000 | sham:homework_reminder_too_soon',
  'AC5 once per homework in 24 hours still holds (the owner, after the checker)');
reset role;
select t.eq((select count(*) from homework_reminders), 1::bigint, 'AC5 exactly one reminder recorded');
