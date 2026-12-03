-- ARU-227: Blog comments, part 2. Likes on comments, and the pushes "New comment on your post" and "Your comment got
-- a like" behind one Comments and likes switch.
--   1. material_comment_likes (comment, user, time, workspace; primary key comment + user), as material_likes (0024,
--      0059): approved users of the workspace read every like; a user adds a like only as themselves and never on
--      their own comment (sham:comment_like_own); a user removes only their own like; nobody updates. RLS, the
--      restrictive "workspace: only my workspace" policy and zz_workspace_guard. A deleted comment takes its likes
--      with it, a deleted account takes its own likes (both cascade), and so does a deleted workspace (0078's loop
--      over every table with a workspace_id). workspace_of() (0059) learns 'comment_id' for the guard.
--   2. notification_settings.notify_comments: the Comments and likes switch, on for every existing and new row;
--      set_notification() also accepts 'comments' (everything else as 0086).
--   3. material_comment_like_pushes (comment, liker): one row per comment-like push that was queued, so unliking and
--      liking again never sends a second one. It outlives the unlike and goes with the comment, the liker's account
--      and the workspace. Service role only: the app reads no row and can't write.
--   4. comment_notification_recipients(): who gets the push at the moment the Edge Function asks: the post's author
--      (a new comment) or the comment's author (a like), if Approved, in the same workspace, not the person who
--      commented or liked, and not someone who blocked that person (0066). A deleted comment or author gives no row.
--   5. queue_comment_notification() and two insert triggers: one POST per new comment and per first like to the
--      existing new-material-notifications Edge Function, with the Vault entries it already uses
--      ('new_material_notify_url' / 'new_material_notify_secret', 0048). No new Vault entry or secret: the function
--      only needs a redeploy. A failure to queue never makes the comment or the like fail.
-- Not in the realtime publication: this part has no live updates of comment likes (as the comments, 0089).
-- Changes no existing row and deletes nothing (existing notification_settings rows get the new switch on).
-- Numbered 0091: 0090 is ARU-224's, which merges first; this file doesn't depend on it. Needs is_approved() (0021),
-- workspace_guard() / default_workspace() / my_workspace() (0059), user_blocks (0066), notification_settings (0069),
-- material_comments (0089), pg_net and the Vault entries of 0048.

-- 1. Likes on comments.
-- The guard reads a like's workspace from its comment. As 0059, plus 'comment_id' (grants are kept by create or
-- replace).
create or replace function workspace_of(src text, row_data jsonb) returns uuid
  language plpgsql stable security definer set search_path = public
  as $$
  declare
    v text := case when src like 'profile:%' then row_data ->> substr(src, 9) else row_data ->> src end;
  begin
    if v is null then
      return null;
    end if;
    return case
      when src = 'course_id' then (select workspace_id from courses where id = v::uuid)
      when src = 'meeting_id' then (select workspace_id from course_meetings where id = v::uuid)
      when src = 'material_id' then (select workspace_id from materials where id = v::uuid)
      when src = 'homework_id' then (select workspace_id from homework where id = v::uuid)
      when src = 'comment_id' then (select workspace_id from material_comments where id = v::uuid)
      when src like 'profile:%' then (select workspace_id from profiles where id = v::uuid)
    end;
  end $$;

create table material_comment_likes (
  comment_id uuid not null references material_comments (id) on delete cascade,
  user_id uuid not null default auth.uid() references profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  workspace_id uuid not null default default_workspace() references workspaces (id),
  -- AC 2: at most one like per user and comment.
  primary key (comment_id, user_id)
);
-- "Liked by", newest first.
create index material_comment_likes_recent_idx on material_comment_likes (comment_id, created_at desc);
create index material_comment_likes_workspace_idx on material_comment_likes (workspace_id);
create index material_comment_likes_user_idx on material_comment_likes (user_id);

-- AC 3: nobody likes their own comment, whoever writes the row. A comment by a deleted account (no author) can be
-- liked. Runs before zz_workspace_guard (triggers fire in name order).
create function material_comment_likes_not_own() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  begin
    if exists (select 1 from material_comments c where c.id = new.comment_id and c.author_id = new.user_id) then
      raise exception 'You can''t like your own comment.' using errcode = '42501', hint = 'sham:comment_like_own';
    end if;
    return new;
  end $$;
revoke execute on function material_comment_likes_not_own() from public, anon, authenticated;
create trigger material_comment_likes_not_own before insert on material_comment_likes
  for each row execute function material_comment_likes_not_own();

alter table material_comment_likes enable row level security;

