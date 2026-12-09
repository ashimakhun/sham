-- ARU-268: the course owner, and the teacher on any course in their workspace, sets the course's usual schedule.
-- Rules under test: supabase/migrations/0100_course_usual_schedule.sql.
-- Fixture: teacher T; mentors M (owns A), N (owns B), M2 (listener of A, owns nothing); students S1 (listener of A),
-- S2 (in nothing); P is a pending mentor; H is a hidden course owned by N.
select t.seed();
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M')), (t.id('A'), t.id('M2'), t.id('M'));
insert into courses (id, title, description, created_by, hidden)
  values ('00000000-0000-0000-0000-0000002680c1', 'Hidden one', 'secret', t.id('N'), true);
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000002680a1', 'p268@x.test', '{"full_name":"Pending Pat"}');
update profiles set role = 'mentor' where id = '00000000-0000-0000-0000-0000002680a1'; -- still pending

create function pg_temp.as_pending() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000002680a1","role":"authenticated"}', false);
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
  select pg_temp.err(format('select set_course_schedule(%L, %L)', course, txt))
$$;
grant execute on function pg_temp.set(uuid, text) to authenticated, anon;
create function pg_temp.sched_of(course uuid) returns text language sql security definer as $$
  select usual_schedule from public.courses where id = course
$$;
grant execute on function pg_temp.sched_of(uuid) to authenticated, anon;

-- Data: existing rows have no schedule; security definer with search_path; run only by authenticated.
select t.ok((select count(*) = 0 from courses where usual_schedule is not null), 'data: existing courses have no schedule');
select t.ok((select prosecdef and proconfig::text like '%search_path=public%' from pg_proc where proname = 'set_course_schedule'),
  'data: security definer with search_path');
select t.ok(not has_function_privilege('anon', 'set_course_schedule(uuid, text)', 'execute'), 'data: anon cannot run it');
select t.ok(not has_function_privilege('public', 'set_course_schedule(uuid, text)', 'execute'), 'data: public cannot run it');
select t.ok(has_function_privilege('authenticated', 'set_course_schedule(uuid, text)', 'execute'), 'data: authenticated can');

-- AC 2 / AC 3: the owner sets it; trimmed; title and description untouched.
reset role;
create temp table before_row as select title, description from courses where id = t.id('A');
grant select on before_row to authenticated;
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), E'  Mon and Wed, 19:00 \n'), 'no error', 'AC2 the owner sets the schedule');
select t.eq(pg_temp.sched_of(t.id('A')), 'Mon and Wed, 19:00', 'AC3 stored trimmed');
reset role;
select t.ok((select c.title = b.title and c.description = b.description from courses c, before_row b where c.id = t.id('A')),
  'AC2 title and description unchanged');

-- AC 5: everyone who can see the course reads it.
select t.login('S1');
select t.eq((select usual_schedule from courses where id = t.id('A')), 'Mon and Wed, 19:00', 'AC5 the listener sees it');
select t.login('S2');
select t.eq((select usual_schedule from courses where id = t.id('A')), 'Mon and Wed, 19:00', 'AC5 a non-listener student sees it');
select t.login('N');
select t.eq((select usual_schedule from courses where id = t.id('A')), 'Mon and Wed, 19:00', 'AC5 another mentor sees it');

-- AC 3: unchanged after trimming: no write (safe retry).
reset role;
create temp table before_xmin as select xmin::text as x from courses where id = t.id('A');
grant select on before_xmin to authenticated;
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), 'Mon and Wed, 19:00   '), 'no error', 'AC3 an unchanged schedule is no error');
reset role;
select t.eq((select xmin::text from courses where id = t.id('A')), (select x from before_xmin), 'AC3 an unchanged schedule writes nothing');

-- AC 4: 100 characters (Cyrillic) is fine, 101 is refused; the value stays.
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), repeat('Ж', 100)), 'no error', 'AC4 100 characters is saved');
select t.eq(char_length(pg_temp.sched_of(t.id('A'))), 100, 'AC4 stored whole');
select t.eq(pg_temp.set(t.id('A'), repeat('Ж', 101)), '23514 | sham:course_schedule_too_long', 'AC4 101 characters is refused');
select t.eq(pg_temp.set(t.id('A'), '  ' || repeat('a', 100) || '  '), 'no error', 'AC4 the limit counts after trimming');
select t.eq(char_length(pg_temp.sched_of(t.id('A'))), 100, 'AC4 still 100');
reset role;
select t.eq(pg_temp.err(format('update courses set usual_schedule = %L where id = %L', repeat('x', 101), t.id('A'))), '23514',
  'AC4 the column check refuses 101 characters too');

-- AC 3: empty, only spaces and null remove it.
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), E'   \n\t'), 'no error', 'AC3 only spaces is accepted');
select t.eq(pg_temp.sched_of(t.id('A')), null, 'AC3 only spaces removes the schedule');
select t.eq(pg_temp.set(t.id('A'), 'Sat 11:00'), 'no error', 'set again');
select t.eq(pg_temp.set(t.id('A'), ''), 'no error', 'AC3 empty is accepted');
select t.eq(pg_temp.sched_of(t.id('A')), null, 'AC3 empty removes it');
select t.eq(pg_temp.set(t.id('A'), null), 'no error', 'AC3 null on no schedule is no error');
select t.eq(pg_temp.set(t.id('A'), 'Tue 19:00'), 'no error', 'set back');

