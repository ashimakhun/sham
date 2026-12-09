-- QA ARU-260: gaps in aru260_course_title.test.sql: inner spaces and Cyrillic are kept, only the outer ones go; the
-- other columns (description, owner, hidden, discipline, completed) never change on a rename; a student can't rename
-- through a direct update of only the title; the teacher renames a course owned by another mentor while it's completed.
select t.seed();
create function pg_temp.err(stmt text) returns text language plpgsql as $$
declare code text; hint text;
begin
  execute stmt;
  return 'no error';
exception when others then
  get stacked diagnostics code = returned_sqlstate, hint = pg_exception_hint;
  return concat_ws(' | ', code, nullif(hint, ''));
end $$;
grant execute on function pg_temp.err(text) to authenticated, anon;
create function pg_temp.row_of(course uuid) returns text language sql security definer as $$
  select concat_ws('|', description, created_by, hidden, discipline_id, completed_at) from public.courses where id = course
$$;
grant execute on function pg_temp.row_of(uuid) to authenticated, anon;
create function pg_temp.title_of(course uuid) returns text language sql security definer as $$
  select title from public.courses where id = course
$$;
grant execute on function pg_temp.title_of(uuid) to authenticated, anon;

reset role;
create temp table before_row as select pg_temp.row_of(t.id('A')) as r;
grant select on before_row to authenticated;

select t.login('M');
select t.eq(pg_temp.err(format('select set_course_title(%L, %L)', t.id('A'), E'\t  Алгебра   и  геометрия \r\n')), 'no error',
  'Cyrillic name with inner spaces saves');
select t.eq(pg_temp.title_of(t.id('A')), 'Алгебра   и  геометрия', 'inner spaces kept, outer ones trimmed');
select t.eq(pg_temp.row_of(t.id('A')), (select r from before_row), 'no other column changes on a rename');

select t.login('S1');
select pg_temp.err(format('update courses set title = %L where id = %L', 'hacked', t.id('A')));
reset role;
select t.eq(pg_temp.title_of(t.id('A')), 'Алгебра   и  геометрия', 'a student''s direct update changes nothing');

select t.login('M');
select t.lives(format('select complete_course(%L)', t.id('A')), 'the owner completes A');
select t.login('T');
select t.eq(pg_temp.err(format('select set_course_title(%L, %L)', t.id('A'), 'Done course')), 'no error',
  'the teacher renames another mentor''s completed course');
select t.eq(pg_temp.title_of(t.id('A')), 'Done course', 'saved');
