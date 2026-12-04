-- QA ARU-223 (homework checkers, part 1): gaps in aru223_homework_checkers.test.sql. Rules: 0088_homework_checkers.sql.
-- Fixture (t.seed) plus: A (owner M) has listeners S1 (student), N and M2 (mentors); B (owner N) has listener M2.
-- HW_A2 (S1 in A, already checked by M) gets a PDF. Hidden course H (owner M, listener M2); course TC owned by the
-- teacher (listener N); a second workspace W2 with its own teacher XT.
select t.seed();
create function t.q(n text) returns uuid language sql immutable as $$ select md5('aru223qa' || n)::uuid $$;
grant execute on function t.q(text) to anon, authenticated;
create function t.qlogin(who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.q(who), 'role', 'authenticated')::text, false);
  set role authenticated;
end $$;
grant execute on function t.qlogin(text) to anon, authenticated;
create function t.hint(sql text) returns text language plpgsql as $$
declare h text;
begin
  execute sql;
  return null;
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return coalesce(nullif(h, ''), sqlstate);
end $$;
grant execute on function t.hint(text) to anon, authenticated;
-- Checker rows, read past RLS.
create function t.rows(course uuid) returns bigint language sql security definer set search_path = public as $$
  select count(*) from course_homework_checkers where course_id = course
$$;
grant execute on function t.rows(uuid) to authenticated;

insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')),
  (t.id('A'), t.id('N'), t.id('M')),
  (t.id('A'), t.id('M2'), t.id('M')),
  (t.id('B'), t.id('M2'), t.id('N'));
insert into storage.objects (bucket_id, name, owner) values
  ('homework-files', t.id('S1') || '/' || t.id('HW_A2') || '/file.pdf', t.id('S1'));
insert into homework_pdfs (homework_id, path, name, size) values
  (t.id('HW_A2'), t.id('S1') || '/' || t.id('HW_A2') || '/file.pdf', 'file.pdf', 100);
insert into courses (id, title, created_by, hidden) values (t.q('H'), 'Secret', t.id('M'), true);
insert into course_members (course_id, user_id, added_by) values (t.q('H'), t.id('M2'), t.id('M'));
insert into courses (id, title, created_by) values (t.q('TC'), 'Teacher course', t.id('T'));
insert into course_members (course_id, user_id, added_by) values (t.q('TC'), t.id('N'), t.id('T')), (t.q('TC'), t.id('S2'), t.id('T'));
insert into homework (id, student_id, course_id, title, status) values (t.q('HW_TC'), t.id('S2'), t.q('TC'), 'TC one', 'submitted');

-- Security: functions, grants, direct writes. ------------------------------------------------------------------------
select t.ok((select bool_and(prosecdef and 'search_path=public' = any(proconfig)) from pg_proc
  where proname in ('set_homework_checker', 'checks_course_homework', 'manages_course_listeners', 'drop_homework_checker_rows',
                    'can_read_listener_homework_file', 'can_delete_listener_homework_file', 'listener_homework_file_courses')),
  'ARU-154: every new function is security definer with search_path = public');
select t.ok(not has_function_privilege('anon', 'set_homework_checker(uuid, uuid, boolean)', 'execute'), 'ARU-154: anon can''t pick checkers');
select t.ok(not has_function_privilege('anon', 'checks_course_homework(uuid)', 'execute'), 'ARU-154: anon can''t run checks_course_homework');
select t.ok(not has_function_privilege('anon', 'manages_course_listeners(uuid)', 'execute'), 'ARU-154: anon can''t run manages_course_listeners');
select t.ok(not has_function_privilege('authenticated', 'listener_homework_file_courses(text, text)', 'execute'),
  'the internal file-to-course lookup isn''t callable from the API');
select t.ok(not has_function_privilege('authenticated', 'drop_homework_checker_rows()', 'execute'), 'the trigger function isn''t callable');
select t.ok(not has_table_privilege('anon', 'course_homework_checkers', 'select'), 'anon can''t read checkers');
select t.login(null);
select t.throws($$select set_homework_checker(t.id('A'), t.id('M2'), true)$$, '42501', 'AC1 anon is refused');
select t.login('M');
select t.throws($$insert into course_homework_checkers (course_id, user_id) values (t.id('A'), t.id('M2'))$$, '42501',
  'AC1 even the owner can''t insert a checker row directly');
reset role;
insert into course_homework_checkers (course_id, user_id, added_by) values (t.id('A'), t.id('N'), t.id('M'));
select t.login('M');
select t.throws($$delete from course_homework_checkers where course_id = t.id('A')$$, '42501', 'AC1 the owner can''t delete rows directly');
select t.throws($$update course_homework_checkers set added_by = auth.uid()$$, '42501', 'AC1 the owner can''t update rows directly');

