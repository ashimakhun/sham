-- ARU-264: the course owner or the teacher adds a meeting that already happened (status 'completed', start at or before
-- now()); it goes straight to the history. Rules under test: supabase/migrations/0099_past_meetings.sql.
-- Seed: course A owned by mentor M; course B owned by mentor N; teacher T; S1 a student listener of A; M2 a mentor
-- listener of A.
select t.seed();
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M')), (t.id('A'), t.id('M2'), t.id('M'));

-- Data: the policy and the trigger exist; the trigger function can't be called by app roles.
select t.ok(exists (select 1 from pg_policies where tablename = 'course_meetings' and policyname = 'owner or teacher adds a past meeting'
  and cmd = 'INSERT'), 'data: the past-meeting insert policy exists');
select t.ok(exists (select 1 from pg_trigger where tgname = 'course_meetings_new_past' and not tgisinternal), 'data: the trigger exists');
select t.ok(not has_function_privilege('authenticated', 'course_meetings_new_past()', 'execute'), 'data: app roles cannot run the trigger function');

-- AC 3: the owner adds a past meeting; the status change and homework check are stamped as theirs, and the
-- meeting-start push will never claim it.
select t.login('M');
select t.lives($$insert into course_meetings (id, course_id, starts_at, location, status, created_by) values
  ('00000000-0000-0000-0000-000000026401', t.id('A'), now() - interval '3 days', 'Room 1', 'completed', t.id('M'))$$,
  'AC3 the owner adds a past meeting');
reset role;
select t.eq((select status::text || '|' || (status_changed_by = t.id('M'))::text || '|' || (homework_checked_by = t.id('M'))::text
    || '|' || (status_changed_at is not null and homework_checked_at is not null and start_notified_at is not null)::text
  from course_meetings where id = '00000000-0000-0000-0000-000000026401'),
  'completed|true|true|true', 'AC3 / AC5 saved as Completed, status change and homework check stamped by the owner');

-- The client's own stamps are overwritten (no faking someone else as the checker).
select t.login('T');
select t.lives($$insert into course_meetings (id, course_id, starts_at, status, created_by, status_changed_by, homework_checked_by,
    homework_checked_at) values
  ('00000000-0000-0000-0000-000000026402', t.id('A'), now() - interval '1 minute', 'completed', t.id('T'), t.id('S1'), t.id('S1'),
   now() - interval '1 year')$$,
  'AC3 the teacher adds a past meeting on a mentor-owned course');
reset role;
select t.eq((select (status_changed_by = t.id('T') and homework_checked_by = t.id('T') and homework_checked_at > now() - interval '1 hour')
  from course_meetings where id = '00000000-0000-0000-0000-000000026402'), true, 'AC3 stamps come from the database, not the insert');

-- AC 7: a completed insert whose start is in the future (database clock) is refused with the new error; nothing saved.
select t.login('M');
select t.throws($$insert into course_meetings (id, course_id, starts_at, status, created_by) values
  ('00000000-0000-0000-0000-000000026403', t.id('A'), now() + interval '1 minute', 'completed', t.id('M'))$$, '23514',
  'AC7 a future start cannot be added as past');
do $$
declare h text;
begin
  insert into course_meetings (course_id, starts_at, status, created_by) values (t.id('A'), now() + interval '1 hour', 'completed', t.id('M'));
  perform t.ok(false, 'AC7 the insert should have failed');
exception when sqlstate '23514' then
  get stacked diagnostics h = pg_exception_hint;
  perform t.eq(h, 'sham:past_meeting_in_future', 'AC7 the error carries the hint sham:past_meeting_in_future');
end $$;
reset role;
select t.eq((select count(*) from course_meetings where id = '00000000-0000-0000-0000-000000026403'), 0::bigint, 'AC7 nothing saved');

