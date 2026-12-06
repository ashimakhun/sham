-- ARU-256: a Blog post can be published without a title. Rules under test:
-- supabase/migrations/0096_optional_post_title.sql (materials.title may be null; '' and only-spaces are refused),
-- and the functions that read the title and are not redefined: the word filter (0065), new_material_recipients()
-- (0069), comment_notification_recipients() (0091) and report_content() (0089).
-- T is the teacher, M a mentor, S1 and S2 students.
select t.seed();
create function t.r(n text) returns uuid language sql immutable as $$ select md5('aru256' || n)::uuid $$;
grant execute on function t.r(text) to anon, authenticated;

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
-- insert into materials as the signed-in user; title_sql is a SQL literal ('...' or null).
create function pg_temp.post(key text, title_sql text, body text) returns text language sql as $$
  select pg_temp.err(format('insert into materials (id, teacher_id, title, body) values (%L, auth.uid(), %s, %L)',
    t.r(key), title_sql, body)) $$;
-- Rows as the admin sees them (without RLS).
create function pg_temp.title_of(key text) returns text language sql security definer as $$
  select m.title from public.materials m where m.id = t.r(key) $$;
create function pg_temp.saved(key text) returns boolean language sql security definer as $$
  select exists (select 1 from public.materials m where m.id = t.r(key)) $$;
create function pg_temp.new_post_titles(key text) returns text language sql security definer as $$
  select count(*) || ' row(s), ' || count(item_title) || ' with a title'
  from public.new_material_recipients('blog', t.r(key)) $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- Data: the column and its check.
select t.ok((select not attnotnull from pg_attribute where attrelid = 'materials'::regclass and attname = 'title'),
  'data: materials.title may be null');
select t.eq((select count(*) from pg_constraint where conrelid = 'materials'::regclass and contype = 'c'
  and conkey = array[(select attnum from pg_attribute where attrelid = 'materials'::regclass and attname = 'title')]),
  1::bigint, 'data: one check on the title (the old one is gone)');
select t.ok((select pg_get_constraintdef(oid) ~* 'title IS NULL' from pg_constraint
  where conrelid = 'materials'::regclass and conname = 'materials_title_check'), 'data: the check allows null');
select t.ok((select attnotnull from pg_attribute where attrelid = 'materials'::regclass and attname = 'body'),
  'data: the text stays required');
select t.ok((select attnotnull from pg_attribute where attrelid = 'material_files'::regclass and attname = 'name'),
  'data: a Knowledge base file name stays required');

-- AC 2 / AC 4 and access: teacher and mentor publish without a title; '' and only-spaces are refused.
select t.login('T');
select t.eq(pg_temp.post('tNull', 'null', 'Short announcement'), 'no error', 'AC2 the teacher publishes without a title');
select t.eq(pg_temp.post('tTitled', quote_literal('Lesson 3'), 'Decimals'), 'no error', 'a titled post still works');
select t.eq(pg_temp.post('tEmpty', quote_literal(''), 'Text'), '23514', 'AC4 an empty-string title is refused');
select t.eq(pg_temp.post('tSpaces', quote_literal('   '), 'Text'), '23514', 'AC4 a title of only spaces is refused');
select t.eq(pg_temp.err(format('update materials set title = null where id = %L', t.r('tNull'))), 'no error',
  'a null title passes the update trigger too');
select t.login('M');
select t.eq(pg_temp.post('mNull', 'null', 'From a mentor'), 'no error', 'AC2 a mentor publishes without a title');
select t.login('S1');
select t.eq(pg_temp.post('sNull', 'null', 'From a student'), '42501', 'access: a student can''t publish without a title');
select t.eq(pg_temp.post('sTitled', quote_literal('Hi'), 'From a student'), '42501', 'access: nor with one');
select t.eq((select count(*) from materials where id in (t.r('tNull'), t.r('mNull')) and title is null), 2::bigint,
  'access: a student reads posts without a title');
