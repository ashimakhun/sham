-- ARU-239: the teacher changes a paid course's accountant. Rules under test: supabase/migrations/0095_reassign_paid_course.sql.
-- Fixture (as the TEST DESIGN): teacher T; accountants A1 = N, A2 = M2, A3 (not a participant of hidden H); M is a
-- mentor without Accountant; S1 a student. P1 = A (paid, handled by N), P2 = B (paid, free), H (hidden, paid, owned by
-- M, N a listener), U = C (unpaid). X* live in another workspace.
select t.seed();
create function t.x(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru239-' || name)::uuid) $$;
grant execute on function t.x(text) to anon, authenticated, service_role;
create function t.xlogin(who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.x(who), 'role', 'authenticated')::text, false);
  set role authenticated;
end $$;
grant execute on function t.xlogin(text) to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  (t.x('A3'), 'a3@x.test', '{"full_name":"Acc Three"}'),
  (t.x('UM'), 'um@x.test', '{"full_name":"Unapproved Mentor"}');
update profiles set access_status = 'approved', role = 'mentor', is_accountant = true where id = t.x('A3');
update profiles set role = 'mentor', is_accountant = true where id = t.x('UM');
update profiles set access_status = 'pending' where id = t.x('UM');
update profiles set is_accountant = true where id in (t.x('N'), t.x('M2'));
insert into courses (id, title, created_by) values (t.x('C'), 'Chemistry', t.x('T'));
insert into courses (id, title, created_by, hidden) values (t.x('H'), 'Hidden', t.x('M'), true);
insert into course_members (course_id, user_id, added_by) values
  (t.x('A'), t.x('S1'), t.x('M')),
  (t.x('H'), t.x('N'), t.x('M')),
  (t.x('H'), t.x('S1'), t.x('M'));
insert into course_billing (course_id, start_day, end_day, selected_by) values
  (t.x('A'), 3, 7, t.x('N')),
  (t.x('H'), 1, 5, t.x('N'));
insert into course_billing (course_id, start_day, end_day, selected_by, accountant_id) values (t.x('B'), 2, 6, t.x('M2'), null);
update course_billing set accountant_id = null where course_id = t.x('B');
insert into course_payments (course_id, user_id, month, marked_by) values (t.x('A'), t.x('S1'), '2026-11-01', t.x('N'));

