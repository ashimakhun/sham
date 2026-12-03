-- QA ARU-235: gaps in aru235_attendance_yes_no.test.sql. set_attendance() is a safe function (security definer, fixed
-- search_path, not for anon, ARU-154); no direct writes of an answer; a removed listener can't answer but the answer is
-- kept and counts again once they are added back (AC 12); rescheduled into the future and canceled after answering
-- keep the stored answer (edge cases); old apps' mark_attendance() on a "yes" changes nothing and unmark_attendance()
-- removes a "no"; the row gets the course's workspace (ARU-145); realtime still covers the table (AC 15).
-- Course A: owner M, listeners S1 (student) and M2 (mentor); N is a mentor who isn't a listener; T the teacher.
select t.seed();
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M')), (t.id('A'), t.id('M2'), t.id('M'));

create function t.mq(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000a235' || case name when 'R' then '0001' when 'L' then '0002' when 'Z' then '0003' end)::uuid
$$;
grant execute on function t.mq(text) to anon, authenticated;
create function t.errq(sql text) returns text language plpgsql as $$
declare h text;
begin
  execute sql;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return sqlstate || ' ' || coalesce(h, '');
end $$;
grant execute on function t.errq(text) to anon, authenticated;
create function t.ansq(meeting uuid, who text) returns text language sql security definer as $$
  select coalesce((select attended::text from meeting_attendance where meeting_id = meeting and user_id = t.id(who)), 'none')
$$;
grant execute on function t.ansq(uuid, text) to anon, authenticated;

set session_replication_role = replica;
insert into course_meetings (id, course_id, starts_at, status, created_by) values
  (t.mq('R'), t.id('A'), now() - interval '10 minutes', 'scheduled', t.id('M')),  -- started
  (t.mq('L'), t.id('A'), now() - interval '2 hours',    'scheduled', t.id('M')),  -- will be rescheduled
  (t.mq('Z'), t.id('A'), now() - interval '3 hours',    'completed', t.id('M'));  -- will be canceled
set session_replication_role = origin;

-- ARU-154: a safe function.
select t.ok((select prosecdef from pg_proc where oid = 'set_attendance(uuid, boolean)'::regprocedure), 'set_attendance is security definer');
select t.ok((select 'search_path=public' = any(proconfig) from pg_proc where oid = 'set_attendance(uuid, boolean)'::regprocedure),
  'set_attendance has a fixed search_path');
select t.ok(not has_function_privilege('anon', 'set_attendance(uuid, boolean)', 'execute'), 'anon can''t execute set_attendance');
select t.ok(has_function_privilege('authenticated', 'set_attendance(uuid, boolean)', 'execute'), 'signed-in users can execute it');
select t.ok((select attnotnull and pg_get_expr(d.adbin, d.adrelid) = 'true'
  from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = 'meeting_attendance'::regclass and a.attname = 'attended'), 'AC13 attended is not null, default true');

-- AC 14: an answer can't be written directly, only through the functions.
select t.login('S1');
select t.ok(t.errq($$insert into meeting_attendance (meeting_id, user_id, attended) values (t.mq('R'), t.id('S1'), false)$$) like '42501%',
  'AC14 no direct insert of "didn''t attend"');
select t.eq(t.ansq(t.mq('R'), 'S1'), 'none', 'AC14 nothing stored by the refused insert');

-- The row gets the course's workspace (ARU-145 guard) and the right user.
select t.lives($$select set_attendance(t.mq('R'), false)$$, 'S1 answers "didn''t attend"');
reset role;
select t.eq((select workspace_id from meeting_attendance where meeting_id = t.mq('R') and user_id = t.id('S1')),
  (select workspace_id from courses where id = t.id('A')), 'the answer is in the course''s workspace');

-- AC 14 reads, unchanged: mentors read every answer, "no" answers included (the app hides them from listeners).
select t.login('M2');
select t.lives($$select set_attendance(t.mq('R'), true)$$, 'M2 (mentor listener) answers "attended"');
select t.eq((select count(*) from meeting_attendance), 2::bigint, 'AC14 reading unchanged: mentors (a listener too) read all answers');
select t.login('N');
select t.eq((select count(*) from meeting_attendance where meeting_id = t.mq('R') and not attended), 1::bigint,
  'AC10 a non-listener mentor sees the "didn''t attend" answer');
select t.login('M');
select t.eq((select count(*) from meeting_attendance where meeting_id = t.mq('R')), 2::bigint, 'AC10 the owner sees both answers');

-- AC 12: a removed listener can't answer; their answer is kept and is theirs again once added back.
reset role;
delete from course_members where course_id = t.id('A') and user_id = t.id('S1');
select t.login('S1');
select t.eq(t.errq($$select set_attendance(t.mq('R'), true)$$), '42501 sham:attendance_listeners_only', 'AC12 a removed listener can''t answer');
select t.eq(t.ansq(t.mq('R'), 'S1'), 'false', 'AC12 the removed listener''s answer is kept');
reset role;
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M'));
select t.login('S1');
select t.eq((select attended from meeting_attendance where meeting_id = t.mq('R')), false, 'AC12 added back: S1 reads their kept answer');
select t.lives($$select set_attendance(t.mq('R'), true)$$, 'AC12 added back: S1 can change it');
select t.eq(t.ansq(t.mq('R'), 'S1'), 'true', 'AC12 changed after being added back');

-- Edge case: rescheduled into the future after answering: answering closes, the answer stays.
select t.lives($$select set_attendance(t.mq('L'), false)$$, 'S1 answers L');
reset role;
set session_replication_role = replica;
update course_meetings set starts_at = now() + interval '1 day', rescheduled_at = now() where id = t.mq('L');
set session_replication_role = origin;
select t.login('S1');
select t.eq(t.errq($$select set_attendance(t.mq('L'), true)$$), '23514 sham:attendance_not_started', 'edge: rescheduled into the future: closed');
select t.eq(t.ansq(t.mq('L'), 'S1'), 'false', 'edge: rescheduled: the saved answer stays');
select t.eq(t.errq($$select mark_attendance(t.mq('L'))$$), '23514 sham:attendance_not_started', 'edge: old app can''t change it either');

-- Edge case: canceled after answering: the answer stays stored, nothing changes it.
select t.lives($$select set_attendance(t.mq('Z'), true)$$, 'S1 answers Z');
reset role;
set session_replication_role = replica;
update course_meetings set status = 'canceled' where id = t.mq('Z');
set session_replication_role = origin;
select t.login('S1');
select t.eq(t.errq($$select set_attendance(t.mq('Z'), false)$$), '23514 sham:attendance_canceled', 'edge: canceled after answering: closed');
select t.eq(t.ansq(t.mq('Z'), 'S1'), 'true', 'edge: canceled: the answer is kept');

-- Old app versions: "I attended" on a "yes" changes nothing (marked_at kept); Undo after a "no" removes it.
reset role;
update meeting_attendance set marked_at = '2026-01-01' where meeting_id = t.mq('R') and user_id = t.id('S1');
select t.login('S1');
select t.lives($$select mark_attendance(t.mq('R'))$$, 'old app: "I attended" again');
reset role;
select t.eq((select marked_at from meeting_attendance where meeting_id = t.mq('R') and user_id = t.id('S1')), '2026-01-01'::timestamptz,
  'old app: "I attended" on a "yes" keeps marked_at (no extra live event)');
select t.login('S1');
select t.lives($$select set_attendance(t.mq('R'), false)$$, 'S1 switches to "no"');
select t.lives($$select unmark_attendance(t.mq('R'))$$, 'old app: Undo after "no"');
select t.eq(t.ansq(t.mq('R'), 'S1'), 'none', 'old app: Undo after "no" is "not answered"');
select t.eq(t.ansq(t.mq('R'), 'M2'), 'true', 'M2''s answer is untouched');

-- AC 15: live updates still come from the table.
reset role;
select t.ok(exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'meeting_attendance'),
  'AC15 meeting_attendance is still in the realtime publication');