-- AC 7: a future start still saves as Scheduled exactly as before; a past Scheduled insert is still refused.
select t.login('M');
select t.lives($$insert into course_meetings (id, course_id, starts_at, created_by) values
  ('00000000-0000-0000-0000-000000026404', t.id('A'), now() + interval '1 day', t.id('M'))$$, 'AC7 a future meeting is still scheduled');
select t.throws($$insert into course_meetings (course_id, starts_at, created_by) values
  (t.id('A'), now() - interval '1 minute', t.id('M'))$$, '42501', 'AC7 a past Scheduled meeting is still refused');
-- A scheduled insert can't set the homework check.
select t.lives($$insert into course_meetings (id, course_id, starts_at, created_by, homework_checked_at, homework_checked_by) values
  ('00000000-0000-0000-0000-000000026405', t.id('A'), now() + interval '2 days', t.id('M'), now(), t.id('M'))$$,
  'scheduled insert with a homework check in it');
reset role;
select t.eq((select homework_checked_at is null and homework_checked_by is null from course_meetings
  where id = '00000000-0000-0000-0000-000000026405'), true, 'a scheduled insert never starts checked');

-- AC 8: a retry with the same id adds nothing.
select t.login('M');
select t.throws($$insert into course_meetings (id, course_id, starts_at, status, created_by) values
  ('00000000-0000-0000-0000-000000026401', t.id('A'), now() - interval '3 days', 'completed', t.id('M'))$$, '23505',
  'AC8 a retry hits the same id');
reset role;
select t.eq((select count(*) from course_meetings where course_id = t.id('A') and status = 'completed'), 2::bigint, 'AC8 one row per id');

-- Access: nobody else adds a past meeting.
select t.login('N');
select t.throws($$insert into course_meetings (course_id, starts_at, status, created_by) values
  (t.id('A'), now() - interval '1 day', 'completed', t.id('N'))$$, '42501', 'access: a mentor who does not own the course');
reset role; select t.login('M2');
select t.throws($$insert into course_meetings (course_id, starts_at, status, created_by) values
  (t.id('A'), now() - interval '1 day', 'completed', t.id('M2'))$$, '42501', 'access: a mentor listener');
reset role; select t.login('S1');
select t.throws($$insert into course_meetings (course_id, starts_at, status, created_by) values
  (t.id('A'), now() - interval '1 day', 'completed', t.id('S1'))$$, '42501', 'access: a student listener');
reset role; select t.login(null);
select t.throws($$insert into course_meetings (course_id, starts_at, status, created_by) values
  (t.id('A'), now() - interval '1 day', 'completed', t.id('M'))$$, '42501', 'access: signed out');
reset role; select t.login('M');
select t.throws($$insert into course_meetings (course_id, starts_at, status, created_by) values
  (t.id('A'), now() - interval '1 day', 'completed', t.id('T'))$$, '42501', 'access: the owner cannot add as someone else');
select t.throws($$insert into course_meetings (course_id, starts_at, status, created_by) values
  (t.id('A'), now() - interval '1 day', 'canceled', t.id('M'))$$, '42501', 'access: a canceled meeting cannot be inserted');

-- A completed course takes no past meetings either (ARU-197).
reset role;
update courses set completed_at = now() where id = t.id('B');
select t.login('N');
select t.throws($$insert into course_meetings (course_id, starts_at, status, created_by) values
  (t.id('B'), now() - interval '1 day', 'completed', t.id('N'))$$, '23514', 'ARU-197 a completed course takes no past meeting');
reset role;
select t.eq((select count(*) from course_meetings where course_id = t.id('B')), 0::bigint, 'ARU-197 nothing saved');

-- Rows written by an admin or the service role are stored as given (seeds and data fixes keep working).
insert into course_meetings (id, course_id, starts_at, status, created_by) values
  ('00000000-0000-0000-0000-000000026406', t.id('A'), now() - interval '5 days', 'completed', t.id('M'));
select t.eq((select homework_checked_at is null and status_changed_by is null from course_meetings
  where id = '00000000-0000-0000-0000-000000026406'), true, 'admin inserts are not stamped');
