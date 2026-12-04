-- ARU-193: who sent homework and who didn't, and the once-a-day reminder. Rules under test:
-- supabase/migrations/0083_homework_reminders.sql.
-- Fixture (t.seed): teacher T; mentors M (owns A), N (owns B), M2; students S1, S2, S3. Here: course A has listeners
-- S1, S2, S3, the mentor M2 and the Pending account P (5 listeners). F is a former listener of A; K a mentor outside
-- it; R a declined mentor; D a deactivated mentor. Course B (owner N) is hidden, with listener S1. Workspace W2 has
-- its own teacher XT. Homework for A's first assignment: S1 (not checked), S2 (checked) and F (former listener).
select t.seed();
create function t.x(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru193-' || name)::uuid) $$;
grant execute on function t.x(text) to anon, authenticated, service_role;
grant usage on schema t to service_role;
grant execute on all functions in schema t to service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  (t.x('P'), 'p193@x.test', '{"full_name":"Pending Pat"}'),
  (t.x('F'), 'f193@x.test', '{"full_name":"Former Fay"}'),
  (t.x('K'), 'k193@x.test', '{"full_name":"Mentor Kim"}'),
  (t.x('R'), 'r193@x.test', '{"full_name":"Rejected Ray"}'),
  (t.x('D'), 'd193@x.test', '{"full_name":"Deactivated Dee"}'),
  (t.x('XT'), 'xt193@x.test', '{"full_name":"Xena Teacher"}');
insert into workspaces (id, name, created_at) values (t.x('W2'), 'Other school', now());
set session_replication_role = replica;
update profiles set access_status = 'approved' where id in (t.x('F'), t.x('K'));
update profiles set role = 'mentor' where id in (t.x('K'), t.x('R'), t.x('D'));
update profiles set access_status = 'rejected' where id = t.x('R');
update profiles set access_status = 'deactivated', workspace_id = null where id = t.x('D');
update profiles set workspace_id = t.x('W2'), access_status = 'approved', role = 'teacher' where id = t.x('XT');
set session_replication_role = origin;
insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')),
  (t.id('A'), t.id('S2'), t.id('M')),
  (t.id('A'), t.id('S3'), t.id('M')),
  (t.id('A'), t.id('M2'), t.id('M')),
  (t.id('A'), t.x('P'), t.id('M')),
  (t.id('B'), t.id('S1'), t.id('N'));
update courses set hidden = true where id = t.id('B');
select t.make_assignments(t.id('A'));
select t.make_assignments(t.id('B'));
set session_replication_role = replica;
insert into homework (student_id, course_id, title, status, checked_by, assignment_id) values
  (t.id('S1'), t.id('A'), 'S1 on 1', 'submitted', null, t.assignment(t.id('A'), 1)),
  (t.id('S2'), t.id('A'), 'S2 on 1', 'checked', t.id('M'), t.assignment(t.id('A'), 1)),
  (t.x('F'), t.id('A'), 'F on 1, a former listener', 'submitted', null, t.assignment(t.id('A'), 1));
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
-- "name:+" (sent) or "name:-" (didn't), in the order the function returns them; '' when the caller gets no rows.
create function pg_temp.list(course text, n int) returns text language sql as $$
  select coalesce(string_agg(split_part(l.full_name, ' ', 2) || case when l.sent then ':+' else ':-' end, ' '
    order by l.ord), '')
  from homework_sent_list(t.assignment(t.id(course), n)) with ordinality as l (user_id, full_name, sent, ord) $$;
create function pg_temp.remind(course text, n int) returns text language sql as $$
  select format('select remind_missing_homework(%L)', t.assignment(t.id(course), n)) $$;
create function pg_temp.reminders() returns bigint language sql security definer as $$
  select count(*) from public.homework_reminders $$;
create function pg_temp.calls() returns bigint language sql security definer as $$ select count(*) from net.requests $$;
-- Who the Edge Function would push for the latest reminder of an assignment, as the service role.
create function pg_temp.recipients(course text, n int) returns text language plpgsql as $$
declare
  result text;
  rid uuid := (select id from public.homework_reminders where assignment_id = t.assignment(t.id(course), n)
               order by sent_at desc limit 1);
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  set role service_role;
  select coalesce(min(r.assignment_title) || '|' || min(r.course_title) || ': '
           || string_agg(split_part(p.full_name, ' ', 2), ',' order by p.full_name), '')
    into result from homework_reminder_recipients(rid) r join profiles p on p.id = r.user_id;
  reset role;
  return result;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- Data: what the migration adds.
select t.ok((select bool_and(prosecdef and 'search_path=public' = any(proconfig)) from pg_proc
  where proname in ('can_see_homework_sent', 'homework_sent_list', 'homework_reminder_status', 'remind_missing_homework',
                    'homework_reminder_recipients', 'homework_reminders_notify')),
  'data: every new function is security definer with search_path = public');
select t.ok(not has_function_privilege('anon', 'homework_sent_list(uuid)', 'execute')
  and not has_function_privilege('anon', 'homework_reminder_status(uuid)', 'execute')
  and not has_function_privilege('anon', 'remind_missing_homework(uuid)', 'execute')
  and not has_function_privilege('anon', 'can_see_homework_sent(uuid)', 'execute')
  and not has_function_privilege('anon', 'homework_reminder_recipients(uuid)', 'execute'),
  'AC10 a signed-out caller can run none of the functions');
select t.ok(not has_function_privilege('authenticated', 'homework_reminder_recipients(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'homework_reminders_notify()', 'execute')
  and has_function_privilege('service_role', 'homework_reminder_recipients(uuid)', 'execute'),
  'data: only the service role asks for the push recipients');
select t.ok((select relrowsecurity from pg_class where relname = 'homework_reminders'), 'data: RLS is on');
select t.ok(has_table_privilege('authenticated', 'homework_reminders', 'select')
  and not has_table_privilege('authenticated', 'homework_reminders', 'insert')
  and not has_table_privilege('authenticated', 'homework_reminders', 'update')
  and not has_table_privilege('authenticated', 'homework_reminders', 'delete')
  and not has_table_privilege('anon', 'homework_reminders', 'select'),
  'AC10 the app can only read homework_reminders');
select t.ok(exists (select 1 from pg_policies where tablename = 'homework_reminders' and permissive = 'RESTRICTIVE'
  and policyname = 'workspace: only my workspace'), 'data: the restrictive workspace policy');
select t.ok(exists (select 1 from pg_trigger where tgrelid = 'homework_reminders'::regclass and tgname = 'zz_workspace_guard'),
  'data: zz_workspace_guard');
select t.ok(not exists (select 1 from pg_publication_tables where tablename = 'homework_reminders'),
  'data: not in the realtime publication');

-- AC 2 / AC 3: the list for the people allowed, sorted by name; the former listener F isn't listed.
select pg_temp.login('M');
select t.eq(pg_temp.list('A', 1), 'Mo:- Pat:- Sam:+ Sid:- Sue:+', 'AC2 the owner: every current listener, by name, checked or not');
select t.eq((select count(*) filter (where l.sent) || ' of ' || count(*) from homework_sent_list(t.assignment(t.id('A'), 1)) l),
  (select c.sent || ' of ' || c.listeners from assignment_sent_counts(array[t.id('A')]) c where c.assignment_id = t.assignment(t.id('A'), 1)),
  'AC3 the list''s numbers are the tile''s (2 of 5)');
select t.eq(pg_temp.list('A', 2), 'Mo:- Pat:- Sam:- Sid:- Sue:-', 'AC2 an assignment nobody sent');
reset role;
select pg_temp.login('T');
select t.eq(pg_temp.list('A', 1), 'Mo:- Pat:- Sam:+ Sid:- Sue:+', 'AC10 the teacher reads the list');
select t.eq(pg_temp.list('B', 1), 'Sam:-', 'AC10 the teacher reads a hidden course''s list');
reset role;
select pg_temp.login('N');
-- ARU-224: a mentor who isn't the owner or a checker of the course no longer reads the list (before: any non-listener mentor).
select t.eq(pg_temp.list('A', 1), '', 'ARU-224 a mentor who isn''t the owner or a checker gets no rows');
select t.eq(pg_temp.list('B', 1), 'Sam:-', 'AC10 the owner of a hidden course reads its list');
reset role;

-- AC 10: everyone else gets no rows.
select pg_temp.login('S1');
select t.eq(pg_temp.list('A', 1), '', 'AC10 a student listener gets no rows');
select t.eq(pg_temp.list('B', 1), '', 'AC10 a listener of a hidden course gets no rows');
select t.eq((select count(*) from assignment_sent_counts(array[t.id('A')])), 5::bigint, 'AC10 a listener still gets the counts');
reset role;
select pg_temp.login('M2');
select t.eq(pg_temp.list('A', 1), '', 'AC10 a mentor who is a listener gets no rows (tighter than attendance)');
select t.eq(pg_temp.list('B', 1), '', 'AC10 a mentor outside a hidden course gets no rows');
reset role;
select pg_temp.login('F');
select t.eq(pg_temp.list('A', 1), '', 'AC10 a student outside the course gets no rows');
reset role;
select pg_temp.login('P');
select t.eq(pg_temp.list('A', 1), '', 'AC10 a pending account gets no rows');
reset role;
select pg_temp.login('R');
select t.eq(pg_temp.list('A', 1), '', 'AC10 a declined mentor gets no rows');
reset role;
select pg_temp.login('D');
select t.eq(pg_temp.list('A', 1), '', 'AC10 a deactivated mentor gets no rows');
reset role;
select pg_temp.login('XT');
select t.eq(pg_temp.list('A', 1), '', 'AC10 another workspace''s teacher gets no rows');
reset role;
select t.login(null);
select t.eq(pg_temp.err(format('select * from homework_sent_list(%L)', t.assignment(t.id('A'), 1))), '42501', 'AC10 signed out: refused');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), '42501', 'AC10 signed out: no reminder');
reset role;

-- AC 6: before any reminder the status says one can be sent.
select pg_temp.login('M');
select t.eq((select sent_at is null and next_at is null and can_remind from homework_reminder_status(t.assignment(t.id('A'), 1))),
  true, 'AC6 no reminder yet: can remind');
reset role;

-- AC 10: who can't send. Nothing is recorded or queued.
select pg_temp.login('S1');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), '42501 | sham:homework_reminder_checkers_only_v2', 'AC10 a student listener is refused');
select t.eq((select count(*) from homework_reminder_status(t.assignment(t.id('A'), 1))), 0::bigint, 'AC10 and gets no status');
reset role;
select pg_temp.login('M2');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), '42501 | sham:homework_reminder_checkers_only_v2', 'AC10 a listener mentor is refused');
select t.eq(pg_temp.err(pg_temp.remind('B', 1)), 'P0002 | sham:homework_reminder_not_found', 'AC10 a hidden course: not found for a mentor outside it');
reset role;
select pg_temp.login('F');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), '42501 | sham:homework_reminder_checkers_only_v2', 'AC10 a student outside the course is refused');
reset role;
select pg_temp.login('P');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), '42501 | sham:homework_reminder_checkers_only_v2', 'AC10 a pending account is refused');
reset role;
select pg_temp.login('R');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), '42501 | sham:homework_reminder_checkers_only_v2', 'AC10 a declined mentor is refused');
reset role;
select pg_temp.login('D');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), 'P0002 | sham:homework_reminder_not_found', 'AC10 a deactivated mentor is refused');
reset role;
select pg_temp.login('XT');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), 'P0002 | sham:homework_reminder_not_found', 'AC10 another workspace: not found');
reset role;
select pg_temp.login('M');
select t.eq(pg_temp.err(format('select remind_missing_homework(%L)', gen_random_uuid())), 'P0002 | sham:homework_reminder_not_found',
  'an unknown homework: not found');
