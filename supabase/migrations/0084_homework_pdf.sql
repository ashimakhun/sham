-- ARU-192: a homework has photos (ARU-191, 0081) or one PDF up to 25 MB. Numbered 0084: 0082 is ARU-197's
-- (0082_complete_course.sql, merges first) and 0083 is ARU-193's (PR #184, merges before this one). Nothing here depends on 0082.
--
--   1. A new private bucket "homework-files": application/pdf only, up to 25 MB, whatever the app sends (AC 11). The
--      "homework" bucket stays JPEG up to 10 MB. Files are `<sender id>/<homework id>/file.pdf`.
--   2. homework_pdfs (homework_id unique, path unique, name ≤ 200, size, workspace_id): a separate table, so no photo
--      reader of homework_files (the homework_photo_paths view, the 10-photo cap, ZIP numbering, photos_removed_count)
--      and no older app build ever sees a PDF as a photo. Readable exactly when its homework row is, only in my
--      workspace. App users add a row only inside submit_homework() and never update or delete one.
--      A security definer trigger takes `size` from the stored object and refuses a row whose object is missing
--      (sham:homework_pdf_missing) or that isn't in the sender's folder for the homework (sham:homework_pdf_not_yours).
--   3. "Photos or one PDF" (sham:homework_photos_or_pdf): triggers on both homework_files and homework_pdfs refuse the
--      second kind, for every way of saving (submit_homework, an older build's photo_path, an admin fix). A second PDF
--      is refused by the unique homework_id.
--   4. submit_homework() gets optional pdf_path / pdf_name (dropped and recreated: one function; six-argument calls of
--      older builds still work). photo_path stays null for a PDF homework.
--   5. homework.pdf_removed_at: set only by the deletion job, kept from app users like photos_removed_count (0081).
--   6. Every place that hard-codes the "homework" bucket gets a "homework-files" twin with the same rules: the insert,
--      read, listener, teacher and leftover storage policies (0001/0004/0005/0021/0041/0049/0081), the hidden-course
--      (0019) and workspace (0059) restrictive policies, course / discipline / listener clean-up lists (0041, 0042,
--      0081), account_storage_objects() (0047) and workspace_storage_objects() (0078), the daily job (0054/0081) and
--      the ZIP (homework_photos_for_zip(), now with kind and size).
-- No new Edge Function and no cron job. Apply this together with redeploying homework-photos-zip and photo-deletion:
-- homework_photos_for_zip() changes its return type, so a ZIP request between the two steps fails (analysis note 2).
-- No publication change: homework_pdfs rows are written with their homework row, and pdf_removed_at is an update on
-- homework, which the app already follows in realtime (0002, analysis note 4).

-- 1. The bucket. -------------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('homework-files', 'homework-files', false, 26214400, array['application/pdf']);

-- 2. The table. --------------------------------------------------------------------------------------------------------
create table homework_pdfs (
  id uuid primary key default gen_random_uuid(),
  homework_id uuid not null unique references homework (id) on delete cascade,
  path text not null unique,
  name text not null check (char_length(name) between 1 and 200),
  size bigint not null default 0 check (size >= 0),
  created_at timestamptz not null default now(),
  workspace_id uuid not null default default_workspace() references workspaces (id)
);
create index homework_pdfs_workspace_idx on homework_pdfs (workspace_id);

alter table homework_pdfs enable row level security;
revoke all on homework_pdfs from anon, authenticated;
grant select on homework_pdfs to authenticated;
grant insert (homework_id, path, name) on homework_pdfs to authenticated;

-- AC 10: readable exactly when the homework row is (the homework policies, hidden courses included).
create policy "homework pdfs readable with their homework" on homework_pdfs for select to authenticated
  using (exists (select 1 from homework h where h.id = homework_id));

-- Only inside submit_homework() (as homework_files in 0081), for the homework sent in this same transaction, by its
-- sender, at the fixed name in the sender's folder for it.
create policy "senders add their pdf while sending their homework" on homework_pdfs for insert to authenticated
  with check (
    coalesce(current_setting('sham.submitting_homework', true), '') = homework_id::text
    and path = auth.uid()::text || '/' || homework_id::text || '/file.pdf'
    and exists (
      select 1 from homework h
      where h.id = homework_id and h.student_id = auth.uid() and h.status = 'submitted' and h.created_at = now()
    )
  );

create policy "workspace: only my workspace" on homework_pdfs as restrictive for select to authenticated
  using (workspace_id = (select my_workspace()));
create trigger zz_workspace_guard before insert or update or delete on homework_pdfs
  for each row execute function workspace_guard('homework_id');

-- AC 11: the sender's folder, photos or a PDF, the stored object and its size. Security definer: reads Storage and
-- rows the caller may not see. Runs for everyone (admin fixes included).
create function homework_pdfs_check() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  declare
    sender uuid;
    stored bigint;
    found boolean;
  begin
    -- One change at a time per homework (photos and the PDF), so a photo and a PDF added in parallel can't both pass.
    select h.student_id into sender from homework h where h.id = new.homework_id for update;
    if sender is null or new.path not like sender::text || '/' || new.homework_id::text || '/%' then
      raise exception 'A homework file must be in your own folder.' using errcode = '42501',
        hint = 'sham:homework_pdf_not_yours';
    end if;
    if exists (select 1 from homework_files f where f.homework_id = new.homework_id)
       or exists (select 1 from homework h where h.id = new.homework_id and h.photo_path is not null) then
      raise exception 'A homework can have photos or one PDF, not both.' using errcode = '23514',
        hint = 'sham:homework_photos_or_pdf';
    end if;
    select true, nullif(to_jsonb(o) -> 'metadata' ->> 'size', '')::bigint into found, stored
    from storage.objects o
    where o.bucket_id = 'homework-files' and o.name = new.path;
    if not coalesce(found, false) then
      raise exception 'The PDF wasn''t uploaded. Try again.' using errcode = '23514', hint = 'sham:homework_pdf_missing';
    end if;
    -- AC 9: the stored file's size, never what the app sent.
    new.size := coalesce(stored, 0);
    return new;
  end $$;
revoke execute on function homework_pdfs_check() from public, anon, authenticated;
create trigger homework_pdfs_check before insert or update on homework_pdfs
  for each row execute function homework_pdfs_check();

-- 3. The other direction: no photo on a PDF homework (submit_homework, photo_path from an older build or a fix).
create function homework_files_no_pdf() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  begin
    perform 1 from homework where id = new.homework_id for update;
    if exists (select 1 from homework_pdfs p where p.homework_id = new.homework_id) then
      raise exception 'A homework can have photos or one PDF, not both.' using errcode = '23514',
        hint = 'sham:homework_photos_or_pdf';
    end if;
    return new;
  end $$;
revoke execute on function homework_files_no_pdf() from public, anon, authenticated;
create trigger homework_files_no_pdf before insert or update of homework_id on homework_files
  for each row execute function homework_files_no_pdf();

-- 5. When the job removed the PDF; null = never. Kept from app users (insert and update), as photos_removed_count.
alter table homework add column pdf_removed_at timestamptz;

create function homework_keep_pdf_removed_at() returns trigger
  language plpgsql set search_path = public
  as $$
  begin
    if current_user in ('anon', 'authenticated') then
      new.pdf_removed_at := case when tg_op = 'UPDATE' then old.pdf_removed_at end;
    end if;
    return new;
  end $$;
revoke execute on function homework_keep_pdf_removed_at() from public, anon, authenticated;
create trigger homework_keep_pdf_removed_at before insert or update on homework
  for each row execute function homework_keep_pdf_removed_at();

-- 4. submit_homework(): photos (as 0081) or one PDF, in one transaction (AC 5).
drop function submit_homework(uuid, uuid, uuid, text, text, text[]);
create function submit_homework(
  homework_id uuid,
  course_id uuid,
  assignment_id uuid,
  title text,
  description text,
  photo_paths text[] default '{}',
  pdf_path text default null,
  pdf_name text default null
) returns void
  language plpgsql security invoker set search_path = public
  as $$
  declare
    me text := auth.uid()::text;
    paths text[] := coalesce(submit_homework.photo_paths, '{}');
  begin
    if submit_homework.pdf_path is not null and cardinality(paths) > 0 then
      raise exception 'A homework can have photos or one PDF, not both.' using errcode = '23514',
        hint = 'sham:homework_photos_or_pdf';
    end if;
    if submit_homework.pdf_path is not null
       and submit_homework.pdf_path is distinct from me || '/' || submit_homework.homework_id::text || '/file.pdf' then
      raise exception 'A homework file must be in your own folder.' using errcode = '42501',
        hint = 'sham:homework_pdf_not_yours';
    end if;
    if cardinality(paths) > 10 then
      raise exception 'You can attach up to 10 photos.' using errcode = '23514', hint = 'sham:homework_too_many_photos';
    end if;
    if exists (select 1 from unnest(paths) p where p is null or p not like me || '/' || submit_homework.homework_id::text || '/%') then
      raise exception 'A homework photo must be in your own folder.' using errcode = '42501',
        hint = 'sham:homework_photo_not_yours';
    end if;
    -- Position 1 is copied from photo_path by homework_photo_path_to_files() (0081); null for a PDF homework.
    insert into homework (id, student_id, course_id, assignment_id, title, description, photo_path)
      values (submit_homework.homework_id, auth.uid(), submit_homework.course_id, submit_homework.assignment_id,
              submit_homework.title, coalesce(submit_homework.description, ''), paths[1]);
    perform set_config('sham.submitting_homework', submit_homework.homework_id::text, true);
    insert into homework_files (homework_id, path, position)
      select submit_homework.homework_id, p.path, p.n
      from unnest(paths) with ordinality as p (path, n)
      where p.n > 1;
    if submit_homework.pdf_path is not null then
      insert into homework_pdfs (homework_id, path, name)
        values (submit_homework.homework_id, submit_homework.pdf_path,
                coalesce(nullif(btrim(submit_homework.pdf_name), ''), 'file.pdf'));
    end if;
    perform set_config('sham.submitting_homework', '', true);
  end $$;
revoke execute on function submit_homework(uuid, uuid, uuid, text, text, text[], text, text) from public, anon;
grant execute on function submit_homework(uuid, uuid, uuid, text, text, text[], text, text) to authenticated;

-- 6. Storage. ----------------------------------------------------------------------------------------------------------
-- Helpers, the PDF twins of 0081's photo helpers (security definer: rows the caller can't see still count).
create function homework_pdf_in_use(object_name text) returns boolean
  language sql stable security definer set search_path = public
  as $$ select exists (select 1 from homework_pdfs p where p.path = object_name) $$;

