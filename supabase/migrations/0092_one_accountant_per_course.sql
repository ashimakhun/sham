-- ARU-232: one accountant per paid course. A paid course (0032) is handled by at most one accountant, the one who
-- selected (or took) it; an accountant sees and changes the payments, exemptions, requests and proofs of their own
-- courses only. The teacher is unchanged. Run after 0091. Adds a column, two functions and four triggers; replaces
-- can_manage_payment() (0039) and two course_billing policies (0032). Deletes nothing.
--
--   * course_billing.accountant_id: the course's accountant, null = no accountant («без бухгалтера»). Account
--     deletion clears it (on delete set null). Clients never write it: only the functions and triggers below do.
--   * select_paid_course() / take_paid_course(): select an unpaid course, take a free one. Another accountant's
--     course is refused with sham:billing_taken (also when two accountants are at it at the same moment).
--   * Unselect (delete) and period changes (update): only the course's own accountant; the teacher still changes any
--     period and still can't unselect. Unselecting a course that isn't yours raises sham:billing_unselect_not_yours.
--   * can_manage_payment(): accountants only for their own courses. It also decides payment requests (0047) and the
--     proofs (can_read_payment_proof(), 0047), so all four follow.
--   * The course becomes free when its accountant stops being an approved mentor accountant (set_accountant() off,
--     set_user_role() to student, any other status change), and when they lose access to a hidden course (ARU-40):
--     removed from its listeners, or the course gets another owner and they aren't a listener. Done by triggers, so
--     the 0053 / 0088 function bodies stay as they are.

-- 1. The column, and today's paid courses (AC 12): the accountant who selected it, if they still are an approved
--    mentor accountant of the course's workspace and can see the course; otherwise free.
alter table course_billing add column accountant_id uuid references profiles (id) on delete set null;
create index course_billing_accountant_idx on course_billing (accountant_id);

-- True when `person` is an approved mentor accountant who can see `course` (same workspace; a hidden course only for
-- its owner and listeners). Mirrors is_accountant() (0032) and course_hidden_from_me() (0059) for another person.
create function can_handle_billing(course uuid, person uuid) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select exists (
      select 1 from courses c
      join profiles p on p.id = person
      where c.id = course
        and p.access_status = 'approved' and p.role = 'mentor' and p.is_accountant
        and p.workspace_id = c.workspace_id
        and (not c.hidden or c.created_by = person
             or exists (select 1 from course_members m where m.course_id = c.id and m.user_id = person))
    )
  $$;
revoke execute on function can_handle_billing(uuid, uuid) from public, anon, authenticated;

alter table course_billing disable trigger user;
update course_billing set accountant_id = selected_by where selected_by is not null and can_handle_billing(course_id, selected_by);
alter table course_billing enable trigger user;

-- The workspace guard (0059) also checks the accountant.
drop trigger zz_workspace_guard on course_billing;
create trigger zz_workspace_guard before insert or update or delete on course_billing
  for each row execute function workspace_guard('course_id', 'selected_by', 'accountant_id');

-- 2. A new paid course is handled by the accountant who selected it. Rows written directly by the database (seed data,
--    tests) get their selector too when they could handle it.
create function course_billing_set_accountant() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  begin
    if new.accountant_id is null and new.selected_by is not null and can_handle_billing(new.course_id, new.selected_by) then
      new.accountant_id := new.selected_by;
    end if;
    return new;
  end $$;
revoke execute on function course_billing_set_accountant() from public, anon, authenticated;
create trigger course_billing_set_accountant before insert on course_billing
  for each row execute function course_billing_set_accountant();

-- 3. AC 4: an app unselect of a course that isn't the caller's is refused with a readable error, not a silent 0-row
--    delete. Deletes that cascade from a course (pg_trigger_depth() > 1) and the database's own deletes (workspace
--    deletion, service role) aren't app calls.
create function course_billing_before_delete() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  begin
    if coalesce(current_setting('role', true), 'none') in ('authenticated', 'anon') and pg_trigger_depth() = 1
       and old.accountant_id is distinct from auth.uid() then
      raise exception 'Only this course''s accountant can remove it from paid courses.' using errcode = '42501',
        hint = 'sham:billing_unselect_not_yours';
    end if;
    return old;
  end $$;
revoke execute on function course_billing_before_delete() from public, anon, authenticated;
create trigger course_billing_before_delete before delete on course_billing
  for each row execute function course_billing_before_delete();

