-- ARU-226: comments on Blog posts. Rules under test: supabase/migrations/0089_material_comments.sql.
-- T is the teacher; M, N and M2 are mentors; S1, S2 and S3 students. Post pM is by M, post pT by T, post pEx by M2,
-- who is made a student later ("post's author who is no longer a mentor"). W2: another workspace with teacher XT and
-- its own post and comment. P: a waiting account, R: a declined one.
select t.seed();
create function t.r(n text) returns uuid language sql immutable as $$ select md5('aru226' || n)::uuid $$;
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
create function pg_temp.add(post uuid, body text) returns text language sql as $$
  select pg_temp.err(format('select add_material_comment(%L, %L)', post, body)) $$;
create function pg_temp.edit(comment uuid, body text) returns text language sql as $$
  select pg_temp.err(format('select update_material_comment(%L, %L)', comment, body)) $$;
create function pg_temp.del(comment uuid) returns text language sql as $$
  select pg_temp.err(format('select delete_material_comment(%L)', comment)) $$;
create function pg_temp.report(kind text, content uuid) returns text language sql as $$
  select pg_temp.err(format('select report_content(%L, %L, %L)', kind, content, 'offensive')) $$;
-- Rows as the admin sees them (without RLS).
create function pg_temp.c(comment uuid) returns setof material_comments language sql security definer as $$
  select * from public.material_comments where id = comment $$;
create function pg_temp.latest(who text, post uuid) returns uuid language sql security definer as $$
  select id from public.material_comments where author_id = t.id(who) and material_id = post
  order by created_at desc, id desc limit 1 $$;
create function pg_temp.total(post uuid) returns bigint language sql security definer as $$
  select count(*) from public.material_comments where material_id = post $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- Another workspace, a waiting account and a declined one.