create function homework_pdf_hidden_from_me(object_name text) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select exists (
      select 1 from homework_pdfs p
      join homework h on h.id = p.homework_id
      where p.path = object_name and course_hidden_from_me(h.course_id)
    )
  $$;

create function is_listener_homework_pdf(object_name text) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select exists (
      select 1 from homework_pdfs p
      join homework h on h.id = p.homework_id
      join course_members m on m.course_id = h.course_id and m.user_id = h.student_id
      where p.path = object_name
    )
  $$;
revoke execute on function homework_pdf_in_use(text) from public, anon;
revoke execute on function homework_pdf_hidden_from_me(text) from public, anon;
revoke execute on function is_listener_homework_pdf(text) from public, anon;
grant execute on function homework_pdf_in_use(text) to authenticated;
grant execute on function homework_pdf_hidden_from_me(text) to authenticated;
grant execute on function is_listener_homework_pdf(text) to authenticated;

-- 0001 / 0021: an approved sender uploads into their own folder.
create policy "senders upload own homework pdfs" on storage.objects for insert to authenticated
  with check (bucket_id = 'homework-files' and (storage.foldername(name))[1] = auth.uid()::text and is_approved());

-- 0005 / 0081: readable when the homework row is.
create policy "homework pdfs readable with their homework" on storage.objects for select to authenticated using (
  bucket_id = 'homework-files'
  and exists (
    select 1 from homework_pdfs p
    join homework h on h.id = p.homework_id
    where p.path = storage.objects.name
      and (h.student_id = auth.uid() or my_role() in ('teacher', 'mentor'))
  )
);

