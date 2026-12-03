-- ARU-226: comments on Blog posts (part 1). Every approved user of a workspace reads the comments on its Blog posts
-- and adds their own; only the author edits a comment; the author, the post's author (while a teacher or mentor, as
-- the post's own delete rule in 0013) and the workspace's teacher delete it.
--   1. material_comments (post, author, text, created and edited times, workspace): RLS, the restrictive
--      "workspace: only my workspace" policy and zz_workspace_guard (0059), the offensive word filter (0065).
--      author_id is nullable with on delete set null (a deleted account's comments stay, ARU-75); a deleted post
--      takes its comments with it (cascade). Deleting a workspace removes them too (0078's loop over every table with
--      a workspace_id, and the cascade from materials).
--   2. add_material_comment(), update_material_comment() and delete_material_comment(): the only way to write the
--      table (direct inserts, updates and deletes are revoked, as 0055 does for meeting notes), so each refusal has
--      its own message and sham: code.
--   3. Reports (0064): the new kind 'blog_comment' in content_reports.content_kind, report_content(),
--      report_content_exists() and delete_content() (the teacher deletes a reported comment). Otherwise those three
--      functions are unchanged (grants are kept by create or replace).
-- Not in the realtime publication: by decision this part has no live updates of comments (the app reloads them when
-- the post opens or is pulled to refresh). Blocks (0066) are applied by the app, as for Blog posts.
-- Changes no existing row and deletes nothing. Numbered 0089: 0088 is ARU-223's (0088_homework_checkers.sql, PR #196,
-- merged first); this file doesn't depend on it. Needs trim_spaces() (0031), is_approved() / my_role() (0021),
-- my_workspace() / default_workspace() / workspace_guard() (0059), content_reports (0064), refuse_blocked_words() (0065).

