-- ARU-235: a listener answers "attended" or "didn't attend". Adds meeting_attendance.attended (existing marks become
-- "attended"; no row = not answered) and set_attendance(); mark_attendance() now also turns a "no" back into "yes"
-- for older app versions. unmark_attendance() is unchanged (older apps: back to "not answered"). Run after 0091.
-- Changes no read policy; deletes nothing.

alter table meeting_attendance add column attended boolean not null default true;

-- The caller's own answer for a meeting, with the same checks and errors as mark_attendance() (0053). Repeating the
-- same answer changes nothing (marked_at stays, so no extra live event). A null answer is refused.
create function set_attendance(meeting uuid, attended boolean) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    m course_meetings%rowtype;
    answer boolean := set_attendance.attended;
  begin
    select * into m from course_meetings where id = meeting;
    if not found or course_hidden_from_me(m.course_id) then
      raise exception 'Meeting not found.' using errcode = 'P0002', hint = 'sham:meeting_not_found';
    end if;
    if not is_member(m.course_id) then
      raise exception 'Only listeners of this course can mark attendance.' using errcode = '42501', hint = 'sham:attendance_listeners_only';
    end if;
    if m.status = 'canceled' then
      raise exception 'Attendance can''t be changed for a canceled meeting.' using errcode = '23514', hint = 'sham:attendance_canceled';
    end if;
    if m.starts_at > now() then
      raise exception 'Attendance can be marked once the meeting has started.' using errcode = '23514', hint = 'sham:attendance_not_started';
    end if;
    if answer is null then
      raise exception 'Choose on or off.' using errcode = '22023', hint = 'sham:choose_on_off';
    end if;
    insert into meeting_attendance as a (meeting_id, user_id, attended) values (meeting, auth.uid(), answer)
      on conflict (meeting_id, user_id) do update set attended = excluded.attended, marked_at = now()
      where a.attended is distinct from excluded.attended;
  end $$;
revoke execute on function set_attendance(uuid, boolean) from public, anon;
grant execute on function set_attendance(uuid, boolean) to authenticated;

-- Older app versions: "I attended" after a "didn't attend" really records "attended" (same checks as 0053).
create or replace function mark_attendance(meeting uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    m course_meetings%rowtype;
  begin
    select * into m from course_meetings where id = meeting;
    if not found or course_hidden_from_me(m.course_id) then
      raise exception 'Meeting not found.' using errcode = 'P0002', hint = 'sham:meeting_not_found';
    end if;
    if not is_member(m.course_id) then
      raise exception 'Only listeners of this course can mark attendance.' using errcode = '42501', hint = 'sham:attendance_listeners_only';
    end if;
    if m.status = 'canceled' then
      raise exception 'Attendance can''t be changed for a canceled meeting.' using errcode = '23514', hint = 'sham:attendance_canceled';
    end if;
    if m.starts_at > now() then
      raise exception 'Attendance can be marked once the meeting has started.' using errcode = '23514', hint = 'sham:attendance_not_started';
    end if;
    insert into meeting_attendance as a (meeting_id, user_id) values (meeting, auth.uid())
      on conflict (meeting_id, user_id) do update set attended = true, marked_at = now() where not a.attended;
  end $$;