insert into workspaces (id, name, created_at) values (t.r('W2'), 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values
  (t.r('XT'), 'xt226@x.test', '{"full_name":"Xena Teacher"}'),
  (t.r('P'), 'p226@x.test', '{"full_name":"Pat Pending"}'),
  (t.r('R'), 'r226@x.test', '{"full_name":"Rae Rejected"}');
update profiles set workspace_id = t.r('W2'), access_status = 'approved', role = 'teacher' where id = t.r('XT');
update profiles set access_status = 'rejected' where id = t.r('R');
insert into blocked_words (word, language) values ('zzbadword', 'en');

-- Posts, and the earlier data the migration must leave alone: made as the admin without triggers.
set session_replication_role = replica;
insert into materials (id, teacher_id, title, body) values
  (t.r('pM'), t.id('M'), 'Max''s post', 'Body M'),
  (t.r('pT'), t.id('T'), 'Tess''s post', 'Body T'),
  (t.r('pEx'), t.id('M2'), 'Mo''s post', 'Body M2');
insert into materials (id, teacher_id, title, body, workspace_id) values (t.r('pX'), t.r('XT'), 'W2 post', 'Body X', t.r('W2'));
insert into material_likes (material_id, user_id) values (t.r('pM'), t.id('S1'));
insert into material_comments (id, material_id, author_id, body, workspace_id, created_at, updated_at) values
  (t.r('cX'), t.r('pX'), t.r('XT'), 'A W2 comment', t.r('W2'), now() - interval '1 hour', now() - interval '1 hour');
insert into content_reports (workspace_id, reporter_id, content_kind, content_id, author_id, reason) values
  ((select workspace_id from profiles where id = t.id('T')), t.id('S1'), 'blog_post', t.r('pM'), t.id('M'), 'spam');
set session_replication_role = origin;

-- Data.
select t.ok((select relrowsecurity from pg_class where oid = 'material_comments'::regclass), 'data: RLS is on');
select t.ok(exists (select 1 from pg_policies where tablename = 'material_comments' and permissive = 'RESTRICTIVE'
  and policyname = 'workspace: only my workspace'), 'data: restrictive workspace policy');
select t.ok(exists (select 1 from pg_trigger where tgrelid = 'material_comments'::regclass and tgname = 'zz_workspace_guard'),
  'data: workspace guard');
select t.eq((select count(*) from pg_trigger where tgrelid = 'material_comments'::regclass
  and tgname in ('zy_text_filter_insert', 'zy_text_filter_update')), 2::bigint, 'data: word filter triggers');
select t.eq((select string_agg(a.attname || '=' || c.confdeltype::text, ',' order by a.attname) from pg_constraint c
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
  where c.conrelid = 'material_comments'::regclass and c.contype = 'f' and a.attname <> 'workspace_id'),
  'author_id=n,material_id=c', 'data: the author is set null, the post cascades');
select t.ok(not exists (select 1 from pg_publication_tables where tablename = 'material_comments'),
  'data: not in the realtime publication (no live updates in this part)');
select t.ok(has_table_privilege('authenticated', 'material_comments', 'select')
  and not has_table_privilege('authenticated', 'material_comments', 'insert')
  and not has_table_privilege('authenticated', 'material_comments', 'update')
  and not has_table_privilege('authenticated', 'material_comments', 'delete'),
  'data: the app reads the table and writes it only through the functions');
select t.ok(not has_table_privilege('anon', 'material_comments', 'select'), 'data: signed out reads nothing');
select t.ok(has_function_privilege('authenticated', 'add_material_comment(uuid, text)', 'execute')
  and has_function_privilege('authenticated', 'update_material_comment(uuid, text)', 'execute')
  and has_function_privilege('authenticated', 'delete_material_comment(uuid)', 'execute'), 'data: the app can call the functions');
select t.ok(not has_function_privilege('anon', 'add_material_comment(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'update_material_comment(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'delete_material_comment(uuid)', 'execute'), 'data: signed out can''t call them');
select t.ok(not has_function_privilege('authenticated', 'material_comment_clean(text)', 'execute'), 'data: the text check is internal');
select t.ok(has_function_privilege('authenticated', 'report_content(text, uuid, text, text)', 'execute')
  and has_function_privilege('authenticated', 'delete_content(text, uuid)', 'execute')
  and not has_function_privilege('anon', 'report_content(text, uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'delete_content(text, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'report_content_exists(text, uuid)', 'execute'),
  'data: the report functions keep their grants');
select t.eq((select count(*) from materials), 4::bigint, 'data: existing posts unchanged');
select t.eq((select count(*) from material_likes), 1::bigint, 'data: existing likes unchanged');
select t.eq((select count(*) from content_reports where content_kind = 'blog_post'), 1::bigint, 'data: existing reports unchanged');

-- AC 2: every role comments, as themselves; the text is stored trimmed; the workspace is the post's.
select t.login('S1');
select t.eq(pg_temp.add(t.r('pM'), E'  \n **Hello** from Sam \n\t '), 'no error', 'AC2 a student comments');
select t.login('N');
select t.eq(pg_temp.add(t.r('pM'), 'Nina here'), 'no error', 'AC2 a mentor comments');
select t.login('T');
select t.eq(pg_temp.add(t.r('pM'), 'Teacher here'), 'no error', 'AC2 the teacher comments');
select t.login('S2');
select t.eq(pg_temp.add(t.r('pM'), 'Sue here'), 'no error', 'AC2 another student comments');
select t.eq(pg_temp.add(t.r('pM'), 'Sue here'), 'no error', 'AC2 the same text twice is two comments');
reset role;
select t.ok((select c.body = '**Hello** from Sam' and c.author_id = t.id('S1') and c.material_id = t.r('pM')
  and c.updated_at = c.created_at and c.workspace_id = (select workspace_id from profiles where id = t.id('S1'))
  from pg_temp.c(pg_temp.latest('S1', t.r('pM'))) c), 'AC2 saved trimmed, signed, in the post''s workspace, not edited');
select t.eq(pg_temp.total(t.r('pM')), 5::bigint, 'AC2 five comments on the post');

-- AC 1: approved users of the workspace read them; waiting, declined, signed-out and other-workspace accounts don't.
select t.login('S3');
select t.eq((select count(*) from material_comments where material_id = t.r('pM')), 5::bigint, 'AC1 a student reads every comment');
select t.eq((select string_agg(p.full_name, ',' order by c.created_at, c.id) from material_comments c
  join profiles p on p.id = c.author_id where c.material_id = t.r('pM')),
  'Student Sam,Mentor Nina,Teacher Tess,Student Sue,Student Sue', 'AC1 oldest first');
select t.eq((select count(*) from material_comments where id = t.r('cX')), 0::bigint, 'access: no comment of another workspace');
select t.login('M');
select t.eq((select count(*) from material_comments), 5::bigint, 'AC1 a mentor reads them');
select t.login('T');
select t.eq((select count(*) from material_comments), 5::bigint, 'AC1 the teacher reads them');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', t.r('P'), 'role', 'authenticated')::text, false);
set role authenticated;
select t.eq((select count(*) from material_comments), 0::bigint, 'access: a waiting account reads nothing');
select t.eq(pg_temp.add(t.r('pM'), 'Let me in'), '42501 | sham:not_approved', 'access: a waiting account can''t comment');
select t.eq(pg_temp.del(pg_temp.latest('S1', t.r('pM'))), '42501 | sham:not_approved', 'access: nor delete');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', t.r('R'), 'role', 'authenticated')::text, false);
set role authenticated;
select t.eq((select count(*) from material_comments), 0::bigint, 'access: a declined account reads nothing');
select t.eq(pg_temp.add(t.r('pM'), 'Let me in'), '42501 | sham:not_approved', 'access: a declined account can''t comment');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), 'x'), '42501 | sham:not_approved', 'access: nor edit');
select t.login(null);
select t.ok(pg_temp.err('select count(*) from material_comments') like '42501%', 'access: signed out can''t read the table');
select t.ok(pg_temp.add(t.r('pM'), 'Anonymous') like '42501%', 'access: signed out can''t comment');
select t.ok(pg_temp.del(pg_temp.latest('S1', t.r('pM'))) like '42501%', 'access: signed out can''t delete');
reset role;
select t.eq(pg_temp.total(t.r('pM')), 5::bigint, 'access: nothing was added or removed');

