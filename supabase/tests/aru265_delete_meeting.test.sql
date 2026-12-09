-- ARU-265: delete_meeting(). Rules under test: supabase/migrations/0098_delete_meeting.sql.
-- Course A: owner M, listener S1. N is a mentor who doesn't own A; T the teacher; XT the teacher of another workspace.
-- Meetings of A (as the admin): P scheduled, D completed with an assignment and S1's notes and attendance,
-- H completed with an assignment that has homework, X canceled. Q a meeting of B (owned by N).
select t.seed();
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M'));

create function t.m265(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000265' || case name when 'P' then '0001' when 'D' then '0002' when 'H' then '0003'
    when 'X' then '0004' when 'Q' then '0005' when 'AD' then '0006' when 'AH' then '0007' when 'W2' then '0008'
    when 'XT' then '0009' when 'HW' then '000a' end)::uuid
$$;
grant execute on function t.m265(text) to anon, authenticated;
create function t.err265(sql text) returns text language plpgsql as $$
declare h text;
begin
  execute sql;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return sqlstate || ' ' || coalesce(h, '');
end $$;
grant execute on function t.err265(text) to anon, authenticated;
create function t.exists265(name text) returns boolean language sql security definer as $$
  select exists (select 1 from course_meetings where id = t.m265(name))
$$;
grant execute on function t.exists265(text) to anon, authenticated;

set session_replication_role = replica;
insert into course_meetings (id, course_id, starts_at, status, created_by) values
  (t.m265('P'), t.id('A'), now() + interval '1 day',  'scheduled', t.id('M')),
  (t.m265('D'), t.id('A'), now() - interval '1 day',  'completed', t.id('M')),
  (t.m265('H'), t.id('A'), now() - interval '2 days', 'completed', t.id('M')),
  (t.m265('X'), t.id('A'), now() - interval '3 days', 'canceled',  t.id('M')),
  (t.m265('Q'), t.id('B'), now() + interval '1 day',  'scheduled', t.id('N'));
insert into homework_assignments (id, meeting_id, course_id, title, created_by) values
  (t.m265('AD'), t.m265('D'), t.id('A'), 'D work', t.id('M')),
  (t.m265('AH'), t.m265('H'), t.id('A'), 'H work', t.id('M'));
insert into meeting_attendance (meeting_id, user_id) values (t.m265('D'), t.id('S1'));
insert into meeting_listener_notes (meeting_id, course_id, author_id, body) values (t.m265('D'), t.id('A'), t.id('S1'), 'my notes');
insert into homework_reminders (assignment_id, course_id, sent_by) values (t.m265('AD'), t.id('A'), t.id('M'));
insert into homework (id, student_id, course_id, title, status, assignment_id) values
  (t.m265('HW'), t.id('S1'), t.id('A'), 'sent', 'submitted', t.m265('AH'));
set session_replication_role = origin;

-- Another workspace with its teacher.
insert into workspaces (id, name, created_at) values (t.m265('W2'), 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values (t.m265('XT'), 'xt265@x.test', '{"full_name":"Xena Teacher"}');
update profiles set workspace_id = t.m265('W2'), access_status = 'approved', role = 'teacher' where id = t.m265('XT');

-- Access: denied cases first, nothing deleted.
select t.login(null);
select t.ok(t.err265($$select delete_meeting(t.m265('P'))$$) like '42501%', 'anon can''t call it');
select t.login('S1');
select t.eq(t.err265($$select delete_meeting(t.m265('P'))$$), '42501 sham:meeting_delete_role', 'a listener is refused');
select t.login('N');
select t.eq(t.err265($$select delete_meeting(t.m265('P'))$$), '42501 sham:meeting_delete_role', 'a mentor who isn''t the owner is refused');
select t.login('M');
select t.eq(t.err265($$select delete_meeting(t.m265('Q'))$$), '42501 sham:meeting_delete_role', 'the owner of A can''t delete a meeting of B');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', t.m265('XT'), 'role', 'authenticated')::text, false);
set role authenticated;
select t.eq(t.err265($$select delete_meeting(t.m265('P'))$$), 'P0002 sham:meeting_not_found', 'another workspace''s teacher: not found');
reset role;
select t.ok(t.exists265('P') and t.exists265('Q'), 'nothing deleted by the refused calls');

-- Direct DELETE is still refused (no delete policy).
select t.login('M');
select t.eq(t.affected($$delete from course_meetings where id = t.m265('P')$$), 0::bigint, 'no direct delete on course_meetings');
reset role;
select t.ok(t.exists265('P'), 'P still there after a direct delete');

-- AC 5: sent homework blocks it, for the owner and the teacher.
select t.login('M');
select t.eq(t.err265($$select delete_meeting(t.m265('H'))$$), '23514 sham:meeting_delete_has_homework', 'AC5 the owner: sent homework blocks');
select t.login('T');
select t.eq(t.err265($$select delete_meeting(t.m265('H'))$$), '23514 sham:meeting_delete_has_homework', 'AC5 the teacher: sent homework blocks');
reset role;
select t.ok(t.exists265('H'), 'AC5 H stays');
select t.ok(exists (select 1 from homework where id = t.m265('HW')), 'AC5 the homework stays');
-- A removed listener's homework blocks too.
delete from course_members where course_id = t.id('A') and user_id = t.id('S1');
select t.login('M');
select t.eq(t.err265($$select delete_meeting(t.m265('H'))$$), '23514 sham:meeting_delete_has_homework', 'AC5 a removed listener''s homework blocks');
reset role;
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M'));

-- AC 4: the owner deletes D with everything that goes with it.
select t.login('M');
select t.lives($$select delete_meeting(t.m265('D'))$$, 'AC4 the owner deletes a completed meeting');
reset role;
select t.ok(not t.exists265('D'), 'AC4 D is gone');
select t.eq((select count(*) from meeting_attendance where meeting_id = t.m265('D')), 0::bigint, 'AC4 attendance gone');
select t.eq((select count(*) from meeting_listener_notes where meeting_id = t.m265('D')), 0::bigint, 'AC4 notes gone');
select t.eq((select count(*) from homework_assignments where id = t.m265('AD')), 0::bigint, 'AC4 assignment gone');
select t.eq((select count(*) from homework_reminders where assignment_id = t.m265('AD')), 0::bigint, 'AC4 reminders gone');

-- AC 7: already gone counts as not found (the app treats it as done).
select t.login('M');
select t.eq(t.err265($$select delete_meeting(t.m265('D'))$$), 'P0002 sham:meeting_not_found', 'AC7 a second delete: not found');

-- The teacher deletes a scheduled meeting; the owner a canceled one (history).
select t.login('T');
select t.lives($$select delete_meeting(t.m265('P'))$$, 'the teacher deletes a scheduled meeting');
select t.login('M');
select t.lives($$select delete_meeting(t.m265('X'))$$, 'the owner deletes a canceled meeting');
reset role;
select t.ok(not t.exists265('P') and not t.exists265('X'), 'P and X gone');

-- AC 8: works in a completed course.
update courses set completed_at = now(), completed_by = t.id('N') where id = t.id('B');
select t.login('N');
select t.lives($$select delete_meeting(t.m265('Q'))$$, 'AC8 the owner deletes in a completed course');
reset role;
select t.ok(not t.exists265('Q'), 'AC8 Q gone');

-- Other data untouched.
select t.ok(t.exists265('H'), 'H (with homework) still there');
select t.eq((select count(*) from homework where id in (t.id('HW_A1'), t.id('HW_A2'), t.id('HW_B1'))), 3::bigint, 'seed homework untouched');
