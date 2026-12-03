-- ARU-223: homework checkers, part 1. The course owner (or the teacher) picks mentor listeners who check the course's
-- homework. Homework is seen and checked only by its sender, the course owner, the course's checkers and the teacher
-- (before: every mentor and the teacher, 0005). Only the course's owner or the teacher changes its owner (before: any
-- mentor, 0053) or removes its listeners (before: any mentor, 0053). Adding listeners is unchanged.
--
--   1. course_homework_checkers (course, mentor): workspace pattern of 0059 (workspace_id, restrictive policy,
--      zz_workspace_guard), in supabase_realtime. A row needs the mentor's course_members row (composite foreign key,
--      on delete cascade): removing the listener, deleting the course or deleting the account removes the checker.
--      Readable by the course's participants (owner, listeners) and the teacher; no writes from the app.
--   2. checks_course_homework(course): the teacher, the course's owner, or a mentor checker of the course.
--      manages_course_listeners(course): the teacher or the course's owner.
--   3. set_homework_checker(course, member, checks): owner or teacher only (sham:homework_checker_role); only a mentor
--      who is a listener of the course (sham:homework_checker_mentor_listener). Turning off a non-checker, or on an
--      existing checker, is a no-op (safe retry).
--   4. A mentor whose role changes to something else stops being a checker everywhere (trigger on profiles).
--   5. Homework: the select / update rules become sender / checks_course_homework(). The restrictive hidden-course
--      and workspace rules stay. homework_files and homework_pdfs follow the homework row (0081, 0084).
--   6. Storage: the "readable with their homework" rules use the same rule; the listener-removal read rules (0004,
--      0084) go to owner, checkers and teacher; the listener-removal delete rules go to owner and teacher.
--      listener_homework_photos() / listener_homework_pdfs() (used only by Remove listener) go to owner and teacher.
--   7. change_course_owner(): only the current owner or the teacher (sham:owner_change_owner_only).
--      remove_listener(): only the owner or the teacher (sham:listener_remove_owner_only).
--
-- Existing homework rows are not changed (AC 6): checked_by keeps who checked it. Needs 0053, 0059, 0081, 0084.