-- Insert: only through the function, only as oneself, only on a post of my workspace.
select t.login('S1');
select t.ok(pg_temp.err(format('insert into material_comments (material_id, author_id, body) values (%L, %L, %L)',
  t.r('pM'), t.id('S2'), 'As Sue')) like '42501%', 'access: no direct insert as someone else');
select t.ok(pg_temp.err(format('insert into material_comments (material_id, body) values (%L, %L)', t.r('pM'), 'Direct'))
  like '42501%', 'access: no direct insert at all');
select t.eq(pg_temp.add(t.r('pX'), 'Across'), 'P0002 | sham:comment_post_not_found', 'workspaces: no comment on another workspace''s post');
select t.eq(pg_temp.add(t.r('nothing'), 'Nowhere'), 'P0002 | sham:comment_post_not_found', 'AC2 a post that doesn''t exist');
reset role;
select t.eq(pg_temp.total(t.r('pX')), 1::bigint, 'workspaces: the other workspace''s post keeps its one comment');

-- AC 3: blank and too long, when adding and when editing.
select t.login('S1');
select t.eq(pg_temp.add(t.r('pM'), ''), '23514 | sham:comment_empty', 'AC3 empty refused');
select t.eq(pg_temp.add(t.r('pM'), '     '), '23514 | sham:comment_empty', 'AC3 only spaces refused');
select t.eq(pg_temp.add(t.r('pM'), E' \n\n\t\r\n '), '23514 | sham:comment_empty', 'AC3 only line breaks refused');
select t.eq(pg_temp.err(format('select add_material_comment(%L, null)', t.r('pM'))), '23514 | sham:comment_empty', 'AC3 null refused');
select t.eq(pg_temp.add(t.r('pT'), repeat('a', 10000)), 'no error', 'AC3 10,000 characters accepted');
select t.eq(pg_temp.add(t.r('pT'), repeat('a', 10001)), '22001 | sham:comment_too_long', 'AC3 10,001 refused');
select t.eq(pg_temp.add(t.r('pT'), '  ' || repeat('я', 10000) || E'\n'), 'no error', 'AC3 the limit counts the trimmed text, in characters');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), '   '), '23514 | sham:comment_empty', 'AC4 edit to blank refused');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), repeat('b', 10001)), '22001 | sham:comment_too_long', 'AC4 edit to too long refused');
reset role;
select t.eq((select body from pg_temp.c(pg_temp.latest('S1', t.r('pM')))), '**Hello** from Sam', 'AC4 a refused edit changes nothing');
select t.eq(pg_temp.total(t.r('pT')), 2::bigint, 'AC3 only the valid comments were saved');
delete from material_comments where material_id = t.r('pT');