reset role;
select t.eq(pg_temp.reminders(), 0::bigint, 'AC10 refused calls record nothing');
select t.eq(pg_temp.calls(), 0::bigint, 'AC10 refused calls queue nothing');

-- AC 5 / AC 9: the owner reminds (ARU-224: a non-listener mentor who isn't the owner no longer can); the answer is the
-- number missing now (P counts, AC 8 / note 2).
select pg_temp.login('N');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), '42501 | sham:homework_reminder_checkers_only_v2', 'ARU-224 a non-listener mentor who isn''t the owner is refused');
reset role;
select pg_temp.login('M');
select t.eq((select remind_missing_homework(t.assignment(t.id('A'), 1))), 3, 'AC5 returns the 3 listeners who didn''t send');
reset role;
select t.eq(pg_temp.reminders(), 1::bigint, 'AC5 one reminder recorded');
select t.ok((select sent_by = t.id('M') and course_id = t.id('A') and workspace_id = (select workspace_id from courses where id = t.id('A'))
  from homework_reminders), 'AC5 with its sender, course and workspace');
select t.eq(pg_temp.calls(), 1::bigint, 'AC7 one call to the Edge Function queued');
select t.eq((select body from net.requests order by id desc limit 1),
  jsonb_build_object('reminder_id', (select id from homework_reminders)), 'AC7 the body is the reminder id');