-- 4. Policies. Reading stays open to every accountant (Select courses shows who handles each course). Insert stays as
--    in 0032 (the trigger above sets the accountant); the app uses select_paid_course(). Delete: any accountant reaches
--    the row, and the trigger above refuses it unless it is theirs. Update (the period): own accountant or teacher.
drop policy "accountants and the teacher change periods" on course_billing;
create policy "own accountant and the teacher change periods" on course_billing for update to authenticated
  using ((is_accountant() and accountant_id = auth.uid()) or coalesce(my_role() = 'teacher', false))
  with check ((is_accountant() and accountant_id = auth.uid()) or coalesce(my_role() = 'teacher', false));

-- 5. Select and take (AC 1-3, AC 5). Both lock: a concurrent second caller waits and then gets billing_taken.
create function select_paid_course(course uuid, start_day int, end_day int) returns void
  language plpgsql security definer set search_path = public
  as $$
  begin
    if not is_accountant() then
      raise exception 'Only accountants select paid courses.' using errcode = '42501', hint = 'sham:billing_accountant_only';
    end if;
    if course is null or not exists (select 1 from courses where id = course) or course_hidden_from_me(course) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    begin
      insert into course_billing (course_id, start_day, end_day, selected_by, accountant_id)
        values (course, start_day, end_day, auth.uid(), auth.uid());
    exception when unique_violation then
      -- Selecting a course that is already yours is a no-op (safe retry, ARU-242); its period is kept.
      if (select accountant_id from course_billing where course_id = course) = auth.uid() then
        return;
      end if;
      raise exception 'Another accountant already handles this course.' using errcode = '23505', hint = 'sham:billing_taken';
    end;
  end $$;
revoke execute on function select_paid_course(uuid, int, int) from public, anon;
grant execute on function select_paid_course(uuid, int, int) to authenticated;

-- Take a free paid course. selected_by / selected_at stay (history); the period and all payments stay. Taking a
-- course that is already yours is a no-op (safe retry).
create function take_paid_course(course uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    b course_billing%rowtype;
  begin
    if not is_accountant() then
      raise exception 'Only accountants select paid courses.' using errcode = '42501', hint = 'sham:billing_accountant_only';
    end if;
    if course is null or course_hidden_from_me(course) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    select * into b from course_billing where course_id = course for update;
    if not found then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if b.accountant_id = auth.uid() then
      return;
    end if;
    if b.accountant_id is not null then
      raise exception 'Another accountant already handles this course.' using errcode = '23505', hint = 'sham:billing_taken';
    end if;
    update course_billing set accountant_id = auth.uid() where course_id = course;
  end $$;
revoke execute on function take_paid_course(uuid) from public, anon;
grant execute on function take_paid_course(uuid) to authenticated;

-- 6. AC 8: payments, exemptions, requests and proofs of a course: its own accountant and the teacher.
create or replace function can_manage_payment(course uuid, member uuid) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select (
        coalesce(my_role() = 'teacher', false) and exists (select 1 from course_billing b where b.course_id = course)
        or is_accountant() and exists (select 1 from course_billing b where b.course_id = course and b.accountant_id = auth.uid())
      )
      and exists (select 1 from course_members m where m.course_id = course and m.user_id = member)
  $$;

-- 7. Losing a course (AC 10, AC 11): the course stays paid with its period and history, and becomes free.
--    a. The accountant is no longer an approved mentor accountant (Accountant off, made a student, any status change).
create function profiles_release_billing() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  begin
    if not (new.is_accountant and new.role = 'mentor' and new.access_status = 'approved')
       or new.workspace_id is distinct from old.workspace_id then
      update course_billing set accountant_id = null where accountant_id = new.id;
    end if;
    return null;
  end $$;
revoke execute on function profiles_release_billing() from public, anon, authenticated;
create trigger profiles_release_billing after update of is_accountant, role, access_status, workspace_id on profiles
  for each row when (old.is_accountant) execute function profiles_release_billing();

--    b. Removed from a hidden course's listeners (remove_listener(), 0088) without being its owner.
create function course_members_release_billing() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  begin
    update course_billing set accountant_id = null
      where course_id = old.course_id and accountant_id = old.user_id
        and not can_handle_billing(old.course_id, old.user_id);
    return null;
  end $$;
revoke execute on function course_members_release_billing() from public, anon, authenticated;
create trigger course_members_release_billing after delete on course_members
  for each row execute function course_members_release_billing();

--    c. A hidden course gets another owner (change_course_owner(), 0088) and its accountant isn't a listener.
create function courses_release_billing() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  begin
    update course_billing set accountant_id = null
      where course_id = new.id and accountant_id is not null
        and not can_handle_billing(new.id, accountant_id);
    return null;
  end $$;
revoke execute on function courses_release_billing() from public, anon, authenticated;
create trigger courses_release_billing after update of created_by, hidden on courses
  for each row when (new.hidden) execute function courses_release_billing();
