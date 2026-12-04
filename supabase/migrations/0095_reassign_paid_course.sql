-- ARU-239: the teacher moves a paid course to another accountant, or to nobody («Без бухгалтера»). Run after 0094.
-- Adds one function; no table, column or policy change. Only course_billing.accountant_id changes: the period,
-- selected_by / selected_at and the whole payment history stay with the course.
--
--   * reassign_paid_course(course, accountant): teacher only (sham:billing_reassign_teacher_only). The course must still
--     be paid, in the teacher's workspace (sham:billing_reassign_not_paid). The same accountant again is a no-op (AC 4).
--     A null accountant is always allowed. Otherwise the target must be an approved mentor with Accountant on who can
--     see the course (can_handle_billing(), 0092: same workspace; a hidden course only for its owner and listeners),
--     or it is refused with sham:billing_reassign_not_accountant (AC 6).
--   * Both rows are locked: the billing row serializes with take_paid_course() / select_paid_course() / unselect (the
--     last save wins), the target's profile with set_accountant() (turned off at the same moment: refused).

create function reassign_paid_course(course uuid, accountant uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    b course_billing%rowtype;
  begin
    if my_role() is distinct from 'teacher' then
      raise exception 'Only the teacher can change a course''s accountant.' using errcode = '42501',
        hint = 'sham:billing_reassign_teacher_only';
    end if;
    select * into b from course_billing where course_id = course and workspace_id = my_workspace() for update;
    if not found then
      raise exception 'This course is no longer paid.' using errcode = 'P0002', hint = 'sham:billing_reassign_not_paid';
    end if;
    if b.accountant_id is not distinct from accountant then
      return;
    end if;
    if accountant is not null then
      perform 1 from profiles where id = accountant for update;
      if not can_handle_billing(course, accountant) then
        raise exception 'Choose an accountant from the list.' using errcode = '23514',
          hint = 'sham:billing_reassign_not_accountant';
      end if;
    end if;
    update course_billing set accountant_id = accountant where course_id = course;
  end $$;
revoke execute on function reassign_paid_course(uuid, uuid) from public, anon;
grant execute on function reassign_paid_course(uuid, uuid) to authenticated;