select t.eq((select headers->>'Authorization' from net.requests order by id desc limit 1), 'Bearer s3cret', 'AC7 the secret in the header');
select t.eq((select url from net.requests order by id desc limit 1),
  'https://x.supabase.co/functions/v1/homework-reminder-notifications', 'AC7 the Vault URL');
select t.eq(pg_temp.recipients('A', 1), 'Assignment 1|Algebra: Mo,Sid',
  'AC7 push goes to the missing listeners with an Approved account (not Pending, not those who sent)');

-- AC 6: within 24 hours everyone allowed is refused and sees the same status.
select pg_temp.login('M');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), '55000 | sham:homework_reminder_too_soon', 'AC6 a second reminder within 24 h is refused');
select t.ok((select not can_remind and next_at = sent_at + interval '24 hours' and sent_at > now() - interval '1 minute'
  from homework_reminder_status(t.assignment(t.id('A'), 1))), 'AC6 the status: sent, next one 24 h later, no button');
select t.eq((select count(*) from homework_reminders), 1::bigint, 'AC10 the owner reads the reminder row');
select t.eq((select remind_missing_homework(t.assignment(t.id('A'), 2))), 5, 'AC6 the limit is per homework: another one can be sent');
reset role;
select pg_temp.login('T');
select t.eq(pg_temp.err(pg_temp.remind('A', 1)), '55000 | sham:homework_reminder_too_soon', 'AC6 also for the teacher');
select t.eq((select count(*) from homework_reminders), 2::bigint, 'AC10 the teacher reads the rows');
reset role;
select t.eq(pg_temp.reminders(), 2::bigint, 'AC6 a refused reminder isn''t recorded');
select t.eq(pg_temp.calls(), 2::bigint, 'AC6 or sent');