-- 1. The table. ----------------------------------------------------------------------------------------------------
create table course_homework_checkers (
  course_id uuid not null references courses (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  workspace_id uuid not null default default_workspace() references workspaces (id),
  added_by uuid references profiles (id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (course_id, user_id),
  -- AC 7: only a current listener; removing the listener removes the checker.
  foreign key (course_id, user_id) references course_members (course_id, user_id) on delete cascade
);
create index course_homework_checkers_user_idx on course_homework_checkers (user_id);
create index course_homework_checkers_workspace_idx on course_homework_checkers (workspace_id);

alter table course_homework_checkers enable row level security;
revoke all on course_homework_checkers from anon, authenticated;
grant select on course_homework_checkers to authenticated;

create policy "checkers readable by the course and the teacher" on course_homework_checkers for select to authenticated
  using (my_role() = 'teacher' or owns_course(course_id) or is_member(course_id));
create policy "workspace: only my workspace" on course_homework_checkers as restrictive for select to authenticated
  using (workspace_id = (select my_workspace()));
create policy "hidden courses: readable by participants and the teacher" on course_homework_checkers as restrictive
  for select to authenticated using (not course_hidden_from_me(course_id));
create trigger zz_workspace_guard before insert or update or delete on course_homework_checkers
  for each row execute function workspace_guard('course_id', 'user_id', 'added_by');

-- AC 10: the app reloads homework when the user's checker rows change.
alter publication supabase_realtime add table course_homework_checkers;

-- 2. The rules. ----------------------------------------------------------------------------------------------------
-- my_role() is null for an account that isn't approved, so those get false. course_hidden_from_me() also covers a
-- course of another workspace (0059).
create function checks_course_homework(course uuid) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select coalesce(
      not course_hidden_from_me(course)
      and (
        my_role() = 'teacher'
        or (my_role() = 'mentor' and exists (select 1 from courses c where c.id = course and c.created_by = auth.uid()))
        or (
          my_role() = 'mentor'
          and exists (select 1 from course_homework_checkers k where k.course_id = course and k.user_id = auth.uid())
        )
      ),
      false)
  $$;

create function manages_course_listeners(course uuid) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select coalesce(
      not course_hidden_from_me(course)
      and (
        my_role() = 'teacher'
        or (my_role() = 'mentor' and exists (select 1 from courses c where c.id = course and c.created_by = auth.uid()))
      ),
      false)
  $$;
revoke execute on function checks_course_homework(uuid) from public, anon;
revoke execute on function manages_course_listeners(uuid) from public, anon;
grant execute on function checks_course_homework(uuid) to authenticated;
grant execute on function manages_course_listeners(uuid) to authenticated;

-- 3. AC 1: pick or unpick a checker. ---------------------------------------------------------------------------------
create function set_homework_checker(course uuid, member uuid, checks boolean) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    v_owner uuid;
    v_role user_role;
  begin
    if my_role() is null or my_role() not in ('teacher', 'mentor') then
      raise exception 'Only the course owner or the teacher can choose who checks homework.'
        using errcode = '42501', hint = 'sham:homework_checker_role';
    end if;
    select created_by into v_owner from courses where id = course;
    if not found or course_hidden_from_me(course) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if my_role() <> 'teacher' and v_owner is distinct from auth.uid() then
      raise exception 'Only the course owner or the teacher can choose who checks homework.'
        using errcode = '42501', hint = 'sham:homework_checker_role';
    end if;
    if not coalesce(checks, false) then
      delete from course_homework_checkers k where k.course_id = course and k.user_id = member;
      return;
    end if;
    -- Lock the mentor's profile and listener row, so a role change or a removal at the same moment can't leave a
    -- checker who isn't a mentor listener (the role trigger below and the foreign key do the rest).
    select role into v_role from profiles where id = member for share;
    perform 1 from course_members m where m.course_id = course and m.user_id = member for share;
    if not found or v_role is distinct from 'mentor' then
      raise exception 'Only mentors who are listeners of this course can check its homework.'
        using errcode = '23514', hint = 'sham:homework_checker_mentor_listener';
    end if;
    insert into course_homework_checkers (course_id, user_id, added_by)
      values (course, member, auth.uid())
      on conflict (course_id, user_id) do nothing;
  end $$;
revoke execute on function set_homework_checker(uuid, uuid, boolean) from public, anon;
grant execute on function set_homework_checker(uuid, uuid, boolean) to authenticated;

-- 4. AC 7: a mentor who becomes a student (or anything else) is no longer a checker anywhere.
create function drop_homework_checker_rows() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  begin
    delete from course_homework_checkers k where k.user_id = new.id;
    return new;
  end $$;
revoke execute on function drop_homework_checker_rows() from public, anon, authenticated;
create trigger profiles_drop_homework_checkers after update of role on profiles
  for each row when (old.role = 'mentor' and new.role is distinct from 'mentor')
  execute function drop_homework_checker_rows();

-- 5. AC 3-6: homework. --------------------------------------------------------------------------------------------
drop policy "homework readable" on homework;
create policy "homework readable" on homework for select to authenticated using (
  student_id = auth.uid() or checks_course_homework(course_id)
);

drop policy "mentors and teacher check homework" on homework;
create policy "owner, checkers and teacher check homework" on homework for update to authenticated
  using (checks_course_homework(course_id) and student_id <> auth.uid())
  with check (checks_course_homework(course_id) and student_id <> auth.uid() and checked_by = auth.uid());

-- 6. AC 5 / AC 9: storage. -----------------------------------------------------------------------------------------
-- A current listener's homework file (photo or PDF) in a course the caller checks / manages. Security definer: it
-- reads the paths of homework the caller may not see.
create function listener_homework_file_courses(bucket text, object_name text) returns setof uuid
  language sql stable security definer set search_path = public
  as $$
    select h.course_id
    from homework_photo_paths f
    join homework h on h.id = f.homework_id
    join course_members m on m.course_id = h.course_id and m.user_id = h.student_id
    where bucket = 'homework' and f.path = object_name
    union
    select h.course_id
    from homework_pdfs p
    join homework h on h.id = p.homework_id
    join course_members m on m.course_id = h.course_id and m.user_id = h.student_id
    where bucket = 'homework-files' and p.path = object_name
  $$;

create function can_read_listener_homework_file(bucket text, object_name text) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select exists (select 1 from listener_homework_file_courses(bucket, object_name) c where checks_course_homework(c))
  $$;

create function can_delete_listener_homework_file(bucket text, object_name text) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select exists (select 1 from listener_homework_file_courses(bucket, object_name) c where manages_course_listeners(c))
  $$;
revoke execute on function listener_homework_file_courses(text, text) from public, anon, authenticated;
revoke execute on function can_read_listener_homework_file(text, text) from public, anon;
revoke execute on function can_delete_listener_homework_file(text, text) from public, anon;
grant execute on function can_read_listener_homework_file(text, text) to authenticated;
grant execute on function can_delete_listener_homework_file(text, text) to authenticated;

-- 0081: photos readable when the homework row is, by the same rule as the row.
drop policy "homework photos readable with their homework" on storage.objects;
create policy "homework photos readable with their homework" on storage.objects for select to authenticated using (
  bucket_id = 'homework'
  and exists (
    select 1 from homework_photo_paths f
    join homework h on h.id = f.homework_id
    where f.path = storage.objects.name
      and (h.student_id = auth.uid() or checks_course_homework(h.course_id))
  )
);

-- 0084: the same for PDFs.
drop policy "homework pdfs readable with their homework" on storage.objects;
create policy "homework pdfs readable with their homework" on storage.objects for select to authenticated using (
  bucket_id = 'homework-files'
  and exists (
    select 1 from homework_pdfs p
    join homework h on h.id = p.homework_id
    where p.path = storage.objects.name
      and (h.student_id = auth.uid() or checks_course_homework(h.course_id))
  )
);

-- 0004 / 0084: a current listener's homework files. Read: owner, checkers and teacher. Delete (Remove listener):
-- owner and teacher. The teacher's "every homework photo / pdf" rules (0041, 0084) are unchanged.
drop policy "teachers and mentors read listener homework photos" on storage.objects;
drop policy "teachers and mentors delete listener homework photos" on storage.objects;
drop policy "teachers and mentors read listener homework pdfs" on storage.objects;
drop policy "teachers and mentors delete listener homework pdfs" on storage.objects;
create policy "owner, checkers and teacher read listener homework photos" on storage.objects for select to authenticated
  using (bucket_id = 'homework' and can_read_listener_homework_file(bucket_id, name));
create policy "owner and teacher delete listener homework photos" on storage.objects for delete to authenticated
  using (bucket_id = 'homework' and can_delete_listener_homework_file(bucket_id, name));
create policy "owner, checkers and teacher read listener homework pdfs" on storage.objects for select to authenticated
  using (bucket_id = 'homework-files' and can_read_listener_homework_file(bucket_id, name));
create policy "owner and teacher delete listener homework pdfs" on storage.objects for delete to authenticated
  using (bucket_id = 'homework-files' and can_delete_listener_homework_file(bucket_id, name));

-- 0081: as before, plus AC 9 (owner or teacher).
create or replace function listener_homework_photos(course uuid, member uuid)
  returns table (id uuid, photo_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is null or my_role() not in ('teacher', 'mentor') then
      raise exception 'Only a teacher or mentor can do this.' using errcode = '42501', hint = 'sham:staff_only';
    end if;
    -- A course that is gone has nothing to delete (no rows, as before: a retry after the course went).
    if not exists (select 1 from courses c where c.id = course) then
      return;
    end if;
    if course_hidden_from_me(course) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if not manages_course_listeners(course) then
      raise exception 'Only the course''s owner or the teacher can remove listeners.'
        using errcode = '42501', hint = 'sham:listener_remove_owner_only';
    end if;
    return query
      select h.id, f.path
      from homework h
      left join homework_photo_paths f on f.homework_id = h.id
      where h.course_id = course
        and h.student_id = member
        and exists (select 1 from course_members m where m.course_id = course and m.user_id = member)
      order by h.created_at, h.id, f.position;
  end $$;

-- 0084: as before, plus AC 9 (owner or teacher).
create or replace function listener_homework_pdfs(course uuid, member uuid)
  returns table (id uuid, pdf_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is null or my_role() not in ('teacher', 'mentor') then
      raise exception 'Only a teacher or mentor can do this.' using errcode = '42501', hint = 'sham:staff_only';
    end if;
    -- A course that is gone has nothing to delete (no rows, as before: a retry after the course went).
    if not exists (select 1 from courses c where c.id = course) then
      return;
    end if;
    if course_hidden_from_me(course) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if not manages_course_listeners(course) then
      raise exception 'Only the course''s owner or the teacher can remove listeners.'
        using errcode = '42501', hint = 'sham:listener_remove_owner_only';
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

-- 7. AC 8 / AC 9. ---------------------------------------------------------------------------------------------------
-- change_course_owner: 0053 plus "only the current owner or the teacher". Checkers stay as they are.
create or replace function change_course_owner(course uuid, new_owner uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    current_owner uuid;
    target_role user_role;
    target_access access_status;
  begin
    if my_role() is null or my_role() not in ('teacher', 'mentor') then
      raise exception 'Only a teacher or mentor can change the owner.' using errcode = '42501', hint = 'sham:owner_change_role';
    end if;
    select created_by into current_owner from courses where id = course for update;
    if not found or course_hidden_from_me(course) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if my_role() <> 'teacher' and current_owner is distinct from auth.uid() then
      raise exception 'Only the course''s owner or the teacher can change the owner.'
        using errcode = '42501', hint = 'sham:owner_change_owner_only';
    end if;
    -- Lock the new owner's profile so a concurrent role change can't leave a student owner (see ARU-13).
    select role, access_status into target_role, target_access from profiles where id = new_owner for share;
    if target_role is null then
      raise exception 'That user does not exist.' using errcode = 'P0002', hint = 'sham:user_not_exists';
    end if;
    if target_access <> 'approved' then
      raise exception 'Only an accepted account can own a course.' using errcode = '23514', hint = 'sham:owner_not_accepted';
    end if;
    if target_role not in ('teacher', 'mentor') then
      raise exception 'Only a teacher or mentor can own a course.' using errcode = '23514', hint = 'sham:owner_role';
    end if;
    if current_owner = new_owner then
      return;
    end if;
    if exists (select 1 from course_members m where m.course_id = course and m.user_id = new_owner) then
      raise exception 'This person is a listener of the course. Remove them first.' using errcode = '23514', hint = 'sham:owner_is_listener';
    end if;
    update courses set created_by = new_owner where id = course;
  end $$;

-- remove_listener: 0053 plus "only the owner or the teacher". A course that is gone, or a listener already removed,
-- is still a no-op (safe retry). The checker row goes with the course_members row (foreign key above).
create or replace function remove_listener(course uuid, member uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
declare
  removed boolean;
begin
  if my_role() is null or my_role() not in ('teacher', 'mentor') then
    raise exception 'Only a teacher or mentor can do this.' using errcode = '42501', hint = 'sham:staff_only';
  end if;
  -- ARU-40: someone who can't see a hidden course changes nothing in it (checked before any delete).
  if course_hidden_from_me(course) or not exists (select 1 from courses c where c.id = course) then
    return;
  end if;
  if not manages_course_listeners(course) then
    raise exception 'Only the course''s owner or the teacher can remove listeners.'
      using errcode = '42501', hint = 'sham:listener_remove_owner_only';
  end if;
  -- Membership first: if it is already gone (never a listener, or removed by someone else), stop here.
  delete from course_members m where m.course_id = course and m.user_id = member;
  removed := found;
  if not removed then
    return;
  end if;
  delete from homework h where h.course_id = course and h.student_id = member;
end $$;
