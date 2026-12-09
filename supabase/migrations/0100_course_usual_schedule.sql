-- ARU-268: the course's usual schedule ("Mon and Wed, 19:00"), one line of free text the course owner, and the teacher
-- on any course in their workspace (hidden ones too), writes on Edit course. Shown on Course details under the owner's
-- name. Information only: nothing reads it to create meetings or reminders.
--   * new nullable column courses.usual_schedule (null = none), at most 100 characters;
--   * existing rows get null; it is read under the existing courses policies (no policy or grant on a table changes);
--   * `courses` has no update grant (0003), so the change goes through set_course_schedule(), with the same checks as
--     set_course_title() (0097):
--       - not found, hidden from me, or in another workspace -> "Course not found.";
--       - not approved, or neither the owner nor the teacher -> "Only the course owner can change its schedule.";
--       - longer than 100 characters after trimming -> "The usual schedule can be at most 100 characters.";
--       - empty or only spaces -> stored as null (removes the schedule);
--       - an unchanged value (after trimming) returns without writing (safe retry).
-- Deletes nothing.

alter table courses add column if not exists usual_schedule text;
alter table courses drop constraint if exists courses_usual_schedule_length;
alter table courses add constraint courses_usual_schedule_length
  check (usual_schedule is null or char_length(usual_schedule) <= 100);

create or replace function set_course_schedule(course uuid, schedule text) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    c courses%rowtype;
    -- Leading and trailing spaces, tabs and line breaks go, as JavaScript's trim() does in the app.
    trimmed text := regexp_replace(coalesce(schedule, ''), '^\s+|\s+$', '', 'g');
    next_value text;
  begin
    select * into c from courses where id = course for update;
    -- course_hidden_from_me() is false for the teacher, so the teacher reaches hidden courses too.
    if not found or course_hidden_from_me(c.id) then
      raise exception 'Course not found.' using errcode = 'P0002', hint = 'sham:course_not_found';
    end if;
    if not is_approved() or (c.created_by is distinct from auth.uid() and my_role() is distinct from 'teacher') then
      raise exception 'Only the course owner can change its schedule.'
        using errcode = '42501', hint = 'sham:course_schedule_owner_only';
    end if;
    if char_length(trimmed) > 100 then
      raise exception 'The usual schedule can be at most 100 characters.'
        using errcode = '23514', hint = 'sham:course_schedule_too_long';
    end if;
    next_value := nullif(trimmed, '');
    if next_value is not distinct from c.usual_schedule then
      return; -- unchanged: always allowed, safe retry
    end if;
    update courses set usual_schedule = next_value where id = course;
  end $$;
revoke execute on function set_course_schedule(uuid, text) from public, anon;
grant execute on function set_course_schedule(uuid, text) to authenticated;
