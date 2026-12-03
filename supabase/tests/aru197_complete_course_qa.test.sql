-- ARU-197 QA: gaps left by aru197_complete_course.test.sql (rules: supabase/migrations/0082_complete_course.sql).
--   * hidden courses: the owner, a listener, a mentor outside the course, the teacher;
--   * pending and rejected accounts and another workspace's people, on every path;
--   * every insert path into the three tables on a completed course (plain insert, on conflict, insert … select,
--     the service role), and no path that brings a Scheduled meeting back;
--   * the rest of AC 8 / AC 10 (teacher and a mentor listener check homework, unmark attendance, discipline, delete);
--   * complete → reopen → complete again; two competing actions inside one session.
-- Fixture (t.seed): teacher T; mentors M (owns A), N (owns B), M2; students S1, S2, S3.
-- Here: A has listeners S1 and M2, five Completed meetings with homework, Scheduled meetings Q1 (future) and Q2 (started).
-- H is a hidden course owned by N with listeners S2 (student) and M2 (mentor) and a Scheduled meeting QH.
select t.seed();
select t.make_assignments(t.id('A'));
create function t.q(n text) returns uuid language sql immutable as $$ select md5('aru197qa-' || n)::uuid $$;
grant execute on function t.q(text) to anon, authenticated;
insert into courses (id, title, created_by, hidden) values (t.q('H'), 'Hidden one', t.id('N'), true);
insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')), (t.id('A'), t.id('M2'), t.id('M')),
  (t.q('H'), t.id('S2'), t.id('N')), (t.q('H'), t.id('M2'), t.id('N'));
set session_replication_role = replica;
insert into course_meetings (id, course_id, starts_at, status, created_by, workspace_id) values
  (t.q('Q1'), t.id('A'), now() + interval '1 day', 'scheduled', t.id('M'), (select workspace_id from courses where id = t.id('A'))),
  (t.q('Q2'), t.id('A'), now() - interval '10 minutes', 'scheduled', t.id('M'), (select workspace_id from courses where id = t.id('A'))),
  (t.q('QH'), t.q('H'), now() + interval '1 day', 'scheduled', t.id('N'), (select workspace_id from courses where id = t.id('A')));
set session_replication_role = origin;

-- What a statement raises: errcode | hint (or 'no error').
create function pg_temp.err(stmt text) returns text language plpgsql as $$
declare code text; hint text;
begin
  execute stmt;
  return 'no error';
exception when others then
  get stacked diagnostics code = returned_sqlstate, hint = pg_exception_hint;
  return concat_ws(' | ', code, nullif(hint, ''));
end $$;
create function pg_temp.complete(course uuid) returns text language sql as $$
  select pg_temp.err(format('select complete_course(%L)', course)) $$;
create function pg_temp.reopen(course uuid) returns text language sql as $$
  select pg_temp.err(format('select reopen_course(%L)', course)) $$;
-- The state as the admin sees it (not through RLS).
create function pg_temp.done_at(course uuid) returns timestamptz language sql security definer as $$
  select completed_at from public.courses where id = course $$;
create function pg_temp.done_by(course uuid) returns uuid language sql security definer as $$
  select completed_by from public.courses where id = course $$;
create function pg_temp.status_of(meeting uuid) returns text language sql security definer as $$
  select status::text from public.course_meetings where id = meeting $$;
create function pg_temp.scheduled_in(course uuid) returns bigint language sql security definer as $$
  select count(*) from public.course_meetings where course_id = course and status = 'scheduled' $$;
create function pg_temp.new_meeting(course uuid, who text) returns text language sql as $$
  select format('insert into course_meetings (course_id, starts_at, created_by) values (%L, now() + interval ''2 days'', %L)',
    course, t.id(who)) $$;
create function pg_temp.new_listener(course uuid, member text, who text) returns text language sql as $$
  select format('insert into course_members (course_id, user_id, added_by) values (%L, %L, %L)', course, t.id(member), t.id(who)) $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- Hidden course, AC 12: only its owner and the teacher; the people it is hidden from get "not found".
