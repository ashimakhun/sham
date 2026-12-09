-- QA ARU-265: gaps in aru265_delete_meeting.test.sql. Hidden courses (the teacher deletes, a mentor outside the course
-- gets "not found"), a reassigned course (the old owner is refused, the new owner deletes), a listener mentor is
-- refused, and the grants (authenticated only).
select t.seed();
update courses set hidden = true where id = t.id('A');
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M')), (t.id('A'), t.id('M2'), t.id('M'));

create function t.q265(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000265a' || case name when 'H1' then '0001' when 'H2' then '0002' when 'B1' then '0003'
    when 'B2' then '0004' end)::uuid
$$;
grant execute on function t.q265(text) to anon, authenticated;
create function t.e265(sql text) returns text language plpgsql as $$
declare h text;
begin
  execute sql;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return sqlstate || ' ' || coalesce(h, '');
end $$;
grant execute on function t.e265(text) to anon, authenticated;
create function t.has265(name text) returns boolean language sql security definer as $$
  select exists (select 1 from course_meetings where id = t.q265(name))
$$;
grant execute on function t.has265(text) to anon, authenticated;

set session_replication_role = replica;
insert into course_meetings (id, course_id, starts_at, status, created_by) values
  (t.q265('H1'), t.id('A'), now() + interval '1 day', 'scheduled', t.id('M')),
  (t.q265('H2'), t.id('A'), now() + interval '2 days', 'scheduled', t.id('M')),
  (t.q265('B1'), t.id('B'), now() + interval '1 day', 'scheduled', t.id('N')),
  (t.q265('B2'), t.id('B'), now() - interval '1 day', 'canceled', t.id('N'));
set session_replication_role = origin;

-- Hidden course A.
select t.login('N');
select t.eq(t.e265($$select delete_meeting(t.q265('H1'))$$), 'P0002 sham:meeting_not_found', 'a mentor outside a hidden course: not found');
select t.login('M2');
select t.eq(t.e265($$select delete_meeting(t.q265('H1'))$$), '42501 sham:meeting_delete_role', 'a mentor listener of the course is refused');
select t.login('S1');
select t.eq(t.e265($$select delete_meeting(t.q265('H1'))$$), '42501 sham:meeting_delete_role', 'a student listener is refused');
reset role;
select t.ok(t.has265('H1'), 'H1 still there');
select t.login('T');
select t.lives($$select delete_meeting(t.q265('H1'))$$, 'the teacher deletes on a hidden course');
select t.login('M');
select t.lives($$select delete_meeting(t.q265('H2'))$$, 'the owner deletes on their hidden course');
reset role;
select t.ok(not t.has265('H1') and not t.has265('H2'), 'H1 and H2 gone');

-- Course B reassigned from N to M2.
update courses set created_by = t.id('M2') where id = t.id('B');
select t.login('N');
select t.eq(t.e265($$select delete_meeting(t.q265('B1'))$$), '42501 sham:meeting_delete_role', 'the former owner is refused');
select t.login('M2');
select t.lives($$select delete_meeting(t.q265('B1'))$$, 'the new owner deletes');
select t.lives($$select delete_meeting(t.q265('B2'))$$, 'the new owner deletes a canceled (history) meeting');
reset role;
select t.ok(not t.has265('B1') and not t.has265('B2'), 'B1 and B2 gone');

-- Grants.
select t.ok(not has_function_privilege('anon', 'delete_meeting(uuid)', 'execute'), 'anon has no execute');
select t.ok(has_function_privilege('authenticated', 'delete_meeting(uuid)', 'execute'), 'authenticated has execute');
select t.ok((select prosecdef from pg_proc where proname = 'delete_meeting'), 'security definer');
select t.ok(not exists (select 1 from pg_policies where tablename = 'course_meetings' and cmd = 'DELETE'), 'still no delete policy on course_meetings');
