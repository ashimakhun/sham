-- ARU-260: the course owner, and the teacher on any course in their workspace, renames a course.
-- Rules under test: supabase/migrations/0097_course_title.sql.
-- Fixture: teacher T; mentors M (owns A), N (owns B), M2 (listener of A, owns nothing); students S1 (listener of A),
-- S2 (in nothing); P is a pending mentor; H is a hidden course owned by N. A second workspace has teacher XT.
select t.seed();
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M')), (t.id('A'), t.id('M2'), t.id('M'));
insert into courses (id, title, description, created_by, hidden)
  values ('00000000-0000-0000-0000-0000002600c1', 'Hidden one', 'secret', t.id('N'), true);
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000002600a1', 'p260@x.test', '{"full_name":"Pending Pat"}');
update profiles set role = 'mentor' where id = '00000000-0000-0000-0000-0000002600a1'; -- still pending

create function pg_temp.as_pending() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000002600a1","role":"authenticated"}', false);
  execute 'set role authenticated';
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
grant execute on function pg_temp.err(text) to authenticated, anon;
create function pg_temp.set(course uuid, txt text) returns text language sql as $$
  select pg_temp.err(format('select set_course_title(%L, %L)', course, txt))
$$;
grant execute on function pg_temp.set(uuid, text) to authenticated, anon;
create function pg_temp.title_of(course uuid) returns text language sql security definer as $$
  select title from public.courses where id = course
$$;
grant execute on function pg_temp.title_of(uuid) to authenticated, anon;

-- Data: security definer with search_path, run only by authenticated.
select t.ok((select prosecdef and proconfig::text like '%search_path=public%' from pg_proc where proname = 'set_course_title'),
  'data: security definer with search_path');
select t.ok(not has_function_privilege('anon', 'set_course_title(uuid, text)', 'execute'), 'data: anon cannot run it');
select t.ok(not has_function_privilege('public', 'set_course_title(uuid, text)', 'execute'), 'data: public cannot run it');
select t.ok(has_function_privilege('authenticated', 'set_course_title(uuid, text)', 'execute'), 'data: authenticated can');

-- AC 3: the owner renames; the name is trimmed; the description is untouched.
reset role;
create temp table before_desc as select description from courses where id = t.id('A');
grant select on before_desc to authenticated;
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), E'  Algebra 2 \n'), 'no error', 'AC3 the owner renames');
select t.eq(pg_temp.title_of(t.id('A')), 'Algebra 2', 'AC3 stored trimmed');
reset role;
select t.eq((select description from courses where id = t.id('A')), (select description from before_desc), 'AC3 description unchanged');

-- AC 3: a listener and a non-listener student read the new name.
select t.login('S1');
select t.eq((select title from courses where id = t.id('A')), 'Algebra 2', 'AC3 the listener sees it');
select t.login('S2');
select t.eq((select title from courses where id = t.id('A')), 'Algebra 2', 'AC3 a non-listener student sees it');

-- AC 5: unchanged after trimming: no write (safe retry).
reset role;
create temp table before_xmin as select xmin::text as x from courses where id = t.id('A');
grant select on before_xmin to authenticated;
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), 'Algebra 2   '), 'no error', 'AC5 an unchanged name is no error');
reset role;
select t.eq((select xmin::text from courses where id = t.id('A')), (select x from before_xmin), 'AC5 an unchanged name writes nothing');

-- AC 4: empty, only spaces and null are refused; the name stays.
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), ''), '23514 | sham:course_title_required', 'AC4 empty is refused');
select t.eq(pg_temp.set(t.id('A'), E'   \n\t'), '23514 | sham:course_title_required', 'AC4 only spaces is refused');
select t.eq(pg_temp.set(t.id('A'), null), '23514 | sham:course_title_required', 'AC4 null is refused');
select t.eq(pg_temp.title_of(t.id('A')), 'Algebra 2', 'AC4 the name stays');

-- AC 6: no length limit.
select t.eq(pg_temp.set(t.id('A'), repeat('Ж', 500)), 'no error', 'AC6 a 500-character name is saved');
select t.eq(char_length(pg_temp.title_of(t.id('A'))), 500, 'AC6 stored whole');
select t.eq(pg_temp.set(t.id('A'), 'Algebra 2'), 'no error', 'set back');