-- AC 4: only the author edits, and only the text.
select t.login('S1');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), '**Hello** from Sam'), 'no error', 'AC4 the same text is a no-op');
reset role;
select t.ok((select updated_at = created_at from pg_temp.c(pg_temp.latest('S1', t.r('pM')))), 'AC4 ...and is not "Edited"');
select t.login('S1');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), '  Hello, _edited_  '), 'no error', 'AC4 the author edits');
reset role;
select t.ok((select c.body = 'Hello, _edited_' and c.updated_at > c.created_at and c.author_id = t.id('S1')
  and c.material_id = t.r('pM') from pg_temp.c(pg_temp.latest('S1', t.r('pM'))) c), 'AC4 new text, trimmed, marked edited');
select t.login('S2');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), 'Hijack'), '42501 | sham:comment_author_only', 'AC4 another student can''t edit');
select t.login('N');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), 'Hijack'), '42501 | sham:comment_author_only', 'AC4 another mentor can''t edit');
select t.login('M');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), 'Hijack'), '42501 | sham:comment_author_only', 'AC6 the post''s author can''t edit');
select t.login('T');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), 'Hijack'), '42501 | sham:comment_author_only', 'AC6 the teacher can''t edit');
select t.eq(pg_temp.edit(t.r('nothing'), 'x'), 'P0002 | sham:comment_not_found', 'AC4 editing a comment that is gone');
select t.login('S1');
select t.ok(pg_temp.err(format('update material_comments set body = %L where id = %L', 'Direct', pg_temp.latest('S1', t.r('pM'))))
  like '42501%', 'access: no direct update, even of my own comment');
reset role;
select t.eq((select body from pg_temp.c(pg_temp.latest('S1', t.r('pM')))), 'Hello, _edited_', 'AC4 refused edits change nothing');
-- Even the admin can't move a comment to another post or author, or change when it was written.
update material_comments set material_id = t.r('pT'), author_id = t.id('S2'), created_at = now() - interval '9 days'
  where id = pg_temp.latest('S1', t.r('pM'));
select t.ok((select c.material_id = t.r('pM') and c.author_id = t.id('S1') and c.created_at > now() - interval '1 day'
  from pg_temp.c(pg_temp.latest('S1', t.r('pM'))) c), 'access: the post, author and creation time never change');

-- AC 9: the offensive word filter, on new and edited comments.
select t.login('S1');
select t.eq(pg_temp.add(t.r('pM'), 'You zzbadword!'), '23514 | sham:text_not_allowed', 'AC9 a listed word is refused');
select t.eq(pg_temp.add(t.r('pM'), 'You ZzBadWord'), '23514 | sham:text_not_allowed', 'AC9 mixed case too');
select t.eq(pg_temp.edit(pg_temp.latest('S1', t.r('pM')), 'Now zzbadword'), '23514 | sham:text_not_allowed', 'AC9 an edit with a listed word is refused');
select t.eq(pg_temp.add(t.r('pT'), 'A clean zzbadwording text'), 'no error', 'AC9 clean text passes (whole words only)');
reset role;
select t.eq((select body from pg_temp.c(pg_temp.latest('S1', t.r('pM')))), 'Hello, _edited_', 'AC9 the comment keeps its text');
select t.eq(pg_temp.total(t.r('pM')), 5::bigint, 'AC9 nothing was added');