-- 0004: teachers and mentors read and delete a current listener's homework PDF (listener removal).
create policy "teachers and mentors read listener homework pdfs" on storage.objects for select to authenticated
  using (bucket_id = 'homework-files' and my_role() in ('teacher', 'mentor') and is_listener_homework_pdf(name));
create policy "teachers and mentors delete listener homework pdfs" on storage.objects for delete to authenticated
  using (bucket_id = 'homework-files' and my_role() in ('teacher', 'mentor') and is_listener_homework_pdf(name));

-- 0041: the teacher reads and deletes every homework PDF (course and discipline deletion).
create policy "teacher reads every homework pdf" on storage.objects for select to authenticated
  using (bucket_id = 'homework-files' and my_role() = 'teacher');
create policy "teacher deletes every homework pdf" on storage.objects for delete to authenticated
  using (bucket_id = 'homework-files' and my_role() = 'teacher');

-- 0049: a sender reads and deletes their own leftover PDF (a failed send) while no homework points to it.
create policy "senders read their own leftover homework pdf" on storage.objects for select to authenticated
  using (
    bucket_id = 'homework-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not homework_pdf_in_use(name)
  );
create policy "senders delete their own leftover homework pdf" on storage.objects for delete to authenticated
  using (
    bucket_id = 'homework-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not homework_pdf_in_use(name)
  );