-- Teacher: any course, hidden included; the owner of a hidden course.
select t.login('T');
select t.eq(pg_temp.set(t.id('B'), 'By the teacher'), 'no error', 'the teacher renames N''s course');
select t.eq(pg_temp.title_of(t.id('B')), 'By the teacher', 'saved');
select t.eq(pg_temp.set('00000000-0000-0000-0000-0000002600c1', 'Teacher on hidden'), 'no error', 'the teacher renames a hidden course');
select t.login('N');
select t.eq(pg_temp.set('00000000-0000-0000-0000-0000002600c1', 'Owner on hidden'), 'no error', 'the owner renames their hidden course');

-- AC 2: refused for non-owner mentors, students, pending accounts.
select t.login('M2');
select t.eq(pg_temp.set(t.id('A'), 'nope'), '42501 | sham:course_title_owner_only', 'AC2 a mentor listener (not owner) is refused');
select t.login('N');
select t.eq(pg_temp.set(t.id('A'), 'nope'), '42501 | sham:course_title_owner_only', 'AC2 another mentor is refused');
select t.login('M');
select t.eq(pg_temp.set('00000000-0000-0000-0000-0000002600c1', 'nope'), 'P0002 | sham:course_not_found',
  'AC2 a mentor on a hidden course they don''t own: not found');
select t.eq(pg_temp.set('00000000-0000-0000-0000-0000002600ff', 'nope'), 'P0002 | sham:course_not_found', 'an unknown course: not found');
select t.login('S1');
select t.eq(pg_temp.set(t.id('A'), 'nope'), '42501 | sham:course_title_owner_only', 'AC2 a listener student is refused');
select t.login('S2');
select t.eq(pg_temp.set(t.id('A'), 'nope'), '42501 | sham:course_title_owner_only', 'AC2 a student in nothing is refused');
select t.eq(pg_temp.set(t.id('A'), ''), '42501 | sham:course_title_owner_only', 'AC2 a student with an empty name: access first');
reset role;
select pg_temp.as_pending();
select t.ok(pg_temp.set(t.id('A'), 'nope') <> 'no error', 'AC2 a pending account is refused');
reset role;
select t.eq(pg_temp.title_of(t.id('A')), 'Algebra 2', 'nothing refused was saved');

-- A direct update through PostgREST is still refused (no grant / policy on courses).
select t.login('M');
select pg_temp.err(format('update courses set title = %L where id = %L', 'direct', t.id('A')));
reset role;
select t.eq(pg_temp.title_of(t.id('A')), 'Algebra 2', 'unchanged after a direct update');

-- AC 9: a completed course can be renamed.
select t.login('M');
select t.lives(format('select complete_course(%L)', t.id('A')), 'the owner completes A');
select t.eq(pg_temp.set(t.id('A'), 'Algebra (done)'), 'no error', 'AC9 a completed course is renamed');
select t.eq(pg_temp.title_of(t.id('A')), 'Algebra (done)', 'AC9 saved');

-- After an owner change the former owner is refused, the new owner can.
select t.login('T');
select t.lives(format('select change_course_owner(%L, %L)', t.id('A'), t.id('N')), 'the teacher gives A to N');
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), 'old owner'), '42501 | sham:course_title_owner_only', 'the former owner is refused');
select t.login('N');
select t.eq(pg_temp.set(t.id('A'), 'new owner'), 'no error', 'the new owner can');

-- Another workspace: its teacher can't reach this workspace's course.
reset role;
insert into workspaces (id, name, created_at) values ('00000000-0000-0000-0000-0000002600e1', 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000002600e2', 'xt260@x.test', '{"full_name":"Xena Teacher"}');
update profiles set workspace_id = '00000000-0000-0000-0000-0000002600e1', access_status = 'approved'
  where id = '00000000-0000-0000-0000-0000002600e2';
update profiles set role = 'teacher' where id = '00000000-0000-0000-0000-0000002600e2';
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000002600e2","role":"authenticated"}', false);
set role authenticated;
select t.eq(pg_temp.set(t.id('A'), 'cross'), 'P0002 | sham:course_not_found', 'another workspace''s teacher: not found');
reset role;
select t.eq(pg_temp.title_of(t.id('A')), 'new owner', 'the course is unchanged');
