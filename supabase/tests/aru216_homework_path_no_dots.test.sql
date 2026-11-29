-- ARU-216: a homework file path may not climb out of its folder. Rules under test:
-- supabase/migrations/0085_homework_path_no_dots.sql.
-- Fixture (t.seed): S1 and S2 are listeners of A, A has five assignments, and S1 sends with submit_homework().
select t.seed();
select t.make_assignments(t.id('A'));
insert into course_members (course_id, user_id, added_by) values
  (t.id('A'), t.id('S1'), t.id('M')),
  (t.id('A'), t.id('S2'), t.id('M'));

create function t.h(n text) returns uuid language sql immutable as $$ select md5('aru216-' || n)::uuid $$;
-- '<who>/<hw>/' followed by `rest`.
create function t.at(who text, hw text, rest text) returns text language sql immutable as $$
  select t.id(who) || '/' || t.h(hw) || '/' || rest $$;
create function t.send(hw text, n int, photos text[], pdf text default null) returns text language sql immutable as $$
  select format('select submit_homework(homework_id => %L, course_id => %L, assignment_id => %L, title => %L, '
                'description => %L, photo_paths => %L, pdf_path => %L, pdf_name => %L)',
                t.h(hw), t.id('A'), t.assignment(t.id('A'), n), 'Homework ' || hw, '', photos, pdf,
                case when pdf is null then null else 'Essay.pdf' end) $$;
grant execute on all functions in schema t to anon, authenticated, service_role;
create function pg_temp.err(stmt text) returns text language plpgsql as $$
declare code text; hint text;
begin
  execute stmt;
  return 'no error';
exception when others then
  get stacked diagnostics code = returned_sqlstate, hint = pg_exception_hint;
  return code || '|' || coalesce(hint, '');
end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;

-- The helper.
select t.ok(homework_path_is_clean('u/h/1.jpg') and homework_path_is_clean('u/h/...jpg')
  and homework_path_is_clean('u/h/..a/.b'), 'ordinary names (dots inside a name included) are clean');
select t.ok(not homework_path_is_clean('u/h/../x') and not homework_path_is_clean('u/h/./x')
  and not homework_path_is_clean('u/h/..') and not homework_path_is_clean('../x') and not homework_path_is_clean('.')
  and not homework_path_is_clean('u//h') and not homework_path_is_clean('/u/h') and not homework_path_is_clean('u/h/')
  and not homework_path_is_clean('u/h\x') and not homework_path_is_clean('') and not homework_path_is_clean(null)
  and not homework_path_is_clean(E'u/h/1.jpg\n'), 'dot, empty, backslash and control parts are not clean');

-- The reproduction: S1 stores a climbing name in their own folder and sends it. Refused, nothing saved.
insert into storage.objects (bucket_id, name, owner)
  values ('homework', t.at('S1', 'climb', '../../../../../auth/v1/admin/users'), t.id('S1')),
         ('homework', t.at('S1', 'climb', '../../../' || t.id('S2') || '/x/1.jpg'), t.id('S1'));
select t.login('S1');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', '../../../../../auth/v1/admin/users')])),
  '42501|sham:homework_photo_not_yours', 'a first photo with ../ is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', '1.jpg'),
                                                 t.at('S1', 'climb', '../../../' || t.id('S2') || '/x/1.jpg')])),
  '42501|sham:homework_photo_not_yours', 'a later photo with ../ is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', './1.jpg')])),
  '42501|sham:homework_photo_not_yours', 'a ./ part is refused');
select t.eq(pg_temp.err(t.send('climb', 1, array[t.at('S1', 'climb', '/1.jpg')])),
  '42501|sham:homework_photo_not_yours', 'an empty part is refused');
reset role;
select t.eq((select count(*) from homework where id = t.h('climb')), 0::bigint, 'nothing is saved');
select t.eq((select count(*) from homework_photo_paths where not homework_path_is_clean(path)), 0::bigint,
  'no climbing path is in the list');

-- Ordinary photos still go through.
select t.login('S1');
select t.lives(t.send('ok', 2, array[t.at('S1', 'ok', '1.jpg'), t.at('S1', 'ok', '2.jpg')]),
  'ordinary photos are sent');
reset role;
select t.eq((select count(*) from homework_files where homework_id = t.h('ok')), 2::bigint, 'both photos saved');

-- Even the admin can't write a climbing path later (photo_path, a list row, or a PDF row).
select t.eq(pg_temp.err(format('update homework set photo_path = %L where id = %L',
  t.at('S1', 'ok', '../x.jpg'), t.h('ok'))), '42501|sham:homework_photo_not_yours', 'photo_path update is refused');
select t.eq(pg_temp.err(format('update homework_files set path = %L where homework_id = %L and position = 2',
  t.at('S1', 'ok', '../x.jpg'), t.h('ok'))), '42501|sham:homework_photo_not_yours', 'list row update is refused');
select t.eq(pg_temp.err(format('insert into homework_files (homework_id, path, position) values (%L, %L, 3)',
  t.h('ok'), t.at('S1', 'ok', '..'))), '42501|sham:homework_photo_not_yours', 'list row insert is refused');
select t.eq(pg_temp.err(format('insert into homework_pdfs (homework_id, path, name) values (%L, %L, %L)',
  t.id('HW_A2'), t.id('S1') || '/x/../file.pdf', 'a.pdf')), '42501|sham:homework_pdf_not_yours',
  'a PDF row with ../ is refused');
