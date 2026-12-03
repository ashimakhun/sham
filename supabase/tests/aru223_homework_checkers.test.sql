-- ARU-223: homework checkers, part 1 (0088_homework_checkers.sql).
-- Fixture (t.seed): teacher T; mentors M (owns A), N (owns B), M2; students S1, S2. Course A: listeners S1, S2, N, M2.
-- Course B: listeners S1, M2. Homework: HW_A1 (S1 in A, photo a1.jpg, submitted), HW_A2 (S1 in A, checked by M),
-- HW_B1 (S1 in B, photo b1.jpg), plus a PDF on HW_A2.
select t.seed();

insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')),
  (t.id('A'), t.id('S2'), t.id('M')),
  (t.id('A'), t.id('N'), t.id('M')),
  (t.id('A'), t.id('M2'), t.id('M')),
  (t.id('B'), t.id('S1'), t.id('N')),
  (t.id('B'), t.id('M2'), t.id('N'));
insert into storage.objects (bucket_id, name, owner) values
  ('homework-files', t.id('S1') || '/' || t.id('HW_A2') || '/work.pdf', t.id('S1'));
insert into homework_pdfs (homework_id, path, name, size) values
  (t.id('HW_A2'), t.id('S1') || '/' || t.id('HW_A2') || '/work.pdf', 'work.pdf', 100);

-- The hint of the error a statement raises (null when it succeeds).
create function t.hint_of(sql text) returns text language plpgsql as $$
declare h text;
begin
  execute sql;
  return null;
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return coalesce(h, sqlstate);
end $$;
grant execute on function t.hint_of(text) to authenticated;

create function t.seen(who text) returns bigint language sql as $$
  select count(*) from homework where course_id = t.id(who)
$$;
grant execute on function t.seen(text) to authenticated;

-- Data: the table, realtime, the workspace guard.
select t.ok(exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'course_homework_checkers'),
  'data: course_homework_checkers is in supabase_realtime');
select t.ok(exists (select 1 from pg_trigger where tgname = 'zz_workspace_guard' and tgrelid = 'course_homework_checkers'::regclass),
  'data: course_homework_checkers has the workspace guard');

-- AC 3: no checkers -> sender, owner and teacher only.
select t.login('M');
select t.eq(t.seen('A'), 2::bigint, 'AC3 owner M sees A''s homework');
select t.eq((select count(*) from storage.objects where name = t.id('S1') || '/a1.jpg'), 1::bigint, 'AC3 owner M reads the photo');
select t.eq((select count(*) from storage.objects where bucket_id = 'homework-files'), 1::bigint, 'AC3 owner M reads the PDF');
select t.eq((select count(*) from homework_pdfs), 1::bigint, 'AC3 owner M reads the PDF row');
reset role; select t.login('T');
select t.eq((select count(*) from homework), 3::bigint, 'AC3 the teacher sees every course''s homework');
reset role; select t.login('S1');
select t.eq((select count(*) from homework), 3::bigint, 'AC3 the sender sees their own homework');
reset role; select t.login('N');
select t.eq(t.seen('A'), 0::bigint, 'AC3 mentor listener N (not the owner) sees none of A''s homework');
select t.eq(t.seen('B'), 1::bigint, 'AC3 N, owner of B, sees B''s homework');
select t.eq((select count(*) from storage.objects where name = t.id('S1') || '/a1.jpg'), 0::bigint, 'AC5 N can''t read A''s photo');
select t.eq((select count(*) from storage.objects where bucket_id = 'homework-files'), 0::bigint, 'AC5 N can''t read A''s PDF');
select t.eq((select count(*) from homework_pdfs), 0::bigint, 'AC5 N gets no PDF rows');
select t.eq(t.affected($$update homework set status = 'checked', checked_by = auth.uid() where id = '00000000-0000-0000-0000-0000000000e1'$$),
  0::bigint, 'AC5 N can''t check A''s homework');
reset role; select t.login('M2');
select t.eq((select count(*) from homework), 0::bigint, 'AC3 mentor M2 (no course) sees no homework');

-- AC 1: who picks checkers.
reset role; select t.login('N');
select t.eq(t.hint_of($$select set_homework_checker('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b3', true)$$),
  'sham:homework_checker_role_v2', 'AC1 a mentor listener who isn''t the owner can''t pick checkers');
reset role; select t.login('S1');
select t.eq(t.hint_of($$select set_homework_checker('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b3', true)$$),
  'sham:homework_checker_role_v2', 'AC1 a student can''t pick checkers');
reset role; select t.login('M');
select t.eq(t.hint_of($$select set_homework_checker('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', true)$$),
  'sham:homework_checker_mentor_listener', 'AC1 a student listener can''t be a checker');
