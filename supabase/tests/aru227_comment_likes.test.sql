-- ARU-227: likes on Blog comments, the Comments and likes switch and the two pushes. Rules under test:
-- supabase/migrations/0091_material_comment_likes.sql.
-- T is the teacher; M, N and M2 are mentors; S1, S2 and S3 students. Post pM is by mentor M ("A" in the TEST DESIGN).
-- Comments on it: cS by S1, cN by N, cT by T, cM by M (the post's author) and cGone by an account deleted later (D).
-- W2: another workspace with teacher XT, its post pX and comment cX. P: a waiting account, R: a declined one.
select t.seed();
create function t.r(n text) returns uuid language sql immutable as $$ select md5('aru227' || n)::uuid $$;
grant execute on function t.r(text) to anon, authenticated;

-- Sign in as an account that isn't in the shared fixture.
create function t.as(who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, false);
  set role authenticated;
end $$;
grant execute on function t.as(uuid) to anon, authenticated;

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
create function pg_temp.likes(comment uuid) returns text language sql as $$
  select pg_temp.err(format('insert into material_comment_likes (comment_id) values (%L)', comment)) $$;
-- Rows as the admin sees them (without RLS).
create function pg_temp.total(comment uuid) returns bigint language sql security definer as $$
  select count(*) from public.material_comment_likes where comment_id = comment $$;
create function pg_temp.claims(comment uuid) returns bigint language sql security definer as $$
  select count(*) from public.material_comment_like_pushes where comment_id = comment $$;
create function pg_temp.calls(kind text default null) returns bigint language sql security definer as $$
  select count(*) from net.requests where kind is null or body ->> 'type' = kind $$;
create function pg_temp.who(type text, item uuid, actor uuid default null) returns text language sql security definer as $$
  select coalesce(string_agg(p.full_name, ', ' order by p.full_name), '')
  from public.comment_notification_recipients(type, item, actor) r join public.profiles p on p.id = r.user_id $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- Another workspace, a waiting account, a declined one, and one that is deleted later.
insert into workspaces (id, name, created_at) values (t.r('W2'), 'Other school', now());
insert into auth.users (id, email, raw_user_meta_data) values
  (t.r('XT'), 'xt227@x.test', '{"full_name":"Xena Teacher"}'),
  (t.r('XS'), 'xs227@x.test', '{"full_name":"Xavi Student"}'),
  (t.r('P'), 'p227@x.test', '{"full_name":"Pat Pending"}'),
  (t.r('R'), 'r227@x.test', '{"full_name":"Rae Rejected"}'),
  (t.r('D'), 'd227@x.test', '{"full_name":"Dee Deleted"}');
update profiles set workspace_id = t.r('W2'), access_status = 'approved', role = 'teacher' where id = t.r('XT');
update profiles set workspace_id = t.r('W2'), access_status = 'approved' where id = t.r('XS');
update profiles set access_status = 'rejected' where id = t.r('R');
update profiles set access_status = 'approved' where id = t.r('D');

-- Posts and comments, and the earlier data the migration must leave alone: made as the admin without triggers.
set session_replication_role = replica;
insert into materials (id, teacher_id, title, body) values (t.r('pM'), t.id('M'), 'Exam tips', 'Body M');
insert into materials (id, teacher_id, title, body, workspace_id) values (t.r('pX'), t.r('XT'), 'W2 post', 'Body X', t.r('W2'));
insert into material_comments (id, material_id, author_id, body) values
  (t.r('cS'), t.r('pM'), t.id('S1'), 'By S1'),
  (t.r('cN'), t.r('pM'), t.id('N'), 'By N'),
  (t.r('cT'), t.r('pM'), t.id('T'), 'By T'),
  (t.r('cM'), t.r('pM'), t.id('M'), 'By the post''s author'),
  (t.r('cGone'), t.r('pM'), t.r('D'), 'By a deleted account');
insert into material_comments (id, material_id, author_id, body, workspace_id) values
  (t.r('cX'), t.r('pX'), t.r('XT'), 'A W2 comment', t.r('W2'));
insert into material_likes (material_id, user_id) values (t.r('pM'), t.id('S1'));
-- A settings row from before the migration's switch was ever touched.
insert into notification_settings (user_id, notify_new_material) values (t.id('S3'), false);
set session_replication_role = origin;
delete from auth.users where id = t.r('D');
select t.ok((select author_id is null from material_comments where id = t.r('cGone')), 'setup: the deleted account''s comment stays, with no author');

-- Data.
select t.ok((select relrowsecurity from pg_class where oid = 'material_comment_likes'::regclass), 'data: RLS is on (likes)');
select t.ok((select relrowsecurity from pg_class where oid = 'material_comment_like_pushes'::regclass), 'data: RLS is on (sent pushes)');
select t.eq((select count(*) from pg_policies where tablename in ('material_comment_likes', 'material_comment_like_pushes')
  and permissive = 'RESTRICTIVE' and policyname = 'workspace: only my workspace'), 2::bigint, 'data: restrictive workspace policy on both tables');
select t.eq((select count(*) from pg_trigger where tgrelid in ('material_comment_likes'::regclass, 'material_comment_like_pushes'::regclass)
  and tgname = 'zz_workspace_guard'), 2::bigint, 'data: workspace guard on both tables');
select t.eq((select string_agg(a.attname || '=' || c.confdeltype::text, ',' order by a.attname) from pg_constraint c
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
  where c.conrelid = 'material_comment_likes'::regclass and c.contype = 'f' and a.attname <> 'workspace_id'),
  'comment_id=c,user_id=c', 'data: a like goes with its comment and with its liker');
select t.eq((select string_agg(a.attname || '=' || c.confdeltype::text, ',' order by a.attname) from pg_constraint c
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
  where c.conrelid = 'material_comment_like_pushes'::regclass and c.contype = 'f' and a.attname <> 'workspace_id'),
  'comment_id=c,liker_id=c', 'data: a sent-push record goes with its comment and with the liker');
select t.ok(not exists (select 1 from pg_publication_tables where tablename in ('material_comment_likes', 'material_comment_like_pushes')),
  'data: not in the realtime publication (no live updates in this part)');
select t.ok(has_table_privilege('authenticated', 'material_comment_likes', 'select')
  and has_table_privilege('authenticated', 'material_comment_likes', 'delete')
  and has_column_privilege('authenticated', 'material_comment_likes', 'comment_id', 'insert')
  and has_column_privilege('authenticated', 'material_comment_likes', 'user_id', 'insert')
  and not has_column_privilege('authenticated', 'material_comment_likes', 'created_at', 'insert')
  and not has_column_privilege('authenticated', 'material_comment_likes', 'workspace_id', 'insert')
  and not has_table_privilege('authenticated', 'material_comment_likes', 'update')
  and not has_table_privilege('authenticated', 'material_comment_likes', 'truncate'),
  'data: the app reads, deletes and inserts (comment and user only); no updates');
select t.ok(not has_table_privilege('anon', 'material_comment_likes', 'select')
  and not has_table_privilege('anon', 'material_comment_likes', 'insert')
  and not has_table_privilege('anon', 'material_comment_likes', 'delete'), 'data: signed out has no access to likes');
select t.ok(not has_table_privilege('anon', 'material_comment_like_pushes', 'select')
  and not exists (select 1 from pg_policies where tablename = 'material_comment_like_pushes' and permissive = 'PERMISSIVE')
  and not has_table_privilege('authenticated', 'material_comment_like_pushes', 'insert')
  and not has_table_privilege('authenticated', 'material_comment_like_pushes', 'update')
  and not has_table_privilege('authenticated', 'material_comment_like_pushes', 'delete')
  and has_table_privilege('service_role', 'material_comment_like_pushes', 'select'),
  'data: the sent-push records are for the service role only (no policy lets the app read a row, and it can''t write)');
select t.ok(not has_function_privilege('anon', 'comment_notification_recipients(text, uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'comment_notification_recipients(text, uuid, uuid)', 'execute')
  and has_function_privilege('service_role', 'comment_notification_recipients(text, uuid, uuid)', 'execute'),
  'data: only the service role asks who gets a push');
select t.ok(not has_function_privilege('anon', 'queue_comment_notification(text, uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'queue_comment_notification(text, uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'notify_material_comment_like()', 'execute')
  and not has_function_privilege('authenticated', 'notify_new_material_comment()', 'execute')
  and not has_function_privilege('authenticated', 'material_comment_likes_not_own()', 'execute'),
  'data: the app can''t call the queue or the trigger functions');
select t.ok((select bool_and(prosecdef and proconfig @> array['search_path=public']) from pg_proc
  where proname in ('comment_notification_recipients', 'queue_comment_notification', 'notify_material_comment_like',
    'notify_new_material_comment', 'material_comment_likes_not_own')), 'data: security definer with search_path=public');
select t.eq((select count(*) from material_likes), 1::bigint, 'data: post likes are untouched');
select t.eq((select count(*) from material_comments), 6::bigint, 'data: comments are untouched');

-- AC 5: the switch.
select t.ok((select attnotnull from pg_attribute where attrelid = 'notification_settings'::regclass and attname = 'notify_comments'),
  'AC5 notify_comments is not null');
select t.ok((select notify_comments and not notify_new_material from notification_settings where user_id = t.id('S3')),
  'AC5 an existing settings row gets the switch on, its other switches unchanged');
select t.login('S1');
select t.lives($$select set_notification('comments', false)$$, 'AC5 a student turns Comments and likes off');
select t.lives($$select set_notification('new_material', false)$$, 'AC5 every earlier kind still saves');
select t.eq(pg_temp.err($$select set_notification('comment_likes', false)$$), '22023 | sham:notification_kind_unknown',
  'AC5 unknown kinds are still refused');
select t.eq((select count(*) from notification_settings), 1::bigint, 'AC5 a user reads only their own settings row');
reset role;
select t.ok((select not notify_comments and not notify_new_material and notify_meeting_notes from notification_settings
  where user_id = t.id('S1')), 'AC5 saved on the account; the other switches stay on');
select t.ok((select notify_comments from notification_settings where user_id = t.id('S3')), 'AC5 nobody else''s row changed');
select t.login('S1');
select t.lives($$select set_notification('comments', true)$$, 'AC5 back on');
reset role;
select t.login('M');
select t.lives($$select set_notification('comments', true)$$, 'AC5 a mentor saves it');
reset role;
select t.login('T');
select t.lives($$select set_notification('comments', false)$$, 'AC5 the teacher saves it');
select t.lives($$select set_notification('comments', true)$$, 'AC5 the teacher turns it back on');
reset role;
select t.as(t.r('P'));
select t.eq(pg_temp.err($$select set_notification('comments', false)$$), '42501 | sham:notifications_not_accepted',
  'AC5 a waiting account can''t save a switch');
reset role;

-- The Vault entries of the existing function (0048): without them nothing is queued and nothing fails.
select t.login('S2');
select t.eq(pg_temp.likes(t.r('cT')), 'no error', 'queue: with no Vault entries a like still saves');
select t.eq(pg_temp.err(format('select add_material_comment(%L, %L)', t.r('pM'), 'No vault yet')), 'no error',
  'queue: with no Vault entries a comment still saves');
reset role;
select t.eq(pg_temp.calls(), 0::bigint, 'queue: nothing is queued without the Vault entries');
select t.eq(pg_temp.claims(t.r('cT')), 0::bigint, 'queue: and no push is recorded as sent');
delete from material_comment_likes;
delete from material_comments where body = 'No vault yet';
insert into vault.decrypted_secrets (name, decrypted_secret) values
  ('new_material_notify_url', 'https://x.supabase.co/functions/v1/new-material-notifications'),
  ('new_material_notify_secret', 'mat-secret');

-- AC 2: like and unlike, per role.
select t.login('S2');
select t.eq(pg_temp.likes(t.r('cS')), 'no error', 'AC2 a student likes someone else''s comment');
select t.eq((select count(*) from material_comment_likes where comment_id = t.r('cS') and user_id = t.id('S2')
  and workspace_id = my_workspace() and created_at > now() - interval '1 minute'), 1::bigint,
  'AC2 the like is theirs, in their workspace, with the server''s time');
select t.eq(pg_temp.likes(t.r('cS')), '23505', 'AC2 a second like of the same comment is refused (primary key)');
select t.eq(pg_temp.likes(t.r('cGone')), 'no error', 'AC3 a comment by a deleted account can be liked');
reset role;
select t.login('M');
select t.eq(pg_temp.likes(t.r('cS')), 'no error', 'AC2 a mentor (the post''s author) likes a comment');
reset role;
select t.login('T');
select t.eq(pg_temp.likes(t.r('cS')), 'no error', 'AC2 the teacher likes a comment');
select t.eq(pg_temp.likes(t.r('cN')), 'no error', 'AC2 the teacher likes another comment');
reset role;
select t.eq(pg_temp.total(t.r('cS')), 3::bigint, 'AC2 three people, three likes');
select t.login('S2');
select t.eq(t.affected(format('delete from material_comment_likes where comment_id = %L and user_id = %L', t.r('cS'), t.id('S2'))),
  1::bigint, 'AC2 unlike removes my like');
select t.eq(t.affected(format('delete from material_comment_likes where comment_id = %L and user_id = %L', t.r('cS'), t.id('S2'))),
  0::bigint, 'AC2 unliking again changes nothing');
reset role;
select t.eq(pg_temp.total(t.r('cS')), 2::bigint, 'AC2 the count goes down by one');

-- AC 3: not your own comment.
select t.login('S1');
select t.eq(pg_temp.likes(t.r('cS')), '42501 | sham:comment_like_own', 'AC3 a student can''t like their own comment');
reset role;
select t.login('N');
select t.eq(pg_temp.likes(t.r('cN')), '42501 | sham:comment_like_own', 'AC3 a mentor can''t like their own comment');
reset role;
select t.login('T');
select t.eq(pg_temp.likes(t.r('cT')), '42501 | sham:comment_like_own', 'AC3 the teacher can''t like their own comment');
reset role;
select t.eq(pg_temp.err(format('insert into material_comment_likes (comment_id, user_id) values (%L, %L)', t.r('cS'), t.id('S1'))),
  '42501 | sham:comment_like_own', 'AC3 not even written by hand as the admin');
select t.eq(pg_temp.total(t.r('cS')), 2::bigint, 'AC3 nothing was added');

-- Access: insert.
select t.login('S2');
select t.eq(pg_temp.err(format('insert into material_comment_likes (comment_id, user_id) values (%L, %L)', t.r('cN'), t.id('S3'))),
  '42501', 'access: a like as someone else is refused');
select t.eq(pg_temp.err(format('insert into material_comment_likes (comment_id, user_id) values (%L, %L)', t.r('cN'), t.id('N'))),
  '42501 | sham:comment_like_own', 'access: nor the author''s own like written by someone else');
select t.eq(pg_temp.err(format('insert into material_comment_likes (comment_id, created_at) values (%L, now() - interval ''1 year'')', t.r('cN'))),
  '42501', 'access: the time can''t be given');
select t.eq(pg_temp.err(format('insert into material_comment_likes (comment_id, workspace_id) values (%L, %L)', t.r('cN'), t.r('W2'))),
  '42501', 'access: the workspace can''t be given');
select t.eq(pg_temp.likes(t.r('cX')), '42501 | sham:workspace_mismatch', 'workspaces: no like on another workspace''s comment');
select t.eq(pg_temp.likes(t.r('nothing')), '42501', 'access: no like on a comment that doesn''t exist');
-- Access: update, and other people's likes.
select t.eq(pg_temp.err('update material_comment_likes set created_at = now()'), '42501', 'access: nobody updates a like');
select t.eq(t.affected(format('delete from material_comment_likes where comment_id = %L', t.r('cS'))), 0::bigint,
  'access: a user can''t remove other people''s likes');
-- Access: read.
select t.eq((select count(*) from material_comment_likes), 4::bigint, 'AC4 a student reads every like of the workspace');
select t.eq((select string_agg(p.full_name, ', ' order by l.created_at desc, p.full_name) from material_comment_likes l
  join profiles p on p.id = l.user_id where l.comment_id = t.r('cS')), 'Teacher Tess, Mentor Max', 'AC4 with who liked, newest first');
select t.eq((select count(*) from material_comment_like_pushes), 0::bigint, 'access: the app reads no sent-push record');
select t.eq(pg_temp.err(format('insert into material_comment_like_pushes (comment_id, liker_id) values (%L, %L)', t.r('cN'), t.id('S2'))),
  '42501', 'access: ...and can''t write one');
select t.eq(pg_temp.err('delete from material_comment_like_pushes'), '42501', 'access: ...or delete them');
reset role;
select t.login('M');
select t.eq((select count(*) from material_comment_likes), 4::bigint, 'AC4 a mentor reads every like');
reset role;
select t.login('T');
select t.eq((select count(*) from material_comment_likes), 4::bigint, 'AC4 the teacher reads every like');
select t.eq(t.affected(format('delete from material_comment_likes where comment_id = %L and user_id = %L', t.r('cS'), t.id('M'))),
  0::bigint, 'access: not even the teacher removes someone else''s like');
reset role;
select t.as(t.r('P'));
select t.eq((select count(*) from material_comment_likes), 0::bigint, 'access: a waiting account reads no likes');
select t.eq(pg_temp.likes(t.r('cS')), '42501', 'access: a waiting account can''t like');
reset role;
select t.as(t.r('R'));
select t.eq((select count(*) from material_comment_likes), 0::bigint, 'access: a declined account reads no likes');
select t.eq(pg_temp.likes(t.r('cS')), '42501', 'access: a declined account can''t like');
reset role;
select t.login(null);
select t.eq(pg_temp.err('select 1 from material_comment_likes'), '42501', 'access: signed out reads nothing');
select t.eq(pg_temp.likes(t.r('cS')), '42501', 'access: signed out can''t like');
reset role;
-- Workspaces, both ways.
select t.as(t.r('XS'));
select t.eq((select count(*) from material_comment_likes), 0::bigint, 'workspaces: W2 reads none of this workspace''s likes');
select t.eq(pg_temp.likes(t.r('cS')), '42501 | sham:workspace_mismatch', 'workspaces: W2 can''t like this workspace''s comment');
select t.eq(pg_temp.likes(t.r('cX')), 'no error', 'workspaces: W2 likes its own workspace''s comment');
select t.eq((select count(*) from material_comment_likes where workspace_id = t.r('W2')), 1::bigint, 'workspaces: the like is in W2');
reset role;
select t.login('S2');
select t.eq((select count(*) from material_comment_likes where comment_id = t.r('cX')), 0::bigint,
  'workspaces: this workspace reads none of W2''s likes');
reset role;
select t.eq(pg_temp.total(t.r('cS')), 2::bigint, 'access: none of the refused writes changed anything');

-- AC 6, 7: what was queued so far. Likes: S2→cS, S2→cGone, M→cS, T→cS, T→cN, XS→cX.
select t.eq(pg_temp.calls('comment_like'), 6::bigint, 'AC7 one call per like');
select t.eq(pg_temp.calls('comment'), 0::bigint, 'AC6 no comment call yet (the fixtures were made without triggers)');
select t.eq((select count(*) from net.requests where headers ->> 'Authorization' = 'Bearer mat-secret'
  and url = 'https://x.supabase.co/functions/v1/new-material-notifications' and timeout_milliseconds = 5000), 6::bigint,
  'queue: to the existing function, with its secret and a 5 s timeout');
select t.ok(exists (select 1 from net.requests where body = jsonb_build_object('type', 'comment_like', 'id', t.r('cS'), 'actor', t.id('M'))),
  'AC7 the call carries the type, the comment and the liker, nothing else');
select t.ok(not exists (select 1 from net.requests where body::text ~ '(By S1|Exam tips|Mentor|Student|Teacher)'),
  'queue: no text, title or name in any call');
select t.eq(pg_temp.claims(t.r('cS')), 3::bigint, 'AC7 one record per comment and liker (S2''s stays after the unlike)');

-- AC 7: unlike + like sends no second push; another liker sends one more.
select t.login('S2');
select t.eq(pg_temp.likes(t.r('cS')), 'no error', 'AC7 S2 likes the comment again');
select t.lives(format('delete from material_comment_likes where comment_id = %L and user_id = %L', t.r('cS'), t.id('S2')), 'AC7 ...unlikes');
select t.eq(pg_temp.likes(t.r('cS')), 'no error', 'AC7 ...and likes a third time');
reset role;
select t.eq(pg_temp.calls('comment_like'), 6::bigint, 'AC7 unliking and liking again queues no second push');
select t.login('S3');
select t.eq(pg_temp.likes(t.r('cS')), 'no error', 'AC7 another person likes the same comment');
reset role;
select t.eq(pg_temp.calls('comment_like'), 7::bigint, 'AC7 ...and that queues one more');

-- AC 6: a new comment queues one call; an edit and a delete queue none.
select t.login('S1');
select t.lives(format('select add_material_comment(%L, %L)', t.r('pM'), 'A fresh comment'), 'AC6 a student comments on the post');
reset role;
select t.eq(pg_temp.calls('comment'), 1::bigint, 'AC6 one call per new comment');
select t.ok(exists (select 1 from net.requests r join material_comments c on c.id = (r.body ->> 'id')::uuid
  where r.body ->> 'type' = 'comment' and c.body = 'A fresh comment' and r.body ->> 'actor' = t.id('S1')::text),
  'AC6 with the comment''s id and its author');
select t.login('S1');
select t.lives(format('select update_material_comment(%L, %L)', (select id from material_comments where body = 'A fresh comment'), 'An edited comment'),
  'AC6 the author edits it');
reset role;
select t.eq(pg_temp.calls('comment'), 1::bigint, 'AC6 editing a comment queues nothing');
select t.eq(pg_temp.calls(), 8::bigint, 'queue: 7 likes and 1 comment in all');

-- AC 6, 8: who gets the new-comment push.
select t.eq(pg_temp.who('comment', t.r('cS')), 'Mentor Max', 'AC6 a comment by someone else: the post''s author');
select t.eq(pg_temp.who('comment', t.r('cT')), 'Mentor Max', 'AC6 the teacher''s comment: the post''s author');
select t.eq(pg_temp.who('comment', t.r('cS'), t.id('M')), 'Mentor Max', 'AC6 the author is read from the comment, whatever actor is sent');
select t.eq(pg_temp.who('comment', t.r('cM')), '', 'AC8 a comment on one''s own post: nobody');
select t.eq(pg_temp.who('comment', t.r('cGone')), '', 'AC8 a comment whose author deleted their account: nobody');
select t.eq(pg_temp.who('comment', t.r('nothing')), '', 'AC8 a comment deleted before sending: nobody');
select t.eq(pg_temp.who('comment', t.r('pM')), '', 'AC8 a post''s id is not a comment');
select t.eq(pg_temp.who('blog', t.r('cS')), '', 'AC8 another type: nobody');
select t.eq((select material_id::text || ' ' || post_title from comment_notification_recipients('comment', t.r('cS'))),
  t.r('pM')::text || ' Exam tips', 'AC9 the row carries the post''s id and title');
select t.eq(pg_temp.who('comment', t.r('cX')), '', 'workspaces: W2''s teacher commented on their own post: nobody');

-- AC 7, 8: who gets the comment-like push.
select t.eq(pg_temp.who('comment_like', t.r('cS'), t.id('M')), 'Student Sam', 'AC7 a like by a mentor: the comment''s author');
select t.eq(pg_temp.who('comment_like', t.r('cN'), t.id('S2')), 'Mentor Nina', 'AC7 a like by a student on a mentor''s comment');
select t.eq(pg_temp.who('comment_like', t.r('cT'), t.id('S2')), 'Teacher Tess', 'AC7 a like on the teacher''s comment');
select t.eq(pg_temp.who('comment_like', t.r('cS'), t.id('S1')), '', 'AC8 one''s own action: nobody');
select t.eq(pg_temp.who('comment_like', t.r('cS')), '', 'AC8 no liker given: nobody');
select t.eq(pg_temp.who('comment_like', t.r('cGone'), t.id('S2')), '', 'AC8 a like on a deleted account''s comment: nobody');
select t.eq(pg_temp.who('comment_like', t.r('nothing'), t.id('S2')), '', 'AC8 the comment was deleted before sending: nobody');
select t.eq(pg_temp.who('comment_like', t.r('cS'), t.r('XS')), '', 'workspaces: a liker of another workspace: nobody');
select t.eq(pg_temp.who('comment_like', t.r('cX'), t.id('S2')), '', 'workspaces: nor a like from here on W2''s comment');
select t.eq(pg_temp.who('comment_like', t.r('cX'), t.r('XS')), 'Xena Teacher', 'workspaces: inside W2 it works the same');
select t.eq((select material_id::text || ' ' || post_title from comment_notification_recipients('comment_like', t.r('cS'), t.id('M'))),
  t.r('pM')::text || ' Exam tips', 'AC9 the like row carries the post''s id and title');

-- AC 8: blocks (ARU-162). The recipient blocked the actor: no push. The other way round changes nothing.
insert into user_blocks (blocker_id, blocked_id) values (t.id('M'), t.id('S1')), (t.id('S1'), t.id('T'));
select t.eq(pg_temp.who('comment', t.r('cS')), '', 'AC8 the post''s author blocked the commenter: nobody');
select t.eq(pg_temp.who('comment', t.r('cT')), 'Mentor Max', 'AC8 ...other commenters still reach them');
select t.eq(pg_temp.who('comment_like', t.r('cS'), t.id('T')), '', 'AC8 the comment''s author blocked the liker: nobody');
select t.eq(pg_temp.who('comment_like', t.r('cS'), t.id('M')), 'Student Sam', 'AC8 being blocked by the liker doesn''t stop the push');
delete from user_blocks;

-- AC 8: the recipient's account is waiting, declined or deleted.
update profiles set access_status = 'pending' where id = t.id('M');
select t.eq(pg_temp.who('comment', t.r('cS')), '', 'AC8 a post author who is waiting: nobody');
update profiles set access_status = 'rejected' where id = t.id('M');
select t.eq(pg_temp.who('comment', t.r('cS')), '', 'AC8 a post author who was declined: nobody');
update profiles set access_status = 'approved' where id = t.id('M');
update profiles set access_status = 'rejected' where id = t.id('S1');
select t.eq(pg_temp.who('comment_like', t.r('cS'), t.id('M')), '', 'AC8 a comment author who was declined: nobody');
update profiles set access_status = 'approved' where id = t.id('S1');

-- A queue failure never makes the like or the comment fail.
create function pg_temp.break_queue() returns void language sql security definer as $$
  alter function net.http_post(text, jsonb, jsonb, jsonb, integer) rename to http_post_off $$;
create function pg_temp.fix_queue() returns void language sql security definer as $$
  alter function net.http_post_off(text, jsonb, jsonb, jsonb, integer) rename to http_post $$;
select pg_temp.break_queue();
select t.login('S3');
select t.eq(pg_temp.likes(t.r('cN')), 'no error', 'queue: a failing queue doesn''t stop a like');
select t.eq(pg_temp.err(format('select add_material_comment(%L, %L)', t.r('pM'), 'Queue is down')), 'no error',
  'queue: a failing queue doesn''t stop a comment');
reset role;
select t.eq(pg_temp.calls(), 8::bigint, 'queue: nothing was queued meanwhile');
select t.eq((select count(*) from material_comment_like_pushes where comment_id = t.r('cN') and liker_id = t.id('S3')), 0::bigint,
  'queue: a push that couldn''t be queued isn''t recorded as sent');
select pg_temp.fix_queue();

-- AC 10: deletes.
select t.eq(pg_temp.total(t.r('cS')), 4::bigint, 'AC10 before: four likes on the comment');
delete from auth.users where id = t.id('S3');
select t.eq(pg_temp.total(t.r('cS')), 3::bigint, 'AC10 a liker who deletes their account takes their likes');
select t.eq((select count(*) from material_comment_like_pushes where liker_id = t.id('S3')), 0::bigint, 'AC10 ...and their sent-push records');
select t.login('S1');
select t.lives(format('select delete_material_comment(%L)', t.r('cS')), 'AC10 the author deletes the comment');
reset role;
select t.eq(pg_temp.total(t.r('cS')), 0::bigint, 'AC10 its likes are gone');
select t.eq(pg_temp.claims(t.r('cS')), 0::bigint, 'AC10 and its sent-push records');
select t.login('M');
select t.lives(format('select delete_material_comment(%L)', t.r('cN')), 'AC10 the post''s author deletes a liked comment');
reset role;
select t.eq(pg_temp.total(t.r('cN')), 0::bigint, 'AC10 its likes are gone too');
select t.login('T');
select t.lives(format('select delete_content(%L, %L)', 'blog_comment', t.r('cGone')), 'AC10 the teacher deletes a liked comment (Reports)');
reset role;
select t.eq(pg_temp.total(t.r('cGone')), 0::bigint, 'AC10 its likes are gone too');
select t.login('S2');
select t.eq(pg_temp.likes(t.r('cT')), 'no error', 'AC10 a like on a comment that stays');
reset role;
delete from materials where id = t.r('pM');
select t.eq((select count(*) from material_comments where material_id = t.r('pM')), 0::bigint, 'AC10 deleting the post removes its comments');
select t.eq((select count(*) from material_comment_likes where workspace_id <> t.r('W2')), 0::bigint, 'AC10 ...and their likes');
select t.eq((select count(*) from material_comment_like_pushes where workspace_id <> t.r('W2')), 0::bigint, 'AC10 ...and their sent-push records');
select t.eq((select count(*) from material_comment_likes), 1::bigint, 'workspaces: W2''s like is untouched');

-- Deleting a workspace removes its comment likes and sent-push records.
select t.eq((select count(*) from material_comment_like_pushes where workspace_id = t.r('W2')), 1::bigint, 'workspace delete: before, W2 has a record');
select delete_workspace(t.r('XT'));
select t.eq((select count(*) from material_comment_likes), 0::bigint, 'workspace delete: its comment likes are gone');
select t.eq((select count(*) from material_comment_like_pushes), 0::bigint, 'workspace delete: its sent-push records are gone');
