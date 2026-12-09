-- ARU-265: delete a meeting added by mistake. The course's current owner or the teacher deletes a meeting (any
-- status, current or in Meeting history) with delete_meeting(); course_meetings keeps no delete policy (0010), so this
-- function is the only way. Run after 0097. Adds one function; no table, policy or row is changed.
--
-- What goes with the meeting (on delete cascade, unchanged): meeting_attendance, meeting_listener_notes,
-- homework_assignments and, through the assignment, homework_reminders. A meeting whose assignment has any homework
-- (any status, from a current or a removed listener) is refused: listeners' sent work is never deleted, and
-- homework.assignment_id doesn't cascade.
create function delete_meeting(meeting uuid) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    m course_meetings%rowtype;
  begin
    -- Lock the row so a concurrent status change or homework assignment waits for the delete.
    select * into m from course_meetings where id = meeting for update;
    -- Unknown, hidden or another workspace's meeting: it doesn't exist for the caller (the app treats it as done).
    if not found or course_hidden_from_me(m.course_id) then
      raise exception 'Meeting not found.' using errcode = 'P0002', hint = 'sham:meeting_not_found';
    end if;
    if not (owns_course(m.course_id) or coalesce(my_role() = 'teacher', false)) then
      raise exception 'Only the course''s owner or the teacher can delete a meeting.'
        using errcode = '42501', hint = 'sham:meeting_delete_role';
    end if;
    -- Lock the assignment too, so homework sent at the same moment either blocks the delete or is refused by its FK.
    perform 1 from homework_assignments a where a.meeting_id = meeting for update;
    if exists (
      select 1 from homework h
      where h.assignment_id in (select a.id from homework_assignments a where a.meeting_id = meeting)
    ) then
      raise exception 'Listeners have sent homework for this meeting, so it can''t be deleted.'
        using errcode = '23514', hint = 'sham:meeting_delete_has_homework';
    end if;
    delete from course_meetings where id = meeting;
  end $$;

revoke execute on function delete_meeting(uuid) from public, anon;
grant execute on function delete_meeting(uuid) to authenticated;