-- AC 1: who may pick, and whom. ---------------------------------------------------------------------------------------
select t.eq(t.hint($$select set_homework_checker(gen_random_uuid(), t.id('M2'), true)$$), 'sham:course_not_found', 'edge: unknown course');
select t.eq(t.hint($$select set_homework_checker(t.id('A'), t.id('M'), true)$$), 'sham:homework_checker_mentor_listener',
  'AC1 the owner (not a listener) can''t make themselves a checker');
select t.eq(t.hint($$select set_homework_checker(t.id('A'), t.id('T'), true)$$), 'sham:homework_checker_mentor_listener',
  'edge: the teacher is never a listener, so never a checker');
select t.eq(t.hint($$select set_homework_checker(t.id('A'), t.id('S2'), true)$$), 'sham:homework_checker_mentor_listener',
  'AC1 a student who isn''t a listener can''t be picked');
select t.eq(t.hint($$select set_homework_checker(t.id('A'), gen_random_uuid(), true)$$), 'sham:homework_checker_mentor_listener',
  'edge: an unknown user can''t be picked');
select t.lives($$select set_homework_checker(t.id('A'), t.id('S1'), false)$$, 'AC1 turning off someone who isn''t a checker is a no-op');
select t.lives($$select set_homework_checker(t.id('A'), t.id('M2'), true)$$, 'AC1 owner M picks M2');
select t.lives($$select set_homework_checker(t.id('A'), t.id('M2'), true)$$, 'AC1 picking again is a safe retry');
select t.eq(t.rows(t.id('A')), 2::bigint, 'AC1 A has two checkers (N, M2), no duplicate');
select t.eq((select added_by from course_homework_checkers where course_id = t.id('A') and user_id = t.id('M2')), t.id('M'),
  'AC1 added_by is the caller');
select t.eq((select count(*) from course_homework_checkers where workspace_id <> default_workspace()), 0::bigint,
  'workspace: the row gets the workspace');
select t.login('N');
select t.eq(t.hint($$select set_homework_checker(t.id('A'), t.id('M2'), false)$$), 'sham:homework_checker_role_v2',
  'AC1 checker N (not owner) can''t remove another checker');
select t.login('S1');
select t.eq(t.hint($$select set_homework_checker(t.id('A'), t.id('M2'), false)$$), 'sham:homework_checker_role_v2',
  'AC1 a student listener is refused');

-- AC 2: who reads the checker rows (the app shows the mark only to owner, teacher, checkers). --------------------------
select t.login('M');
select t.eq((select count(*) from course_homework_checkers where course_id = t.id('A')), 2::bigint, 'AC2 owner reads A''s checkers');
select t.login('T');
select t.eq((select count(*) from course_homework_checkers where course_id = t.id('A')), 2::bigint, 'AC2 teacher reads A''s checkers');
select t.login('S2');
select t.eq((select count(*) from course_homework_checkers), 0::bigint, 'a student in no course with checkers reads none');

-- AC 4 / AC 5: a checker of A only. -----------------------------------------------------------------------------------
select t.login('M2');
select t.eq((select count(*) from homework where course_id = t.id('B')), 0::bigint, 'AC5 checker of A, listener of B: sees none of B');
select t.eq(t.affected($$update homework set status = 'checked', checked_by = auth.uid() where id = t.id('HW_B1')$$), 0::bigint,
  'AC5 checker of A can''t check B''s homework');
select t.eq((select count(*) from storage.objects where bucket_id = 'homework'), 1::bigint, 'AC4 checker M2 opens A''s photo, not B''s');
select t.eq((select count(*) from homework_pdfs), 1::bigint, 'AC4 checker M2 reads the PDF row');
select t.eq((select count(*) from storage.objects where bucket_id = 'homework-files'), 1::bigint, 'AC4 checker M2 opens the PDF file');
select t.throws($$update homework set status = 'checked', checked_by = t.id('M') where id = t.id('HW_A1')$$, '42501',
  'AC4 a checker can''t sign a check with someone else''s name');
select t.eq(t.hint($$select * from listener_homework_pdfs(t.id('A'), t.id('S1'))$$), 'sham:listener_remove_owner_only_v2',
  'AC5 a checker can''t list a listener''s PDFs (owner/teacher only)');
select t.eq(t.affected($$delete from storage.objects where bucket_id = 'homework-files'$$), 0::bigint, 'AC5 a checker can''t delete the PDF');
select t.eq(t.hint($$select change_course_owner(t.id('A'), t.id('M2'))$$), 'sham:owner_change_owner_only_v2', 'AC8 a checker can''t change the owner');
select t.lives($$insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S3'), auth.uid())$$,
  'AC9 a checker still adds listeners');
select t.eq(t.hint($$select remove_listener(t.id('A'), t.id('S3'))$$), 'sham:listener_remove_owner_only_v2', 'AC9 but can''t remove them');

-- Teacher-owned course: owner = teacher; a mentor checker works the same. ---------------------------------------------
select t.login('M');
select t.eq((select count(*) from homework where course_id = t.q('TC')), 0::bigint, 'edge: another mentor sees none of the teacher''s course');
select t.eq(t.hint($$select set_homework_checker(t.q('TC'), t.id('N'), true)$$), 'sham:homework_checker_role_v2',
  'edge: a mentor can''t pick checkers on the teacher''s course');
