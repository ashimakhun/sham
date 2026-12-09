-- ARU-264 QA: a past-added meeting behaves like any history meeting (AC 6, AC 9), and the hidden-course rule holds.
-- Seed: course A owned by mentor M, B owned by mentor N; teacher T; S1 a student listener of A.
select t.seed();
insert into course_members (course_id, user_id, added_by) values (t.id('A'), t.id('S1'), t.id('M'));
insert into courses (id, title, created_by, hidden) values ('00000000-0000-0000-0000-0000000264d9', 'Hidden', t.id('N'), true);

select t.login('M');
select t.lives($$insert into course_meetings (id, course_id, starts_at, status, created_by) values
  ('00000000-0000-0000-0000-0000000264a1', t.id('A'), now() - interval '2 days', 'completed', t.id('M'))$$, 'setup: M adds a past meeting');

-- AC 6: the listener answers attendance and the owner and the listener write notes on it.
reset role; select t.login('S1');
select t.lives($$select set_attendance('00000000-0000-0000-0000-0000000264a1', true)$$, 'AC6 a listener answers attendance');
select t.lives($$select add_meeting_listener_notes('00000000-0000-0000-0000-0000000264a1', 'What we covered', true)$$,
  'AC6 a listener adds notes');
reset role; select t.login('M');
select t.lives($$select add_meeting_listener_notes('00000000-0000-0000-0000-0000000264a1', 'Owner notes', false)$$,
  'AC6 the owner adds notes');

-- AC 9: it is Completed, so it can't be edited or rescheduled, and its status is final.
select t.throws($$select update_meeting('00000000-0000-0000-0000-0000000264a1', now() + interval '1 day', 'Meeting', null)$$,
  '23514', 'AC9 a past-added meeting cannot be edited');
select t.throws($$select set_meeting_status('00000000-0000-0000-0000-0000000264a1', 'canceled')$$, '23514',
  'AC9 a past-added meeting cannot be canceled');

-- Hidden course: an outsider can't add a past meeting; the teacher can.
select t.throws($$insert into course_meetings (course_id, starts_at, status, created_by) values
  ('00000000-0000-0000-0000-0000000264d9', now() - interval '1 day', 'completed', t.id('M'))$$, '42501',
  'access: a mentor outside a hidden course');
reset role; select t.login('T');
select t.lives($$insert into course_meetings (course_id, starts_at, status, created_by) values
  ('00000000-0000-0000-0000-0000000264d9', now() - interval '1 day', 'completed', t.id('T'))$$,
  'access: the teacher adds a past meeting on a hidden course');
reset role;
select t.eq((select count(*) from course_meetings where course_id = '00000000-0000-0000-0000-0000000264d9' and homework_checked_by = t.id('T')),
  1::bigint, 'the teacher''s past meeting is stamped as theirs');
