-- ARU-238: Russian wording, part 2. Database errors whose Russian text named the roles the old way («куратор» for the
-- course owner, «преподаватель» for the teacher) get a new code `<old code>_v2` (ARU-111 rule: a code keeps one text
-- for good). Each function below is its latest definition, copied unchanged except the hint: the same checks in the
-- same order, the same SQL error codes and the same English messages. The old codes stay in the catalogs for older
-- app versions. Run after 0091. Changes no table, policy, grant or row.
--
-- 38 of the story's 39 codes are switched. `homework_reminder_not_allowed` is no longer raised by any function since
-- 0090 (remind_missing_homework() raises homework_reminder_checkers_only instead), so it gets no `_v2`.
-- Where each function's latest body came from: see the PR (each is the last definition across all migrations).

create or replace function access_requests()
  returns table (id uuid, full_name text, username text, created_at timestamptz, access_status access_status)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can see requests.' using errcode = '42501', hint = 'sham:only_teacher_requests_v2';
    end if;
    return query
      select p.id, p.full_name, u.username, p.created_at, p.access_status
      from profiles p
      left join usernames u on u.user_id = p.id
      where p.access_status <> 'approved'
        and p.workspace_id = my_workspace()
      order by p.created_at, p.id;
  end $$;

create or replace function add_meeting_listener_notes(meeting uuid, new_body text, publish boolean default false) returns uuid
  language plpgsql security definer set search_path = public
  as $$
  declare
    m course_meetings%rowtype;
    cleaned text;
    new_id uuid;
  begin
    select * into m from course_meetings where id = meeting;
    -- The meeting as the caller sees it (0010 and 0019): otherwise it doesn't exist for them.
    if not found or course_hidden_from_me(m.course_id)
      or not (coalesce(my_role() in ('teacher', 'mentor'), false) or is_member(m.course_id)) then
      raise exception 'Meeting not found.' using errcode = 'P0002', hint = 'sham:meeting_not_found';
    end if;
    if not notes_writer(m.course_id) then
      raise exception 'Only the course''s listeners, its owner and the teacher can add notes.'
        using errcode = '42501', hint = 'sham:notes_add_role_v2';
    end if;
    if m.status <> 'completed' then
      raise exception 'Notes can be added only to completed meetings.' using errcode = '23514', hint = 'sham:notes_completed';
    end if;
    cleaned := listener_notes_clean(new_body);
    insert into meeting_listener_notes (meeting_id, course_id, author_id, body, is_public)
      values (meeting, m.course_id, auth.uid(), cleaned, coalesce(publish, false))
      on conflict (meeting_id, author_id) do nothing
      returning id into new_id;
    if new_id is null then
      raise exception 'You already have notes for this meeting.' using errcode = '23505', hint = 'sham:listener_notes_exists';
    end if;
    return new_id;
  end $$;