-- 0019: reading and deleting follow the homework's course (restrictive).
create policy "hidden courses: homework pdfs" on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'homework-files' or not homework_pdf_hidden_from_me(name));
create policy "hidden courses: homework pdfs deletable" on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'homework-files' or not homework_pdf_hidden_from_me(name));

-- 0059: only my workspace's files (restrictive).
create policy "workspace: only my workspace's homework pdfs" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'homework-files' or storage_object_in_my_workspace(name))
  with check (bucket_id <> 'homework-files' or storage_object_in_my_workspace(name));

-- 0047: account deletion's files (AC 10), now with the new bucket.
create or replace function account_storage_objects(target uuid) returns table (bucket_id text, name text)
  language sql stable security definer set search_path = public
  as $$
    select o.bucket_id, o.name
    from storage.objects o
    where o.owner = target
       or (to_jsonb(o) ->> 'owner_id') = target::text
       or (o.bucket_id in ('homework', 'homework-files', 'materials', 'payment-proofs')
           and (storage.foldername(o.name))[1] = target::text)
    order by o.bucket_id, o.name
  $$;

-- 0078: workspace deletion's files (AC 10), now with the new bucket.
create or replace function workspace_storage_objects(workspace uuid) returns table (bucket_id text, name text)
  language sql stable security definer set search_path = public
  as $$
    with people as (
      select p.id, p.role from profiles p where p.workspace_id = workspace_storage_objects.workspace
    )
    select o.bucket_id, o.name
    from storage.objects o
    where (
        o.bucket_id in ('homework', 'homework-files', 'materials', 'payment-proofs')
        and (
          (storage.foldername(o.name))[1] in (select id::text from people)
          or o.owner in (select id from people)
          or (to_jsonb(o) ->> 'owner_id') in (select id::text from people)
        )
      )
      or o.owner in (select id from people where role = 'teacher')
      or (to_jsonb(o) ->> 'owner_id') in (select id::text from people where role = 'teacher')
    order by o.bucket_id, o.name
  $$;