-- 1. Comments.
create table material_comments (
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references materials (id) on delete cascade,
  -- AC 12: a deleted account's comments stay, with no author ("Deleted account").
  author_id uuid default auth.uid() references profiles (id) on delete set null,
  -- Stored trimmed (as JavaScript's trim() does, ARU-68), 1-10,000 characters, counted like meeting notes (0055).
  body text not null check (char_length(body) between 1 and 10000 and body = trim_spaces(body)),
  created_at timestamptz not null default now(),
  -- Set by the database on every change of the text; "Edited <date>" shows when it's later than created_at.
  updated_at timestamptz not null default now(),
  workspace_id uuid not null default default_workspace() references workspaces (id)
);
-- A post's comments, oldest first.
create index material_comments_material_idx on material_comments (material_id, created_at, id);
create index material_comments_workspace_idx on material_comments (workspace_id);
create index material_comments_author_idx on material_comments (author_id);

-- The post, the author and the creation time never change (the author only becomes null when their account is
-- deleted).
create function material_comments_before_write() returns trigger
  language plpgsql set search_path = public
  as $$
  begin
    if tg_op = 'UPDATE' then
      new.material_id := old.material_id;
      -- Only "on delete set null" (a deleted account, AC 12) clears the author.
      if new.author_id is not null then
        new.author_id := old.author_id;
      end if;
      new.created_at := old.created_at;
    end if;
    return new;
  end $$;
revoke execute on function material_comments_before_write() from public, anon, authenticated;
create trigger material_comments_before_write before insert or update on material_comments
  for each row execute function material_comments_before_write();

alter table material_comments enable row level security;

-- Approved accounts read every comment of their workspace (waiting and declined accounts read nothing, ARU-43).
create policy "comments readable" on material_comments for select to authenticated using (is_approved());
-- The safety net behind the functions below (direct writes are revoked from app users).
create policy "users comment as themselves" on material_comments for insert to authenticated
  with check (author_id = auth.uid() and is_approved());
create policy "authors edit own comments" on material_comments for update to authenticated
  using (author_id = auth.uid() and is_approved())
  with check (author_id = auth.uid() and is_approved());
create policy "authors, the post's author or the teacher delete comments" on material_comments for delete to authenticated
  using (
    is_approved()
    and (
      (author_id is not null and author_id = auth.uid())
      or my_role() = 'teacher'
      or (
        my_role() in ('teacher', 'mentor')
        and exists (select 1 from materials m where m.id = material_id and m.teacher_id = auth.uid())
      )
    )
  );
-- ARU-145: only my workspace's comments; a comment's workspace is its post's, and its author is of that workspace.
create policy "workspace: only my workspace" on material_comments as restrictive for select to authenticated
  using (workspace_id = (select my_workspace()));
create trigger zz_workspace_guard before insert or update or delete on material_comments
  for each row execute function workspace_guard('material_id', 'author_id');

revoke all on material_comments from anon, authenticated;
grant select on material_comments to authenticated;

-- AC 9: the offensive word filter (0065) on new and edited comments.
create trigger zy_text_filter_insert before insert on material_comments
  for each row execute function refuse_blocked_words();
create trigger zy_text_filter_update before update on material_comments
  for each row when (new.body is distinct from old.body) execute function refuse_blocked_words();

-- 2. The functions that write comments.
-- AC 3: the checks shared by adding and editing; returns the text, trimmed.
create function material_comment_clean(new_body text) returns text
  language plpgsql immutable set search_path = public
  as $$
  declare
    cleaned text := trim_spaces(coalesce(new_body, ''));
  begin
    if cleaned = '' then
      raise exception 'A comment can''t be empty.' using errcode = '23514', hint = 'sham:comment_empty';
    end if;
    if char_length(cleaned) > 10000 then
      raise exception 'A comment can be at most 10,000 characters.' using errcode = '22001', hint = 'sham:comment_too_long';
    end if;
    return cleaned;
  end $$;
revoke execute on function material_comment_clean(text) from public, anon, authenticated;

-- AC 2: an approved user comments on a Blog post of their workspace, as themselves. Returns the new comment's id.
create function add_material_comment(material uuid, new_body text) returns uuid
  language plpgsql security definer set search_path = public
  as $$
  declare
    me uuid := auth.uid();
    ws uuid;
    cleaned text;
    new_id uuid;
  begin
    if me is null then
      raise exception 'Please sign in again.' using errcode = '42501', hint = 'sham:sign_in_again';
    end if;
    if not is_approved() then
      raise exception 'Your account is not approved.' using errcode = '42501', hint = 'sham:not_approved';
    end if;
    -- The post as the caller sees it: one of another workspace doesn't exist for them. Locked so it can't be deleted
    -- between this check and the insert.
    select m.workspace_id into ws from materials m where m.id = material and m.workspace_id = my_workspace() for share;
    if not found then
      raise exception 'This post no longer exists.' using errcode = 'P0002', hint = 'sham:comment_post_not_found';
    end if;
    cleaned := material_comment_clean(new_body);
    insert into material_comments (material_id, author_id, body, workspace_id)
      values (material, me, cleaned, ws)
      returning id into new_id;
    return new_id;
  end $$;
revoke execute on function add_material_comment(uuid, text) from public, anon;
grant execute on function add_material_comment(uuid, text) to authenticated;

-- AC 4: only the author changes a comment, and only its text. The same text is a no-op (no "Edited"), so a retry is
-- safe.
create function update_material_comment(comment uuid, new_body text) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    me uuid := auth.uid();
    c material_comments%rowtype;
    cleaned text;
  begin
    if me is null then
      raise exception 'Please sign in again.' using errcode = '42501', hint = 'sham:sign_in_again';
    end if;
    if not is_approved() then
      raise exception 'Your account is not approved.' using errcode = '42501', hint = 'sham:not_approved';
    end if;
    select * into c from material_comments where id = comment and workspace_id = my_workspace() for update;
    if not found then
      raise exception 'This comment no longer exists.' using errcode = 'P0002', hint = 'sham:comment_not_found';
    end if;
    -- AC 12: a deleted account's comment has no author, so nobody edits it.
    if c.author_id is distinct from me then
      raise exception 'Only the author can edit this comment.' using errcode = '42501', hint = 'sham:comment_author_only';
    end if;
    cleaned := material_comment_clean(new_body);
    if cleaned = c.body then
      return;
    end if;
    update material_comments set body = cleaned, updated_at = now() where id = comment;
  end $$;
revoke execute on function update_material_comment(uuid, text) from public, anon;
grant execute on function update_material_comment(uuid, text) to authenticated;

-- AC 5-7: deletes a comment: its author; the post's author while they are a teacher or mentor (the post's own delete
-- rule, 0013); the workspace's teacher. "Not found" means it's already gone (a safe retry).
create function delete_material_comment(comment uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    me uuid := auth.uid();
    role_now user_role := my_role();
    c material_comments%rowtype;
  begin
    if me is null then
      raise exception 'Please sign in again.' using errcode = '42501', hint = 'sham:sign_in_again';
    end if;
    if not is_approved() then
      raise exception 'Your account is not approved.' using errcode = '42501', hint = 'sham:not_approved';
    end if;
    select * into c from material_comments where id = comment and workspace_id = my_workspace() for update;
    if not found then
      raise exception 'This comment no longer exists.' using errcode = 'P0002', hint = 'sham:comment_not_found';
    end if;
    if not (
      -- A deleted account's comment has no author; that term must be false, not null.
      (c.author_id is not null and c.author_id = me)
      or coalesce(role_now = 'teacher', false)
      or (
        coalesce(role_now in ('teacher', 'mentor'), false)
        and exists (select 1 from materials m where m.id = c.material_id and m.teacher_id = me)
      )
    ) then
      raise exception 'Only the comment''s author, the post''s author or the teacher can delete this comment.'
        using errcode = '42501', hint = 'sham:comment_delete_role';
    end if;
    delete from material_comments where id = comment;
  end $$;
revoke execute on function delete_material_comment(uuid) from public, anon;
grant execute on function delete_material_comment(uuid) to authenticated;

-- 3. AC 10: reports. A new kind, 'blog_comment'.
alter table content_reports drop constraint content_reports_content_kind_check;
alter table content_reports add constraint content_reports_content_kind_check
  check (content_kind in ('course_message', 'general_message', 'meeting_note', 'blog_post', 'pdf', 'review', 'blog_comment'));

-- As 0064, plus Blog comments.
create or replace function report_content_exists(kind text, content uuid) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select case kind
      when 'course_message' then exists (select 1 from course_messages where id = content)
      when 'general_message' then exists (select 1 from general_messages where id = content)
      when 'meeting_note' then exists (select 1 from meeting_listener_notes where id = content)
      when 'blog_post' then exists (select 1 from materials where id = content)
      when 'pdf' then exists (select 1 from material_files where id = content)
      when 'review' then exists (select 1 from course_feedback where id = content)
      when 'blog_comment' then exists (select 1 from material_comments where id = content)
      else false
    end
  $$;

-- As 0064, plus Blog comments: visible to approved users of the comment's workspace; the report keeps the post's
-- title and the comment's text.
create or replace function report_content(kind text, content uuid, report_reason text, report_comment text default null)
  returns uuid
  language plpgsql security definer set search_path = public
  as $$
  declare
    me uuid := auth.uid();
    note_text text := nullif(btrim(coalesce(report_comment, '')), '');
    author uuid;
    visible boolean;
    title text;
    body text := '';
    rating smallint;
    course uuid;
    course_name text;
    meeting timestamptz;
    ws uuid;
    new_id uuid;
  begin
    if me is null then
      raise exception 'Please sign in again.' using errcode = '42501', hint = 'sham:sign_in_again';
    end if;
    if not is_approved() then
      raise exception 'Your account is not approved.' using errcode = '42501', hint = 'sham:not_approved';
    end if;
    if report_reason is null or report_reason not in ('offensive', 'spam', 'harassment', 'other') then
      raise exception 'Choose a reason.' using errcode = '22023', hint = 'sham:report_reason';
    end if;
    if char_length(coalesce(note_text, '')) > 500 then
      raise exception 'The comment can be at most 500 characters.' using errcode = '22001', hint = 'sham:report_comment_too_long';
    end if;
    if kind is null
      or kind not in ('course_message', 'general_message', 'meeting_note', 'blog_post', 'pdf', 'review', 'blog_comment') then
      raise exception 'This content no longer exists.' using errcode = 'P0002', hint = 'sham:report_content_missing';
    end if;

    -- The content, and whether the reporter can see it under its table's own read rules (hidden courses and
    -- workspaces included).
    if kind = 'course_message' then
      select m.author_id, m.body, m.course_id, m.workspace_id,
             in_course_chat(m.course_id) and not course_hidden_from_me(m.course_id)
        into author, body, course, ws, visible
        from course_messages m where m.id = content;
    elsif kind = 'general_message' then
      select m.author_id, m.body, m.workspace_id, is_approved() and m.workspace_id = my_workspace()
        into author, body, ws, visible
        from general_messages m where m.id = content;
    elsif kind = 'meeting_note' then
      select n.author_id, n.body, n.course_id, n.workspace_id, cm.starts_at,
             ((n.author_id is not null and n.author_id = me) or (n.is_public and notes_writer(n.course_id)))
               and not course_hidden_from_me(n.course_id)
        into author, body, course, ws, meeting, visible
        from meeting_listener_notes n left join course_meetings cm on cm.id = n.meeting_id
        where n.id = content;
    elsif kind = 'blog_post' then
      select m.teacher_id, m.title, m.body, m.workspace_id, is_approved() and m.workspace_id = my_workspace()
        into author, title, body, ws, visible
        from materials m where m.id = content;
    elsif kind = 'pdf' then
      select f.author_id, f.name, f.description, f.course_id, f.workspace_id,
             can_see_material_file(f.storage_path) and f.workspace_id = my_workspace()
        into author, title, body, course, ws, visible
        from material_files f where f.id = content;
    elsif kind = 'blog_comment' then
      select c.author_id, m.title, c.body, c.workspace_id, is_approved() and c.workspace_id = my_workspace()
        into author, title, body, ws, visible
        from material_comments c join materials m on m.id = c.material_id
        where c.id = content;
    else
      select f.user_id, f.body, f.rating, f.course_id, f.workspace_id,
             is_approved() and not course_hidden_from_me(f.course_id)
        into author, body, rating, course, ws, visible
        from course_feedback f where f.id = content;
    end if;

    if not found then
      raise exception 'This content no longer exists.' using errcode = 'P0002', hint = 'sham:report_content_missing';
    end if;
    -- Content I can't see, my own, or a deleted account's (AC 1, 4).
    if not coalesce(visible, false) or author is null or author = me or ws is distinct from my_workspace() then
      raise exception 'You can''t report this.' using errcode = '42501', hint = 'sham:report_not_allowed';
    end if;
    if exists (
      select 1 from content_reports r
      where r.reporter_id = me and r.content_kind = kind and r.content_id = content and r.status = 'open'
    ) then
      raise exception 'You''ve already reported this.' using errcode = '23505', hint = 'sham:report_duplicate';
    end if;
    if course is not null then
      select c.title into course_name from courses c where c.id = course;
    end if;

    begin
      insert into content_reports (
        workspace_id, reporter_id, content_kind, content_id, author_id, content_title, content_text, content_rating,
        course_id, course_title, meeting_at, reason, comment
      ) values (
        ws, me, kind, content, author, title, coalesce(body, ''), rating, course, course_name, meeting, report_reason, note_text
      ) returning id into new_id;
    exception when unique_violation then
      -- Two taps at once: the other one saved it.
      raise exception 'You''ve already reported this.' using errcode = '23505', hint = 'sham:report_duplicate';
    end;
    return new_id;
  end $$;