select t.login('M2');
select t.eq(pg_temp.complete(t.q('H')), '42501 | sham:course_complete_role_v2', 'hidden: a mentor listener can''t complete');
select t.login('S2');
select t.eq(pg_temp.complete(t.q('H')), '42501 | sham:course_complete_role_v2', 'hidden: a student listener can''t complete');
select t.login('M');
select t.eq(pg_temp.complete(t.q('H')), 'P0002 | sham:course_not_found', 'hidden: a mentor outside the course gets not found');
select t.login('S3');
select t.eq(pg_temp.complete(t.q('H')), 'P0002 | sham:course_not_found', 'hidden: a student outside the course gets not found');
select t.ok(pg_temp.done_at(t.q('H')) is null and pg_temp.status_of(t.q('QH')) = 'scheduled', 'hidden: nothing changed');
select t.login('N');
select t.eq(pg_temp.complete(t.q('H')), 'no error', 'hidden: its owner completes it');
select t.eq(pg_temp.done_by(t.q('H')), t.id('N'), 'hidden: completed_by is the owner');
select t.eq(pg_temp.status_of(t.q('QH')), 'canceled', 'hidden: its Scheduled meeting is canceled');
-- Who reads the state of a hidden completed course.
select t.login('S2');
select t.ok((select completed_at is not null from courses where id = t.q('H')), 'hidden: a listener reads the state');
select t.ok(course_completed(t.q('H')), 'hidden: course_completed() is true for a listener');
select t.login('M');
select t.eq((select count(*) from courses where id = t.q('H')), 0::bigint, 'hidden: a mentor outside the course still reads nothing');
select t.eq(pg_temp.reopen(t.q('H')), 'P0002 | sham:course_not_found', 'hidden: and reopening is not found');
select t.eq(pg_temp.err(pg_temp.new_listener(t.q('H'), 'S3', 'M')), '42501', 'hidden: adding a listener there is the usual RLS refusal');
-- Inserts into the hidden completed course by the people who could add before.
select t.login('N');
select t.eq(pg_temp.err(pg_temp.new_meeting(t.q('H'), 'N')), '23514 | sham:course_completed_no_meetings', 'hidden: the owner can''t schedule');
select t.eq(pg_temp.err(pg_temp.new_listener(t.q('H'), 'S3', 'N')), '23514 | sham:course_completed_no_listeners', 'hidden: the owner can''t add a listener');
select t.login('T');
select t.eq(pg_temp.err(pg_temp.new_meeting(t.q('H'), 'T')), '23514 | sham:course_completed_no_meetings', 'hidden: the teacher can''t schedule');
select t.eq(pg_temp.err(pg_temp.new_listener(t.q('H'), 'S3', 'T')), '23514 | sham:course_completed_no_listeners', 'hidden: the teacher can''t add a listener');
select t.login('M2');
select t.eq(pg_temp.err(pg_temp.new_listener(t.q('H'), 'S3', 'M2')), '23514 | sham:course_completed_no_listeners',
  'hidden: a mentor listener can''t add a listener');
select t.eq(pg_temp.reopen(t.q('H')), '42501 | sham:course_reopen_role_v2', 'hidden: a mentor listener can''t reopen');
-- Feedback on the hidden completed course (it never had a completed meeting).
select t.login('S2');
select t.lives(format('insert into course_feedback (course_id, rating, body) values (%L, 5, ''Hidden but good'')', t.q('H')),
  'AC9 hidden: a listener adds feedback');
select t.login('M2');
select t.lives(format('insert into course_feedback (course_id, rating, body) values (%L, 4, ''Mentor listener'')', t.q('H')),
  'AC9 hidden: a mentor listener adds feedback');
select t.login('M');
select t.eq((select count(*) from course_feedback where course_id = t.q('H')), 0::bigint, 'AC9 hidden: outsiders read no feedback');
select t.ok(pg_temp.err(format('insert into course_feedback (course_id, rating, body) values (%L, 1, ''x'')', t.q('H'))) like '42501%',
  'AC9 hidden: an outsider can''t add feedback');

-- AC 3 / AC 5: the owner completes A. No Scheduled meeting is left, and no path brings one back.
select t.login('M');
select t.eq(pg_temp.complete(t.id('A')), 'no error', 'the owner completes A');
select t.eq(pg_temp.scheduled_in(t.id('A')), 0::bigint, 'AC3 no Scheduled meeting is left');
select t.eq(pg_temp.err(format($$select set_meeting_status(%L, 'scheduled')$$, t.q('Q1'))), '23514 | sham:meeting_already_status',
  'AC5 a meeting canceled by completing can''t be set back to Scheduled');