select t.login('N');
select t.eq((select count(*) from homework where course_id = t.q('TC')), 0::bigint, 'AC3 listener N sees none before being picked');
select t.login('T');
select t.lives($$select set_homework_checker(t.q('TC'), t.id('N'), true)$$, 'edge: the teacher (owner) picks N');
select t.login('N');
select t.eq((select count(*) from homework where course_id = t.q('TC')), 1::bigint, 'edge: N checks the teacher''s course now');
select t.eq(t.affected($$update homework set status = 'checked', checked_by = auth.uid() where id = t.q('HW_TC')$$), 1::bigint,
  'edge: N checks it');

-- Hidden course: hidden-course rules still apply; a stranger gets "not found", not a hint that it exists. -------------
select t.login('N');
select t.eq(t.hint($$select set_homework_checker(t.q('H'), t.id('M2'), true)$$), 'sham:course_not_found',
  'edge hidden: a mentor outside H gets "not found"');
select t.login('M');
select t.lives($$select set_homework_checker(t.q('H'), t.id('M2'), true)$$, 'edge hidden: owner M picks M2 on H');
select t.login('N');
select t.eq((select count(*) from course_homework_checkers where course_id = t.q('H')), 0::bigint, 'edge hidden: N reads no H checker rows');
select t.login('M2');
select t.eq((select count(*) from course_homework_checkers where course_id = t.q('H')), 1::bigint, 'edge hidden: checker M2 reads their row');

-- Completed course (ARU-197): checkers still change, homework is still checked. ---------------------------------------
reset role;
update courses set completed_at = now(), completed_by = t.id('M') where id = t.id('A');
select t.login('M');
select t.lives($$select set_homework_checker(t.id('A'), t.id('N'), false)$$, 'edge completed: owner removes checker N');
select t.lives($$select set_homework_checker(t.id('A'), t.id('N'), true)$$, 'edge completed: and picks N again');
select t.login('M2');
select t.eq(t.affected($$update homework set status = 'checked', checked_by = auth.uid() where id = t.id('HW_A1')$$), 1::bigint,
  'edge completed: checker M2 still checks');
reset role;
update courses set completed_at = null, completed_by = null where id = t.id('A');

-- Workspaces: a teacher of another workspace can't see or touch A's checkers. -----------------------------------------
insert into workspaces (id, name, created_at) values (t.q('W2'), 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values (t.q('XT'), 'q223xt@x.test', '{"full_name":"Xena Teacher"}');
update profiles set workspace_id = t.q('W2'), access_status = 'approved' where id = t.q('XT');
update profiles set role = 'teacher' where id = t.q('XT');
select t.qlogin('XT');
select t.eq((select count(*) from course_homework_checkers), 0::bigint, 'workspace: W2''s teacher reads no W1 checkers');
select t.eq(t.hint($$select set_homework_checker(t.id('A'), t.id('S1'), false)$$), 'sham:course_not_found',
  'workspace: W2''s teacher can''t unpick in W1');
select t.eq(t.hint($$select set_homework_checker(t.id('A'), t.id('M2'), false)$$), 'sham:course_not_found',
  'workspace: W2''s teacher can''t remove a W1 checker');
reset role;
select t.eq(t.rows(t.id('A')), 2::bigint, 'workspace: A still has both checkers');

-- AC 7: mentor -> student -> mentor again does not bring the checker rows back. --------------------------------------
select t.login('N');
select t.lives($$select change_course_owner(t.id('B'), t.id('T'))$$, 'setup: N hands B to the teacher (owners can''t become students)');
select t.login('T');
select t.lives($$select set_user_role(t.id('N'), 'student')$$, 'AC7 N made a student');
select t.lives($$select set_user_role(t.id('N'), 'mentor')$$, 'AC7 N made a mentor again');
reset role;
select t.eq((select count(*) from course_homework_checkers where user_id = t.id('N')), 0::bigint,
  'AC7 N''s checker rows (A, TC) are gone and don''t come back');
select t.login('N');
select t.eq((select count(*) from homework where course_id in (t.id('A'), t.q('TC'))), 0::bigint, 'AC7 N sees no homework of A or TC');

-- Deleted account: the checker's rows go; their checks stay on the homework with no name. -----------------------------
reset role;
delete from auth.users where id = t.id('M2');
select t.eq((select count(*) from course_homework_checkers where user_id = t.id('M2')), 0::bigint, 'edge deleted: M2''s checker rows are gone');
select t.eq((select status::text || ':' || coalesce(checked_by::text, 'deleted') from homework where id = t.id('HW_A1')),
  'checked:deleted', 'edge deleted: the check stays, with no checker (shown as "Deleted account")');

-- Course deleted: its checker rows go with it. -----------------------------------------------------------------------
delete from courses where id = t.q('H');
select t.eq(t.rows(t.q('H')), 0::bigint, 'edge: deleting a course removes its checker rows');