-- As 0064, plus Blog comments: the teacher deletes any comment of the workspace (Reports → Delete content). The
-- comment's and the post's author delete through delete_material_comment().
create or replace function delete_content(kind text, content uuid) returns boolean
  language plpgsql security definer set search_path = public
  as $$
  declare
    me uuid := auth.uid();
    teacher boolean := coalesce(my_role() = 'teacher', false);
    ws uuid;
    course uuid;
    allowed boolean;
  begin
    if me is null then
      raise exception 'Please sign in again.' using errcode = '42501', hint = 'sham:sign_in_again';
    end if;
    if kind = 'course_message' then
      select m.workspace_id, m.course_id into ws, course from course_messages m where m.id = content for update;
      allowed := found and (teacher or owns_course(course)) and not course_hidden_from_me(course);
    elsif kind = 'general_message' then
      select m.workspace_id into ws from general_messages m where m.id = content for update;
      allowed := found and teacher;
    elsif kind = 'blog_post' then
      select m.workspace_id into ws from materials m where m.id = content for update;
      allowed := found and teacher;
    elsif kind = 'review' then
      select f.workspace_id, f.course_id into ws, course from course_feedback f where f.id = content for update;
      allowed := found and teacher;
    elsif kind = 'blog_comment' then
      select c.workspace_id into ws from material_comments c where c.id = content for update;
      allowed := found and teacher;
    else
      raise exception 'You can''t delete this content.' using errcode = '42501', hint = 'sham:content_cant_delete';
    end if;
    if ws is null then
      return false;
    end if;
    if not allowed or ws is distinct from my_workspace() then
      raise exception 'You can''t delete this content.' using errcode = '42501', hint = 'sham:content_cant_delete';
    end if;
    if kind = 'course_message' then
      delete from course_messages where id = content;
    elsif kind = 'general_message' then
      delete from general_messages where id = content;
    elsif kind = 'blog_post' then
      delete from materials where id = content;
    elsif kind = 'blog_comment' then
      delete from material_comments where id = content;
    else
      delete from course_feedback where id = content;
    end if;
    return true;
  end $$;
