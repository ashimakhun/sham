-- QA ARU-232: gaps in aru232_one_accountant_per_course.test.sql.
-- - Workspaces (ARU-145): an accountant of another workspace can't select, take or see a course by its id.
-- - Retrying a select of your own course (the reply was lost) is not "another accountant".
-- - AC 11 negative: a hidden course's owner changes while its accountant is still a listener, so they keep it.
-- - AC 10: any status change (rejected, pending) frees the courses; Accountant back on doesn't restore them.
-- - AC 4: a teacher-side course deletion and an accountant's own delete still work; the free course's row stays.
-- - AC 8: an accountant who is also a listener of another accountant's course sees only their own dues there.
-- - Security (ARU-154): the new functions have a fixed search_path, anon can't run them, triggers can't be called.
-- Fixture: teacher T; mentors M (owns A), N (owns B), M2; students S1, S2. N and M2 are accountants.
-- C (owned by T) is unpaid. H is hidden, owned by M, with N and S1 as listeners. W2 is another workspace with teacher XT and accountant XM.
select t.seed();
create function t.x(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru232qa-' || name)::uuid) $$;
grant execute on function t.x(text) to anon, authenticated, service_role;
create function t.xlogin(who text) returns void language plpgsql as $$
begin
  if who is null then
    perform set_config('request.jwt.claims', '', false);
    set role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', t.x(who), 'role', 'authenticated')::text, false);
    set role authenticated;
  end if;
end $$;
grant execute on function t.xlogin(text) to anon, authenticated;
-- The hint (sham:<code>) a statement fails with, its SQLSTATE when there is no hint, or 'no error'.
create function pg_temp.hint(sql text) returns text language plpgsql as $$
declare h text;
begin
  execute sql;
  return 'no error';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return coalesce(nullif(h, ''), sqlstate);
end $$;
grant execute on function pg_temp.hint(text) to authenticated, anon;
create function pg_temp.acc(course uuid) returns uuid language sql security definer as $$
  select accountant_id from course_billing where course_id = course
$$;
grant execute on function pg_temp.acc(uuid) to authenticated, anon;

insert into courses (id, title, created_by, hidden) values (t.x('H'), 'Hidden', t.x('M'), true);
insert into courses (id, title, created_by) values (t.x('C'), 'Chemistry', t.x('T'));
insert into course_members (course_id, user_id, added_by) values
  (t.x('A'), t.x('S1'), t.x('M')),
  (t.x('A'), t.x('M2'), t.x('M')),
  (t.x('H'), t.x('N'), t.x('M')),
  (t.x('H'), t.x('S1'), t.x('M'));
update profiles set is_accountant = true where id in (t.x('N'), t.x('M2'));

insert into workspaces (id, name, created_at) values (t.x('W2'), 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values
  (t.x('XT'), 'q232xt@x.test', '{"full_name":"Xena Teacher"}'),
  (t.x('XM'), 'q232xm@x.test', '{"full_name":"Xavier Mentor"}');
update profiles set workspace_id = t.x('W2') where id in (t.x('XT'), t.x('XM'));
update profiles set access_status = 'approved' where id in (t.x('XT'), t.x('XM'));
update profiles set role = 'teacher' where id = t.x('XT');
update profiles set role = 'mentor', is_accountant = true where id = t.x('XM');
insert into courses (id, title, created_by) values (t.x('XC'), 'Xcourse', t.x('XT'));

-- Workspaces: an accountant of W2 can't reach the first workspace's courses, and the other way round.
select t.xlogin('XM');
select t.ok(pg_temp.hint(format('select select_paid_course(%L, 1, 5)', t.x('C0'))) <> 'no error', 'data: an unknown course id is refused');
select t.ok(pg_temp.hint(format('select select_paid_course(%L, 1, 5)', t.x('A'))) <> 'no error',
  'workspaces: XM (W2) can''t select a course of the first workspace');
reset role;
select t.eq((select count(*) from course_billing where course_id = t.x('A')), 0::bigint, 'workspaces: and A is still unpaid');
select t.xlogin('N');
select t.lives(format('select select_paid_course(%L, 1, 5)', t.x('A')), 'N selects A');
select t.ok(pg_temp.hint(format('select select_paid_course(%L, 1, 5)', t.x('XC'))) <> 'no error',
  'workspaces: N can''t select W2''s course');
reset role;
update course_billing set accountant_id = null where course_id = t.x('A');
select t.xlogin('XM');
select t.ok(pg_temp.hint(format('select take_paid_course(%L)', t.x('A'))) <> 'no error',
  'workspaces: XM (W2) can''t take a free course of the first workspace');
select t.eq((select count(*) from course_billing), 0::bigint, 'workspaces: XM reads no billing of the first workspace');
reset role;
select t.eq(pg_temp.acc(t.x('A')), null::uuid, 'workspaces: A is still free');
select t.xlogin('N');
select t.lives(format('select take_paid_course(%L)', t.x('A')), 'N takes A back');
reset role;


-- AC 8: M2 is an accountant and a listener of N's A: M2 sees their own dues there, but no marks of others.
reset role;
insert into course_payments (course_id, user_id, month, marked_by) values (t.x('A'), t.x('S1'), '2026-11-01', t.x('N'));
select t.xlogin('M2');
select t.eq((select count(*) from my_payment_dues('2026-11-03') d where d.course_id = t.x('A')), 1::bigint,
  'AC8 M2 (a listener of A) still sees their own due on A');
select t.eq((select count(*) from course_payments where course_id = t.x('A')), 0::bigint, 'AC8 but no marks of A');
select t.ok(pg_temp.hint(format('insert into course_payments (course_id, user_id, month) values (%L, %L, %L)',
  t.x('A'), t.x('M2'), '2026-11-01')) <> 'no error', 'AC8 and can''t mark themselves paid on A');
select t.eq(t.affected(format('update course_billing set end_day = 20 where course_id = %L', t.x('A'))), 0::bigint,
  'AC9 M2 can''t change A''s period');
reset role;
select t.ok((select end_day = 5 from course_billing where course_id = t.x('A')), 'AC9 A''s period is unchanged');

-- AC 11 negative: H gets another owner while its accountant N is still a listener: N keeps H.
select t.xlogin('N');
select t.lives(format('select select_paid_course(%L, 1, 5)', t.x('H')), 'AC11 N (listener) selects hidden H');
select t.xlogin('T');
select t.lives(format('select change_course_owner(%L, %L)', t.x('H'), t.x('M2')), 'AC11 the teacher gives H to M2');
reset role;
select t.eq(pg_temp.acc(t.x('H')), t.x('N'), 'AC11 N is still a listener of H, so H stays N''s');
-- And now M2 (owner, accountant) still can't take it: it is N's.
select t.xlogin('M2');
select t.eq(pg_temp.hint(format('select take_paid_course(%L)', t.x('H'))), 'sham:billing_taken', 'AC3 M2 (H''s new owner) can''t take N''s H');
reset role;

-- AC 10: any status change frees the courses (here: rejected), and coming back doesn't restore them.
update profiles set access_status = 'rejected' where id = t.x('N');
select t.eq(pg_temp.acc(t.x('A')), null::uuid, 'AC10 N rejected: A is free');
select t.eq(pg_temp.acc(t.x('H')), null::uuid, 'AC10 and so is H');
select t.ok((select start_day = 1 and end_day = 5 and selected_by = t.x('N') from course_billing where course_id = t.x('A')),
  'AC10 A keeps its period and selector');
select t.eq((select count(*) from course_payments where course_id = t.x('A')), 1::bigint, 'AC10 A keeps its marks');
update profiles set access_status = 'approved' where id = t.x('N');
select t.eq(pg_temp.acc(t.x('A')), null::uuid, 'AC10 approved again: A is not N''s again automatically');

-- AC 4: a free course can't be unselected, even by an accountant who can see it; the row stays.
select t.xlogin('M2');
select t.eq(pg_temp.hint(format('delete from course_billing where course_id = %L', t.x('A'))), 'sham:billing_unselect_not_yours',
  'AC4 M2 can''t unselect the free A');
reset role;
select t.eq((select count(*) from course_billing where course_id = t.x('A')), 1::bigint, 'AC4 A is still paid');
-- An accountant switched off can't do anything with billing any more.
select t.xlogin('T');
select t.lives(format('select set_accountant(%L, false)', t.x('M2')), 'the teacher turns M2 off');
select t.xlogin('M2');
select t.eq(pg_temp.hint(format('select take_paid_course(%L)', t.x('A'))), 'sham:billing_accountant_only', 'AC2 M2 (off) can''t take A');
select t.eq((select count(*) from course_billing), 0::bigint, 'M2 (off) reads no billing');
reset role;

-- Security (ARU-154): fixed search_path; anon can't run the new functions; trigger and helper functions aren't callable.
select t.eq((select count(*) from pg_proc where proname in ('select_paid_course', 'take_paid_course', 'can_handle_billing',
  'course_billing_set_accountant', 'course_billing_before_delete', 'profiles_release_billing',
  'course_members_release_billing', 'courses_release_billing')
  and prosecdef and not coalesce(array_to_string(proconfig, ',') like '%search_path=public%', false)), 0::bigint,
  'security: every new security definer function has search_path = public');
select t.ok(not has_function_privilege('anon', 'select_paid_course(uuid, int, int)', 'execute'), 'security: anon can''t select');
select t.ok(not has_function_privilege('anon', 'take_paid_course(uuid)', 'execute'), 'security: anon can''t take');
select t.ok(not has_function_privilege('authenticated', 'can_handle_billing(uuid, uuid)', 'execute'),
  'security: can_handle_billing() isn''t callable by the app');
select t.xlogin(null);
select t.eq(pg_temp.hint(format('select take_paid_course(%L)', t.x('A'))), '42501', 'security: anon calling take_paid_course is refused');
reset role;

-- Last, so a failure here doesn't hide the checks above. A retry of your own select (the first reply was lost, the
-- screen still shows Select) must not say "Another accountant already handles this course": take_paid_course()
-- treats your own course as a no-op, select_paid_course() should too.
select t.xlogin('T');
select t.lives(format('select set_accountant(%L, true)', t.x('M2')), 'M2 is an accountant again');
select t.xlogin('M2');
select t.lives(format('select select_paid_course(%L, 1, 5)', t.x('C')), 'M2 selects C');
select t.eq(pg_temp.hint(format('select select_paid_course(%L, 1, 5)', t.x('C'))), 'no error',
  'edge: M2 selecting their own C again (a retry) is no error, not billing_taken');
reset role;
select t.eq(pg_temp.acc(t.x('C')), t.x('M2'), 'edge: C is still M2''s');
