-- ARU-224: homework checkers, part 2. Rules under test: supabase/migrations/0090_homework_checkers_notifications.sql:
-- the "Homework submitted" push, the mentors' daily "to check" count and a meeting's Homework sent list (with Remind)
-- follow the course's checkers.
--
-- Fixture (t.seed): teacher T (Tess); mentors M (Max, owns A), N (Nina, owns B), M2 (Mo); students S1 (Sam), S2 (Sue),
-- S3 (Sid). Here:
--   * course A (owner M): listeners the mentors C1 (Cal), C2 (Cy), C3 (Cat), M2 and the student S1; checkers C1, C2;
--   * course D (owner M), no checkers: listeners S1, S2;
--   * course E (owner T, the teacher), no checkers: listener S1;
--   * course B (owner N): no listeners; mentor X (Xan) is in no course;
--   * workspace W2: teacher XT (Xena), mentor XM (Xavi).
-- Homework not checked: A 3 (the seed's HW_A1 of S1, S1's A1, C1's A1), B 1 (the seed's HW_B1), D 1 (S1's D1; S2's D1
-- is checked), E 1 (S1's E1) = 6.
select t.seed();
create function t.x(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru224-' || name)::uuid) $$;
grant usage on schema t to service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  (t.x('C1'), 'c1-224@x.test', '{"full_name":"Checker Cal"}'),
  (t.x('C2'), 'c2-224@x.test', '{"full_name":"Checker Cy"}'),
  (t.x('C3'), 'c3-224@x.test', '{"full_name":"Checker Cat"}'),
  (t.x('X'), 'x-224@x.test', '{"full_name":"Mentor Xan"}'),
  (t.x('XT'), 'xt-224@x.test', '{"full_name":"Teacher Xena"}'),
  (t.x('XM'), 'xm-224@x.test', '{"full_name":"Mentor Xavi"}');
insert into workspaces (id, name, created_at) values (t.x('W2'), 'Other school', now());
create function pg_temp.w1() returns uuid language sql as $$ select workspace_id from public.profiles where id = t.id('T') $$;

set session_replication_role = replica;
update profiles set access_status = 'approved', role = 'mentor' where id in (t.x('C1'), t.x('C2'), t.x('C3'), t.x('X'));
update profiles set workspace_id = t.x('W2'), access_status = 'approved', role = 'teacher' where id = t.x('XT');
update profiles set workspace_id = t.x('W2'), access_status = 'approved', role = 'mentor' where id = t.x('XM');
insert into courses (id, title, created_by, workspace_id) values
  (t.x('D'), 'Drama', t.id('M'), pg_temp.w1()),
  (t.x('E'), 'English', t.id('T'), pg_temp.w1());
insert into course_members (course_id, user_id, added_by, workspace_id) values
  (t.id('A'), t.x('C1'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.x('C2'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.x('C3'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.id('M2'), t.id('M'), pg_temp.w1()),
  (t.id('A'), t.id('S1'), t.id('M'), pg_temp.w1()),
  (t.x('D'), t.id('S1'), t.id('M'), pg_temp.w1()),
  (t.x('D'), t.id('S2'), t.id('M'), pg_temp.w1()),
  (t.x('E'), t.id('S1'), t.id('T'), pg_temp.w1());
set session_replication_role = origin;
select t.make_assignments(t.id('A'));
select t.make_assignments(t.x('D'));
select t.make_assignments(t.x('E'));
set session_replication_role = replica;
insert into homework (id, student_id, course_id, title, status, checked_by, assignment_id, workspace_id) values
  (t.x('HA_S1'), t.id('S1'), t.id('A'), 'S1 A1', 'submitted', null, t.assignment(t.id('A'), 1), pg_temp.w1()),
  (t.x('HA_C1'), t.x('C1'), t.id('A'), 'C1 A1', 'submitted', null, t.assignment(t.id('A'), 1), pg_temp.w1()),
  (t.x('HD_S1'), t.id('S1'), t.x('D'), 'S1 D1', 'submitted', null, t.assignment(t.x('D'), 1), pg_temp.w1()),
  (t.x('HD_S2'), t.id('S2'), t.x('D'), 'S2 D1', 'checked', t.id('M'), t.assignment(t.x('D'), 1), pg_temp.w1()),
  (t.x('HE_S1'), t.id('S1'), t.x('E'), 'S1 E1', 'submitted', null, t.assignment(t.x('E'), 1), pg_temp.w1());
-- A phone for everyone, so only the counts decide who gets the daily reminder.
insert into push_devices (user_id, device_id, token, platform, workspace_id)
  select p.id, 'dev-' || p.id, 'ExponentPushToken[' || p.id || ']', 'ios', p.workspace_id from profiles p;
set session_replication_role = origin;
insert into vault.decrypted_secrets (name, decrypted_secret) values
  ('homework_reminder_notify_url', 'https://x.supabase.co/functions/v1/homework-reminder-notifications'),
  ('homework_reminder_notify_secret', 's3cret');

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
-- The owner (or the teacher) picks / unpicks a checker through the app's function.
create function pg_temp.pick(who text, course text, member text, checks boolean) returns void language plpgsql as $$
begin
  perform pg_temp.login(who);
  perform public.set_homework_checker(t.x(course), t.x(member), checks);
  reset role;
end $$;
-- Who the Edge Function would push for one homework, as the service role: first names, by name.
create function pg_temp.rcp(hw text) returns text language plpgsql as $$
declare result text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  set role service_role;
  select coalesce(string_agg(split_part(p.full_name, ' ', 2), ',' order by split_part(p.full_name, ' ', 2)), '')
    into result from homework_submitted_recipient(t.x(hw)) r join profiles p on p.id = r.user_id;
  reset role;
  return result;
end $$;
-- One run of the daily job at 18:00 Almaty on that day, as the service role: "Name send/check", by name.
create function pg_temp.daily(local_day text) returns text language plpgsql as $$
declare got jsonb;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  set role service_role;
  select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) into got
    from claim_daily_homework_reminders((local_day || ' 18:00')::timestamp at time zone 'Asia/Almaty') c;
  reset role;
  return coalesce((
    select string_agg(split_part(p.full_name, ' ', 2) || ' ' || (g ->> 'to_send') || '/' || (g ->> 'to_check'), ', '
      order by split_part(p.full_name, ' ', 2))
    from jsonb_array_elements(got) g join public.profiles p on p.id = (g ->> 'user_id')::uuid), '');
end $$;
-- What one caller gets for one homework of a course: can see | list rows | status rows | what sending says. The send
-- is rolled back (a savepoint), so every caller meets the same data.
create function pg_temp.access(course text, n int) returns text language plpgsql as $$
declare can boolean; l bigint; s bigint; send text; a uuid := t.assignment(t.x(course), n);
begin
  select can_see_homework_sent(t.x(course)) into can;
  select count(*) into l from homework_sent_list(a);
  select count(*) into s from homework_reminder_status(a);
  begin
    perform remind_missing_homework(a);
    raise exception 'sent' using errcode = 'QA001';
  exception when others then
    declare code text; hint text;
    begin
      get stacked diagnostics code = returned_sqlstate, hint = pg_exception_hint;
      send := case when code = 'QA001' then 'sent' else concat_ws(' ', code, nullif(hint, '')) end;
    end;
  end;
  return concat_ws(' | ', can::text, l, s, send);
end $$;
-- Who the Edge Function would push for the latest reminder of an assignment, as the service role.
create function pg_temp.reminded(course text, n int) returns text language plpgsql as $$
declare
  result text;
  rid uuid := (select id from public.homework_reminders where assignment_id = t.assignment(t.x(course), n)
               order by sent_at desc limit 1);
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  set role service_role;
  select coalesce(string_agg(split_part(p.full_name, ' ', 2), ',' order by split_part(p.full_name, ' ', 2)), '')
    into result from homework_reminder_recipients(rid) r join profiles p on p.id = r.user_id;
  reset role;
  return result;
end $$;
create function pg_temp.reminders() returns bigint language sql security definer as $$ select count(*) from public.homework_reminders $$;
-- The app's To check tab for the signed-in account, read through RLS.
create function pg_temp.app_to_check() returns int language sql as $$
  select count(*)::int from public.homework h where h.status = 'submitted' and h.student_id <> auth.uid() $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

select pg_temp.pick('M', 'A', 'C1', true);
select pg_temp.pick('M', 'A', 'C2', true);

-- ---------------------------------------------------------------------------------------------------------------
-- Data: only functions were replaced; grants and security settings are as before.
select t.eq((select count(*) from pg_proc where oid in (
    'public.homework_submitted_recipient(uuid)'::regprocedure, 'public.claim_daily_homework_reminders(timestamptz)'::regprocedure,
    'public.can_see_homework_sent(uuid)'::regprocedure, 'public.remind_missing_homework(uuid)'::regprocedure,
    'public.homework_reminder_recipients(uuid)'::regprocedure)
  and prosecdef and proconfig @> array['search_path=public']), 5::bigint,
  'data: the five replaced functions are security definer with search_path = public');
select t.ok(has_function_privilege('service_role', 'public.homework_submitted_recipient(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.homework_submitted_recipient(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.homework_submitted_recipient(uuid)', 'execute'),
  'access: homework_submitted_recipient() stays service role only');
select t.ok(has_function_privilege('service_role', 'public.claim_daily_homework_reminders(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_daily_homework_reminders(timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.claim_daily_homework_reminders(timestamptz)', 'execute'),
  'access: claim_daily_homework_reminders() stays service role only');
select t.ok(has_function_privilege('service_role', 'public.homework_reminder_recipients(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.homework_reminder_recipients(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.homework_reminder_recipients(uuid)', 'execute'),
  'access: homework_reminder_recipients() stays service role only');
select t.ok(has_function_privilege('authenticated', 'public.can_see_homework_sent(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.remind_missing_homework(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.can_see_homework_sent(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.remind_missing_homework(uuid)', 'execute'),
  'access: the sent-list rule and Remind stay for signed-in accounts only');
select pg_temp.login('C1');
select t.eq(pg_temp.err(format('select * from homework_submitted_recipient(%L)', t.x('HA_S1'))), '42501', 'access: a checker can''t ask who gets the push');
select t.eq(pg_temp.err('select * from claim_daily_homework_reminders()'), '42501', 'access: a checker can''t run the daily claim');
reset role;
select pg_temp.login('T');
select t.eq(pg_temp.err(format('select * from homework_submitted_recipient(%L)', t.x('HA_S1'))), '42501', 'access: nor can the teacher');
reset role;
select t.login(null);
select t.eq(pg_temp.err(format('select * from homework_submitted_recipient(%L)', t.x('HA_S1'))), '42501', 'access: nor a signed-out visitor');
select t.eq(pg_temp.err(format('select can_see_homework_sent(%L)', t.id('A'))), '42501', 'access: signed out: the sent-list rule is refused');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- AC 1: the push goes to every checker; not to the owner, the teacher, other mentors or the sender.
select t.eq(pg_temp.rcp('HA_S1'), 'Cal,Cy', 'AC1 a student sends in A: both checkers, not the owner, the teacher, other mentors or the sender');
select t.eq(pg_temp.rcp('HA_C1'), 'Cy', 'AC1 a checker sends: the other checker gets it, the sender doesn''t');
select t.eq((select string_agg(distinct r.course_title || '|' || r.assignment_title || '|' || r.sender_name, ',')
  from homework_submitted_recipient(t.x('HA_S1')) r), 'Algebra|Assignment 1|Student Sam',
  'AC1 every row carries the course, the assignment and the sender, as before');
select t.eq((select count(*) from homework_submitted_recipient(gen_random_uuid())), 0::bigint, 'AC1 an unknown homework: no rows');
-- Only qualifying checkers: Approved, still a mentor, of the course's workspace.
set session_replication_role = replica;
update profiles set access_status = 'rejected' where id = t.x('C2');
set session_replication_role = origin;
select t.eq(pg_temp.rcp('HA_S1'), 'Cal', 'AC1 a declined checker gets no push');
set session_replication_role = replica;
update profiles set access_status = 'pending' where id = t.x('C2');
set session_replication_role = origin;
select t.eq(pg_temp.rcp('HA_S1'), 'Cal', 'AC1 a pending checker gets no push');
set session_replication_role = replica;
update profiles set access_status = 'deactivated', workspace_id = null where id = t.x('C2');
set session_replication_role = origin;
select t.eq(pg_temp.rcp('HA_S1'), 'Cal', 'AC1 a deactivated checker gets no push');
set session_replication_role = replica;
update profiles set access_status = 'approved', workspace_id = pg_temp.w1(), role = 'student' where id = t.x('C2');
set session_replication_role = origin;
select t.eq(pg_temp.rcp('HA_S1'), 'Cal', 'AC1 a checker row of an account that is not a mentor (raw data) gets no push');
set session_replication_role = replica;
update profiles set role = 'mentor' where id = t.x('C2');
set session_replication_role = origin;
select t.eq(pg_temp.rcp('HA_S1'), 'Cal,Cy', 'AC1 back to both checkers');
-- The only checker is the sender: nobody (the owner is not a fallback while the course has a checker).
select pg_temp.pick('M', 'A', 'C2', false);
select t.eq(pg_temp.rcp('HA_C1'), '', 'AC1 the only checker sends: nobody gets a push, not even the owner');
select t.eq(pg_temp.rcp('HA_S1'), 'Cal', 'AC7 a removed checker gets no push for the next homework');
select pg_temp.pick('M', 'A', 'C2', true);

-- AC 2: no checkers: the owner, as before.
select t.eq(pg_temp.rcp('HD_S1'), 'Max', 'AC2 a course with no checkers: its owner');
select t.eq(pg_temp.rcp('HE_S1'), 'Tess', 'AC2 a teacher-owned course with no checkers: the teacher');
-- The sender never gets it, also as the owner (raw data: an owner is never a listener in the app).
set session_replication_role = replica;
update courses set created_by = t.id('S1') where id = t.x('D');
set session_replication_role = origin;
select t.eq(pg_temp.rcp('HD_S1'), '', 'AC2 an owner who is the sender, or isn''t a mentor or teacher: no push');
set session_replication_role = replica;
update courses set created_by = t.id('M') where id = t.x('D');
set session_replication_role = origin;

-- Hidden and completed courses: the same recipients.
update courses set hidden = true where id = t.id('A');
select t.eq(pg_temp.rcp('HA_S1'), 'Cal,Cy', 'hidden course: its checkers still get the push');
update courses set hidden = false, completed_at = now(), completed_by = t.id('M') where id = t.id('A');
select t.eq(pg_temp.rcp('HA_S1'), 'Cal,Cy', 'completed course: homework already sent still notifies the checkers');
update courses set completed_at = null, completed_by = null where id = t.id('A');

-- ---------------------------------------------------------------------------------------------------------------
-- AC 3 / AC 4: the daily counts. To send: C1 4 (sent A1), C2, C3, M2 5 each, S1 4 + 4 + 4 = 12, S2 4.
-- To check: T all 6 · M 1 (D; A has checkers) · N 1 (B) · C1 2 (A's 3 minus their own) · C2 3 · C3, M2, X 0.
select t.eq(pg_temp.daily('2026-03-10'),
  'Cal 4/2, Cat 5/0, Cy 5/3, Max 0/1, Mo 5/0, Nina 0/1, Sam 12/0, Sue 4/0, Tess 0/6',
  'AC3 AC4 checkers count their course (not their own homework); the owner only the course with no checkers; other mentors nothing; the teacher everything');
select t.eq((select count(*) from daily_homework_reminders where user_id = t.x('X')), 0::bigint,
  'AC3 a mentor with nothing to check and nothing to send gets no push and isn''t recorded');
select t.eq(pg_temp.daily('2026-03-10'), '', 'AC3 one push a day per account still holds');
-- The checkers' counts are what their To check tab holds (read through RLS).
select pg_temp.login('C1');
select t.eq(pg_temp.app_to_check(), 2, 'AC3 C1''s count equals their To check tab');
reset role;
select pg_temp.login('C2');
select t.eq(pg_temp.app_to_check(), 3, 'AC3 C2''s count equals their To check tab');
reset role;
select pg_temp.login('T');
select t.eq(pg_temp.app_to_check(), 6, 'AC4 the teacher''s count equals their To check tab (every submitted homework)');
reset role;
-- Checked homework isn't counted.
set session_replication_role = replica;
update homework set status = 'checked', checked_by = t.x('C2') where id = t.x('HA_S1');
set session_replication_role = origin;
select t.eq(pg_temp.daily('2026-03-11'),
  'Cal 4/1, Cat 5/0, Cy 5/2, Max 0/1, Mo 5/0, Nina 0/1, Sam 12/0, Sue 4/0, Tess 0/5',
  'AC3 checked homework isn''t counted');
set session_replication_role = replica;
update homework set status = 'submitted', checked_by = null where id = t.x('HA_S1');
set session_replication_role = origin;
-- Hidden and completed: the checkers and the owner are participants, so nothing changes for them.
update courses set hidden = true, completed_at = now(), completed_by = t.id('M') where id = t.id('A');
update courses set hidden = true where id = t.x('D');
select t.eq(pg_temp.daily('2026-03-12'),
  'Cal 4/2, Cat 5/0, Cy 5/3, Max 0/1, Mo 5/0, Nina 0/1, Sam 12/0, Sue 4/0, Tess 0/6',
  'hidden / completed course: the same counts for its checkers, its owner and the teacher');
update courses set hidden = false, completed_at = null, completed_by = null where id in (t.id('A'), t.x('D'));
-- The switch off: no push for that account.
select pg_temp.login('C1');
select set_notification('daily_homework', false);
reset role;
select t.eq(pg_temp.daily('2026-03-13'),
  'Cat 5/0, Cy 5/3, Max 0/1, Mo 5/0, Nina 0/1, Sam 12/0, Sue 4/0, Tess 0/6', 'AC3 a checker with the daily switch off gets no push');
select pg_temp.login('C1');
select set_notification('daily_homework', true);
reset role;
-- Not Approved: no count.
set session_replication_role = replica;
update profiles set access_status = 'rejected' where id = t.x('C2');
set session_replication_role = origin;
select t.eq(pg_temp.daily('2026-03-14'),
  'Cal 4/2, Cat 5/0, Max 0/1, Mo 5/0, Nina 0/1, Sam 12/0, Sue 4/0, Tess 0/6', 'AC3 a declined checker gets no daily push');
set session_replication_role = replica;
update profiles set access_status = 'approved' where id = t.x('C2');
set session_replication_role = origin;

-- ---------------------------------------------------------------------------------------------------------------
-- AC 7: changes apply at once, for the push and the daily count.
select pg_temp.pick('M', 'A', 'C3', true);
select t.eq(pg_temp.rcp('HA_S1'), 'Cal,Cat,Cy', 'AC7 a new checker gets the next push');
select t.eq(pg_temp.daily('2026-03-15'),
  'Cal 4/2, Cat 5/3, Cy 5/3, Max 0/1, Mo 5/0, Nina 0/1, Sam 12/0, Sue 4/0, Tess 0/6', 'AC7 and the next daily count includes the course');
select pg_temp.pick('T', 'A', 'C2', false);
select t.eq(pg_temp.rcp('HA_S1'), 'Cal,Cat', 'AC7 a removed checker (by the teacher): no push');
select t.eq(pg_temp.daily('2026-03-16'),
  'Cal 4/2, Cat 5/3, Cy 5/0, Max 0/1, Mo 5/0, Nina 0/1, Sam 12/0, Sue 4/0, Tess 0/6', 'AC7 and no count for the course');
select pg_temp.pick('M', 'A', 'C1', false);
select pg_temp.pick('M', 'A', 'C3', false);
select t.eq(pg_temp.rcp('HA_S1'), 'Max', 'AC7 the last checker removed: the push goes back to the owner');
select t.eq(pg_temp.rcp('HA_C1'), 'Max', 'AC7 and the owner gets a former checker''s homework too');
select t.eq(pg_temp.daily('2026-03-17'),
  'Cal 4/0, Cat 5/0, Cy 5/0, Max 0/4, Mo 5/0, Nina 0/1, Sam 12/0, Sue 4/0, Tess 0/6', 'AC7 and so does the count (A''s 3 + D''s 1)');
-- A checker removed from the listeners stops being one (0088's foreign key), so the rule follows.
select pg_temp.pick('M', 'A', 'C1', true);
select pg_temp.pick('M', 'A', 'C2', true);
select pg_temp.login('M');
select remove_listener(t.id('A'), t.x('C2'));
reset role;
select t.eq(pg_temp.rcp('HA_S1'), 'Cal', 'AC7 a checker removed from the listeners gets no push');
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.x('C2'), t.id('M'));
select pg_temp.pick('M', 'A', 'C2', true);

-- ---------------------------------------------------------------------------------------------------------------
-- AC 5: the sent list and Remind. can see | list rows | status rows | send. A has 5 listeners; checkers C1, C2.
select pg_temp.login('T');
select t.eq(pg_temp.access('A', 2), 'true | 5 | 1 | sent', 'AC5 the teacher: list and Remind');
reset role;
select pg_temp.login('M');
select t.eq(pg_temp.access('A', 2), 'true | 5 | 1 | sent', 'AC5 the owner: list and Remind');
reset role;
select pg_temp.login('C1');
select t.eq(pg_temp.access('A', 2), 'true | 5 | 1 | sent', 'AC5 a checker: list and Remind');
select t.eq(pg_temp.access('D', 2), 'false | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC5 a checker of another course: nothing for this one');
reset role;
select pg_temp.login('C2');
select t.eq(pg_temp.access('A', 2), 'true | 5 | 1 | sent', 'AC5 the second checker: list and Remind');
reset role;
select pg_temp.login('M2');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2',
  'AC5 a mentor listener who isn''t a checker: no rows, refused with the new error');
reset role;
select pg_temp.login('C3');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC5 a former checker: the same');
reset role;
select pg_temp.login('X');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2',
  'AC5 a mentor who isn''t a listener (allowed before this story): no rows, refused');
reset role;
select pg_temp.login('N');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC5 the owner of another course: the same');
reset role;
select pg_temp.login('S1');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC5 a student listener: no rows, refused');
reset role;
select pg_temp.login('S3');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | 42501 sham:homework_reminder_checkers_only_v2', 'AC5 a student outside the course: no rows, refused');
reset role;
select pg_temp.login('XT');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | P0002 sham:homework_reminder_not_found', 'AC5 another workspace''s teacher: nothing, not found');
reset role;
select pg_temp.login('XM');
select t.eq(pg_temp.access('A', 2), 'false | 0 | 0 | P0002 sham:homework_reminder_not_found', 'AC5 another workspace''s mentor: nothing, not found');
reset role;
select t.login(null);
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', t.assignment(t.id('A'), 2))), '42501', 'AC5 signed out: no reminder');
select t.eq(pg_temp.err(format('select * from homework_sent_list(%L)', t.assignment(t.id('A'), 2))), '42501', 'AC5 signed out: no list');
reset role;
select t.eq(pg_temp.reminders(), 0::bigint, 'AC5 the matrix recorded nothing (every send was rolled back or refused)');
-- A checker who isn't Approved gets nothing.
set session_replication_role = replica;
update profiles set access_status = 'pending' where id = t.x('C2');
set session_replication_role = origin;
select pg_temp.login('C2');
select t.eq(split_part(pg_temp.access('A', 2), ' | 42501', 1), 'false | 0 | 0', 'AC5 a pending checker: no rows, refused');
reset role;
set session_replication_role = replica;
update profiles set access_status = 'rejected' where id = t.x('C2');
set session_replication_role = origin;
select pg_temp.login('C2');
select t.eq(split_part(pg_temp.access('A', 2), ' | 42501', 1), 'false | 0 | 0', 'AC5 a declined checker: no rows, refused');
reset role;
set session_replication_role = replica;
update profiles set access_status = 'approved' where id = t.x('C2');
set session_replication_role = origin;
-- The old error key is no longer raised; its text stays in the app's catalogs (ARU-111).
select t.ok(pg_get_functiondef('public.remind_missing_homework(uuid)'::regprocedure) not like '%homework_reminder_not_allowed%',
  'AC5 the old "mentors who aren''t listeners" error is no longer raised');

-- A checker who hasn't sent their own homework reminds: listed as not sent, but never pushed by their own reminder.
select pg_temp.login('C1');
select t.ok((select not l.sent from homework_sent_list(t.assignment(t.id('A'), 2)) l where l.user_id = t.x('C1')),
  'AC5 a checker who didn''t send is in the list as not sent');
select t.eq((select remind_missing_homework(t.assignment(t.id('A'), 2))), 4, 'AC5 a checker reminds: the 4 other missing listeners are counted, not the sender');
reset role;
select t.eq(pg_temp.reminded('A', 2), 'Cat,Cy,Mo,Sam', 'AC5 the push goes to the other missing listeners, never to the sender');
select t.ok((select sent_by = t.x('C1') from homework_reminders where assignment_id = t.assignment(t.id('A'), 2)), 'AC5 the reminder is recorded with the checker as its sender');
-- 24 hours: for everyone allowed.
select pg_temp.login('C2');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', t.assignment(t.id('A'), 2))), '55000 | sham:homework_reminder_too_soon', 'AC5 the 24-hour limit holds for another checker');
select t.ok((select not can_remind from homework_reminder_status(t.assignment(t.id('A'), 2))), 'AC5 and the status says so');
select t.eq((select count(*) from homework_reminders), 1::bigint, 'AC5 a checker reads the reminder row');
reset role;
select pg_temp.login('M');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', t.assignment(t.id('A'), 2))), '55000 | sham:homework_reminder_too_soon', 'AC5 and for the owner');
select t.eq((select count(*) from homework_reminders), 1::bigint, 'AC5 the owner reads the reminder row');
reset role;
select pg_temp.login('T');
select t.eq((select count(*) from homework_reminders), 1::bigint, 'AC5 the teacher reads the reminder row');
reset role;
-- The reminder rows are unreadable for everyone else.
select pg_temp.login('M2');
select t.eq((select count(*) from homework_reminders), 0::bigint, 'AC5 a mentor listener who isn''t a checker reads no reminder row');
reset role;
select pg_temp.login('X');
select t.eq((select count(*) from homework_reminders), 0::bigint, 'AC5 a mentor outside the course reads no reminder row');
reset role;
select pg_temp.login('S1');
select t.eq((select count(*) from homework_reminders), 0::bigint, 'AC5 a student reads no reminder row');
reset role;
select pg_temp.login('XT');
select t.eq((select count(*) from homework_reminders), 0::bigint, 'AC5 another workspace reads no reminder row');
reset role;
-- An owner's reminder still reaches a checker who hasn't sent.
select pg_temp.login('M');
select t.eq((select remind_missing_homework(t.assignment(t.id('A'), 3))), 5, 'AC5 the owner reminds: all 5 missing listeners, checkers included');
reset role;
select t.eq(pg_temp.reminded('A', 3), 'Cal,Cat,Cy,Mo,Sam', 'AC5 a checker who didn''t send gets the owner''s reminder');
-- Only the checker themselves is missing: nothing to send for them; the owner can still remind the checker.
set session_replication_role = replica;
insert into homework (student_id, course_id, title, status, assignment_id, workspace_id)
  select m.user_id, t.id('A'), 'all but C1 on 4', 'submitted', t.assignment(t.id('A'), 4), pg_temp.w1()
  from course_members m where m.course_id = t.id('A') and m.user_id <> t.x('C1');
set session_replication_role = origin;
select pg_temp.login('C1');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', t.assignment(t.id('A'), 4))), '55000 | sham:homework_reminder_nobody',
  'AC5 only the checker themselves is missing: nobody to remind');
reset role;
select t.eq((select count(*) from homework_reminders where assignment_id = t.assignment(t.id('A'), 4)), 0::bigint, 'AC5 and nothing is recorded');
select pg_temp.login('M');
select t.eq((select remind_missing_homework(t.assignment(t.id('A'), 4))), 1, 'AC5 the owner can remind that checker');
reset role;
select t.eq(pg_temp.reminded('A', 4), 'Cal', 'AC5 and the checker gets it');
-- Everyone sent: refused as before.
set session_replication_role = replica;
insert into homework (student_id, course_id, title, status, assignment_id, workspace_id)
  select m.user_id, t.id('A'), 'all on 5', 'submitted', t.assignment(t.id('A'), 5), pg_temp.w1()
  from course_members m where m.course_id = t.id('A');
set session_replication_role = origin;
select pg_temp.login('C2');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', t.assignment(t.id('A'), 5))), '55000 | sham:homework_reminder_nobody', 'AC5 everyone has sent: refused');
reset role;

-- AC 7: the sent list follows the checkers at once.
select pg_temp.pick('M', 'A', 'C3', true);
select pg_temp.login('C3');
select t.ok(can_see_homework_sent(t.id('A')) and (select count(*) from homework_sent_list(t.assignment(t.id('A'), 2))) = 5
  and (select count(*) from homework_reminders) = 3, 'AC7 a new checker sees the list and the reminders at once');
reset role;
select pg_temp.pick('M', 'A', 'C3', false);
select pg_temp.login('C3');
select t.ok(not can_see_homework_sent(t.id('A')) and (select count(*) from homework_sent_list(t.assignment(t.id('A'), 2))) = 0
  and (select count(*) from homework_reminders) = 0, 'AC7 and loses them at once when removed');
reset role;
-- A hidden course: its checkers and owner keep the list; a checker row doesn't help someone it is hidden from.
update courses set hidden = true where id = t.id('A');
select pg_temp.login('C1');
select t.ok(can_see_homework_sent(t.id('A')) and (select count(*) from homework_sent_list(t.assignment(t.id('A'), 2))) = 5,
  'hidden course: a checker keeps the list');
reset role;
select pg_temp.login('X');
select t.eq(pg_temp.access('A', 1), 'false | 0 | 0 | P0002 sham:homework_reminder_not_found', 'hidden course: a mentor outside it: not found');
reset role;
update courses set hidden = false where id = t.id('A');

-- ---------------------------------------------------------------------------------------------------------------
-- AC 6: "Homework sent: x of y" is for everyone who sees the course, unchanged.
select pg_temp.login('S1');
select t.eq((select c.sent || ' of ' || c.listeners from assignment_sent_counts(array[t.id('A')]) c where c.assignment_id = t.assignment(t.id('A'), 1)),
  '2 of 5', 'AC6 a student listener gets the count');
reset role;
select pg_temp.login('M2');
select t.eq((select c.sent || ' of ' || c.listeners from assignment_sent_counts(array[t.id('A')]) c where c.assignment_id = t.assignment(t.id('A'), 1)),
  '2 of 5', 'AC6 a mentor listener who isn''t a checker gets the count');
reset role;
select pg_temp.login('C1');
select t.eq((select c.sent || ' of ' || c.listeners from assignment_sent_counts(array[t.id('A')]) c where c.assignment_id = t.assignment(t.id('A'), 1)),
  '2 of 5', 'AC6 a checker gets the count');
reset role;
select pg_temp.login('M');
select t.eq((select c.sent || ' of ' || c.listeners from assignment_sent_counts(array[t.id('A')]) c where c.assignment_id = t.assignment(t.id('A'), 1)),
  '2 of 5', 'AC6 the owner gets the count');
reset role;
select pg_temp.login('T');
select t.eq((select c.sent || ' of ' || c.listeners from assignment_sent_counts(array[t.id('A')]) c where c.assignment_id = t.assignment(t.id('A'), 1)),
  '2 of 5', 'AC6 the teacher gets the count');
reset role;

-- Workspaces: nobody of W2 ever appears, and W2's accounts get nothing about the first workspace.
select t.eq((select count(*) from daily_homework_reminders where user_id in (t.x('XT'), t.x('XM'))), 0::bigint,
  'workspace: W2''s accounts were never returned by the daily job (nothing of theirs to check)');