select t.eq(pg_temp.err(format($$select set_meeting_status(%L, 'completed')$$, t.q('Q2'))), '23514 | sham:meeting_already_status',
  'AC5 nor marked Completed');
select t.ok(pg_temp.err(format($$select update_meeting(%L, now() + interval '3 days', 'Again', '')$$, t.q('Q1'))) <> 'no error',
  'AC5 nor rescheduled');
select t.eq(t.affected(format($$update course_meetings set status = 'scheduled' where id = %L$$, t.q('Q1'))), 0::bigint,
  'AC5 a direct update of a meeting changes nothing (no update policy)');
select t.eq(pg_temp.scheduled_in(t.id('A')), 0::bigint, 'AC5 still no Scheduled meeting');
-- Insert shapes other than a plain insert.
select t.eq(pg_temp.err(format('insert into course_members (course_id, user_id, added_by) values (%L, %L, %L) on conflict do nothing',
  t.id('A'), t.id('S3'), t.id('M'))), '23514 | sham:course_completed_no_listeners', 'AC7 insert … on conflict do nothing is refused');
select t.eq(pg_temp.err(format('insert into course_members (course_id, user_id, added_by) select %L, id, %L from profiles where id in (%L, %L)',
  t.id('A'), t.id('M'), t.id('S2'), t.id('S3'))), '23514 | sham:course_completed_no_listeners', 'AC7 insert … select of several listeners is refused');
select t.eq(pg_temp.err(format($$insert into course_meetings (course_id, starts_at, created_by, status) values (%L, now() - interval '1 hour', %L, 'completed')$$,
  t.id('A'), t.id('M'))), '23514 | sham:course_completed_no_meetings', 'AC5 a meeting sent as already Completed is refused');
select t.eq(pg_temp.err(format($$insert into course_meetings (course_id, starts_at, created_by, status) values (%L, now() - interval '1 hour', %L, 'canceled')$$,
  t.id('A'), t.id('M'))), '23514 | sham:course_completed_no_meetings', 'AC5 a meeting sent as Canceled is refused');
-- Other roles keep their own refusal (the completed state adds nothing for them).
select t.login('S1');
select t.ok(pg_temp.err(pg_temp.new_meeting(t.id('A'), 'S1')) <> 'no error', 'AC5 a listener can''t schedule');
select t.ok(pg_temp.err(pg_temp.new_listener(t.id('A'), 'S3', 'S1')) <> 'no error', 'AC7 a student can''t add a listener');
select t.ok(pg_temp.err(pg_temp.new_listener(t.id('A'), 'S1', 'S1')) <> 'no error', 'AC7 nobody joins by themselves');
select t.login('S3');
select t.ok(pg_temp.err(pg_temp.new_listener(t.id('A'), 'S3', 'S3')) <> 'no error', 'AC7 a student outside can''t join a completed course');
select t.login('M2');
select t.ok(pg_temp.err(pg_temp.new_meeting(t.id('A'), 'M2')) <> 'no error', 'AC5 a mentor listener can''t schedule');
select t.login(null);
select t.ok(pg_temp.err(pg_temp.new_meeting(t.id('A'), 'M')) <> 'no error', 'AC5 signed out: no meeting');
select t.ok(pg_temp.err(pg_temp.new_listener(t.id('A'), 'S3', 'M')) <> 'no error', 'AC7 signed out: no listener');
reset role;
select t.eq((select count(*) from course_members where course_id = t.id('A')), 2::bigint, 'AC7 the listeners of A are the two from before');
select t.eq((select count(*) from course_meetings where course_id = t.id('A')), 7::bigint, 'AC5 the meetings of A are the seven from before');
select t.eq((select count(*) from homework_assignments where course_id = t.id('A')), 5::bigint, 'AC6 the assignments of A are the five from before');
-- The service role / a definer function (no app role): refused too, in a hidden completed course as well.
select t.eq(pg_temp.err(pg_temp.new_listener(t.id('A'), 'S3', 'M')), '23514 | sham:course_completed_no_listeners', 'AC7 outside the app roles: refused');
select t.eq(pg_temp.err(pg_temp.new_meeting(t.q('H'), 'N')), '23514 | sham:course_completed_no_meetings', 'AC5 outside the app roles, hidden course: refused');