select t.eq(t.hint_of($$select set_homework_checker('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a1', true)$$),
  'sham:homework_checker_mentor_listener', 'AC1 the teacher (never a listener) can''t be a checker');
select t.throws($$insert into course_homework_checkers (course_id, user_id) values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b3')$$,
  '42501', 'AC1 no direct writes to the table');
select t.lives($$select set_homework_checker('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b3', true)$$,
  'AC1 owner M makes M2 a checker of A');
select t.lives($$select set_homework_checker('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b3', true)$$,
  'AC1 again: no error (safe retry)');
reset role; select t.login('N');
select t.lives($$select set_homework_checker('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b3', true)$$,
  'AC1 owner N makes M2 a checker of B');
reset role;
select t.eq((select count(*) from course_homework_checkers), 2::bigint, 'AC1 two checker rows');

-- AC 2: the rows are readable by the course's participants and the teacher.
select t.login('S2');
select t.eq((select count(*) from course_homework_checkers), 1::bigint, 'AC2 listener S2 reads A''s checkers (not B''s)');
reset role; select t.login('T');
select t.eq((select count(*) from course_homework_checkers), 2::bigint, 'AC2 the teacher reads every checker');
reset role; select t.login('M');
select t.eq((select count(*) from course_homework_checkers), 1::bigint, 'AC2 owner M reads A''s checkers');

-- AC 4: with checkers.
reset role; select t.login('M2');
select t.eq((select count(*) from homework), 3::bigint, 'AC4 checker M2 sees A''s and B''s homework');
select t.eq((select count(*) from storage.objects where name = t.id('S1') || '/a1.jpg'), 1::bigint, 'AC4 checker M2 reads the photo');
select t.eq((select count(*) from storage.objects where bucket_id = 'homework-files'), 1::bigint, 'AC4 checker M2 reads the PDF');
select t.eq(t.affected($$update homework set status = 'checked', checked_by = auth.uid(), mentor_comment = 'Good' where id = '00000000-0000-0000-0000-0000000000e1'$$),
  1::bigint, 'AC4 checker M2 checks HW_A1');
select t.throws($$update homework set status = 'checked', checked_by = '00000000-0000-0000-0000-0000000000b1' where id = '00000000-0000-0000-0000-0000000000e3'$$,
  '42501', 'AC4 a checker checks only as themselves');
reset role;
select t.eq((select checked_by from homework where id = t.id('HW_A1')), t.id('M2'), 'AC4 checked_by is the checker');
select t.eq((select checked_by from homework where id = t.id('HW_A2')), t.id('M'), 'AC6 an earlier check keeps who checked it');
-- A checker's own homework: seen, never checked by themselves.
insert into homework (id, student_id, course_id, title, status) values
  ('00000000-0000-0000-0000-0000000000f9', t.id('M2'), t.id('A'), 'M2 own', 'submitted');
select t.login('M2');
select t.eq(t.affected($$update homework set status = 'checked', checked_by = auth.uid() where id = '00000000-0000-0000-0000-0000000000f9'$$),
  0::bigint, 'AC4 a checker can''t check their own homework');
reset role; select t.login('N');
select t.eq(t.seen('A'), 0::bigint, 'AC4 N (not a checker) still sees none of A''s homework');
reset role; select t.login('M');
select t.eq(t.affected($$update homework set mentor_comment = 'Fine', checked_by = auth.uid(), status = 'checked' where id = '00000000-0000-0000-0000-0000000000f9'$$),
  1::bigint, 'AC4 the owner checks the checker''s homework');

-- AC 5 / AC 9: only the owner and the teacher remove listeners (and list or delete their files).
reset role; select t.login('M2');
select t.eq(t.hint_of($$select * from listener_homework_photos('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1')$$),
  'sham:listener_remove_owner_only_v2', 'AC5 checker M2: listener_homework_photos refused');
select t.eq(t.hint_of($$select * from listener_homework_pdfs('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1')$$),
  'sham:listener_remove_owner_only_v2', 'AC5 checker M2: listener_homework_pdfs refused');
select t.eq(t.hint_of($$select remove_listener('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c2')$$),
  'sham:listener_remove_owner_only_v2', 'AC9 checker M2 can''t remove a listener');
select t.eq(t.affected($$delete from storage.objects where name like '%/a1.jpg' or name like '%/work.pdf'$$), 0::bigint,
  'AC5 checker M2 can''t delete the listener''s files');
reset role; select t.login('N');
select t.eq(t.hint_of($$select remove_listener('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c2')$$),
  'sham:listener_remove_owner_only_v2', 'AC9 mentor N (not the owner) can''t remove a listener');
select t.eq(t.hint_of($$select * from listener_homework_photos('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1')$$),
  'sham:listener_remove_owner_only_v2', 'AC5 N: listener_homework_photos refused');