-- AC 10: the rows are for the same people only; nobody writes them directly.
select pg_temp.login('S1');
select t.eq((select count(*) from homework_reminders), 0::bigint, 'AC10 a student listener reads no reminder rows');
reset role;
select pg_temp.login('M2');
select t.eq((select count(*) from homework_reminders), 0::bigint, 'AC10 a listener mentor reads no reminder rows');
reset role;
select pg_temp.login('XT');
select t.eq((select count(*) from homework_reminders), 0::bigint, 'AC10 another workspace reads no reminder rows');
reset role;
select pg_temp.login('M');
select t.eq(pg_temp.err(format('insert into homework_reminders (assignment_id, course_id, sent_by) values (%L, %L, %L)',
  t.assignment(t.id('A'), 3), t.id('A'), t.id('M'))), '42501', 'AC10 no direct insert');
select t.eq(pg_temp.err('update homework_reminders set sent_at = now() - interval ''2 days'''), '42501', 'AC10 no direct update');
select t.eq(pg_temp.err('delete from homework_reminders'), '42501', 'AC10 no direct delete');
reset role;
select pg_temp.login('T');
select t.eq(pg_temp.err('delete from homework_reminders'), '42501', 'AC10 not by the teacher either');
reset role;

-- AC 6 / AC 9: after 24 hours it's allowed again and counts only those still missing.
update homework_reminders set sent_at = sent_at - interval '24 hours 1 minute' where assignment_id = t.assignment(t.id('A'), 1);
set session_replication_role = replica;
insert into homework (student_id, course_id, title, status, assignment_id) values
  (t.id('S3'), t.id('A'), 'S3 on 1, sent after the first reminder', 'submitted', t.assignment(t.id('A'), 1));