-- AC 7: nobody else deletes; the row stays.
select t.login('S2');
select t.eq(pg_temp.del(pg_temp.latest('S1', t.r('pM'))), '42501 | sham:comment_delete_role', 'AC7 another student can''t delete');
select t.login('N');
select t.eq(pg_temp.del(pg_temp.latest('S1', t.r('pM'))), '42501 | sham:comment_delete_role', 'AC7 a mentor on someone else''s post can''t delete');
select t.eq(pg_temp.del(pg_temp.latest('T', t.r('pM'))), '42501 | sham:comment_delete_role', 'AC7 ...nor the teacher''s comment');
select t.ok(pg_temp.err(format('delete from material_comments where id = %L', pg_temp.latest('N', t.r('pM')))) like '42501%',
  'access: no direct delete, even of my own comment');
select t.login('S1');
select t.eq(pg_temp.del(t.r('cX')), 'P0002 | sham:comment_not_found', 'workspaces: another workspace''s comment doesn''t exist for me');
select t.eq(pg_temp.edit(t.r('cX'), 'x'), 'P0002 | sham:comment_not_found', 'workspaces: nor can it be edited');
reset role;
select t.eq(pg_temp.total(t.r('pM')), 5::bigint, 'AC7 every comment is still there');
select t.ok(exists (select 1 from pg_temp.c(t.r('cX'))), 'workspaces: the other workspace''s comment stays');

-- AC 5: the author deletes their own; a second delete says it's gone.
create temp table gone as select pg_temp.latest('N', t.r('pM')) as id;
grant select on gone to authenticated;
select t.login('N');
select t.eq(pg_temp.del((select id from gone)), 'no error', 'AC5 a mentor deletes their own comment');
select t.eq(pg_temp.del((select id from gone)), 'P0002 | sham:comment_not_found', 'AC5 deleting it again: already gone');
select t.login('S3');
select t.eq((select count(*) from material_comments where material_id = t.r('pM')), 4::bigint, 'AC5 gone for everyone, the count drops by one');
select t.login('S2');
select t.eq(pg_temp.del(pg_temp.latest('S2', t.r('pM'))), 'no error', 'AC5 a student deletes their own comment');
select t.login('T');
select t.eq(pg_temp.add(t.r('pT'), 'Mine'), 'no error', 'the teacher comments on their own post');
select t.eq(pg_temp.del(pg_temp.latest('T', t.r('pT'))), 'no error', 'AC5 the teacher deletes their own comment');

-- AC 6: the post's author (a mentor) deletes any comment on their post, the teacher's included.
select t.login('M');
select t.eq(pg_temp.del(pg_temp.latest('T', t.r('pM'))), 'no error', 'AC6 the post''s author deletes the teacher''s comment');
select t.eq(pg_temp.del(pg_temp.latest('S1', t.r('pT'))), '42501 | sham:comment_delete_role', 'AC6 ...but nothing on someone else''s post');
-- The teacher deletes any comment in the workspace.
select t.login('T');
select t.eq(pg_temp.del(pg_temp.latest('S2', t.r('pM'))), 'no error', 'AC6 the teacher deletes a comment on a mentor''s post');
select t.eq(pg_temp.del(pg_temp.latest('S1', t.r('pT'))), 'no error', 'AC6 the teacher deletes a comment on their own post');
select t.eq(pg_temp.del(t.r('cX')), 'P0002 | sham:comment_not_found', 'workspaces: the teacher can''t reach another workspace''s comment');
reset role;
select t.eq(pg_temp.total(t.r('pM')), 1::bigint, 'AC6 one comment left on the post');

-- AC 6 (analysis note 5): a post's author who is no longer a mentor doesn't moderate.
select t.login('S1');
select t.eq(pg_temp.add(t.r('pEx'), 'On Mo''s post'), 'no error', 'a student comments on Mo''s post');
select t.login('M2');
select t.eq(pg_temp.add(t.r('pEx'), 'Mo''s own'), 'no error', 'Mo comments on their own post');
reset role;
update profiles set role = 'student' where id = t.id('M2');
select t.login('M2');
select t.eq(pg_temp.del(pg_temp.latest('S1', t.r('pEx'))), '42501 | sham:comment_delete_role', 'AC6 a post''s author made student can''t delete others'' comments');
select t.eq(pg_temp.del(pg_temp.latest('M2', t.r('pEx'))), 'no error', 'AC5 ...but still deletes their own');
reset role;
update profiles set role = 'mentor' where id = t.id('M2');
select t.login('M2');
select t.eq(pg_temp.del(pg_temp.latest('S1', t.r('pEx'))), 'no error', 'AC6 a mentor again: deletes on their own post');