-- AC 8: the teacher and a mentor listener, on homework assigned before completing.
select t.login('S1');
select t.lives(format('select submit_homework(%L, %L, %L, %L, %L, %L)', t.q('HW2'), t.id('A'), t.assignment(t.id('A'), 2),
  'Second', '', array[t.id('S1') || '/' || t.q('HW2') || '/1.jpg']), 'AC8 a listener sends homework for assignment 2');
select t.lives(format('select submit_homework(%L, %L, %L, %L, %L, %L)', t.q('HW3'), t.id('A'), t.assignment(t.id('A'), 3),
  'Third', '', array[t.id('S1') || '/' || t.q('HW3') || '/1.jpg']), 'AC8 and for assignment 3');
select t.login('T');
select t.eq(t.affected(format($$update homework set status = 'checked', checked_by = %L, mentor_comment = 'fine' where id = %L$$,
  t.id('T'), t.q('HW2'))), 1::bigint, 'AC8 the teacher checks it and comments');
select t.lives(format('select set_meeting_homework_checked(%L, true)', md5('meeting' || t.id('A')::text || '2')::uuid),
  'AC8 the teacher marks the meeting''s homework checked');
select t.lives(format('select set_meeting_homework_checked(%L, false)', md5('meeting' || t.id('A')::text || '2')::uuid),
  'AC8 and unmarks it');

-- AC 10: more of "everything else", on the completed course A.
select t.login('S1');
select t.lives(format('select mark_attendance(%L)', md5('meeting' || t.id('A')::text || '1')::uuid), 'AC10 attendance is marked');
select t.lives(format('select unmark_attendance(%L)', md5('meeting' || t.id('A')::text || '1')::uuid), 'AC10 and unmarked');
select t.lives(format('insert into course_messages (course_id, author_id, body) values (%L, %L, ''hi'')', t.id('A'), t.id('S1')),
  'AC10 a listener writes in the course chat');
select t.login('T');
select t.lives(format('select set_course_discipline(%L, null)', t.id('A')), 'AC10 the discipline is changed');
-- Removing a listener, then adding them back, is refused: said in AC 7 ("no new listeners").
select t.login('M');
select t.lives(format('select remove_listener(%L, %L)', t.id('A'), t.id('M2')), 'AC7 a listener is removed');
select t.eq(pg_temp.err(pg_temp.new_listener(t.id('A'), 'M2', 'M')), '23514 | sham:course_completed_no_listeners',
  'AC7 a removed listener can''t be added back while the course is completed');

-- Accounts that aren't approved: pending and rejected. They read nothing and change nothing.
reset role;
update profiles set access_status = 'pending' where id = t.id('S1');
update profiles set access_status = 'rejected' where id = t.id('M');
update profiles set access_status = 'pending' where id = t.id('N');
select t.login('S1');
select t.eq((select count(*) from courses), 0::bigint, 'pending listener: reads no course');
select t.ok(pg_temp.err(format('insert into course_feedback (course_id, rating, body) values (%L, 5, ''pending'')', t.id('A'))) <> 'no error',
  'pending listener: can''t add feedback to the completed course');
select t.eq(pg_temp.reopen(t.id('A')), '42501 | sham:course_reopen_role_v2', 'pending listener: can''t reopen');
select t.login('M');
select t.eq((select count(*) from courses), 0::bigint, 'rejected owner: reads no course');
select t.eq(pg_temp.reopen(t.id('A')), '42501 | sham:course_reopen_role_v2', 'rejected owner: can''t reopen');
select t.ok(pg_temp.err(pg_temp.new_meeting(t.id('A'), 'M')) <> 'no error', 'rejected owner: can''t schedule');
select t.login('N');
select t.eq(pg_temp.reopen(t.q('H')), '42501 | sham:course_reopen_role_v2', 'pending owner of a hidden course: can''t reopen');
select t.eq(pg_temp.complete(t.id('B')), '42501 | sham:course_complete_role_v2', 'pending owner: can''t complete');
select t.ok(pg_temp.done_at(t.id('A')) is not null and pg_temp.done_at(t.q('H')) is not null and pg_temp.done_at(t.id('B')) is null,
  'not approved: nothing changed');
