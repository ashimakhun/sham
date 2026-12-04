-- QA ARU-239: gaps in aru239_reassign_paid_course.test.sql.
-- - AC 5: after a move the previous accountant can no longer unselect the course, change its period or mark payments;
--   the new one can; another accountant can't take it (billing_taken); after a move to nobody anyone can take it.
-- - AC 6: a hidden course's owner who is an accountant can be chosen; a pending (unapproved) mentor can't.
-- - Edge "last save wins": an accountant takes a free course, then the teacher's choice is applied after it.
-- - AC 4: a move changes only accountant_id (selected_by, selected_at and the period stay).
-- - Security (ARU-154): fixed search_path, security definer, anon can't execute, authenticated can.
-- Fixture: teacher T; mentors M (owns A, H), N, M2, A3; student S1. N, M2 and A3 are accountants. H is hidden, owned
-- by M, with S1 as its only listener. A is paid and handled by N, B is paid and free.
select t.seed();
create function t.x(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru239qa-' || name)::uuid) $$;
grant execute on function t.x(text) to anon, authenticated, service_role;
create function t.xlogin(who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.x(who), 'role', 'authenticated')::text, false);
  set role authenticated;
end $$;
grant execute on function t.xlogin(text) to anon, authenticated;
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

insert into auth.users (id, email, raw_user_meta_data) values
  (t.x('A3'), 'q239a3@x.test', '{"full_name":"Acc Three"}'),
  (t.x('PM'), 'q239pm@x.test', '{"full_name":"Pending Mentor"}');
update profiles set access_status = 'approved', role = 'mentor', is_accountant = true where id = t.x('A3');
update profiles set role = 'mentor', is_accountant = true where id = t.x('PM');
update profiles set access_status = 'pending' where id = t.x('PM');
update profiles set is_accountant = true where id in (t.x('N'), t.x('M2'));
insert into courses (id, title, created_by, hidden) values (t.x('H'), 'Hidden', t.x('M'), true);
insert into course_members (course_id, user_id, added_by) values
  (t.x('A'), t.x('S1'), t.x('M')),
  (t.x('H'), t.x('S1'), t.x('M'));
insert into course_billing (course_id, start_day, end_day, selected_by) values
  (t.x('A'), 3, 7, t.x('N')),
  (t.x('B'), 2, 6, t.x('N')),
  (t.x('H'), 1, 5, t.x('T'));
update course_billing set accountant_id = null where course_id in (t.x('B'), t.x('H'));
select t.eq(pg_temp.acc(t.x('A')), t.x('N'), 'fixture: A is handled by N');

-- AC 4: only accountant_id changes.
create temp table before_move as select course_id, start_day, end_day, selected_by, selected_at from course_billing where course_id = t.x('A');
grant select on before_move to authenticated;
select t.xlogin('T');
select t.eq(pg_temp.re('A', 'M2'), 'no error', 'AC4 T moves A from N to M2');
reset role;
select t.eq((select count(*) from course_billing b join before_move o using (course_id)
             where (b.start_day, b.end_day, b.selected_by, b.selected_at) = (o.start_day, o.end_day, o.selected_by, o.selected_at)),
            1::bigint, 'AC4 the period, selected_by and selected_at stay');

-- AC 5: the previous accountant loses A, the new one has it, nobody else can take it.
select t.xlogin('N');
select t.eq(pg_temp.hint(format('delete from course_billing where course_id = %L', t.x('A'))), 'sham:billing_unselect_not_yours',
  'AC5 previous accountant N can''t unselect A');
select t.eq(t.affected(format('update course_billing set start_day = 1 where course_id = %L', t.x('A'))), 0::bigint,
  'AC5 previous accountant N can''t change A''s period');
select t.ok(pg_temp.hint(format('insert into course_payments (course_id, user_id, month) values (%L, %L, %L)',
  t.x('A'), t.x('S1'), '2026-12-01')) <> 'no error', 'AC5 previous accountant N can''t mark a payment on A');
select t.xlogin('A3');
select t.eq(pg_temp.hint(format('select take_paid_course(%L)', t.x('A'))), 'sham:billing_taken', 'AC5 A3 can''t take M2''s A');
select t.xlogin('M2');
select t.eq(t.affected(format('update course_billing set start_day = 4 where course_id = %L', t.x('A'))), 1::bigint,
  'AC5 new accountant M2 changes A''s period');
select t.lives(format('insert into course_payments (course_id, user_id, month) values (%L, %L, %L)', t.x('A'), t.x('S1'), '2026-12-01'),
  'AC5 new accountant M2 marks a payment on A');
reset role;
select t.eq(pg_temp.acc(t.x('A')), t.x('M2'), 'AC5 A is still M2''s');

-- AC 5: after a move to nobody, another accountant can take it («Взять себе»).
select t.xlogin('T');
select t.eq(pg_temp.re('A', null), 'no error', 'AC5 T moves A to nobody');
select t.xlogin('A3');
select t.lives(format('select take_paid_course(%L)', t.x('A')), 'AC5 A3 takes the free A');
reset role;
select t.eq(pg_temp.acc(t.x('A')), t.x('A3'), 'AC5 A is A3''s');

-- Edge: an accountant takes free B, then the teacher's choice is applied after it (the last save wins).
select t.xlogin('M2');
select t.lives(format('select take_paid_course(%L)', t.x('B')), 'edge: M2 takes B first');
select t.xlogin('T');
select t.eq(pg_temp.re('B', 'N'), 'no error', 'edge: then T gives B to N');
reset role;
select t.eq(pg_temp.acc(t.x('B')), t.x('N'), 'edge: the teacher''s later choice wins');

-- AC 6: hidden H (owner M, listener S1). M isn't an accountant yet: refused; with Accountant on, its owner is allowed.
select t.xlogin('T');
select t.eq(pg_temp.re('H', 'M'), 'sham:billing_reassign_not_accountant', 'AC6 owner M without Accountant is refused');
select t.eq(pg_temp.re('H', 'N'), 'sham:billing_reassign_not_accountant', 'AC6 N is no participant of hidden H: refused');
select t.eq(pg_temp.re('A', 'PM'), 'sham:billing_reassign_not_accountant', 'AC6 a pending mentor accountant is refused');
select t.lives(format('select set_accountant(%L, true)', t.x('M')), 'AC6 T turns Accountant on for M');
select t.eq(pg_temp.re('H', 'M'), 'no error', 'AC6 H''s owner M (accountant) can be chosen');
reset role;
select t.eq(pg_temp.acc(t.x('H')), t.x('M'), 'AC6 H is handled by its owner');
select t.eq(pg_temp.acc(t.x('A')), t.x('A3'), 'AC6 refusals left A unchanged');

-- Security (ARU-154).
select t.ok((select prosecdef from pg_proc where proname = 'reassign_paid_course'), 'security: security definer');
select t.ok((select proconfig::text like '%search_path=public%' from pg_proc where proname = 'reassign_paid_course'),
  'security: fixed search_path');
select t.ok(not has_function_privilege('anon', 'reassign_paid_course(uuid, uuid)', 'execute'), 'security: anon can''t execute');
select t.ok(has_function_privilege('authenticated', 'reassign_paid_course(uuid, uuid)', 'execute'), 'security: authenticated can');