-- Another workspace with its own accountant.
insert into workspaces (id, name, created_at) values (t.x('W2'), 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values (t.x('XA'), 'xa@x.test', '{"full_name":"Xo Accountant"}');
update profiles set workspace_id = t.x('W2') where id = t.x('XA');
update profiles set access_status = 'approved', role = 'mentor', is_accountant = true where id = t.x('XA');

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
create function pg_temp.re(course text, target text) returns text language sql as $$
  select pg_temp.hint(format('select reassign_paid_course(%L, %L)', t.x(course), case when target is null then null else t.x(target) end))
$$;
grant execute on function pg_temp.re(text, text) to authenticated, anon;

select t.eq(pg_temp.acc(t.x('A')), t.x('N'), 'fixture: A is handled by N');
select t.eq(pg_temp.acc(t.x('B')), null::uuid, 'fixture: B is free');

-- AC 4: the teacher moves A from N to M2, then to nobody, then back to N.
select t.xlogin('T');
select t.eq(pg_temp.re('A', 'M2'), 'no error', 'AC4 T moves A to M2');
select t.eq(pg_temp.acc(t.x('A')), t.x('M2'), 'AC4 A is handled by M2');
select t.eq(pg_temp.re('A', null), 'no error', 'AC4 T moves A to «Без бухгалтера»');
select t.eq(pg_temp.acc(t.x('A')), null::uuid, 'AC4 A is free');
select t.eq(pg_temp.re('A', 'N'), 'no error', 'AC4 T moves A back to N');
select t.eq(pg_temp.acc(t.x('A')), t.x('N'), 'AC4 A is N''s again');
select t.eq(pg_temp.re('A', 'N'), 'no error', 'AC4 the same accountant again: no error');
select t.eq(pg_temp.re('B', null), 'no error', 'AC4 «Без бухгалтера» again on a free course: no error');
select t.eq(pg_temp.re('B', 'M2'), 'no error', 'AC4 T gives free B to M2');
reset role;
select t.eq(pg_temp.acc(t.x('B')), t.x('M2'), 'AC4 B is handled by M2');
select t.eq((select start_day || '-' || end_day || ' ' || selected_by::text from course_billing where course_id = t.x('A')),
  '3-7 ' || t.x('N')::text, 'AC4 the period and selected_by stay');
select t.eq((select count(*) from course_payments where course_id = t.x('A')), 1::bigint, 'AC4 the payment history stays');

-- AC 5: the new accountant gets the payments, the previous one loses them.
select t.xlogin('T');
select t.eq(pg_temp.re('A', 'M2'), 'no error', 'AC5 T moves A to M2');
select t.xlogin('M2');
select t.lives(format('insert into course_payments (course_id, user_id, month) values (%L, %L, %L)', t.x('A'), t.x('S1'), '2026-12-01'),
  'AC5 M2 now marks A''s listeners');
select t.xlogin('N');
select t.eq(t.affected(format('delete from course_payments where course_id = %L', t.x('A'))), 0::bigint, 'AC5 N no longer changes A''s payments');
select t.eq((select accountant_id from course_billing where course_id = t.x('A')), t.x('M2'), 'AC5 N sees A is handled by M2');

-- AC 6: only an approved mentor accountant who can see the course.
select t.xlogin('T');
select t.eq(pg_temp.re('A', 'M'), 'sham:billing_reassign_not_accountant', 'AC6 a mentor without Accountant is refused');
select t.eq(pg_temp.re('A', 'S1'), 'sham:billing_reassign_not_accountant', 'AC6 a student is refused');
select t.eq(pg_temp.re('A', 'T'), 'sham:billing_reassign_not_accountant', 'AC6 the teacher is refused');
select t.eq(pg_temp.re('A', 'UM'), 'sham:billing_reassign_not_accountant', 'AC6 an unapproved mentor accountant is refused');
select t.eq(pg_temp.re('A', 'XA'), 'sham:billing_reassign_not_accountant', 'AC6 an accountant of another workspace is refused');
select t.eq(pg_temp.re('A', 'NOBODY'), 'sham:billing_reassign_not_accountant', 'AC6 an unknown id is refused');
select t.eq(pg_temp.re('H', 'A3'), 'sham:billing_reassign_not_accountant', 'AC6 A3 can''t see hidden H: refused');
select t.eq(pg_temp.re('H', 'M2'), 'sham:billing_reassign_not_accountant', 'AC6 M2 can''t see hidden H: refused');
select t.eq(pg_temp.re('A', 'A3'), 'no error', 'AC6 A3 can see visible A');
select t.eq(pg_temp.re('H', null), 'no error', 'AC6 H to nobody');
select t.eq(pg_temp.re('H', 'N'), 'no error', 'AC6 H to its listener N');
reset role;
select t.eq(pg_temp.acc(t.x('H')), t.x('N'), 'AC6 H is handled by N');
select t.eq(pg_temp.acc(t.x('A')), t.x('A3'), 'AC6 a refused move keeps the accountant');

-- AC 7: anyone but the teacher is refused.
select t.xlogin('N');
select t.eq(pg_temp.re('A', 'N'), 'sham:billing_reassign_teacher_only', 'AC7 accountant N is refused');
select t.xlogin('A3');
select t.eq(pg_temp.re('A', null), 'sham:billing_reassign_teacher_only', 'AC7 the course''s own accountant is refused');
select t.xlogin('M');
select t.eq(pg_temp.re('A', 'N'), 'sham:billing_reassign_teacher_only', 'AC7 a mentor is refused');
select t.xlogin('S1');
select t.eq(pg_temp.re('A', 'N'), 'sham:billing_reassign_teacher_only', 'AC7 a student is refused');
select t.xlogin('UM');
select t.eq(pg_temp.re('A', 'N'), 'sham:billing_reassign_teacher_only', 'AC7 an unapproved user is refused');
reset role;
select t.eq(pg_temp.acc(t.x('A')), t.x('A3'), 'AC7 A is unchanged');
set role anon;
select t.throws(format('select reassign_paid_course(%L, null)', t.x('A')), '42501', 'AC7 anon can''t call it');
reset role;

-- AC 8: an unpaid course (never paid, or unselected meanwhile).
select t.xlogin('T');
select t.eq(pg_temp.re('C', 'N'), 'sham:billing_reassign_not_paid', 'AC8 unpaid C is refused');
select t.eq(pg_temp.re('C', null), 'sham:billing_reassign_not_paid', 'AC8 unpaid C to nobody is refused');
select t.xlogin('A3');
select t.lives(format('delete from course_billing where course_id = %L', t.x('A')), 'AC8 A3 unselects A');
select t.xlogin('T');
select t.eq(pg_temp.re('A', 'M2'), 'sham:billing_reassign_not_paid', 'AC8 T choosing M2 after the unselect is refused');
reset role;
select t.eq((select count(*) from course_billing where course_id = t.x('A')), 0::bigint, 'AC8 nothing is created');

-- The teacher of another workspace can't touch this workspace's course.
update profiles set is_accountant = false where id = t.x('XA');
update profiles set role = 'teacher' where id = t.x('XA');
select t.xlogin('XA');
select t.eq(pg_temp.re('B', null), 'sham:billing_reassign_not_paid', 'workspace: another workspace''s teacher is refused');
reset role;
select t.eq(pg_temp.acc(t.x('B')), t.x('M2'), 'workspace: B is unchanged');

-- Edge: the chosen accountant was turned off first: refused, the course keeps its accountant.
select t.xlogin('T');
select t.lives(format('select set_accountant(%L, false)', t.x('A3')), 'edge: T turns A3 off');
select t.eq(pg_temp.re('B', 'A3'), 'sham:billing_reassign_not_accountant', 'edge: moving B to A3 is refused');
reset role;
select t.eq(pg_temp.acc(t.x('B')), t.x('M2'), 'edge: B keeps M2');