select t.login(null);
select t.eq((select count(*) from materials), 0::bigint, 'access: signed out reads no post');
select t.ok(pg_temp.post('aNull', 'null', 'Anon') <> 'no error', 'access: signed out can''t publish');
reset role;
select t.ok(pg_temp.title_of('tNull') is null and pg_temp.title_of('mNull') is null, 'AC4 saved as NULL, not ''''');
select t.eq(pg_temp.title_of('tTitled'), 'Lesson 3', 'a titled post keeps its title');
select t.ok(not pg_temp.saved('tEmpty') and not pg_temp.saved('tSpaces') and not pg_temp.saved('sNull')
  and not pg_temp.saved('sTitled') and not pg_temp.saved('aNull'), 'nothing refused was saved');

-- AC 5: the word filter with and without a title.
insert into blocked_words (word, language) values ('zzbadword', 'en');
select t.login('M');
select t.eq(pg_temp.post('wBody', 'null', 'a zzbadword here'), '23514 | sham:text_not_allowed',
  'AC5 a listed word in the text of a post without a title is refused');
select t.eq(pg_temp.post('wTitle', quote_literal('zzbadword'), 'clean'), '23514 | sham:text_not_allowed',
  'AC5 a listed word in the title is still refused');
select t.eq(pg_temp.post('wClean', 'null', 'clean text'), 'no error', 'AC5 clean text without a title is published');
reset role;
select t.ok(not pg_temp.saved('wBody') and not pg_temp.saved('wTitle') and pg_temp.saved('wClean'), 'AC5 only the clean post is saved');

-- AC 10: new_material_recipients() gives a null title for a post without one.
select t.eq(pg_temp.new_post_titles('mNull'), (select count(*) from profiles where access_status = 'approved'
  and id <> t.id('M') and workspace_id = (select workspace_id from profiles where id = t.id('M'))) || ' row(s), 0 with a title',
  'AC10 every reader but the author, each with a null title');
select t.ok((select bool_and(item_title = 'Lesson 3') from new_material_recipients('blog', t.r('tTitled'))),
  'AC10 a titled post still carries its title');

-- AC 11 / AC 12: comment_notification_recipients() gives a null title too.
select t.login('S1');
select t.lives(format('select add_material_comment(%L, %L)', t.r('mNull'), 'Nice'), 'S1 comments on the post without a title');
reset role;
create function pg_temp.comment_id(post text) returns uuid language sql security definer as $$
  select c.id from public.material_comments c where c.material_id = t.r(post) limit 1 $$;
grant execute on function pg_temp.comment_id(text) to authenticated, anon;
select t.eq((select coalesce(string_agg(p.full_name || ': ' || coalesce(r.post_title, '<null>'), ', '), '')
  from comment_notification_recipients('comment', pg_temp.comment_id('mNull')) r join profiles p on p.id = r.user_id),
  'Mentor Max: <null>', 'AC11 the post''s author is the recipient, with a null title');
select t.eq((select coalesce(string_agg(p.full_name || ': ' || coalesce(r.post_title, '<null>'), ', '), '')
  from comment_notification_recipients('comment_like', pg_temp.comment_id('mNull'), t.id('S2')) r join profiles p on p.id = r.user_id),
  'Student Sam: <null>', 'AC12 the comment''s author is the recipient, with a null title');

-- AC 14: reporting a post without a title, and a comment on it, stores no title.
select t.login('S2');
select t.lives(format('select report_content(''blog_post'', %L, ''spam'')', t.r('mNull')), 'AC14 S2 reports the post without a title');
select t.lives(format('select report_content(''blog_comment'', %L, ''spam'')', pg_temp.comment_id('mNull')),
  'AC14 S2 reports a comment on it');
reset role;
select t.eq((select content_kind || ' | ' || coalesce(content_title, '<null>') || ' | ' || content_text
  from content_reports where content_id = t.r('mNull')), 'blog_post | <null> | From a mentor', 'AC14 the post report has no title');
select t.eq((select content_kind || ' | ' || coalesce(content_title, '<null>') || ' | ' || content_text
  from content_reports where content_id = pg_temp.comment_id('mNull')), 'blog_comment | <null> | Nice',
  'AC14 the comment report has no title');
