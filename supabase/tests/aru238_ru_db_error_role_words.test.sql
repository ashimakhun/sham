-- ARU-238: database errors with the old Russian role words raise `<code>_v2` instead (same SQL code, same English
-- message, same checks). Rules under test: supabase/migrations/0093_ru_db_error_role_words.sql.
-- Fixture: teacher T; mentors M (owns A), N (owns B), M2; students S1, S2, S3; P a pending mentor.
select t.seed();
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000238a1', 'p238@x.test', '{"full_name":"Pending Pat"}');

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

-- AC 1: representative errors.
select t.login('N');
select t.eq(pg_temp.err(format('select change_course_owner(%L, %L)', t.id('A'), t.id('N'))),
  '42501 sham:owner_change_owner_only_v2 Only the course''s owner or the teacher can change the owner.',
  'AC1 a mentor who isn''t the owner changes the owner: owner_change_owner_only_v2');
select t.eq(split_part(pg_temp.err(format('select set_accountant(%L, true)', t.id('M2'))), ' ', 2),
  'sham:only_teacher_accountant_v2', 'AC1 a mentor turns Accountant on: only_teacher_accountant_v2');
select t.eq(split_part(pg_temp.err(format('select complete_course(%L)', t.id('A'))), ' ', 2),
  'sham:course_complete_role_v2', 'AC1 a non-owner completes a course: course_complete_role_v2');
select t.eq(split_part(pg_temp.err(format('select remove_listener(%L, %L)', t.id('A'), t.id('S1'))), ' ', 2),
  'sham:listener_remove_owner_only_v2', 'AC1 a non-owner removes a listener: listener_remove_owner_only_v2');
select t.login('T');
select t.eq(split_part(pg_temp.err(format('select change_course_owner(%L, %L)', t.id('A'), t.id('S2'))), ' ', 2),
  'sham:owner_role_v2', 'AC1 a student made owner: owner_role_v2');
select t.eq(pg_temp.err(format('select set_user_role(%L, ''student'')', t.id('M'))),
  '23514 sham:owner_owns_courses_titles_v2 Mentor Max owns 1 course(s): Algebra. Reassign them first',
  'AC1 a mentor who owns courses made a student: owner_owns_courses_titles_v2, same message');
select t.eq(split_part(pg_temp.err(format('select set_user_role(%L, ''mentor'')', t.id('T'))), ' ', 2),
  'sham:teacher_role_locked_v2', 'AC1 the teacher''s role: teacher_role_locked_v2');
select t.login('S1');
select t.eq(split_part(pg_temp.err(format('select set_accountant(%L, true)', t.id('M2'))), ' ', 1), '42501',
  'AC1 the SQL code is unchanged');
reset role;
select t.eq(split_part(pg_temp.err(format('delete from auth.users where id = %L', t.id('T'))), ' ', 2),
  'sham:delete_teacher_v2', 'AC1 deleting the teacher''s account: delete_teacher_v2');
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000238a1', 'role', 'authenticated')::text, false);
set role authenticated;
select t.eq(split_part(pg_temp.err(format('select set_access_status(%L, ''approved'')', t.id('S1'))), ' ', 2),
  'sham:waiting_approval_v2', 'AC1 a pending account acts: waiting_approval_v2');

-- AC 1 negative: allowed callers still succeed.
select t.login('M');
select t.lives(format('select remove_listener(%L, %L)', t.id('A'), t.id('S3')), 'AC6 the owner still removes a listener (not a listener: no-op)');
select t.login('T');
select t.lives(format('select set_accountant(%L, true)', t.id('M2')), 'AC6 the teacher still turns Accountant on');
select t.lives(format('select change_course_owner(%L, %L)', t.id('A'), t.id('N')), 'AC6 the teacher still changes the owner');
reset role;

-- AC 5: no latest function body raises an old code any more.
select t.eq((
  select string_agg(p.proname || ':' || c, ', ' order by p.proname, c)
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
  cross join unnest(array['course_owner_staff', 'owner_role', 'owner_change_role', 'owner_not_accepted',
    'owner_change_owner_only', 'staff_only', 'discipline_owner_only', 'course_description_owner_only',
    'assign_homework_role', 'meeting_status_role', 'edit_meeting_role', 'notes_role', 'notes_add_role',
    'notes_edit_role', 'homework_checker_role', 'homework_checked_role', 'listener_remove_owner_only',
    'course_complete_role', 'course_reopen_role', 'homework_reminder_not_allowed', 'homework_reminder_checkers_only',
    'owner_owns_courses', 'owner_owns_courses_titles', 'delete_owns_courses', 'delete_teacher',
    'only_teacher_requests_action', 'only_teacher_requests', 'only_teacher_roles', 'only_teacher_delete_course',
    'only_teacher_delete_discipline', 'only_teacher_accountant', 'only_teacher_reset_code', 'report_teacher_only',
    'workspace_delete_teacher_only', 'teacher_locked', 'teacher_access_locked', 'teacher_role_locked',
    'teacher_exists', 'waiting_approval']) as c
  where p.prosrc like '%''sham:' || c || '''%'), null, 'AC5 no function raises an old code');
select t.ok((select count(*) from pg_proc where prosrc like '%_v2''%') >= 36, 'AC5 the redefined functions raise _v2 codes');