-- AC 6: the teacher on any course, hidden included; the owner of a hidden course.
select t.login('T');
select t.eq(pg_temp.set(t.id('B'), 'By the teacher'), 'no error', 'AC6 the teacher sets N''s course');
select t.eq(pg_temp.sched_of(t.id('B')), 'By the teacher', 'saved');
select t.eq(pg_temp.set('00000000-0000-0000-0000-0000002680c1', 'Teacher on hidden'), 'no error', 'AC6 the teacher on a hidden course');
select t.login('N');
select t.eq(pg_temp.set('00000000-0000-0000-0000-0000002680c1', 'Owner on hidden'), 'no error', 'AC6 the owner of a hidden course');

-- AC 6: refused for non-owner mentors, students, pending accounts; access checked before length.
select t.login('M2');
select t.eq(pg_temp.set(t.id('A'), 'nope'), '42501 | sham:course_schedule_owner_only', 'AC6 a mentor listener (not owner) is refused');
select t.login('N');
select t.eq(pg_temp.set(t.id('A'), 'nope'), '42501 | sham:course_schedule_owner_only', 'AC6 another mentor is refused');
select t.login('M');
select t.eq(pg_temp.set('00000000-0000-0000-0000-0000002680c1', 'nope'), 'P0002 | sham:course_not_found',
  'AC6 a mentor on a hidden course they don''t own: not found');
select t.eq(pg_temp.set('00000000-0000-0000-0000-0000002680ff', 'nope'), 'P0002 | sham:course_not_found', 'AC6 an unknown course: not found');
select t.login('S1');
select t.eq(pg_temp.set(t.id('A'), 'nope'), '42501 | sham:course_schedule_owner_only', 'AC6 a listener student is refused');
select t.login('S2');
select t.eq(pg_temp.set(t.id('A'), 'nope'), '42501 | sham:course_schedule_owner_only', 'AC6 a student in nothing is refused');
select t.eq(pg_temp.set(t.id('A'), repeat('x', 200)), '42501 | sham:course_schedule_owner_only', 'AC6 access is checked before length');
reset role;
select pg_temp.as_pending();
select t.ok(pg_temp.set(t.id('A'), 'nope') <> 'no error', 'AC6 a pending account is refused');
reset role;
select t.eq(pg_temp.sched_of(t.id('A')), 'Tue 19:00', 'AC6 nothing refused was saved');

-- A direct update through PostgREST is still refused (no grant / policy on courses).
select t.login('M');
select pg_temp.err(format('update courses set usual_schedule = %L where id = %L', 'direct', t.id('A')));
reset role;
select t.eq(pg_temp.sched_of(t.id('A')), 'Tue 19:00', 'unchanged after a direct update');

-- AC 7: information only: no meeting is created.
create temp table meetings_before as select count(*) as n from course_meetings;
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), 'Wed 18:00'), 'no error', 'AC7 set');
reset role;
select t.eq((select count(*) from course_meetings), (select n from meetings_before), 'AC7 no meeting is created');

-- AC 8: a completed course can still be edited.
select t.login('M');
select t.lives(format('select complete_course(%L)', t.id('A')), 'the owner completes A');
select t.eq(pg_temp.set(t.id('A'), 'Thu 20:00'), 'no error', 'AC8 a completed course is edited');
select t.eq(pg_temp.sched_of(t.id('A')), 'Thu 20:00', 'AC8 saved');

-- After an owner change the former owner is refused, the new owner can.
select t.login('T');
select t.lives(format('select change_course_owner(%L, %L)', t.id('A'), t.id('N')), 'the teacher gives A to N');
select t.login('M');
select t.eq(pg_temp.set(t.id('A'), 'old owner'), '42501 | sham:course_schedule_owner_only', 'the former owner is refused');
select t.login('N');
select t.eq(pg_temp.set(t.id('A'), 'new owner'), 'no error', 'the new owner can');

-- Another workspace: its teacher can't reach this workspace's course.
reset role;
insert into workspaces (id, name, created_at) values ('00000000-0000-0000-0000-0000002680e1', 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000002680e2', 'xt268@x.test', '{"full_name":"Xena Teacher"}');
update profiles set workspace_id = '00000000-0000-0000-0000-0000002680e1', access_status = 'approved'
  where id = '00000000-0000-0000-0000-0000002680e2';
update profiles set role = 'teacher' where id = '00000000-0000-0000-0000-0000002680e2';
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000002680e2","role":"authenticated"}', false);
set role authenticated;
select t.eq(pg_temp.set(t.id('A'), 'cross'), 'P0002 | sham:course_not_found', 'another workspace''s teacher: not found');
reset role;
select t.eq(pg_temp.sched_of(t.id('A')), 'new owner', 'the course is unchanged');
