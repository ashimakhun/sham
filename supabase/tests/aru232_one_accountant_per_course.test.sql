-- ARU-232: one accountant per paid course. Rules under test: supabase/migrations/0092_one_accountant_per_course.sql.
-- Fixture: teacher T; mentors M (owns A), N (owns B), M2; students S1, S2. A1 = N and A2 = M2 are accountants; M isn't.
-- C (owned by T) is unpaid. H is hidden, owned by M, with N and S1 as listeners. H2 is hidden, owned by N.
select t.seed();
create function t.x(name text) returns uuid language sql immutable as $$ select coalesce(t.id(name), md5('aru232-' || name)::uuid) $$;
grant execute on function t.x(text) to anon, authenticated, service_role;
create function t.xlogin(who text) returns void language plpgsql as $$
begin
  if who is null then
    perform set_config('request.jwt.claims', '', false);
    set role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', t.x(who), 'role', 'authenticated')::text, false);
    set role authenticated;
  end if;
end $$;
grant execute on function t.xlogin(text) to anon, authenticated;
insert into courses (id, title, created_by) values (t.x('C'), 'Chemistry', t.x('T'));
insert into courses (id, title, created_by, hidden) values
  (t.x('H'), 'Hidden', t.x('M'), true),
  (t.x('H2'), 'Hidden two', t.x('N'), true);
insert into course_members (course_id, user_id, added_by) values
  (t.x('A'), t.x('S1'), t.x('M')),
  (t.x('B'), t.x('S1'), t.x('N')),
  (t.x('H'), t.x('N'), t.x('M')),
  (t.x('H'), t.x('S1'), t.x('M'));
update profiles set is_accountant = true where id in (t.x('N'), t.x('M2'));

-- The hint (sham:<code>) a statement fails with, or 'no error'.
create function pg_temp.hint(sql text) returns text language plpgsql as $$
declare h text;
begin
  execute sql;
  return 'no error';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return coalesce(nullif(h, ''), sqlstate);
end $$;
grant execute on function pg_temp.hint(text) to authenticated, anon;
create function pg_temp.acc(course uuid) returns uuid language sql security definer as $$
  select accountant_id from course_billing where course_id = course
$$;
grant execute on function pg_temp.acc(uuid) to authenticated, anon;

-- Data
select t.ok(exists (select 1 from information_schema.columns where table_name = 'course_billing' and column_name = 'accountant_id'),
  'data: course_billing.accountant_id exists');
select t.eq((select confdeltype::text from pg_constraint where conrelid = 'course_billing'::regclass and contype = 'f'
  and conkey = array[(select attnum from pg_attribute where attrelid = 'course_billing'::regclass and attname = 'accountant_id')]),
  'n', 'data: accountant_id is on delete set null');

-- AC 1: an accountant selects an unpaid course and handles it.
select t.xlogin('N');
select t.lives(format('select select_paid_course(%L, 1, 5)', t.x('A')), 'AC1 N selects A');
select t.eq(pg_temp.acc(t.x('A')), t.x('N'), 'AC1 A is handled by N');
select t.eq(pg_temp.hint(format('select select_paid_course(%L, 6, 5)', t.x('C'))), '23514', 'AC1 an invalid period gets today''s error');
select t.eq((select count(*) from course_billing where course_id = t.x('C')), 0::bigint, 'AC1 and nothing is saved');
select t.xlogin('M');
select t.eq(pg_temp.hint(format('select select_paid_course(%L, 1, 5)', t.x('C'))), 'sham:billing_accountant_only', 'AC1 a mentor without Accountant can''t select');
select t.xlogin('S2');
select t.eq(pg_temp.hint(format('select select_paid_course(%L, 1, 5)', t.x('C'))), 'sham:billing_accountant_only', 'AC1 a student can''t select');
select t.xlogin('T');
select t.eq(pg_temp.hint(format('select select_paid_course(%L, 1, 5)', t.x('C'))), 'sham:billing_accountant_only', 'AC1 the teacher can''t select');
select t.xlogin(null);
select t.throws(format('select select_paid_course(%L, 1, 5)', t.x('C')), '42501', 'AC1 anon can''t call it');