reset role;
update profiles set access_status = 'approved';

-- Another workspace: its teacher, mentor and student reach nothing here.
insert into workspaces (id, name, created_at) values (t.q('W2'), 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values
  (t.q('XT'), 'xt197qa@x.test', '{"full_name":"Xena Teacher"}'), (t.q('XM'), 'xm197qa@x.test', '{"full_name":"Xavi Mentor"}'),
  (t.q('XS'), 'xs197qa@x.test', '{"full_name":"Xu Student"}');
update profiles set workspace_id = t.q('W2'), access_status = 'approved' where id in (t.q('XT'), t.q('XM'), t.q('XS'));
update profiles set role = 'teacher' where id = t.q('XT');
update profiles set role = 'mentor' where id = t.q('XM');
create function pg_temp.login_x(who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.q(who), 'role', 'authenticated')::text, false);
  set role authenticated;
end $$;
grant execute on function pg_temp.login_x(text) to authenticated, anon;
select pg_temp.login_x('XT');
select t.eq((select count(*) from courses where id in (t.id('A'), t.id('B'), t.q('H'))), 0::bigint, 'other workspace teacher: reads none of the courses');
select t.ok(not course_completed(t.id('A')), 'other workspace teacher: course_completed() tells nothing');
select t.eq(pg_temp.complete(t.id('B')), 'P0002 | sham:course_not_found', 'other workspace teacher: completing is not found');
select t.eq(pg_temp.reopen(t.id('A')), 'P0002 | sham:course_not_found', 'other workspace teacher: reopening is not found');
select t.ok(pg_temp.err(format('insert into course_meetings (course_id, starts_at, created_by) values (%L, now() + interval ''2 days'', %L)',
  t.id('A'), t.q('XT'))) not in ('no error', '23514 | sham:course_completed_no_meetings'),
  'other workspace teacher: a meeting for the completed course is refused without telling its state');
select t.ok(pg_temp.err(format('insert into course_members (course_id, user_id, added_by) values (%L, %L, %L)',
  t.id('A'), t.q('XS'), t.q('XT'))) not in ('no error', '23514 | sham:course_completed_no_listeners'),
  'other workspace teacher: a listener for the completed course is refused without telling its state');
select pg_temp.login_x('XM');
select t.eq(pg_temp.reopen(t.id('A')), 'P0002 | sham:course_not_found', 'other workspace mentor: not found');
select pg_temp.login_x('XS');
select t.eq(pg_temp.complete(t.id('B')), 'P0002 | sham:course_not_found', 'other workspace student: not found');
select t.ok(pg_temp.err(format('insert into course_feedback (course_id, rating, body) values (%L, 5, ''x'')', t.id('A'))) <> 'no error',
  'other workspace student: no feedback on the completed course');
reset role;
select t.ok(pg_temp.done_at(t.id('A')) is not null and pg_temp.done_at(t.id('B')) is null, 'other workspace: nothing changed');

-- AC 11: reopen, add, complete again. The second completion saves the new person and time and cancels the new meeting.
create temp table first_done as select completed_at from courses where id = t.id('A');
grant select on first_done to authenticated;
select t.login('T');
select t.eq(pg_temp.reopen(t.id('A')), 'no error', 'AC11 the teacher reopens A');
select t.eq(pg_temp.reopen(t.id('A')), 'no error', 'AC12 reopening again is a no-op');
select t.eq(pg_temp.status_of(t.q('Q1')), 'canceled', 'AC11 the canceled meeting stays canceled');
select t.eq(pg_temp.err(format($$select set_meeting_status(%L, 'scheduled')$$, t.q('Q1'))), '23514 | sham:meeting_already_status',
  'AC11 and can''t be set back after reopening either');