select t.lives($$insert into course_members (course_id, user_id, added_by) values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000b2')$$,
  'AC9 adding listeners is unchanged: N adds S3 to A');
reset role; select t.login('M');
select t.eq((select count(*) from listener_homework_photos(t.id('A'), t.id('S1'))), 2::bigint, 'AC9 owner M lists S1''s homework');
select t.eq((select count(*) from listener_homework_pdfs(t.id('A'), t.id('S1'))), 1::bigint, 'AC9 owner M lists S1''s PDF');
select t.eq((select count(*) from listener_homework_photos('00000000-0000-0000-0000-00000000ffff', t.id('S1'))), 0::bigint,
  'AC9 a course that is gone: no rows');
select t.eq(t.affected($$delete from storage.objects where name like '%/a1.jpg' or name like '%/work.pdf'$$), 2::bigint,
  'AC9 owner M deletes the listener''s photo and PDF');
select t.lives($$select remove_listener('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1')$$,
  'AC9 owner M removes S1');
reset role;
select t.eq((select count(*) from homework where course_id = t.id('A') and student_id = t.id('S1')), 0::bigint,
  'AC9 S1''s homework in A is gone');

-- AC 8: only the current owner or the teacher changes the owner.
select t.login('M2');
select t.eq(t.hint_of($$select change_course_owner('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b1')$$),
  'sham:owner_change_owner_only_v2', 'AC8 checker M2 can''t change B''s owner');
reset role; select t.login('M');
select t.eq(t.hint_of($$select change_course_owner('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b1')$$),
  'sham:owner_change_owner_only_v2', 'AC8 mentor M can''t make themselves the owner of B');
reset role; select t.login('S1');
select t.eq(t.hint_of($$select change_course_owner('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b1')$$),
  'sham:owner_change_role_v2', 'AC8 a student keeps the old error');
reset role; select t.login('T');
select t.lives($$select change_course_owner('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b1')$$,
  'AC8 the teacher hands B from N to M');
reset role;
select t.ok(exists (select 1 from course_homework_checkers where course_id = t.id('B') and user_id = t.id('M2')),
  'AC8 B''s checkers stay after the owner change');
select t.login('M');
select t.eq(t.seen('B'), 1::bigint, 'AC8 the new owner M sees B''s homework');
select t.lives($$select set_homework_checker('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b3', false)$$,
  'AC8 the new owner changes B''s checkers');
select t.lives($$select set_homework_checker('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b3', true)$$,
  'AC8 ... and back');
reset role; select t.login('N');
select t.eq(t.seen('B'), 0::bigint, 'AC8 the old owner N no longer sees B''s homework');
select t.eq(t.hint_of($$select set_homework_checker('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b3', false)$$),
  'sham:homework_checker_role_v2', 'AC8 the old owner N can''t change B''s checkers');
select t.eq(t.hint_of($$select change_course_owner('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b2')$$),
  'sham:owner_change_owner_only_v2', 'AC8 the old owner N can''t take B back');
reset role; select t.login('M');
select t.lives($$select change_course_owner('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b2')$$,
  'AC8 the current owner M hands B back to N');

-- AC 7: losing checker access.
reset role; select t.login('T');
select t.lives($$select set_homework_checker('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b2', true)$$,
  'AC1 the teacher makes N a checker of A');
reset role; select t.login('N');
select t.eq(t.seen('A'), 1::bigint, 'AC7 checker N sees A''s homework (M2''s; S1''s went with S1)');
reset role; select t.login('M');
select t.lives($$select set_homework_checker('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b2', false)$$,
  'AC7 owner M turns N''s switch off');
reset role; select t.login('N');
select t.eq(t.seen('A'), 0::bigint, 'AC7 switch off: N no longer sees A''s homework');
reset role; select t.login('M');
select t.lives($$select set_homework_checker('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b2', true)$$,
  'AC7 owner M makes N a checker again');
select t.lives($$select remove_listener('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b2')$$,
  'AC7 owner M removes N from A');
reset role;
select t.ok(not exists (select 1 from course_homework_checkers where user_id = t.id('N')), 'AC7 removed listener: no checker row');
select t.login('N');
select t.eq(t.seen('A'), 0::bigint, 'AC7 removed: N sees none of A''s homework');
reset role; select t.login('T');
select t.lives($$select set_user_role('00000000-0000-0000-0000-0000000000b3', 'student')$$, 'AC7 the teacher makes M2 a student');
reset role;
select t.ok(not exists (select 1 from course_homework_checkers where user_id = t.id('M2')), 'AC7 student: every checker row of M2 is gone');
select t.login('M2');
select t.eq((select count(*) from homework), 1::bigint, 'AC7 M2 sees only their own homework');
reset role;