create or replace function change_course_owner(course uuid, new_owner uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    current_owner uuid;
    target_role user_role;
    target_access access_status;
  begin
    if my_role() is null or my_role() not in ('teacher', 'mentor') then
      raise exception 'Only a teacher or mentor can change the owner.' using errcode = '42501', hint = 'sham:owner_change_role_v2';
    end if;
    select created_by into current_owner from courses where id = course for update;
    if not found or course_hidden_from_me(course) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if my_role() <> 'teacher' and current_owner is distinct from auth.uid() then
      raise exception 'Only the course''s owner or the teacher can change the owner.'
        using errcode = '42501', hint = 'sham:owner_change_owner_only_v2';
    end if;
    -- Lock the new owner's profile so a concurrent role change can't leave a student owner (see ARU-13).
    select role, access_status into target_role, target_access from profiles where id = new_owner for share;
    if target_role is null then
      raise exception 'That user does not exist.' using errcode = 'P0002', hint = 'sham:user_not_exists';
    end if;
    if target_access <> 'approved' then
      raise exception 'Only an accepted account can own a course.' using errcode = '23514', hint = 'sham:owner_not_accepted_v2';
    end if;
    if target_role not in ('teacher', 'mentor') then
      raise exception 'Only a teacher or mentor can own a course.' using errcode = '23514', hint = 'sham:owner_role_v2';
    end if;
    if current_owner = new_owner then
      return;
    end if;
    if exists (select 1 from course_members m where m.course_id = course and m.user_id = new_owner) then
      raise exception 'This person is a listener of the course. Remove them first.' using errcode = '23514', hint = 'sham:owner_is_listener';
    end if;
    update courses set created_by = new_owner where id = course;
  end $$;

create or replace function complete_course(course uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    c courses%rowtype;
  begin
    -- The row lock makes a meeting, assignment or listener added at the same moment either wait for this and be
    -- refused, or be saved first and (a Scheduled meeting) canceled below. See course_completed_guard().
    select * into c from courses where id = course for update;
    -- course_hidden_from_me() is false for the teacher, so the teacher reaches hidden courses too.
    if not found or course_hidden_from_me(c.id) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if not is_approved() or (c.created_by is distinct from auth.uid() and my_role() is distinct from 'teacher') then
      raise exception 'Only the course owner or the teacher can complete a course.'
        using errcode = '42501', hint = 'sham:course_complete_role_v2';
    end if;
    if c.completed_at is not null then
      return; -- already completed: safe retry, the first time and person stay
    end if;
    update courses set completed_at = now(), completed_by = auth.uid() where id = course;
    update course_meetings
      set status = 'canceled', status_changed_by = auth.uid(), status_changed_at = now()
      where course_id = course and status = 'scheduled';
  end $$;

create or replace function course_homework_pdfs(course uuid)
  returns table (pdf_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can delete a course.' using errcode = '42501', hint = 'sham:only_teacher_delete_course_v2';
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

create or replace function course_homework_photos(course uuid)
  returns table (photo_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can delete a course.' using errcode = '42501', hint = 'sham:only_teacher_delete_course_v2';
    end if;
    if not exists (select 1 from courses c where c.id = course and c.workspace_id = my_workspace()) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    return query
      select distinct f.path
      from homework h
      join homework_photo_paths f on f.homework_id = h.id
      where (h.course_id = course
             or h.assignment_id in (select a.id from homework_assignments a where a.course_id = course))
        and exists (select 1 from storage.objects o where o.bucket_id = 'homework' and o.name = f.path);
  end $$;

create or replace function course_payment_proofs(course uuid)
  returns table (proof_path text)
  language plpgsql stable security definer set search_path = public
  as $$
begin
  if my_role() is distinct from 'teacher' then
    raise exception 'Only the teacher can delete a course.' using errcode = '42501', hint = 'sham:only_teacher_delete_course_v2';
  end if;
  if not exists (select 1 from courses c where c.id = course and c.workspace_id = my_workspace()) then
    raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
  end if;
  return query
    select r.proof_path
    from course_payment_requests r
    where r.course_id = course
      and exists (select 1 from storage.objects o where o.bucket_id = 'payment-proofs' and o.name = r.proof_path);
end $$;

create or replace function courses_owner_is_staff() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  declare owner_role user_role;
  begin
    -- App callers who aren't staff (students, signed-out) can't insert or update courses at all: leave that
    -- rejection to RLS (permission error). current_setting('role') is the caller's API role even in here.
    if current_setting('role', true) in ('anon', 'authenticated')
       and coalesce(my_role()::text, '') not in ('teacher', 'mentor') then
      return new;
    end if;
    -- Lock the profile so a concurrent switch to student waits for this change (and then sees it).
    select role into owner_role from profiles where id = new.created_by for share;
    if owner_role is null or owner_role not in ('teacher', 'mentor') then
      raise exception 'A course owner must be a teacher or mentor.' using errcode = '23514', hint = 'sham:course_owner_staff_v2';
    end if;
    return new;
  end $$;

create or replace function delete_course(course uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
begin
  if my_role() is distinct from 'teacher' then
    raise exception 'Only the teacher can delete a course.' using errcode = '42501', hint = 'sham:only_teacher_delete_course_v2';
  end if;
  -- Lock the row so a concurrent change (owner, discipline) waits for the delete.
  perform 1 from courses c where c.id = course for update;
  if not found then
    raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
  end if;
  delete from homework h
  where h.course_id = course
     or h.assignment_id in (select a.id from homework_assignments a where a.course_id = course);
  delete from courses c where c.id = course;
end $$;

create or replace function delete_discipline(discipline uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
declare
  c record;
begin
  if my_role() is distinct from 'teacher' then
    raise exception 'Only the teacher can delete a discipline.' using errcode = '42501', hint = 'sham:only_teacher_delete_discipline_v2';
  end if;
  -- Locking the row makes a concurrent "set this course's discipline" (its foreign key check) wait for the delete,
  -- so no course can join the discipline halfway through.
  perform 1 from disciplines d where d.id = discipline for update;
  if not found then
    raise exception 'Discipline not found.' using errcode = 'P0002', hint = 'sham:discipline_not_found';
  end if;
  for c in select id from courses where discipline_id = discipline for update loop
    perform delete_course(c.id);
  end loop;
  delete from disciplines d where d.id = discipline;
end $$;

create or replace function delete_workspace(teacher uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    ws uuid;
    people uuid[];
    tbl text;
  begin
    select p.workspace_id into ws from profiles p where p.id = teacher and p.role = 'teacher' for update;
    if ws is null then
      raise exception 'Only the teacher can delete the workspace.' using errcode = '42501', hint = 'sham:workspace_delete_teacher_only_v2';
    end if;
    -- One deletion at a time; nobody joins or changes while it runs.
    perform 1 from workspaces w where w.id = ws for update;
    select array_agg(p.id) into people from (select id from profiles where workspace_id = ws for update) p;

    -- 1. AC 11: a file uploaded after the Edge Function's files step stops everything; a retry removes it.
    if exists (select 1 from workspace_storage_objects(ws)) then
      raise exception 'Some files are still being removed. Please try again.' using errcode = '55000', hint = 'sham:workspace_delete_files_left';
    end if;

    perform set_config('sham.deleting_workspace', ws::text, true);

    -- 2. AC 6: every row of the workspace, children before parents.
    delete from photo_deletion_warnings where workspace_id = ws;
    delete from homework where workspace_id = ws;
    delete from meeting_attendance where workspace_id = ws;
    delete from meeting_listener_notes where workspace_id = ws;
    delete from homework_assignments where workspace_id = ws;
    delete from course_chat_reads where workspace_id = ws;
    delete from course_feedback where workspace_id = ws;
    delete from course_members where workspace_id = ws;
    delete from course_messages where workspace_id = ws;
    delete from course_billing where workspace_id = ws;
    delete from course_payments where workspace_id = ws;
    delete from course_payment_exemptions where workspace_id = ws;
    delete from course_payment_requests where workspace_id = ws;
    delete from course_meetings where workspace_id = ws;
    delete from material_likes where workspace_id = ws;
    delete from material_files where workspace_id = ws;
    delete from materials where workspace_id = ws;
    delete from courses where workspace_id = ws;
    delete from disciplines where workspace_id = ws;
    delete from general_messages where workspace_id = ws;
    delete from general_chat_reads where workspace_id = ws;
    delete from content_reports where workspace_id = ws;
    -- AC 8: members' devices and settings go too (nothing can be sent to a deactivated account).
    delete from push_devices where workspace_id = ws;
    delete from notification_settings where workspace_id = ws;
    -- Any other table with a workspace (one added later), so no row of the workspace is left.
    for tbl in
      select c.table_name from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
      where c.table_schema = 'public' and c.column_name = 'workspace_id' and c.table_name <> 'profiles'
        and t.table_type = 'BASE TABLE'
      order by c.table_name
    loop
      execute format('delete from public.%I where workspace_id = $1', tbl) using ws;
    end loop;
    -- The workspace's people's rows that have no workspace column.
    delete from reset_codes where user_id = any (people);
    delete from photo_zip_links where user_id = any (people);
    delete from user_blocks where blocker_id = any (people) or blocked_id = any (people);

    -- 3. AC 8: the other accounts are deactivated; they keep their login, username, recovery code and agreements.
    update profiles
      set workspace_id = null, access_status = 'deactivated', mentor_id = null, is_accountant = false,
          access_changed_by = null, access_changed_at = now()
      where workspace_id = ws and id <> teacher;

    -- 4. AC 7: the teacher's Auth user; the profile and everything personal cascade in this transaction.
    delete from auth.users where id = teacher;
    -- The workspace (and its invite code, on delete cascade).
    delete from workspaces where id = ws;
  end $$;

create or replace function discipline_homework_pdfs(discipline uuid)
  returns table (pdf_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can delete a discipline.' using errcode = '42501', hint = 'sham:only_teacher_delete_discipline_v2';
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

create or replace function discipline_homework_photos(discipline uuid)
  returns table (photo_path text)
  language plpgsql stable security definer set search_path = public
  as $$
begin
  if my_role() is distinct from 'teacher' then
    raise exception 'Only the teacher can delete a discipline.' using errcode = '42501', hint = 'sham:only_teacher_delete_discipline_v2';
  end if;
  if not exists (select 1 from disciplines d where d.id = discipline and d.workspace_id = my_workspace()) then
    raise exception 'Discipline not found.' using errcode = 'P0002', hint = 'sham:discipline_not_found';
  end if;
  return query
    select distinct p.photo_path
    from courses c
    cross join lateral course_homework_photos(c.id) p
    where c.discipline_id = discipline;
end $$;

create or replace function discipline_payment_proofs(discipline uuid)
  returns table (proof_path text)
  language plpgsql stable security definer set search_path = public
  as $$
begin
  if my_role() is distinct from 'teacher' then
    raise exception 'Only the teacher can delete a discipline.' using errcode = '42501', hint = 'sham:only_teacher_delete_discipline_v2';
  end if;
  if not exists (select 1 from disciplines d where d.id = discipline and d.workspace_id = my_workspace()) then
    raise exception 'Discipline not found.' using errcode = 'P0002', hint = 'sham:discipline_not_found';
  end if;
  return query
    select p.proof_path
    from courses c
    cross join lateral course_payment_proofs(c.id) p
    where c.discipline_id = discipline;
end $$;

create or replace function homework_assignments_before_insert() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  declare
    m course_meetings%rowtype;
  begin
    -- A caller without a profile (signed out) has my_role() = null; without the null check the condition would be
    -- null, the raise skipped, and the meeting's state revealed by the next check (ARU-36).
    if my_role() is null then
      raise exception 'Only the course owner or the teacher can assign homework.' using errcode = '42501', hint = 'sham:assign_homework_role_v2';
    end if;
    -- ARU-40: a hidden course the caller can't see looks like a missing meeting.
    if course_hidden_from_me(new.course_id) then
      raise exception 'Meeting not found.' using errcode = 'P0002', hint = 'sham:meeting_not_found';
    end if;
    if not (owns_course(new.course_id) or my_role() = 'teacher') then
      raise exception 'Only the course owner or the teacher can assign homework.' using errcode = '42501', hint = 'sham:assign_homework_role_v2';
    end if;
    select * into m from course_meetings where id = new.meeting_id;
    if not found or m.course_id <> new.course_id then
      raise exception 'Meeting not found.' using errcode = 'P0002', hint = 'sham:meeting_not_found';
    end if;
    if m.status <> 'completed' then
      raise exception 'Homework can be assigned only to completed meetings.' using errcode = '23514', hint = 'sham:assign_homework_completed';
    end if;
    if exists (select 1 from homework_assignments a where a.meeting_id = new.meeting_id and a.id <> new.id) then
      raise exception 'This meeting already has homework.' using errcode = '23505', hint = 'sham:meeting_has_homework';
    end if;
    if new.due_at is not null and new.due_at <= now() then
      raise exception 'The deadline must be in the future.' using errcode = '23514', hint = 'sham:deadline_past';
    end if;
    new.title := btrim(new.title);
    new.description := btrim(coalesce(new.description, ''));
    if char_length(new.title) = 0 then
      raise exception 'Enter a title.' using errcode = '23514', hint = 'sham:title_empty';
    end if;
    if char_length(new.title) > 200 then
      raise exception 'The title can be at most 200 characters.' using errcode = '23514', hint = 'sham:title_too_long';
    end if;
    new.created_at := now();
    return new;
  end $$;

create or replace function listener_homework_pdfs(course uuid, member uuid)
  returns table (id uuid, pdf_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is null or my_role() not in ('teacher', 'mentor') then
      raise exception 'Only a teacher or mentor can do this.' using errcode = '42501', hint = 'sham:staff_only_v2';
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
        using errcode = '42501', hint = 'sham:listener_remove_owner_only_v2';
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

create or replace function listener_homework_photos(course uuid, member uuid)
  returns table (id uuid, photo_path text)
  language plpgsql stable security definer set search_path = public
  as $$
  begin
    if my_role() is null or my_role() not in ('teacher', 'mentor') then
      raise exception 'Only a teacher or mentor can do this.' using errcode = '42501', hint = 'sham:staff_only_v2';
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
        using errcode = '42501', hint = 'sham:listener_remove_owner_only_v2';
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

create or replace function make_reset_code(target uuid)
  returns table (code text, expires_at timestamptz)
  language plpgsql security definer set search_path = public
  as $$
  declare
    p profiles%rowtype;
    plain text;
    expiry timestamptz := now() + interval '24 hours';
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can make reset codes.' using errcode = '42501', hint = 'sham:only_teacher_reset_code_v2';
    end if;
    -- Locks the person's profile: two devices of the teacher leave only the newest code.
    select * into p from profiles where id = target for update;
    if not found or p.workspace_id is distinct from my_workspace() then
      raise exception 'User not found' using errcode = 'P0002', hint = 'sham:user_not_found';
    end if;
    if p.id = auth.uid() or p.role not in ('student', 'mentor') then
      raise exception 'Reset codes can be made only for students and mentors.'
        using errcode = '42501', hint = 'sham:reset_code_students_mentors';
    end if;
    if p.access_status <> 'approved' then
      raise exception 'Accept % first.', p.full_name using errcode = '23514', hint = 'sham:accept_first',
        detail = json_build_object('name', p.full_name)::text;
    end if;
    if not exists (select 1 from usernames u where u.user_id = p.id) then
      raise exception '% has no username yet. They need to sign in and choose one first.', p.full_name
        using errcode = '23514', hint = 'sham:reset_code_no_username', detail = json_build_object('name', p.full_name)::text;
    end if;

    plain := recovery_code_generate();
    insert into reset_codes (user_id, code_hash, expires_at, created_by, created_at)
      values (p.id, recovery_code_hash(plain), expiry, auth.uid(), now())
      on conflict (user_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at,
        created_by = excluded.created_by, created_at = excluded.created_at;
    return query select plain, expiry;
  end $$;

create or replace function profiles_before_delete() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  declare
    problem text := account_deletion_problem(old.id);
  begin
    if problem is not null and old.role = 'teacher' and old.workspace_id is not null
       and current_setting('sham.deleting_workspace', true) = old.workspace_id::text
       and not exists (select 1 from courses where created_by = old.id) then
      problem := null;
    end if;
    if problem is not null then
      raise exception '%', problem using errcode = 'P0001', hint = case when problem like 'You own courses:%' then 'sham:delete_owns_courses_v2' else 'sham:delete_teacher_v2' end, detail = case when problem like 'You own courses:%' then json_build_object('titles', substring(problem from '^You own courses: (.*)\. Ask the teacher'))::text else '' end;
    end if;
    delete from meeting_listener_notes where author_id = old.id and not is_public;
    return old;
  end $$;

create or replace function profiles_owner_stays_staff() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  declare n int;
  begin
    if new.role = 'student' and old.role is distinct from 'student' then
      select count(*) into n from courses where created_by = new.id;
      if n > 0 then
        raise exception '% owns % course(s). Reassign them first', new.full_name, n using errcode = '23514', hint = 'sham:owner_owns_courses_v2', detail = json_build_object('name', new.full_name, 'count', n)::text;
      end if;
    end if;
    return new;
  end $$;

create or replace function profiles_teacher_locked() returns trigger
  language plpgsql set search_path = public
  as $$
  begin
    if tg_op = 'UPDATE' then
      if old.role is not distinct from new.role then
        return new;
      end if;
      if old.role = 'teacher' then
        raise exception 'The teacher can''t stop being the teacher' using errcode = '42501', hint = 'sham:teacher_locked_v2';
      end if;
    end if;
    if new.role = 'teacher' and exists (
      select 1 from profiles where role = 'teacher' and id <> new.id and workspace_id = new.workspace_id
    ) then
      raise exception 'There is already a teacher; nobody else can become one' using errcode = '42501', hint = 'sham:teacher_exists_v2';
    end if;
    return new;
  end $$;

create or replace function remind_missing_homework(assignment uuid) returns integer
  language plpgsql security definer set search_path = public
  as $$
  declare
    v_course uuid;
    v_status text;
    v_last timestamptz;
    v_missing integer;
  begin
    if auth.uid() is null then
      raise exception 'Please sign in again.' using errcode = '42501', hint = 'sham:sign_in_again';
    end if;
    select a.course_id, mt.status::text into v_course, v_status
      from homework_assignments a
      join course_meetings mt on mt.id = a.meeting_id
      where a.id = assignment;
    -- An unknown homework, or one of a course that is hidden from the caller or in another workspace: the same answer.
    if v_course is null or course_hidden_from_me(v_course) then
      raise exception 'Homework not found.' using errcode = 'P0002', hint = 'sham:homework_reminder_not_found';
    end if;
    if not can_see_homework_sent(v_course) then
      raise exception 'Only the course owner, its homework checkers and the teacher can send a homework reminder.'
        using errcode = '42501', hint = 'sham:homework_reminder_checkers_only_v2';
    end if;
    if v_status is distinct from 'completed' then
      raise exception 'A reminder can only be sent for a completed meeting.'
        using errcode = '55000', hint = 'sham:homework_reminder_not_completed';
    end if;

    -- One call at a time for this homework. The second of two parallel calls waits here, then sees the first one's
    -- row (each statement reads what is committed by then) and is refused below.
    perform pg_advisory_xact_lock(hashtextextended('homework_reminder:' || assignment::text, 0));

    select max(r.sent_at) into v_last from homework_reminders r where r.assignment_id = assignment;
    if v_last is not null and v_last > clock_timestamp() - interval '24 hours' then
      raise exception 'A reminder was already sent for this homework in the last 24 hours.'
        using errcode = '55000', hint = 'sham:homework_reminder_too_soon';
    end if;

    -- Who is missing right now (the tile's listener set), other than the caller.
    select count(*)::int into v_missing
      from course_members m
      where m.course_id = v_course
        and m.user_id <> auth.uid()
        and not exists (select 1 from homework h where h.assignment_id = assignment and h.student_id = m.user_id);
    if v_missing = 0 then
      -- Nothing to send, and nothing recorded (it would block a real reminder for 24 hours).
      raise exception 'Everyone has sent their homework.' using errcode = '55000', hint = 'sham:homework_reminder_nobody';
    end if;

    insert into homework_reminders (assignment_id, course_id, sent_by, sent_at)
      values (assignment, v_course, auth.uid(), clock_timestamp());
    return v_missing;
  end $$;

create or replace function remove_listener(course uuid, member uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
declare
  removed boolean;
begin
  if my_role() is null or my_role() not in ('teacher', 'mentor') then
    raise exception 'Only a teacher or mentor can do this.' using errcode = '42501', hint = 'sham:staff_only_v2';
  end if;
  -- ARU-40: someone who can't see a hidden course changes nothing in it (checked before any delete).
  if course_hidden_from_me(course) or not exists (select 1 from courses c where c.id = course) then
    return;
  end if;
  if not manages_course_listeners(course) then
    raise exception 'Only the course''s owner or the teacher can remove listeners.'
      using errcode = '42501', hint = 'sham:listener_remove_owner_only_v2';
  end if;
  -- Membership first: if it is already gone (never a listener, or removed by someone else), stop here.
  delete from course_members m where m.course_id = course and m.user_id = member;
  removed := found;
  if not removed then
    return;
  end if;
  delete from homework h where h.course_id = course and h.student_id = member;
end $$;

create or replace function reopen_course(course uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    c courses%rowtype;
  begin
    select * into c from courses where id = course for update;
    if not found or course_hidden_from_me(c.id) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if not is_approved() or (c.created_by is distinct from auth.uid() and my_role() is distinct from 'teacher') then
      raise exception 'Only the course owner or the teacher can reopen a course.'
        using errcode = '42501', hint = 'sham:course_reopen_role_v2';
    end if;
    if c.completed_at is null then
      return; -- already active: safe retry
    end if;
    -- Meetings canceled by completing stay canceled (canceled is final, 0010).
    update courses set completed_at = null, completed_by = null where id = course;
  end $$;

create or replace function resolve_report(report uuid, new_status text) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    me uuid := auth.uid();
    r content_reports%rowtype;
  begin
    if me is null then
      raise exception 'Please sign in again.' using errcode = '42501', hint = 'sham:sign_in_again';
    end if;
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can handle reports.' using errcode = '42501', hint = 'sham:report_teacher_only_v2';
    end if;
    if new_status is null or new_status not in ('removed', 'dismissed') then
      raise exception 'A report can only be marked removed or dismissed.' using errcode = '22023', hint = 'sham:report_status_values';
    end if;
    select * into r from content_reports where id = report and workspace_id = my_workspace() for update;
    if not found then
      raise exception 'Report not found.' using errcode = 'P0002', hint = 'sham:report_not_found';
    end if;
    if r.status <> 'open' then
      return;
    end if;
    if new_status = 'dismissed' then
      -- AC 9: only the operator dismisses a report about the teacher's own content.
      if r.author_id = me then
        raise exception 'Only the operator can dismiss a report about your own content.'
          using errcode = '42501', hint = 'sham:report_dismiss_own';
      end if;
      update content_reports set status = 'dismissed', resolved_by = me, resolved_at = now() where id = r.id;
      return;
    end if;
    if report_content_exists(r.content_kind, r.content_id) then
      raise exception 'Delete the content first.' using errcode = '23514', hint = 'sham:report_content_exists';
    end if;
    update content_reports set status = 'removed', resolved_by = me, resolved_at = now()
      where workspace_id = r.workspace_id and content_kind = r.content_kind and content_id = r.content_id and status = 'open';
  end $$;

create or replace function set_access_status(target uuid, new_status access_status) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    old_status access_status;
    target_role user_role;
  begin
    if auth.uid() is not null and not is_approved() then
      raise exception 'Your account is waiting for the teacher''s approval.' using errcode = '42501', hint = 'sham:waiting_approval_v2';
    end if;
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can accept or decline requests.' using errcode = '42501', hint = 'sham:only_teacher_requests_action_v2';
    end if;
    if new_status is null or new_status not in ('approved', 'rejected') then
      raise exception 'A request can only be accepted or declined.' using errcode = '22023', hint = 'sham:request_accept_decline';
    end if;
    select access_status, role into old_status, target_role from profiles where id = target for update;
    if not found then
      raise exception 'User not found' using errcode = 'P0002', hint = 'sham:user_not_found';
    end if;
    if target_role = 'teacher' then
      raise exception 'The teacher''s access can''t be changed.' using errcode = '42501', hint = 'sham:teacher_access_locked_v2';
    end if;
    if old_status = new_status then
      return; -- already done: safe retry
    end if;
    if new_status = 'rejected' and old_status = 'approved' then
      raise exception 'Only requests that are waiting can be declined.' using errcode = '23514', hint = 'sham:decline_only_waiting';
    end if;
    update profiles
      set access_status = new_status, access_changed_by = auth.uid(), access_changed_at = now()
      where id = target;
  end $$;

create or replace function set_accountant(target uuid, on_off boolean) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    p profiles%rowtype;
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can turn Accountant on or off.' using errcode = '42501', hint = 'sham:only_teacher_accountant_v2';
    end if;
    if on_off is null then
      raise exception 'Choose on or off.' using errcode = '22023', hint = 'sham:choose_on_off';
    end if;
    select * into p from profiles where id = target for update;
    if not found then
      raise exception 'User not found' using errcode = 'P0002', hint = 'sham:user_not_found';
    end if;
    if p.access_status <> 'approved' then
      raise exception 'Accept % first.', p.full_name using errcode = '23514', hint = 'sham:accept_first', detail = json_build_object('name', p.full_name)::text;
    end if;
    if p.role <> 'mentor' then
      raise exception 'Only mentors can be accountants.' using errcode = '23514', hint = 'sham:accountant_mentor_only';
    end if;
    if p.is_accountant = on_off then
      return;
    end if;
    update profiles set is_accountant = on_off where id = target;
  end $$;

create or replace function set_course_description(course uuid, description text) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    c courses%rowtype;
    -- Leading and trailing spaces, tabs and line breaks go, as JavaScript's trim() does in the app.
    trimmed text := regexp_replace(coalesce(description, ''), '^\s+|\s+$', '', 'g');
  begin
    select * into c from courses where id = course for update;
    -- course_hidden_from_me() is false for the teacher, so the teacher reaches hidden courses too.
    if not found or course_hidden_from_me(c.id) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if not is_approved() or (c.created_by is distinct from auth.uid() and my_role() is distinct from 'teacher') then
      raise exception 'Only the course owner can change its description.'
        using errcode = '42501', hint = 'sham:course_description_owner_only_v2';
    end if;
    if trimmed = c.description then
      return; -- unchanged: always allowed, safe retry
    end if;
    update courses set description = trimmed where id = course;
  end $$;

create or replace function set_course_discipline(course uuid, discipline uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    c courses%rowtype;
  begin
    select * into c from courses where id = course for update;
    -- course_hidden_from_me() is false for the teacher, so the teacher reaches hidden courses too.
    if not found or course_hidden_from_me(c.id) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if not is_approved() or (c.created_by is distinct from auth.uid() and my_role() is distinct from 'teacher') then
      raise exception 'Only the course owner can change its discipline.' using errcode = '42501', hint = 'sham:discipline_owner_only_v2';
    end if;
    if discipline is not distinct from c.discipline_id then
      return; -- unchanged: always allowed, safe retry
    end if;
    -- The teacher sees hidden disciplines, so they can pick them; a mentor can't.
    if discipline is not null and not discipline_visible_to_me(discipline) then
      raise exception 'Discipline not found.' using errcode = 'P0002', hint = 'sham:discipline_not_found';
    end if;
    update courses set discipline_id = discipline where id = course;
  end $$;

create or replace function set_homework_checker(course uuid, member uuid, checks boolean) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    v_owner uuid;
    v_role user_role;
  begin
    if my_role() is null or my_role() not in ('teacher', 'mentor') then
      raise exception 'Only the course owner or the teacher can choose who checks homework.'
        using errcode = '42501', hint = 'sham:homework_checker_role_v2';
    end if;
    select created_by into v_owner from courses where id = course;
    if not found or course_hidden_from_me(course) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if my_role() <> 'teacher' and v_owner is distinct from auth.uid() then
      raise exception 'Only the course owner or the teacher can choose who checks homework.'
        using errcode = '42501', hint = 'sham:homework_checker_role_v2';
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

create or replace function set_meeting_homework_checked(meeting uuid, checked boolean) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    m course_meetings%rowtype;
    caller_role user_role := my_role();
  begin
    select * into m from course_meetings where id = meeting for update;
    -- A meeting the caller can't see (unknown, or in a hidden course) gets the same answer as "not allowed".
    if not found or course_hidden_from_me(m.course_id) then
      raise exception 'You can''t mark homework checked on this meeting.' using errcode = '42501', hint = 'sham:homework_checked_not_allowed';
    end if;
    if not (
      coalesce(caller_role = 'teacher', false)
      or (coalesce(caller_role = 'mentor', false) and not is_member(m.course_id))
    ) then
      raise exception 'Only the teacher or a mentor who isn''t a listener of this course can mark homework checked.'
        using errcode = '42501', hint = 'sham:homework_checked_role_v2';
    end if;
    if m.status <> 'completed' then
      raise exception 'Homework can be marked checked only on completed meetings.' using errcode = '23514', hint = 'sham:homework_checked_completed';
    end if;
    if checked then
      if m.homework_checked_at is not null then
        return; -- already checked: keep the first mark
      end if;
      update course_meetings set homework_checked_at = now(), homework_checked_by = auth.uid() where id = meeting;
    else
      update course_meetings set homework_checked_at = null, homework_checked_by = null where id = meeting;
    end if;
  end $$;

create or replace function set_meeting_notes(meeting uuid, new_notes text) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    m course_meetings%rowtype;
    -- Trims spaces, tabs and line breaks (trim() alone removes only spaces).
    cleaned text := nullif(regexp_replace(new_notes, '^\s+|\s+$', '', 'g'), '');
  begin
    select * into m from course_meetings where id = meeting for update;
    if not found or course_hidden_from_me(m.course_id) then
      raise exception 'Meeting not found.' using errcode = 'P0002', hint = 'sham:meeting_not_found';
    end if;
    if not (owns_course(m.course_id) or coalesce(my_role() = 'teacher', false)) then
      raise exception 'Only the course owner or the teacher can edit notes.' using errcode = '42501', hint = 'sham:notes_role_v2';
    end if;
    if m.status <> 'completed' then
      raise exception 'Notes can be added only to completed meetings.' using errcode = '23514', hint = 'sham:notes_completed';
    end if;
    if char_length(cleaned) > 10000 then
      raise exception 'Notes can be at most 10,000 characters.' using errcode = '22001', hint = 'sham:notes_too_long';
    end if;
    update course_meetings set
      notes = cleaned,
      notes_updated_by = auth.uid(),
      notes_updated_at = now()
    where id = meeting;
  end $$;

create or replace function set_meeting_status(meeting uuid, new_status meeting_status) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    m course_meetings%rowtype;
  begin
    select * into m from course_meetings where id = meeting for update;
    if not found or course_hidden_from_me(m.course_id) then
      raise exception 'Meeting not found.' using errcode = 'P0002', hint = 'sham:meeting_not_found';
    end if;
    if not (owns_course(m.course_id) or coalesce(my_role() = 'teacher', false)) then
      raise exception 'Only the course owner or the teacher can change a meeting''s status.' using errcode = '42501', hint = 'sham:meeting_status_role_v2';
    end if;
    if new_status = m.status and new_status <> 'scheduled' then
      return; -- already done: safe retry
    end if;
    if m.status <> 'scheduled' then
      raise exception 'This meeting is already %; its status can''t change.', m.status using errcode = '23514', hint = 'sham:meeting_already_status', detail = json_build_object('status', m.status)::text;
    end if;
    if new_status = 'scheduled' then
      raise exception 'A meeting can only be marked completed or canceled.' using errcode = '22023', hint = 'sham:meeting_status_values';
    end if;
    if new_status = 'completed' and m.starts_at > now() then
      raise exception 'A meeting can be marked completed only after it has started.' using errcode = '23514', hint = 'sham:complete_before_start';
    end if;
    update course_meetings
      set status = new_status, status_changed_by = auth.uid(), status_changed_at = now()
      where id = meeting;
  end $$;

create or replace function set_user_role(target uuid, new_role user_role) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    old_role user_role;
    old_access access_status;
    target_name text;
    owned int;
    titles text;
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can change roles' using errcode = '42501', hint = 'sham:only_teacher_roles_v2';
    end if;
    if new_role is null or new_role not in ('student', 'mentor') then
      raise exception 'Users can only be switched between student and mentor' using errcode = '42501', hint = 'sham:roles_student_mentor';
    end if;

    -- Lock the target's profile before counting their courses. ARU-9's change_course_owner() locks the new
    -- owner's profile row too, so the two serialize and can never leave a student owning a course.
    select role, full_name, access_status into old_role, target_name, old_access from profiles where id = target for update;
    if not found then
      raise exception 'User not found' using errcode = 'P0002', hint = 'sham:user_not_found';
    end if;
    if old_access <> 'approved' then
      raise exception 'Accept % first.', target_name using errcode = '23514', hint = 'sham:accept_first', detail = json_build_object('name', target_name)::text;
    end if;
    if old_role not in ('student', 'mentor') then
      raise exception 'The teacher''s role can''t be changed' using errcode = '42501', hint = 'sham:teacher_role_locked_v2';
    end if;
    if old_role = new_role then
      return; -- already done (safe retry)
    end if;

    if new_role = 'student' then
      select count(*), string_agg(title, ', ' order by title) into owned, titles
      from courses where created_by = target;
      if owned > 0 then
        raise exception '% owns % course(s): %. Reassign them first', target_name, owned, titles
          using errcode = '23514', hint = 'sham:owner_owns_courses_titles_v2', detail = json_build_object('name', target_name, 'count', owned, 'titles', titles)::text;
      end if;
    end if;

    update profiles
      set role = new_role, is_accountant = case when new_role = 'mentor' then is_accountant else false end
      where id = target;
  end $$;

create or replace function update_meeting(meeting uuid, new_starts_at timestamptz, new_topic text, new_location text)
  returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    m course_meetings%rowtype;
    moved boolean;
  begin
    select * into m from course_meetings where id = meeting for update;
    if not found or course_hidden_from_me(m.course_id) then
      raise exception 'Meeting not found.' using errcode = 'P0002', hint = 'sham:meeting_not_found';
    end if;
    if not (owns_course(m.course_id) or coalesce(my_role() = 'teacher', false)) then
      raise exception 'Only the course owner or the teacher can edit a meeting.' using errcode = '42501', hint = 'sham:edit_meeting_role_v2';
    end if;
    if m.status <> 'scheduled' then
      raise exception 'This meeting is already %; it can''t be edited.', m.status using errcode = '23514', hint = 'sham:meeting_already_edit', detail = json_build_object('status', m.status)::text;
    end if;
    if new_starts_at is null then
      raise exception 'Pick a date and start time.' using errcode = '22023', hint = 'sham:pick_date';
    end if;
    moved := new_starts_at is distinct from m.starts_at;
    if moved and new_starts_at <= now() then
      raise exception 'Pick a time in the future.' using errcode = '23514', hint = 'sham:pick_future';
    end if;
    update course_meetings set
      starts_at = new_starts_at,
      topic = coalesce(nullif(trim(new_topic), ''), 'Meeting'),
      location = nullif(trim(new_location), ''),
      rescheduled_at = case when moved then now() else m.rescheduled_at end,
      start_notified_at = case when moved then null else m.start_notified_at end
    where id = meeting;
  end $$;

create or replace function update_meeting_listener_notes(note uuid, new_body text, publish boolean default null) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    n meeting_listener_notes%rowtype;
    cleaned text;
    flag boolean;
  begin
    select * into n from meeting_listener_notes where id = note for update;
    if not found or course_hidden_from_me(n.course_id) then
      raise exception 'Notes not found.' using errcode = 'P0002', hint = 'sham:listener_notes_not_found';
    end if;
    if n.author_id is distinct from auth.uid() then
      raise exception 'Only the author can edit these notes.' using errcode = '42501', hint = 'sham:listener_notes_author_only';
    end if;
    if not notes_writer(n.course_id) then
      raise exception 'Only the course''s listeners, its owner and the teacher can edit notes.'
        using errcode = '42501', hint = 'sham:notes_edit_role_v2';
    end if;
    cleaned := listener_notes_clean(new_body);
    flag := coalesce(publish, n.is_public);
    if cleaned = n.body and flag = n.is_public then
      return;
    end if;
    if cleaned = n.body then
      update meeting_listener_notes set is_public = flag where id = note;
    else
      update meeting_listener_notes set body = cleaned, is_public = flag, updated_at = now() where id = note;
    end if;
  end $$;