select t.login('M');
select t.eq(pg_temp.err(pg_temp.new_listener(t.id('A'), 'M2', 'M')), 'no error', 'AC11 the removed listener is added back');
select t.eq(pg_temp.err(format('insert into course_meetings (id, course_id, starts_at, created_by) values (%L, %L, now() + interval ''2 days'', %L)',
  t.q('Q3'), t.id('A'), t.id('M'))), 'no error', 'AC11 a new meeting is scheduled');
select t.login('T');
select pg_sleep(0.01);
select t.eq(pg_temp.complete(t.id('A')), 'no error', 'the teacher completes A a second time');
select t.eq(pg_temp.done_by(t.id('A')), t.id('T'), 'second completion: completed_by is the teacher');
select t.ok(pg_temp.done_at(t.id('A')) > (select completed_at from first_done), 'second completion: completed_at is the new time');
select t.eq(pg_temp.status_of(t.q('Q3')), 'canceled', 'second completion: the meeting added in between is canceled');
reset role;
select t.eq((select status_changed_by from course_meetings where id = t.q('Q3')), t.id('T'), 'second completion: canceled by the teacher');
select t.eq((select status_changed_by from course_meetings where id = t.q('Q1')), t.id('M'),
  'second completion: a meeting canceled the first time keeps who canceled it');
select t.eq((select count(*) from course_feedback where course_id = t.q('H')), 2::bigint, 'feedback is untouched by all of this');

-- Two competing actions, as far as one session shows it: both inside one transaction.
-- (a) complete, then add: the adds are refused, and after a rollback nothing of either is left.
select t.login('N');
begin;
select t.eq(pg_temp.complete(t.id('B')), 'no error', 'race a: B is completed inside a transaction');
select t.eq(pg_temp.err(pg_temp.new_meeting(t.id('B'), 'N')), '23514 | sham:course_completed_no_meetings', 'race a: a meeting right after is refused');
select t.eq(pg_temp.err(pg_temp.new_listener(t.id('B'), 'S3', 'N')), '23514 | sham:course_completed_no_listeners', 'race a: a listener right after is refused');
rollback;
select t.login('N');
select t.ok(pg_temp.done_at(t.id('B')) is null, 'race a: rolled back, B is active');
-- (b) add, then complete: the meeting added just before is canceled by the completion; the listener stays.
begin;
select t.eq(pg_temp.err(format('insert into course_meetings (id, course_id, starts_at, created_by) values (%L, %L, now() + interval ''2 days'', %L)',
  t.q('QB'), t.id('B'), t.id('N'))), 'no error', 'race b: a meeting is added');
select t.eq(pg_temp.err(pg_temp.new_listener(t.id('B'), 'S3', 'N')), 'no error', 'race b: a listener is added');
select t.eq(pg_temp.complete(t.id('B')), 'no error', 'race b: then B is completed');
commit;
select t.login('N');
select t.eq(pg_temp.status_of(t.q('QB')), 'canceled', 'race b: the meeting added just before is canceled');
select t.eq((select count(*) from course_members where course_id = t.id('B') and user_id = t.id('S3')), 1::bigint, 'race b: the listener stays');
-- (c) complete and reopen in one transaction leaves the course active, but its Scheduled meetings canceled.
select t.eq(pg_temp.reopen(t.id('B')), 'no error', 'B is reopened');
select t.eq(pg_temp.err(format('insert into course_meetings (id, course_id, starts_at, created_by) values (%L, %L, now() + interval ''2 days'', %L)',
  t.q('QC'), t.id('B'), t.id('N'))), 'no error', 'race c: a meeting is added');
begin;
select complete_course(t.id('B'));
select reopen_course(t.id('B'));
commit;
select t.login('N');
select t.ok(pg_temp.done_at(t.id('B')) is null, 'race c: completed and reopened at once: active');
select t.eq(pg_temp.status_of(t.q('QC')), 'canceled', 'race c: its Scheduled meeting was canceled all the same');

-- AC 10: a completed course is deleted as today, with its rows.
select t.login('T');
select t.lives(format('select delete_course(%L)', t.id('A')), 'AC10 the teacher deletes a completed course');
reset role;
select t.eq((select count(*) from courses where id = t.id('A')), 0::bigint, 'AC10 it is gone');
select t.eq((select count(*) from course_meetings where course_id = t.id('A')), 0::bigint, 'AC10 with its meetings');