-- Approved accounts read every like of their workspace (waiting and declined accounts read nothing, ARU-43).
create policy "comment likes readable" on material_comment_likes for select to authenticated using (is_approved());
-- Only one's own like, only while approved, on a comment the user can read and didn't write.
create policy "users like comments as themselves" on material_comment_likes for insert to authenticated
  with check (
    user_id = auth.uid()
    and is_approved()
    and exists (
      select 1 from material_comments c where c.id = comment_id and c.author_id is distinct from auth.uid()
    )
  );
create policy "users remove own comment likes" on material_comment_likes for delete to authenticated
  using (user_id = auth.uid() and is_approved());
-- ARU-145: only my workspace's likes; a like's workspace is its comment's, and the liker is of that workspace.
create policy "workspace: only my workspace" on material_comment_likes as restrictive for select to authenticated
  using (workspace_id = (select my_workspace()));
create trigger zz_workspace_guard before insert or update or delete on material_comment_likes
  for each row execute function workspace_guard('comment_id', 'user_id');

-- No updates; on insert only the comment and the user can be given (the time is the server's, the workspace the
-- comment's).
revoke all on material_comment_likes from public, anon, authenticated;
grant select, delete on material_comment_likes to authenticated;
grant insert (comment_id, user_id) on material_comment_likes to authenticated;

-- 2. AC 5: the switch. No row, or a row from before this migration, reads as on.
alter table notification_settings add column notify_comments boolean not null default true;

-- set_notification() with the new kind (same as 0086 otherwise).
create or replace function set_notification(kind text, enabled boolean) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    me uuid := auth.uid();
  begin
    if me is null then
      raise exception 'Please sign in again.' using errcode = '42501', hint = 'sham:sign_in_again';
    end if;
    if not exists (select 1 from profiles where id = me and access_status = 'approved') then
      raise exception 'Only accepted accounts can get notifications.' using errcode = '42501',
        hint = 'sham:notifications_not_accepted';
    end if;
    if enabled is null then
      raise exception 'Choose on or off.' using errcode = '22023', hint = 'sham:choose_on_off';
    end if;
    if kind is null or kind not in ('meeting_started', 'new_homework', 'homework_due', 'daily_homework',
        'homework_reviewed', 'photo_deletion', 'homework_submitted', 'chat_message', 'general_chat', 'new_material',
        'comments', 'meeting_notes', 'new_account') then
      raise exception 'Unknown notification type.' using errcode = '22023', hint = 'sham:notification_kind_unknown';
    end if;
    insert into notification_settings (user_id) values (me) on conflict (user_id) do nothing;
    execute format('update notification_settings set %I = $1, updated_at = now() where user_id = $2', 'notify_' || kind)
      using enabled, me;
  end $$;
revoke execute on function set_notification(text, boolean) from public, anon;
grant execute on function set_notification(text, boolean) to authenticated;

-- 3. AC 7: the comment-like pushes already queued, one row per comment and liker. Kept when the like is removed, so
-- liking again finds the row and sends nothing.
create table material_comment_like_pushes (
  comment_id uuid not null references material_comments (id) on delete cascade,
  liker_id uuid not null references profiles (id) on delete cascade,
  queued_at timestamptz not null default now(),
  workspace_id uuid not null default default_workspace() references workspaces (id),
  primary key (comment_id, liker_id)
);
create index material_comment_like_pushes_workspace_idx on material_comment_like_pushes (workspace_id);
create index material_comment_like_pushes_liker_idx on material_comment_like_pushes (liker_id);

alter table material_comment_like_pushes enable row level security;
-- No permissive policy: app users read no row (and they have no write privilege). The restrictive one keeps the
-- table like every workspace table.
create policy "workspace: only my workspace" on material_comment_like_pushes as restrictive for select to authenticated
  using (workspace_id = (select my_workspace()));
create trigger zz_workspace_guard before insert or update or delete on material_comment_like_pushes
  for each row execute function workspace_guard('comment_id', 'liker_id');
revoke all on material_comment_like_pushes from public, anon, authenticated;
grant select on material_comment_like_pushes to authenticated; -- no permissive policy: always no rows (as 0086's table)
grant select, insert, update, delete on material_comment_like_pushes to service_role;

-- 4. AC 6-8: who gets the push right now. type 'comment': item is the new comment, the recipient is its post's
-- author. type 'comment_like': item is the liked comment, actor the liker, the recipient is the comment's author.
-- The switch and the phone are checked by the sender (_shared/push.ts), as for every other kind.
create function comment_notification_recipients(type text, item uuid, actor uuid default null)
  returns table (user_id uuid, material_id uuid, post_title text)
  language sql stable security definer set search_path = public
  as $$
    with e as (
      select m.teacher_id as recipient_id, c.author_id as actor_id, m.id as post_id, m.title, c.workspace_id
        from material_comments c
        join materials m on m.id = c.material_id
        where comment_notification_recipients.type = 'comment' and c.id = comment_notification_recipients.item
      union all
      select c.author_id, comment_notification_recipients.actor, m.id, m.title, c.workspace_id
        from material_comments c
        join materials m on m.id = c.material_id
        where comment_notification_recipients.type = 'comment_like' and c.id = comment_notification_recipients.item
    )
    select p.id, e.post_id, e.title
    from e
    -- The person who commented or liked still has an account in this workspace.
    join profiles a on a.id = e.actor_id and a.workspace_id = e.workspace_id
    join profiles p on p.id = e.recipient_id and p.id <> e.actor_id and p.access_status = 'approved'
      and p.workspace_id = e.workspace_id
    where not exists (select 1 from user_blocks b where b.blocker_id = p.id and b.blocked_id = e.actor_id)
  $$;
revoke execute on function comment_notification_recipients(text, uuid, uuid) from public, anon, authenticated;
grant execute on function comment_notification_recipients(text, uuid, uuid) to service_role;

-- 5. Queue one POST {"type": <type>, "id": "<comment id>", "actor": "<who commented or liked>"} to the
-- new-material-notifications function, as queue_new_material_notification() (0048): same Vault entries, same header,
-- a 5 s timeout, and with either entry missing nothing is queued. Returns whether a call was queued. Everything is
-- inside its own exception block, so no failure here can make the insert fail. pg_net sends once and never retries.
create function queue_comment_notification(type text, item uuid, actor uuid) returns boolean
  language plpgsql security definer set search_path = public
  as $$
  declare
    v_url text;
    v_secret text;
  begin
    begin
      select decrypted_secret into v_url from vault.decrypted_secrets where name = 'new_material_notify_url' limit 1;
      select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'new_material_notify_secret' limit 1;
      if coalesce(v_url, '') <> '' and coalesce(v_secret, '') <> '' then
        perform net.http_post(
          url := v_url,
          body := jsonb_build_object(
            'type', queue_comment_notification.type,
            'id', queue_comment_notification.item,
            'actor', queue_comment_notification.actor
          ),
          params := '{}'::jsonb,
          headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
          timeout_milliseconds := 5000
        );
        return true;
      end if;
    exception when others then
      raise warning 'comment notification for % % not queued: % %',
        queue_comment_notification.type, queue_comment_notification.item, sqlstate, sqlerrm;
    end;
    return false;
  end $$;
revoke execute on function queue_comment_notification(text, uuid, uuid) from public, anon, authenticated;

-- AC 6: a new comment. Inserts only: editing a comment never fires it. A comment by the post's own author is
-- queued too and gets no recipient (decided when the function asks, as for every other kind).
create function notify_new_material_comment() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  begin
    begin
      perform queue_comment_notification('comment', new.id, new.author_id);
    exception when others then
      raise warning 'comment notification for comment % not queued: % %', new.id, sqlstate, sqlerrm;
    end;
    return null;
  end $$;
revoke execute on function notify_new_material_comment() from public, anon, authenticated;
create trigger material_comments_notify_new after insert on material_comments
  for each row execute function notify_new_material_comment();

-- AC 7: a like. The (comment, liker) row is claimed first and the push is queued only when the row is new, so
-- unlike + like, or two likes at the same moment, never send twice. If nothing could be queued (no Vault entries
-- yet, or an error) the claim is removed again, so a later like can still send.
create function notify_material_comment_like() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  declare
    claimed integer;
  begin
    begin
      insert into material_comment_like_pushes (comment_id, liker_id, workspace_id)
        values (new.comment_id, new.user_id, new.workspace_id)
        on conflict (comment_id, liker_id) do nothing;
      get diagnostics claimed = row_count;
      if claimed > 0 and not queue_comment_notification('comment_like', new.comment_id, new.user_id) then
        delete from material_comment_like_pushes where comment_id = new.comment_id and liker_id = new.user_id;
      end if;
    exception when others then
      raise warning 'comment notification for like % % not queued: % %', new.comment_id, new.user_id, sqlstate, sqlerrm;
    end;
    return null;
  end $$;
revoke execute on function notify_material_comment_like() from public, anon, authenticated;
create trigger material_comment_likes_notify_new after insert on material_comment_likes
  for each row execute function notify_material_comment_like();
