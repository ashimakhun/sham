-- QA ARU-226: gaps in aru226_material_comments.test.sql. The other direction of the workspace wall (a W2 teacher and a
-- W2 student against this workspace's post and comment); the RLS policies themselves, behind the functions (table
-- writes are granted back for this test only, to prove the safety net); an author who is declined later; the limit
-- counted in characters for emoji; a blocked author's comment (still readable by the database, still reportable);
-- a report that outlives its comment's author, and a post's author who deletes their account.
select t.seed();
create function t.q(n text) returns uuid language sql immutable as $$ select md5('aru226qa' || n)::uuid $$;
grant execute on function t.q(text) to anon, authenticated;

create function pg_temp.err(stmt text) returns text language plpgsql as $$
declare code text; hint text;
begin
  execute stmt;
  return 'no error';
exception when others then
  get stacked diagnostics code = returned_sqlstate, hint = pg_exception_hint;
  return concat_ws(' | ', code, nullif(hint, ''));
end $$;
-- Sign in as any account id (t.login() only knows the fixture's names).
create function pg_temp.as_user(who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, false);
  set role authenticated;
end $$;
create function pg_temp.c(comment uuid) returns setof material_comments language sql security definer as $$
  select * from public.material_comments where id = comment $$;
create function pg_temp.total() returns bigint language sql security definer as $$
  select count(*) from public.material_comments $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- W2: its teacher XT and student XS, one post and one comment. This workspace: post pM by M with a comment by S1,
-- post pT by T.
insert into workspaces (id, name, created_at) values (t.q('W2'), 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values
  (t.q('XT'), 'xt226qa@x.test', '{"full_name":"Xena Teacher"}'),
  (t.q('XS'), 'xs226qa@x.test', '{"full_name":"Xavi Student"}');
update profiles set workspace_id = t.q('W2'), access_status = 'approved', role = 'teacher' where id = t.q('XT');
update profiles set workspace_id = t.q('W2'), access_status = 'approved' where id = t.q('XS');
set session_replication_role = replica;
insert into materials (id, teacher_id, title, body) values
  (t.q('pM'), t.id('M'), 'Max''s post', 'Body M'),
  (t.q('pT'), t.id('T'), 'Tess''s post', 'Body T');
insert into materials (id, teacher_id, title, body, workspace_id) values (t.q('pX'), t.q('XT'), 'W2 post', 'Body X', t.q('W2'));
insert into material_comments (id, material_id, author_id, body, workspace_id) values
  (t.q('c1'), t.q('pM'), t.id('S1'), 'Sam on Max''s post', (select workspace_id from profiles where id = t.id('S1'))),
  (t.q('cX'), t.q('pX'), t.q('XS'), 'A W2 comment', t.q('W2'));
set session_replication_role = origin;

-- 1. The other direction of the workspace wall: W2's teacher and student against this workspace.
select pg_temp.as_user(t.q('XT'));
select t.eq((select count(*) from material_comments), 1::bigint, 'workspaces: the W2 teacher reads only W2''s comment');
select t.eq(pg_temp.err(format('select add_material_comment(%L, %L)', t.q('pM'), 'From W2')),
  'P0002 | sham:comment_post_not_found', 'workspaces: the W2 teacher can''t comment on this workspace''s post');
select t.eq(pg_temp.err(format('select update_material_comment(%L, %L)', t.q('c1'), 'Hijack')),
  'P0002 | sham:comment_not_found', 'workspaces: ...nor edit its comment');
select t.eq(pg_temp.err(format('select delete_material_comment(%L)', t.q('c1'))),
  'P0002 | sham:comment_not_found', 'workspaces: ...nor delete it, teacher or not');
select t.eq(pg_temp.err(format('select delete_content(%L, %L)', 'blog_comment', t.q('c1'))),
  '42501 | sham:content_cant_delete', 'workspaces: ...nor through Reports → Delete content');
select t.eq(pg_temp.err(format('select report_content(%L, %L, %L)', 'blog_comment', t.q('c1'), 'spam')),
  '42501 | sham:report_not_allowed', 'workspaces: ...nor report it');
select pg_temp.as_user(t.q('XS'));
select t.eq((select count(*) from material_comments where id = t.q('c1')), 0::bigint, 'workspaces: a W2 student doesn''t read it');
select t.eq(pg_temp.err(format('select add_material_comment(%L, %L)', t.q('pX'), 'In my own workspace')), 'no error',
  'workspaces: a W2 student comments in W2');
reset role;
select t.ok((select body = 'Sam on Max''s post' from pg_temp.c(t.q('c1'))), 'workspaces: this workspace''s comment is untouched');
select t.eq((select count(*) from material_comments where material_id = t.q('pX') and workspace_id = t.q('W2')), 2::bigint,
  'workspaces: the W2 comment was saved in W2');
select t.eq((select count(*) from content_reports), 0::bigint, 'workspaces: no report was made');

-- 2. The RLS policies behind the functions. Table writes are revoked in 0089; granted back here only to prove the
-- policies and the workspace guard refuse the same things on their own.
grant insert, update, delete on material_comments to authenticated;
select t.login('S2');
select t.ok(pg_temp.err(format('insert into material_comments (material_id, author_id, body) values (%L, %L, %L)',
  t.q('pM'), t.id('S1'), 'As Sam')) like '42501%', 'RLS: no insert as someone else');
select t.ok(pg_temp.err(format('insert into material_comments (material_id, author_id, body) values (%L, %L, %L)',
  t.q('pX'), t.id('S2'), 'Into W2')) like '42501%', 'RLS: no insert on another workspace''s post');
select t.eq(t.affected(format('update material_comments set body = %L where id = %L', 'Hijack', t.q('c1'))), 0::bigint,
  'RLS: another student updates nothing');
select t.eq(t.affected(format('delete from material_comments where id = %L', t.q('c1'))), 0::bigint,
  'RLS: another student deletes nothing');
select t.eq(t.affected(format('delete from material_comments where id = %L', t.q('cX'))), 0::bigint,
  'RLS: nor a comment of another workspace');
select t.login('N');
select t.eq(t.affected(format('delete from material_comments where id = %L', t.q('c1'))), 0::bigint,
  'RLS: a mentor on someone else''s post deletes nothing');
select t.eq(t.affected(format('update material_comments set body = %L where id = %L', 'Hijack', t.q('c1'))), 0::bigint,
  'RLS: ...and updates nothing');
select t.login('M');
select t.eq(t.affected(format('update material_comments set body = %L where id = %L', 'Hijack', t.q('c1'))), 0::bigint,
  'RLS: the post''s author can''t edit a comment');
select t.login('T');
select t.eq(t.affected(format('update material_comments set body = %L where id = %L', 'Hijack', t.q('c1'))), 0::bigint,
  'RLS: nor the teacher');
select pg_temp.as_user(t.q('XT'));
select t.eq(t.affected(format('delete from material_comments where id = %L', t.q('c1'))), 0::bigint,
  'RLS: another workspace''s teacher deletes nothing here');
reset role;
revoke insert, update, delete on material_comments from authenticated;
select t.ok((select body = 'Sam on Max''s post' and author_id = t.id('S1') from pg_temp.c(t.q('c1'))), 'RLS: the comment is unchanged');
select t.eq(pg_temp.total(), 3::bigint, 'RLS: nothing was added or removed');

-- 3. An author who is declined later reads and writes nothing, their own comment included (ARU-43).
update profiles set access_status = 'rejected' where id = t.id('S1');
select t.login('S1');
select t.eq((select count(*) from material_comments), 0::bigint, 'access: a declined author reads no comments');
select t.eq(pg_temp.err(format('select update_material_comment(%L, %L)', t.q('c1'), 'Still me')), '42501 | sham:not_approved',
  'access: ...can''t edit their own');
select t.eq(pg_temp.err(format('select delete_material_comment(%L)', t.q('c1'))), '42501 | sham:not_approved',
  'access: ...nor delete it');
reset role;
update profiles set access_status = 'approved' where id = t.id('S1');

-- 4. AC 3: the limit counts characters, not bytes or UTF-16 units (emoji, as meeting notes since ARU-209).
select t.login('S3');
select t.eq(pg_temp.err(format('select add_material_comment(%L, %L)', t.q('pT'), repeat('😀', 10000))), 'no error',
  'AC3 10,000 emoji are accepted');
select t.eq(pg_temp.err(format('select add_material_comment(%L, %L)', t.q('pT'), repeat('😀', 10001))), '22001 | sham:comment_too_long',
  'AC3 10,001 emoji are refused');
reset role;
delete from material_comments where material_id = t.q('pT');

-- 5. AC 10 / 11: blocking is the app's filter. The database still returns a blocked author's comment (the count and
-- the list are filtered by the store), the blocked person reads everything, and the comment can still be reported.
insert into user_blocks (blocker_id, blocked_id) values (t.id('S2'), t.id('S1'));
select t.login('S2');
select t.eq((select count(*) from material_comments where id = t.q('c1')), 1::bigint, 'AC11 the row still reaches the blocker''s app (hidden there)');
select t.eq(pg_temp.err(format('select report_content(%L, %L, %L)', 'blog_comment', t.q('c1'), 'harassment')), 'no error',
  'AC10 a blocked author''s comment can be reported');
select t.login('S1');
select t.eq((select count(*) from material_comments where material_id = t.q('pM')), 1::bigint, 'AC11 the blocked person still sees the comments');
reset role;

-- 6. AC 10 / 12: the commenter deletes their account while a report is open: the comment stays without an author, and
-- the teacher's Delete content still removes it.
delete from auth.users where id = t.id('S1');
select t.ok((select author_id is null from pg_temp.c(t.q('c1'))), 'AC12 the reported comment stays, with no author');
select t.login('T');
select t.eq((select count(*) from content_reports where content_kind = 'blog_comment' and content_id = t.q('c1') and status = 'open'),
  1::bigint, 'AC10 the report is still open for the teacher');
select t.eq((select delete_content('blog_comment', t.q('c1'))), true, 'AC10 Delete content removes a deleted account''s comment');
reset role;
select t.ok(not exists (select 1 from pg_temp.c(t.q('c1'))), 'AC10 it is gone');

-- 7. AC 12: no comment is ever left without its post. The post's author (M2, who owns no course) deletes their
-- account: whatever ARU-75 does with their post, every remaining comment still has one, and the teacher can still
-- delete it.
set session_replication_role = replica;
insert into materials (id, teacher_id, title, body) values (t.q('pE'), t.id('M2'), 'Mo''s post', 'Body M2');
set session_replication_role = origin;
select t.login('S3');
select t.eq(pg_temp.err(format('select add_material_comment(%L, %L)', t.q('pE'), 'Sid on Mo''s post')), 'no error', 'S3 comments on M2''s post');
reset role;
delete from auth.users where id = t.id('M2');
select t.ok(not exists (select 1 from material_comments c where not exists (select 1 from materials m where m.id = c.material_id)),
  'AC12 no orphan comments after the post''s author deletes their account');
select t.eq((select count(*) from material_comments c where c.material_id = t.q('pE')),
  (select count(*) from materials where id = t.q('pE')), 'AC12 the comment is kept exactly when the post is');
select t.login('T');
select t.ok((select count(*) from material_comments where material_id = t.q('pE')) = 0
  or pg_temp.err(format('select delete_material_comment(%L)',
       (select id from material_comments where material_id = t.q('pE') limit 1))) = 'no error',
  'AC12 the teacher can still delete a comment on that post');
reset role;