set session_replication_role = origin;
select pg_temp.login('T');
select t.ok((select can_remind from homework_reminder_status(t.assignment(t.id('A'), 1))), 'AC6 after 24 h the button is back');
select t.eq((select remind_missing_homework(t.assignment(t.id('A'), 1))), 2, 'AC9 only those still missing are counted (Mo, Pat)');
reset role;
select t.eq(pg_temp.recipients('A', 1), 'Assignment 1|Algebra: Mo', 'AC9 someone who sent meanwhile isn''t pushed');
select t.eq(pg_temp.reminders(), 3::bigint, 'AC6 the new reminder is recorded');

-- The Edge Function can't replay an old reminder.
update homework_reminders set sent_at = sent_at - interval '2 hours'
  where id = (select id from homework_reminders where assignment_id = t.assignment(t.id('A'), 1) order by sent_at desc limit 1);
select t.eq(pg_temp.recipients('A', 1), '', 'a reminder older than an hour has no recipients');

-- AC 4: everyone sent: refused, nothing recorded.
set session_replication_role = replica;
insert into homework (student_id, course_id, title, status, assignment_id)
  select m.user_id, t.id('A'), 'all on 3', 'submitted', t.assignment(t.id('A'), 3) from course_members m where m.course_id = t.id('A');
update course_meetings set status = 'scheduled'
  where id = (select meeting_id from homework_assignments where id = t.assignment(t.id('A'), 4));
set session_replication_role = origin;
select pg_temp.login('M');
select t.eq(pg_temp.err(pg_temp.remind('A', 3)), '55000 | sham:homework_reminder_nobody', 'AC4 everyone sent: nothing to remind');
select t.eq(pg_temp.err(pg_temp.remind('A', 4)), '55000 | sham:homework_reminder_not_completed', 'note 3: only for a Completed meeting');
reset role;
select t.eq(pg_temp.reminders(), 3::bigint, 'AC4 neither is recorded');

-- Without the Vault secrets the reminder is still recorded; nothing is queued.
delete from vault.decrypted_secrets where name like 'homework_reminder_notify_%';
-- ARU-224: K can send only as a checker of A (a mentor listener the owner picked); the sender isn't counted.
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.x('K'), t.id('M'));
select pg_temp.login('M');
select set_homework_checker(t.id('A'), t.x('K'), true);
reset role;
select pg_temp.login('K');
select t.eq((select remind_missing_homework(t.assignment(t.id('A'), 5))), 5, 'no Vault secrets: the reminder still succeeds');
reset role;
select t.eq(pg_temp.calls(), 3::bigint, 'no Vault secrets: no call queued');

-- Data: a deleted sender leaves the row; rows go with the assignment and with the workspace.
delete from auth.users where id = t.x('K');
select t.ok((select sent_by is null from homework_reminders where assignment_id = t.assignment(t.id('A'), 5)),
  'data: a deleted sender leaves the reminder with no sender (ARU-75)');
delete from homework_assignments where id = t.assignment(t.id('A'), 5);
select t.eq(pg_temp.reminders(), 3::bigint, 'data: reminders go with their assignment');
delete from storage.objects;
select t.lives(format('select delete_workspace(%L)', t.id('T')), 'data: the workspace is still deleted with reminder rows present (ARU-180)');
select t.eq(pg_temp.reminders(), 0::bigint, 'data: reminders go with the workspace');
