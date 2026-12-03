-- ARU-235: listeners answer "attended" or "didn't attend". Rules under test: supabase/migrations/0094_attendance_yes_no.sql.
-- Course A: owner M, listeners S1 (student) and M2 (mentor); S2 (student) and N (mentor) are not listeners.
-- Meetings of A (inserted as the admin): P upcoming, R started, D completed, X canceled (after start).
-- H is a hidden course of N (S1 not in it) with a started meeting HM.
select t.seed();
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M')), (t.id('A'), t.id('M2'), t.id('M'));

create function t.mt(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000235' || case name when 'P' then '0001' when 'R' then '0002' when 'D' then '0003'
    when 'X' then '0004' when 'HM' then '0005' when 'H' then '0006' end)::uuid
$$;
grant execute on function t.mt(text) to anon, authenticated;
-- "<sqlstate> <hint>" of a failing call, or 'ok'.
create function t.err235(sql text) returns text language plpgsql as $$
declare h text;
begin
  execute sql;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return sqlstate || ' ' || coalesce(h, '');
end $$;
grant execute on function t.err235(text) to anon, authenticated;
create function t.ans(meeting uuid, who text) returns text language sql security definer as $$
  select coalesce((select attended::text from meeting_attendance where meeting_id = meeting and user_id = t.id(who)), 'none')
$$;
grant execute on function t.ans(uuid, text) to anon, authenticated;

insert into courses (id, title, created_by, hidden) values (t.mt('H'), 'Hidden', t.id('N'), true);
set session_replication_role = replica;
insert into course_meetings (id, course_id, starts_at, status, created_by) values
  (t.mt('P'), t.id('A'), now() + interval '1 hour',    'scheduled', t.id('M')),
  (t.mt('R'), t.id('A'), now() - interval '10 minutes', 'scheduled', t.id('M')),
  (t.mt('D'), t.id('A'), now() - interval '1 day',     'completed', t.id('M')),
  (t.mt('X'), t.id('A'), now() - interval '1 day',     'canceled',  t.id('M')),
  (t.mt('HM'), t.mt('H'), now() - interval '1 hour',   'scheduled', t.id('N'));
-- An existing mark from before this migration's column (default true).
insert into meeting_attendance (meeting_id, user_id) values (t.mt('D'), t.id('M2'));
set session_replication_role = origin;

-- AC 13: existing marks read as attended; no row = not answered.
select t.eq(t.ans(t.mt('D'), 'M2'), 'true', 'AC13 an existing mark is "attended"');
select t.eq(t.ans(t.mt('D'), 'S1'), 'none', 'AC13 no row is "not answered"');
select t.ok((select attnotnull from pg_attribute where attrelid = 'meeting_attendance'::regclass and attname = 'attended'),
  'data: attended is not null');

-- AC 3 / AC 4: answer, then switch.
select t.login('S1');
select t.lives($$select set_attendance(t.mt('R'), false)$$, 'AC3 S1 answers "didn''t attend"');
select t.eq(t.ans(t.mt('R'), 'S1'), 'false', 'AC3 stored as false');
select t.lives($$select set_attendance(t.mt('R'), true)$$, 'AC4 S1 switches to "attended"');
select t.eq(t.ans(t.mt('R'), 'S1'), 'true', 'AC4 stored as true');
reset role;
update meeting_attendance set marked_at = '2026-01-01' where meeting_id = t.mt('R') and user_id = t.id('S1');
select t.login('S1');
select t.lives($$select set_attendance(t.mt('R'), true)$$, 'the same answer again is no error');
reset role;
select t.eq((select marked_at from meeting_attendance where meeting_id = t.mt('R') and user_id = t.id('S1')), '2026-01-01'::timestamptz,
  'the same answer again changes nothing (marked_at kept, no extra live event)');
select t.login('M2');
select t.lives($$select set_attendance(t.mt('D'), false)$$, 'AC14 a mentor listener answers "no" on a completed meeting');
select t.eq(t.ans(t.mt('D'), 'M2'), 'false', 'AC14 stored');

-- AC 14: refusals with today's errors.
select t.login('S1');
select t.eq(t.err235($$select set_attendance(t.mt('P'), true)$$), '23514 sham:attendance_not_started', 'AC14 not before the start');
select t.eq(t.err235($$select set_attendance(t.mt('X'), false)$$), '23514 sham:attendance_canceled', 'AC14 not on a canceled meeting');
select t.eq(t.err235($$select set_attendance(t.mt('HM'), true)$$), 'P0002 sham:meeting_not_found', 'AC14 not on a hidden course they can''t see');
select t.eq(t.err235($$select set_attendance(t.mt('R'), null)$$), '22023 sham:choose_on_off', 'AC14 a null answer is refused');
select t.eq(t.err235($$select set_attendance('00000000-0000-0000-0000-0000000235ff', true)$$), 'P0002 sham:meeting_not_found', 'AC14 an unknown meeting');
select t.login('S2');
select t.eq(t.err235($$select set_attendance(t.mt('R'), true)$$), '42501 sham:attendance_listeners_only', 'AC14 a student who isn''t a listener');
select t.login('N');
select t.eq(t.err235($$select set_attendance(t.mt('R'), true)$$), '42501 sham:attendance_listeners_only', 'AC14 a mentor who isn''t a listener');
select t.login('M');
select t.eq(t.err235($$select set_attendance(t.mt('R'), true)$$), '42501 sham:attendance_listeners_only', 'AC14 the owner can''t answer');
select t.login('T');
select t.eq(t.err235($$select set_attendance(t.mt('R'), true)$$), '42501 sham:attendance_listeners_only', 'AC14 the teacher can''t answer');
select t.login(null);
select t.ok(t.err235($$select set_attendance(t.mt('R'), true)$$) like '42501%', 'AC14 anon can''t call it');
-- No direct writes.
select t.login('S1');
select t.ok(t.err235($$update meeting_attendance set attended = false where user_id = t.id('S1')$$) like '42501%'
  or t.affected($$update meeting_attendance set attended = false where user_id = t.id('S1')$$) = 0, 'AC14 no direct update');
reset role;
select t.eq(t.ans(t.mt('R'), 'S1'), 'true', 'AC14 the answer is unchanged');
select t.login('S1');

-- Reads unchanged: S1 sees their own; the teacher and mentors see all.
select t.eq((select count(*) from meeting_attendance), 1::bigint, 'AC14 S1 reads only their own answer');
select t.login('T');
select t.eq((select count(*) from meeting_attendance), 2::bigint, 'AC14 the teacher reads all answers');

-- Older app versions: mark_attendance turns "no" into "yes"; unmark_attendance still deletes.
select t.login('M2');
select t.lives($$select mark_attendance(t.mt('D'))$$, 'old app: M2 taps "I attended"');
select t.eq(t.ans(t.mt('D'), 'M2'), 'true', 'old app: the "no" becomes "yes"');
select t.lives($$select unmark_attendance(t.mt('D'))$$, 'old app: Undo');
select t.eq(t.ans(t.mt('D'), 'M2'), 'none', 'old app: Undo still means "not answered"');