-- AC 10: reports. Someone else's comment; the report keeps the post's title and the comment's text.
select t.login('S2');
select t.eq(pg_temp.add(t.r('pM'), 'Sue is rude here'), 'no error', 'S2 comments');
select t.login('S3');
select t.eq(pg_temp.report('blog_comment', pg_temp.latest('S2', t.r('pM'))), 'no error', 'AC10 a student reports someone else''s comment');
select t.eq(pg_temp.report('blog_comment', pg_temp.latest('S2', t.r('pM'))), '23505 | sham:report_duplicate', 'AC10 a second open report is refused');
select t.login('S2');
select t.eq(pg_temp.report('blog_comment', pg_temp.latest('S2', t.r('pM'))), '42501 | sham:report_not_allowed', 'AC10 own comment can''t be reported');
select t.eq(pg_temp.report('blog_comment', t.r('cX')), '42501 | sham:report_not_allowed', 'workspaces: another workspace''s comment can''t be reported');
select t.eq(pg_temp.report('blog_comment', t.r('nothing')), 'P0002 | sham:report_content_missing', 'AC10 a comment that is gone');
select t.eq(pg_temp.report('blog_post', t.r('pM')), 'no error', 'AC10 an old kind still works');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', t.r('P'), 'role', 'authenticated')::text, false);
set role authenticated;
select t.eq(pg_temp.report('blog_comment', pg_temp.latest('S2', t.r('pM'))), '42501 | sham:not_approved', 'AC10 a waiting account can''t report');
reset role;
select t.ok((select r.content_title = 'Max''s post' and r.content_text = 'Sue is rude here' and r.author_id = t.id('S2')
  and r.reporter_id = t.id('S3') and r.status = 'open' and r.course_id is null
  and r.workspace_id = (select workspace_id from profiles where id = t.id('T'))
  from content_reports r where r.content_kind = 'blog_comment'), 'AC10 the post''s title, the comment and its author are saved');

-- Dismiss keeps the comment.
create temp table rep as select id, content_id from content_reports where content_kind = 'blog_comment';
grant select on rep to authenticated;
select t.login('M');
select t.eq((select count(*) from content_reports), 0::bigint, 'AC10 a mentor reads no reports');
select t.eq(pg_temp.err(format('select delete_content(%L, %L)', 'blog_comment', (select content_id from rep))),
  '42501 | sham:content_cant_delete', 'AC10 delete_content() is the teacher''s');
select t.login('T');
select t.eq((select count(*) from content_reports where content_kind = 'blog_comment'), 1::bigint, 'AC10 the teacher sees the report');
select t.eq(pg_temp.err(format('select resolve_report(%L, %L)', (select id from rep), 'removed')),
  '23514 | sham:report_content_exists', 'AC10 not "removed" while the comment exists');
select t.eq(pg_temp.err(format('select resolve_report(%L, %L)', (select id from rep), 'dismissed')), 'no error', 'AC10 Dismiss');
reset role;
select t.ok(exists (select 1 from pg_temp.c((select content_id from rep))), 'AC10 Dismiss keeps the comment');
-- Delete content deletes it and closes the report.
select t.login('S1');
select t.eq(pg_temp.report('blog_comment', (select content_id from rep)), 'no error', 'AC10 reported again by someone else');
select t.login('T');
select t.eq((select delete_content('blog_comment', (select content_id from rep))), true, 'AC10 Delete content deletes the comment');
select t.eq((select delete_content('blog_comment', (select content_id from rep))), false, 'AC10 already gone is not an error');
select t.eq(pg_temp.err(format('select resolve_report(%L, %L)',
  (select id from content_reports where content_kind = 'blog_comment' and status = 'open'), 'removed')), 'no error', 'AC10 the report is closed as removed');
select t.eq((select count(*) from content_reports where content_kind = 'blog_comment' and status = 'open'), 0::bigint, 'AC10 no open report left');
select t.eq(pg_temp.err(format('select delete_content(%L, %L)', 'blog_comment', t.r('cX'))), '42501 | sham:content_cant_delete',
  'workspaces: the teacher can''t delete another workspace''s comment through reports');