-- AC 3 / AC 5: another accountant can't select or take N's course.
select t.xlogin('M2');
select t.eq(pg_temp.hint(format('select select_paid_course(%L, 3, 4)', t.x('A'))), 'sham:billing_taken', 'AC3 M2 selecting A: billing_taken');
select t.eq(pg_temp.hint(format('select take_paid_course(%L)', t.x('A'))), 'sham:billing_taken', 'AC3 M2 taking A: billing_taken');
select t.eq((select count(*) from course_billing where course_id = t.x('A')), 1::bigint, 'AC3 M2 still reads A (Select courses shows «ведёт»)');
select t.eq((select accountant_id from course_billing where course_id = t.x('A')), t.x('N'), 'AC3 and sees who handles it');
select t.eq(pg_temp.hint(format('select select_paid_course(%L, 1, 5)', t.x('H'))), 'sham:course_not_found', 'ARU-40 M2 can''t select a hidden course they can''t see');
select t.lives(format('select select_paid_course(%L, 2, 6)', t.x('B')), 'AC1 M2 selects B');
reset role;
select t.eq((select start_day || '-' || end_day from course_billing where course_id = t.x('A')), '1-5', 'AC3 A''s period is unchanged');

-- Clients never write accountant_id or selected_by.
select t.xlogin('M2');
select t.throws(format('update course_billing set accountant_id = %L where course_id = %L', t.x('M2'), t.x('B')), '42501', 'data: no direct accountant_id update');
select t.throws(format('insert into course_billing (course_id, start_day, end_day, accountant_id) values (%L, 1, 5, %L)', t.x('C'), t.x('N')),
  '42501', 'data: no direct accountant_id insert');

-- AC 9: own accountant and the teacher change the period; another accountant doesn't.
select t.xlogin('M2');
select t.eq(t.affected(format('update course_billing set start_day = 2 where course_id = %L', t.x('A'))), 0::bigint, 'AC9 M2 can''t change N''s period');
select t.xlogin('N');
select t.eq(t.affected(format('update course_billing set start_day = 2 where course_id = %L', t.x('A'))), 1::bigint, 'AC9 N changes their own period');
select t.xlogin('T');
select t.eq(t.affected(format('update course_billing set end_day = 9 where course_id = %L', t.x('A'))), 1::bigint, 'AC9 the teacher changes any period');