-- 0041 / 0042 / 0081: the PDFs to delete from Storage before a course or discipline goes (same checks as the photos).
create function course_homework_pdfs(course uuid)
  returns table (pdf_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can delete a course.' using errcode = '42501', hint = 'sham:only_teacher_delete_course';
    end if;
    if not exists (select 1 from courses c where c.id = course and c.workspace_id = my_workspace()) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    return query
      select distinct p.path
      from homework h
      join homework_pdfs p on p.homework_id = h.id
      where (h.course_id = course
             or h.assignment_id in (select a.id from homework_assignments a where a.course_id = course))
        and exists (select 1 from storage.objects o where o.bucket_id = 'homework-files' and o.name = p.path);
  end $$;

create function discipline_homework_pdfs(discipline uuid)
  returns table (pdf_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can delete a discipline.' using errcode = '42501', hint = 'sham:only_teacher_delete_discipline';
    end if;
    if not exists (select 1 from disciplines d where d.id = discipline and d.workspace_id = my_workspace()) then
      raise exception 'Discipline not found.' using errcode = 'P0002', hint = 'sham:discipline_not_found';
    end if;
    return query
      select distinct p.pdf_path
      from courses c
      cross join lateral course_homework_pdfs(c.id) p
      where c.discipline_id = discipline;
  end $$;

-- 0008 / 0081: the listener's homework PDFs (listener removal), with the same checks as listener_homework_photos().
create function listener_homework_pdfs(course uuid, member uuid)
  returns table (id uuid, pdf_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is null or my_role() not in ('teacher', 'mentor') then
      raise exception 'Only a teacher or mentor can do this.' using errcode = '42501', hint = 'sham:staff_only';
    end if;
    if course_hidden_from_me(course) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    return query
      select h.id, p.path
      from homework h
      join homework_pdfs p on p.homework_id = h.id
      where h.course_id = course
        and h.student_id = member
        and exists (select 1 from course_members m where m.course_id = course and m.user_id = member)
      order by h.created_at, h.id;
  end $$;
revoke execute on function course_homework_pdfs(uuid) from public, anon;
revoke execute on function discipline_homework_pdfs(uuid) from public, anon;
revoke execute on function listener_homework_pdfs(uuid, uuid) from public, anon;
grant execute on function course_homework_pdfs(uuid) to authenticated;
grant execute on function discipline_homework_pdfs(uuid) to authenticated;
grant execute on function listener_homework_pdfs(uuid, uuid) to authenticated;

-- 7. The daily job (0054 / 0081): leftovers, due PDFs and marking them removed (AC 8). -------------------------------
create function leftover_homework_pdfs(max_files integer) returns table (name text)
  language sql stable security definer set search_path = public
  as $$
    select o.name
    from storage.objects o
    where o.bucket_id = 'homework-files'
      and o.created_at < now() - interval '24 hours'
      and not exists (select 1 from homework_pdfs p where p.path = o.name)
    order by o.created_at, o.name
    limit max_files
  $$;

create function due_homework_pdfs(max_files integer) returns table (homework_id uuid, pdf_path text)
  language sql stable security definer set search_path = public
  as $$
    select p.homework_id, p.path
    from homework_pdfs p
    join homework h on h.id = p.homework_id
    where photo_deletion_date(h.checked_at) <= (now() at time zone 'utc')::date
    order by photo_deletion_date(h.checked_at), h.checked_at, h.id
    limit max_files
  $$;

-- After the files were deleted from Storage (or were already missing): drops their rows and stores the removal time.
-- Only rows that still point at a deleted file change. Returns how many PDFs were marked.
create function mark_homework_pdfs_removed(homework_ids uuid[], pdf_paths text[]) returns integer
  language plpgsql volatile security definer set search_path = public
  as $$
  declare
    done uuid[];
  begin
    with gone as (
      delete from homework_pdfs p
      using unnest(homework_ids, pdf_paths) as d (id, path)
      where p.homework_id = d.id and p.path = d.path
      returning p.homework_id
    )
    select coalesce(array_agg(homework_id), '{}') into done from gone;
    update homework h set pdf_removed_at = now() where h.id = any (done);
    return cardinality(done);
  end $$;
revoke execute on function leftover_homework_pdfs(integer) from public, anon, authenticated;
revoke execute on function due_homework_pdfs(integer) from public, anon, authenticated;
revoke execute on function mark_homework_pdfs_removed(uuid[], text[]) from public, anon, authenticated;
grant execute on function leftover_homework_pdfs(integer) to service_role;
grant execute on function due_homework_pdfs(integer) to service_role;
grant execute on function mark_homework_pdfs_removed(uuid[], text[]) to service_role;

-- 8. ZIP (0081): one row per stored file, photos and PDFs, with kind and size (AC 9). photo_zip_links.photo_paths
-- holds PDF paths too. A PDF is position 1 of 1; its size is the stored size (homework_pdfs.size).
drop function homework_photos_for_zip(uuid);
create function homework_photos_for_zip(target uuid)
  returns table (
    homework_id uuid,
    photo_path text,
    course_id uuid,
    course_title text,
    homework_title text,
    assignment_title text,
    sent_at timestamptz,
    "position" integer,
    photo_count integer,
    kind text,
    size bigint
  )
  language sql stable security definer set search_path = public
  as $$
    with files as (
      select f.homework_id, f.path, f.position::integer as position, 'photo'::text as kind,
             (select count(*)::integer from homework_photo_paths f2 where f2.homework_id = f.homework_id) as photo_count,
             null::bigint as size, 'homework'::text as bucket
      from homework_photo_paths f
      union all
      select p.homework_id, p.path, 1, 'pdf', 1, p.size, 'homework-files'
      from homework_pdfs p
    )
    select h.id, f.path, h.course_id, c.title, h.title, a.title, h.created_at, f.position, f.photo_count, f.kind,
           coalesce(f.size, (select nullif(to_jsonb(o) -> 'metadata' ->> 'size', '')::bigint
                             from storage.objects o where o.bucket_id = f.bucket and o.name = f.path))
    from homework h
    join files f on f.homework_id = h.id
    join profiles p on p.id = target and p.access_status = 'approved'
    join courses c on c.id = h.course_id
    left join homework_assignments a on a.id = h.assignment_id
    where h.student_id = target
      and exists (select 1 from storage.objects o where o.bucket_id = f.bucket and o.name = f.path)
      and (
        not coalesce(c.hidden, false)
        or c.created_by = target
        or p.role = 'teacher'
        or exists (select 1 from course_members m where m.course_id = c.id and m.user_id = target)
      )
    order by h.created_at, h.id, f.position
  $$;
revoke execute on function homework_photos_for_zip(uuid) from public, anon, authenticated;
grant execute on function homework_photos_for_zip(uuid) to service_role;
