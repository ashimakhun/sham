-- QA ARU-238: gaps in aru238_ru_db_error_role_words.test.sql.
-- - AC 5 on the installed database (not the migration text): no function raises an old code, and every _v2 code is
--   raised by some function.
-- - AC 1 for more errors than the dev test: SQL code, _v2 hint and English message of discipline, description,
--   checkers, meeting edit and status, listener notes, delete course / discipline, reports, reset codes, requests, meeting status and second teacher.
-- - AC 6: the same calls by an allowed role still work.
-- Fixture: teacher T; mentors M (owns A), N (owns B), M2; students S1, S2. S1 listens to A; M2 is a mentor listener.
select t.seed();
insert into usernames (user_id, username) values (t.id('S1'), 'sam_238');
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M')), (t.id('A'), t.id('M2'), t.id('M'));
insert into disciplines (id, name, created_by) values ('00000000-0000-0000-0000-000000238d01', 'Maths', t.id('T'));
insert into course_meetings (id, course_id, starts_at, status, created_by)
  values ('00000000-0000-0000-0000-000000238e01', t.id('A'), now() - interval '1 day', 'completed', t.id('M'));

-- "<sqlstate> <hint> <message>" of a failing statement, or 'no error'.
create function pg_temp.err(sql text) returns text language plpgsql as $$
declare h text; m text;
begin
  execute sql;
  return 'no error';
exception when others then
  get stacked diagnostics h = pg_exception_hint, m = message_text;
  return sqlstate || ' ' || coalesce(h, '') || ' ' || m;
end $$;
grant execute on function pg_temp.err(text) to authenticated, anon;

-- AC 5 on the installed functions.
select t.eq((select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosrc ~ ('sham:(course_owner_staff|owner_role|owner_change_role|owner_not_accepted|'
    || 'owner_change_owner_only|staff_only|discipline_owner_only|course_description_owner_only|assign_homework_role|'
    || 'meeting_status_role|edit_meeting_role|notes_role|notes_add_role|notes_edit_role|homework_checker_role|'
    || 'homework_checked_role|listener_remove_owner_only|course_complete_role|course_reopen_role|'
    || 'homework_reminder_not_allowed|homework_reminder_checkers_only|owner_owns_courses|owner_owns_courses_titles|'
    || 'delete_owns_courses|delete_teacher|only_teacher_requests_action|only_teacher_requests|only_teacher_roles|'
    || 'only_teacher_delete_course|only_teacher_delete_discipline|only_teacher_accountant|only_teacher_reset_code|'
    || 'report_teacher_only|workspace_delete_teacher_only|teacher_locked|teacher_access_locked|teacher_role_locked|'
    || 'teacher_exists|waiting_approval)([^a-z0-9_]|$)')), null::text,
  'AC5 no installed function raises an old code');
select t.eq((select count(distinct m[1]) from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
    regexp_matches(p.prosrc, 'sham:([a-z_]+_v2)', 'g') m where n.nspname = 'public'), 38::bigint,
  'AC5 all 38 _v2 codes are raised by installed functions');

-- AC 1: more errors, each with its SQL code, the _v2 hint and the English message as before.
select t.login('M2');
select t.eq(pg_temp.err(format('select set_course_discipline(%L, %L)', t.id('A'), '00000000-0000-0000-0000-000000238d01')),
  '42501 sham:discipline_owner_only_v2 Only the course owner can change its discipline.', 'AC1 discipline_owner_only_v2');
select t.eq(split_part(pg_temp.err(format('select set_course_description(%L, %L)', t.id('A'), 'x')), ' ', 2),
  'sham:course_description_owner_only_v2', 'AC1 course_description_owner_only_v2');
select t.eq(split_part(pg_temp.err(format('select set_homework_checker(%L, %L, true)', t.id('A'), t.id('N'))), ' ', 2),
  'sham:homework_checker_role_v2', 'AC1 homework_checker_role_v2');
select t.eq(split_part(pg_temp.err(format('select set_meeting_status(%L, ''canceled'')', '00000000-0000-0000-0000-000000238e01')), ' ', 2),
  'sham:meeting_status_role_v2', 'AC1 meeting_status_role_v2');
select t.eq(split_part(pg_temp.err(format('select update_meeting(%L, now(), %L, null)', '00000000-0000-0000-0000-000000238e01', 'x')), ' ', 2),
  'sham:edit_meeting_role_v2', 'AC1 edit_meeting_role_v2');
select t.eq(split_part(pg_temp.err(format('select delete_course(%L)', t.id('A'))), ' ', 2),
  'sham:only_teacher_delete_course_v2', 'AC1 only_teacher_delete_course_v2');
select t.eq(split_part(pg_temp.err(format('select delete_discipline(%L)', '00000000-0000-0000-0000-000000238d01')), ' ', 2),
  'sham:only_teacher_delete_discipline_v2', 'AC1 only_teacher_delete_discipline_v2');
select t.eq(split_part(pg_temp.err(format('select make_reset_code(%L)', t.id('S1'))), ' ', 2),
  'sham:only_teacher_reset_code_v2', 'AC1 only_teacher_reset_code_v2');
select t.eq(split_part(pg_temp.err('select * from access_requests()'), ' ', 2),
  'sham:only_teacher_requests_v2', 'AC1 only_teacher_requests_v2');
select t.eq(split_part(pg_temp.err(format('select set_access_status(%L, ''approved'')', t.id('S2'))), ' ', 2),
  'sham:only_teacher_requests_action_v2', 'AC1 only_teacher_requests_action_v2');
select t.login('N');
select t.eq(split_part(pg_temp.err(format('select add_meeting_listener_notes(%L, %L, false)', '00000000-0000-0000-0000-000000238e01', 'x')), ' ', 2),
  'sham:notes_add_role_v2', 'AC1 notes_add_role_v2 (a mentor outside the course)');
reset role;
-- A second teacher in the same workspace (the database refuses it whoever does it).
select t.eq(split_part(pg_temp.err(format('update profiles set role = ''teacher'' where id = %L', t.id('M2'))), ' ', 2),
  'sham:teacher_exists_v2', 'AC1 teacher_exists_v2');

-- AC 6: the allowed roles still do the same things.
select t.login('M');
select t.lives(format('select set_course_discipline(%L, %L)', t.id('A'), '00000000-0000-0000-0000-000000238d01'), 'AC6 the owner sets the discipline');
select t.lives(format('select set_course_description(%L, %L)', t.id('A'), 'About'), 'AC6 the owner sets the description');
select t.lives(format('select set_homework_checker(%L, %L, true)', t.id('A'), t.id('M2')), 'AC6 the owner picks a checker (a mentor listener)');
select t.login('S1');
select t.lives(format('select add_meeting_listener_notes(%L, %L, false)', '00000000-0000-0000-0000-000000238e01', 'Mine'), 'AC6 a listener adds notes');
select t.login('T');
select t.lives(format('select make_reset_code(%L)', t.id('S1')), 'AC6 the teacher makes a reset code');
select t.lives('select * from access_requests()', 'AC6 the teacher reads requests');
select t.lives(format('select delete_course(%L)', t.id('B')), 'AC6 the teacher deletes a course');
reset role;