-- AC 8: payments of A (N's) only for N and the teacher.
select t.xlogin('N');
select t.lives(format('insert into course_payments (course_id, user_id, month) values (%L, %L, ''2026-12-01'')', t.x('A'), t.x('S1')), 'AC8 N marks S1 paid in A');
select t.lives(format('insert into course_payment_exemptions (course_id, user_id) values (%L, %L)', t.x('A'), t.x('S1')), 'AC8 N sets S1 exempt in A');
reset role;
insert into course_payment_requests (course_id, user_id, month, proof_path, proof_type) values
  (t.x('A'), t.x('S1'), '2026-12-01', t.x('S1') || '/pa.jpg', 'image'),
  (t.x('B'), t.x('S1'), '2026-12-01', t.x('S1') || '/pb.jpg', 'image');
insert into storage.objects (bucket_id, name, owner) values
  ('payment-proofs', t.x('S1') || '/pa.jpg', t.x('S1')),
  ('payment-proofs', t.x('S1') || '/pb.jpg', t.x('S1'));
select t.xlogin('M2');
select t.eq((select count(*) from course_payments where course_id = t.x('A')), 0::bigint, 'AC8 M2 reads no marks of A');
select t.eq((select count(*) from course_payment_exemptions where course_id = t.x('A')), 0::bigint, 'AC8 M2 reads no exemptions of A');
select t.eq((select count(*) from course_payment_requests where course_id = t.x('A')), 0::bigint, 'AC8 M2 reads no requests of A');
select t.eq((select count(*) from storage.objects where name = t.x('S1') || '/pa.jpg'), 0::bigint, 'AC8 M2 can''t read A''s proof');
select t.eq((select count(*) from course_payment_requests where course_id = t.x('B')), 1::bigint, 'AC8 M2 reads B''s request (their own course)');
select t.eq((select count(*) from storage.objects where name = t.x('S1') || '/pb.jpg'), 1::bigint, 'AC8 and B''s proof');
select t.throws(format('insert into course_payments (course_id, user_id, month) values (%L, %L, ''2026-11-01'')', t.x('A'), t.x('S1')), '42501', 'AC8 M2 can''t mark in A');
select t.throws(format('insert into course_payment_exemptions (course_id, user_id) values (%L, %L)', t.x('A'), t.x('S2')), '42501', 'AC8 M2 can''t set exempt in A');
select t.eq(t.affected(format('delete from course_payments where course_id = %L', t.x('A'))), 0::bigint, 'AC8 M2 can''t undo a mark in A');
select t.eq(t.affected(format('delete from course_payment_exemptions where course_id = %L', t.x('A'))), 0::bigint, 'AC8 M2 can''t clear an exemption in A');
select t.xlogin('N');
select t.eq((select count(*) from course_payment_requests where course_id = t.x('A')), 1::bigint, 'AC8 N reads A''s request');
select t.eq((select count(*) from storage.objects where name = t.x('S1') || '/pa.jpg'), 1::bigint, 'AC8 N reads A''s proof');
select t.eq((select count(*) from course_payments where course_id = t.x('B')), 0::bigint, 'AC8 N reads nothing of B');
select t.xlogin('T');
select t.eq((select count(*) from course_payment_requests), 2::bigint, 'AC8 the teacher reads every request');
select t.eq((select count(*) from course_payments), 1::bigint, 'AC8 the teacher reads every mark');
select t.xlogin('S1');
select t.eq((select count(*) from course_payment_requests), 2::bigint, 'AC8 S1 still reads their own requests');

-- AC 4: unselect only your own course; the teacher can't.
select t.xlogin('M2');
select t.eq(pg_temp.hint(format('delete from course_billing where course_id = %L', t.x('A'))), 'sham:billing_unselect_not_yours', 'AC4 M2 unselecting N''s course: refused with the code');
select t.xlogin('T');
select t.eq(t.affected(format('delete from course_billing where course_id = %L', t.x('A'))), 0::bigint, 'AC4 the teacher can''t unselect');
reset role;
select t.eq((select count(*) from course_billing where course_id = t.x('A')), 1::bigint, 'AC4 A is still paid');

-- AC 10: Accountant off: N's courses become free, stay paid with period and history.
select t.xlogin('T');
select t.lives(format('select set_accountant(%L, false)', t.x('N')), 'AC10 the teacher turns N off');
reset role;
select t.eq(pg_temp.acc(t.x('A')), null::uuid, 'AC10 A is free');
select t.eq((select start_day || '-' || end_day from course_billing where course_id = t.x('A')), '2-9', 'AC10 A keeps its period');
select t.eq((select count(*) from course_payments where course_id = t.x('A')), 1::bigint, 'AC10 A keeps its marks');
select t.eq((select selected_by from course_billing where course_id = t.x('A')), t.x('N'), 'AC10 selected_by stays (history)');

-- AC 4: a free course can't be unselected; it must be taken first.
select t.xlogin('M2');
select t.eq(pg_temp.hint(format('delete from course_billing where course_id = %L', t.x('A'))), 'sham:billing_unselect_not_yours', 'AC4 a free course can''t be unselected');
select t.eq((select count(*) from course_payments where course_id = t.x('A')), 0::bigint, 'AC8 a free course''s marks are hidden from accountants');

-- AC 2: take a free course.
select t.xlogin('T');
select t.eq(pg_temp.hint(format('select take_paid_course(%L)', t.x('A'))), 'sham:billing_accountant_only', 'AC2 the teacher can''t take');
select t.xlogin('M');
select t.eq(pg_temp.hint(format('select take_paid_course(%L)', t.x('A'))), 'sham:billing_accountant_only', 'AC2 a mentor without Accountant can''t take');
select t.xlogin('M2');
select t.eq(pg_temp.hint(format('select take_paid_course(%L)', t.x('C'))), 'sham:course_not_found', 'AC2 an unpaid course can''t be taken');
select t.lives(format('select take_paid_course(%L)', t.x('A')), 'AC2 M2 takes A');
select t.lives(format('select take_paid_course(%L)', t.x('A')), 'AC2 taking it again is a no-op');
select t.eq((select accountant_id from course_billing where course_id = t.x('A')), t.x('M2'), 'AC2 A is M2''s');
select t.eq((select start_day || '-' || end_day from course_billing where course_id = t.x('A')), '2-9', 'AC2 the period stays');
select t.eq((select count(*) from course_payments where course_id = t.x('A')), 1::bigint, 'AC2 M2 now sees A''s marks');

-- AC 10: Accountant back on doesn't give courses back; N can take a free one.
select t.xlogin('T');
select t.lives(format('select set_accountant(%L, true)', t.x('N')), 'AC10 N gets Accountant back');
reset role;
select t.eq((select count(*) from course_billing where accountant_id = t.x('N')), 0::bigint, 'AC10 nothing is N''s again');
select t.xlogin('N');
select t.eq(pg_temp.hint(format('select take_paid_course(%L)', t.x('A'))), 'sham:billing_taken', 'AC10 N can''t take M2''s course');

-- AC 4: own unselect works; the course becomes unpaid for everyone, history kept.
select t.xlogin('M2');
select t.eq(t.affected(format('delete from course_billing where course_id = %L', t.x('A'))), 1::bigint, 'AC4 M2 unselects A');
reset role;
select t.eq((select count(*) from course_payments where course_id = t.x('A')), 1::bigint, 'AC4 A''s marks are kept');

-- AC 10: made a student.
select t.xlogin('M2');
select t.lives(format('select select_paid_course(%L, 1, 5)', t.x('C')), 'M2 selects C');
select t.xlogin('T');
select t.lives(format('select set_user_role(%L, ''student'')', t.x('M2')), 'AC10 the teacher makes M2 a student');
reset role;
select t.eq((select count(*) from course_billing where accountant_id = t.x('M2')), 0::bigint, 'AC10 M2''s courses (B, C) are free');
select t.eq((select count(*) from course_billing where course_id in (t.x('B'), t.x('C'))), 2::bigint, 'AC10 and still paid');

-- AC 11: hidden courses. N handles H (a listener) and H2 (the owner).
select t.xlogin('N');
select t.lives(format('select select_paid_course(%L, 1, 5)', t.x('H')), 'AC11 N selects hidden H');
select t.lives(format('select select_paid_course(%L, 1, 5)', t.x('H2')), 'AC11 N selects hidden H2 (their own)');
select t.xlogin('M');
select t.lives(format('select remove_listener(%L, %L)', t.x('H'), t.x('S1')), 'AC11 M removes another listener from H');
reset role;
select t.eq(pg_temp.acc(t.x('H')), t.x('N'), 'AC11 N keeps H');
select t.xlogin('M');
select t.lives(format('select remove_listener(%L, %L)', t.x('H'), t.x('N')), 'AC11 M removes N from H');
reset role;
select t.eq(pg_temp.acc(t.x('H')), null::uuid, 'AC11 H is free');
select t.eq((select count(*) from course_billing where course_id = t.x('H')), 1::bigint, 'AC11 H stays paid');
-- H2: the owner changes while N is a listener → kept; then to someone else with N not a listener → free.
insert into course_members (course_id, user_id, added_by) values (t.x('H2'), t.x('S2'), t.x('N'));
select t.xlogin('T');
select t.lives(format('select change_course_owner(%L, %L)', t.x('H2'), t.x('M')), 'AC11 the teacher gives H2 to M');
reset role;
select t.eq(pg_temp.acc(t.x('H2')), null::uuid, 'AC11 H2 is free: N is no longer owner or listener');

-- A visible course isn't freed when its accountant leaves its listeners.
update profiles set is_accountant = true where id = t.x('M');
insert into course_members (course_id, user_id, added_by) values (t.x('B'), t.x('M'), t.x('N'));
select t.xlogin('M');
select t.lives(format('select take_paid_course(%L)', t.x('B')), 'M takes B');
select t.xlogin('N');
select t.lives(format('select remove_listener(%L, %L)', t.x('B'), t.x('M')), 'N removes M from visible B');
reset role;
select t.eq(pg_temp.acc(t.x('B')), t.x('M'), 'AC11 a visible course stays M''s');

-- AC 10: account deletion clears it (on delete set null).
insert into auth.users (id, email, raw_user_meta_data) values (t.x('A3'), 'a3@x.test', '{"full_name":"Acc Three"}');
update profiles set access_status = 'approved', role = 'mentor', is_accountant = true where id = t.x('A3');
select t.xlogin('A3');
select t.lives(format('select take_paid_course(%L)', t.x('C')), 'A3 takes C');
reset role;
select t.lives(format('delete from auth.users where id = %L', t.x('A3')), 'AC10 A3 deletes their account');
select t.eq((select count(*) from course_billing where course_id = t.x('C') and accountant_id is null), 1::bigint, 'AC10 C is free and still paid');

-- Direct inserts by the database (seed data) get their selector when they could handle it.
delete from course_billing where course_id = t.x('A');
insert into course_billing (course_id, start_day, end_day, selected_by) values (t.x('A'), 1, 5, t.x('N'));
select t.eq(pg_temp.acc(t.x('A')), t.x('N'), 'data: a seeded row is handled by its accountant selector');
select t.xlogin('T');
select t.lives(format('select delete_course(%L)', t.x('C')), 'data: the teacher still deletes a paid course (the billing goes by cascade)');
reset role;
select t.eq((select count(*) from course_billing where course_id = t.x('C')), 0::bigint, 'data: its billing is gone');
