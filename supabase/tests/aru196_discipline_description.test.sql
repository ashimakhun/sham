-- ARU-196: a discipline's description. Rules under test: supabase/migrations/0087_discipline_description.sql.
-- Fixture: teacher T; mentors M (owns A), N; students S1, S2. P is a pending mentor. D1 (visible) and D2 (hidden) are
-- created by the teacher below. A second workspace has teacher XT.
select t.seed();
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000001960a1', 'p196@x.test', '{"full_name":"Pending Pat"}');
update profiles set role = 'mentor' where id = '00000000-0000-0000-0000-0000001960a1'; -- still pending

create function pg_temp.as(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false);
  execute 'set role authenticated';
end $$;
-- What is stored, whoever asks.
create function pg_temp.desc_of(discipline uuid) returns text language sql security definer as $$
  select description from public.disciplines where id = discipline
$$;
grant execute on function pg_temp.desc_of(uuid) to authenticated, anon;

-- Data: the column, no length check, the trigger, the grants; policies are 0031's and 0059's, unchanged.
select t.ok(exists (select 1 from information_schema.columns where table_name = 'disciplines' and column_name = 'description'
  and data_type = 'text' and is_nullable = 'NO' and column_default like '''''%'), 'data: description text not null default ''''');
select t.eq((select count(*) from pg_constraint where conrelid = 'disciplines'::regclass and contype = 'c'
  and pg_get_constraintdef(oid) ilike '%description%'), 0::bigint, 'data: no check on the description (no length limit)');
select t.ok(exists (select 1 from pg_trigger where tgrelid = 'disciplines'::regclass and tgname = 'disciplines_trim_description'),
  'data: the trim trigger exists');
select t.ok(not has_function_privilege('authenticated', 'disciplines_trim_description()', 'execute')
  and not has_function_privilege('anon', 'disciplines_trim_description()', 'execute'), 'data: nobody calls the trigger function');
select t.ok(has_column_privilege('authenticated', 'disciplines', 'description', 'insert')
  and has_column_privilege('authenticated', 'disciplines', 'description', 'update'), 'data: authenticated may insert and update description');
select t.ok(has_column_privilege('authenticated', 'disciplines', 'hidden', 'update')
  and not has_column_privilege('authenticated', 'disciplines', 'name', 'update')
  and not has_column_privilege('authenticated', 'disciplines', 'created_by', 'insert'), 'data: hidden still updatable; name and created_by still not');
select t.ok(not has_column_privilege('anon', 'disciplines', 'description', 'insert')
  and not has_column_privilege('anon', 'disciplines', 'description', 'update'), 'data: anon gets no write grant');
select t.eq((select string_agg(policyname, ' | ' order by policyname) from pg_policies where tablename = 'disciplines'),
  'disciplines readable by approved users | hidden disciplines: teacher only | teacher creates disciplines | teacher hides disciplines | workspace: only my workspace',
  'data: the policies are unchanged');

-- AC 1 / AC 7: the teacher creates with and without a description; it is stored trimmed, marks kept.
select t.login('T');
select t.lives($$insert into disciplines (id, name, description) values ('00000000-0000-0000-0000-0000001960d1', 'Math',
  E' \n\t **Numbers** and _shapes_\n- one\n[site](https://example.com) \n\n ')$$, 'AC1 the teacher creates with a description');
select t.eq(pg_temp.desc_of('00000000-0000-0000-0000-0000001960d1'), E'**Numbers** and _shapes_\n- one\n[site](https://example.com)',
  'AC7 stored trimmed on insert, with its marks');
select t.lives($$insert into disciplines (id, name, hidden) values ('00000000-0000-0000-0000-0000001960d2', 'Physics', true)$$,
  'AC1 the teacher creates without a description (hidden D2)');
select t.eq(pg_temp.desc_of('00000000-0000-0000-0000-0000001960d2'), '', 'AC1 no description is stored as ''''');
select t.lives(format('insert into disciplines (name, description) values (%L, %L)', 'Spaces', E' \t\n' || chr(160) || ' '),
  'AC7 a description of only spaces is accepted');
select t.eq((select description from disciplines where name = 'Spaces'), '', 'AC7 only spaces are stored as ''''');

-- AC 2 / AC 7: the teacher changes it, clears it, and still hides; the name still can't change.
select t.eq(t.affected($$update disciplines set description = E'\n  New **text**  \n' where id = '00000000-0000-0000-0000-0000001960d1'$$),
  1::bigint, 'AC2 the teacher changes the description');
select t.eq(pg_temp.desc_of('00000000-0000-0000-0000-0000001960d1'), 'New **text**', 'AC7 stored trimmed on update');
select t.eq(t.affected($$update disciplines set description = 'secret plan' where id = '00000000-0000-0000-0000-0000001960d2'$$),
  1::bigint, 'AC2 the teacher changes a hidden discipline''s description');
select t.eq(t.affected($$update disciplines set description = '   ' where name = 'Spaces'$$), 1::bigint, 'AC2 the teacher clears it');
select t.eq((select description from disciplines where name = 'Spaces'), '', 'AC2 cleared to ''''');
select t.eq(t.affected($$update disciplines set hidden = true, description = 'both' where name = 'Spaces'$$), 1::bigint,
  'AC5 hidden and description in one update');
select t.eq(t.affected($$update disciplines set hidden = false where name = 'Spaces'$$), 1::bigint, 'AC5 the teacher still updates hidden');
select t.eq((select description from disciplines where name = 'Spaces'), 'both', 'an update of hidden leaves the description');
select t.throws($$update disciplines set name = 'Algebra' where id = '00000000-0000-0000-0000-0000001960d1'$$, '42501', 'AC5 renaming is still refused');
select t.throws($$update disciplines set name = 'Algebra', description = 'x' where id = '00000000-0000-0000-0000-0000001960d1'$$, '42501',
  'AC5 renaming with a description is refused');

-- AC 6: no database limit (by decision): 10,001 characters are accepted from the teacher.
select t.eq(t.affected(format($$update disciplines set description = %L where name = 'Spaces'$$, repeat('x', 10001))), 1::bigint,
  'AC6 the database accepts 10,001 characters');
select t.eq((select char_length(description) from disciplines where name = 'Spaces'), 10001, 'AC6 all 10,001 are stored');
reset role;

-- AC 5: mentors and students read a visible discipline's description and write nothing.
select t.login('M');
select t.eq((select description from disciplines where id = '00000000-0000-0000-0000-0000001960d1'), 'New **text**', 'AC3 a mentor reads it');
select t.throws($$insert into disciplines (name, description) values ('Chemistry', 'x')$$, '42501', 'AC5 a mentor can''t create with a description');
select t.eq(t.affected($$update disciplines set description = 'mentor' where id = '00000000-0000-0000-0000-0000001960d1'$$), 0::bigint,
  'AC5 a mentor''s update changes 0 rows');
select t.eq((select count(*) from disciplines where id = '00000000-0000-0000-0000-0000001960d2'), 0::bigint,
  'AC5 a mentor can''t read the hidden discipline, so not its description');
select t.eq(t.affected($$update disciplines set description = 'mentor' where id = '00000000-0000-0000-0000-0000001960d2'$$), 0::bigint,
  'AC5 a mentor''s update of a hidden one changes 0 rows');
select t.login('S1');
select t.eq((select description from disciplines where id = '00000000-0000-0000-0000-0000001960d1'), 'New **text**', 'AC3 a student reads it');
select t.throws($$insert into disciplines (name, description) values ('Chemistry', 'x')$$, '42501', 'AC5 a student can''t create with a description');
select t.eq(t.affected($$update disciplines set description = 'student' where id = '00000000-0000-0000-0000-0000001960d1'$$), 0::bigint,
  'AC5 a student''s update changes 0 rows');
select t.eq((select count(*) from disciplines where id = '00000000-0000-0000-0000-0000001960d2'), 0::bigint,
  'AC5 a student can''t read the hidden discipline');
reset role;
select t.eq(pg_temp.desc_of('00000000-0000-0000-0000-0000001960d1'), 'New **text**', 'AC5 D1 is unchanged');
select t.eq(pg_temp.desc_of('00000000-0000-0000-0000-0000001960d2'), 'secret plan', 'AC5 D2 is unchanged');

-- A hidden discipline's description is not sent to the owner of a course inside it either.
update courses set discipline_id = '00000000-0000-0000-0000-0000001960d2' where id = t.id('A');
select t.login('M');
select t.eq((select count(*) from disciplines where id = '00000000-0000-0000-0000-0000001960d2'), 0::bigint,
  'AC5 the owner of a course in a hidden discipline can''t read it');
-- Unhide: the description appears for them.
select t.login('T');
select t.eq(t.affected($$update disciplines set hidden = false where id = '00000000-0000-0000-0000-0000001960d2'$$), 1::bigint, 'the teacher unhides D2');
select t.login('S2');
select t.eq((select description from disciplines where id = '00000000-0000-0000-0000-0000001960d2'), 'secret plan',
  'AC5 after unhiding, a student reads the description');
reset role;

-- Pending, rejected (deactivated) and anonymous: read nothing, write nothing.
select pg_temp.as('00000000-0000-0000-0000-0000001960a1');
select t.eq((select count(*) from disciplines), 0::bigint, 'AC5 a pending account reads nothing');
select t.throws($$insert into disciplines (name, description) values ('Chemistry', 'x')$$, '42501', 'AC5 a pending account can''t create');
select t.eq(t.affected($$update disciplines set description = 'p' where id = '00000000-0000-0000-0000-0000001960d1'$$), 0::bigint,
  'AC5 a pending account updates 0 rows');
reset role;
update profiles set access_status = 'rejected' where id = t.id('N');
select t.login('N');
select t.eq((select count(*) from disciplines), 0::bigint, 'AC5 a deactivated account reads nothing');
select t.eq(t.affected($$update disciplines set description = 'n' where id = '00000000-0000-0000-0000-0000001960d1'$$), 0::bigint,
  'AC5 a deactivated account updates 0 rows');
select t.login(null);
select t.eq((select count(*) from disciplines), 0::bigint, 'AC5 anon reads nothing');
select t.throws($$update disciplines set description = 'a'$$, '42501', 'AC5 anon can''t update');
select t.throws($$insert into disciplines (name, description) values ('Chemistry', 'x')$$, '42501', 'AC5 anon can''t insert');
reset role;

-- Another workspace: its teacher can't read the discipline, and an update changes 0 rows.
insert into workspaces (id, name, created_at) values ('00000000-0000-0000-0000-0000001960e1', 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000001960e2', 'xt196@x.test', '{"full_name":"Xena Teacher"}');
update profiles set workspace_id = '00000000-0000-0000-0000-0000001960e1', access_status = 'approved'
  where id = '00000000-0000-0000-0000-0000001960e2';
update profiles set role = 'teacher' where id = '00000000-0000-0000-0000-0000001960e2';
select pg_temp.as('00000000-0000-0000-0000-0000001960e2');
select t.eq((select count(*) from disciplines), 0::bigint, 'another workspace''s teacher reads none of them');
select t.eq(t.affected($$update disciplines set description = 'cross' where id = '00000000-0000-0000-0000-0000001960d1'$$), 0::bigint,
  'another workspace''s teacher updates 0 rows (the app''s update, by id)');
-- Without a WHERE the select policies don't apply to an UPDATE; the workspace guard (0059) refuses it.
select t.throws($$update disciplines set description = 'cross'$$, '42501', 'another workspace''s teacher: an update of every row is refused');
select t.lives($$insert into disciplines (id, name, description) values ('00000000-0000-0000-0000-0000001960d9', 'Their math', ' theirs ')$$,
  'another workspace''s teacher creates their own, with a description');
reset role;
select t.eq(pg_temp.desc_of('00000000-0000-0000-0000-0000001960d9'), 'theirs', 'theirs is trimmed too');
select t.eq(pg_temp.desc_of('00000000-0000-0000-0000-0000001960d1'), 'New **text**', 'this workspace''s discipline is unchanged');

-- Regression: deleting a discipline with a description still works (0042).
select t.login('T');
select t.lives($$select delete_discipline('00000000-0000-0000-0000-0000001960d1')$$, 'a discipline with a description is deleted');
reset role;
select t.eq((select count(*) from disciplines where id = '00000000-0000-0000-0000-0000001960d1'), 0::bigint, 'it is gone');