reset role;
select t.ok(not exists (select 1 from pg_temp.c((select content_id from rep))), 'AC10 the comment is gone');
select t.ok(pg_temp.err(format('insert into content_reports (reporter_id, content_kind, content_id, reason) values (%L, %L, %L, %L)',
  t.id('S1'), 'comment', gen_random_uuid(), 'spam')) like '23514%', 'data: an unknown kind is still refused by the check');

-- AC 12: a deleted account's comments stay with no author; nobody edits them; the post's author and the teacher
-- delete them; they can't be reported.
select t.login('S2');
select t.eq(pg_temp.add(t.r('pM'), 'Sue, before leaving'), 'no error', 'S2 comments on M''s post');
select t.eq(pg_temp.add(t.r('pT'), 'Sue, on the teacher''s post'), 'no error', 'S2 comments on T''s post');
reset role;
create temp table left_behind as select id, material_id from material_comments where author_id = t.id('S2');
grant select on left_behind to authenticated;
delete from auth.users where id = t.id('S2');
select t.eq((select count(*) from material_comments c join left_behind l on l.id = c.id where c.author_id is null), 2::bigint,
  'AC12 a deleted account''s comments stay, with no author');
select t.login('S1');
select t.eq((select count(*) from material_comments c join left_behind l on l.id = c.id), 2::bigint, 'AC12 everyone still reads them');
select t.eq(pg_temp.edit((select id from left_behind where material_id = t.r('pM')), 'Mine now'), '42501 | sham:comment_author_only',
  'AC12 nobody edits a deleted account''s comment');
select t.eq(pg_temp.del((select id from left_behind where material_id = t.r('pM'))), '42501 | sham:comment_delete_role',
  'AC12 a student can''t delete it');
select t.eq(pg_temp.report('blog_comment', (select id from left_behind where material_id = t.r('pM'))), '42501 | sham:report_not_allowed',
  'AC12 it can''t be reported');
select t.login('T');
select t.eq(pg_temp.edit((select id from left_behind where material_id = t.r('pM')), 'Teacher edit'), '42501 | sham:comment_author_only',
  'AC12 the teacher can''t edit it either');
select t.login('M');
select t.eq(pg_temp.del((select id from left_behind where material_id = t.r('pM'))), 'no error', 'AC12 the post''s author deletes it');
select t.login('T');
select t.eq(pg_temp.del((select id from left_behind where material_id = t.r('pT'))), 'no error', 'AC12 the teacher deletes it');

-- AC 12: a deleted post takes its comments with it.
select t.login('S1');
select t.eq(pg_temp.add(t.r('pM'), 'Before the post goes'), 'no error', 'a comment on M''s post');
reset role;
select t.ok(pg_temp.total(t.r('pM')) >= 2, 'M''s post has comments');
select t.login('M');
select t.eq(t.affected(format('delete from materials where id = %L', t.r('pM'))), 1::bigint, 'AC12 the author deletes the post');
reset role;
select t.eq(pg_temp.total(t.r('pM')), 0::bigint, 'AC12 its comments are gone (no orphan rows)');
select t.login('S1');
select t.eq(pg_temp.add(t.r('pM'), 'Too late'), 'P0002 | sham:comment_post_not_found', 'AC12 no comment on a deleted post');
select t.eq(pg_temp.add(t.r('pT'), 'On another post'), 'no error', 'AC12 other posts still take comments');
reset role;

-- Data: deleting a workspace removes its comments (0078), and leaves the other workspace's.
select t.ok((select count(*) from material_comments where workspace_id <> t.r('W2')) > 0, 'the first workspace still has comments');
delete from storage.objects;
set role service_role;
select delete_workspace('00000000-0000-0000-0000-0000000000a1');
reset role;
select t.ok(not exists (select 1 from materials where id = t.r('pT')), 'data: the workspace is deleted');
select t.eq((select count(*) from material_comments where workspace_id <> t.r('W2')), 0::bigint, 'data: its comments are gone');
select t.ok(exists (select 1 from material_comments where id = t.r('cX')), 'data: the other workspace''s comment stays');
