-- ARU-264: the course owner or the teacher adds a meeting that already happened, so it is recorded in the course
-- history. The app inserts it with status 'completed' and a start at or before now(); this migration:
--   * adds a second permissive insert policy for that case (same people as "owner or teacher schedules meetings",
--     0010). The restrictive hidden-course (0019) and completed-course (0082) policies and the completed-course and
--     workspace triggers keep applying to it, as to every insert;
--   * adds a BEFORE INSERT trigger. For a completed insert: a start after now() (database clock; a device clock that
--     is ahead) is refused with sham:past_meeting_in_future, otherwise the status change and the homework check are
--     stamped as done by the caller now (so the meeting goes straight to MEETING HISTORY, ARU-60), and
--     start_notified_at is set too (the meeting-start push was dropped in 0072; the phone's local reminders skip
--     anything that isn't Scheduled). For a scheduled insert the homework check fields are cleared, whatever the
--     insert says (the status-change fields stay refused by the 0010 policy).
--   The trigger only acts on inserts by the app roles (authenticated, anon); rows written by the service role or an
--   admin (data fixes, seeds) are stored as given, as before.
-- A canceled insert is still refused (no policy allows it). No table or column changes; existing rows are untouched.

create policy "owner or teacher adds a past meeting" on course_meetings for insert to authenticated with check (
  (owns_course(course_id) or my_role() = 'teacher')
  and created_by = auth.uid()
  and status = 'completed'
  and starts_at <= now()
);

create function course_meetings_new_past() returns trigger
  language plpgsql set search_path = public
  as $$
  begin
    if current_user not in ('authenticated', 'anon') then
      return new;
    end if;
    if new.status = 'completed' then
      if new.starts_at > now() then
        raise exception 'This meeting is in the future. Pick a time in the past to add it to the history.'
          using errcode = '23514', hint = 'sham:past_meeting_in_future';
      end if;
      new.status_changed_by := auth.uid();
      new.status_changed_at := now();
      new.homework_checked_by := auth.uid();
      new.homework_checked_at := now();
      new.start_notified_at := now();
    elsif new.status = 'scheduled' then
      new.homework_checked_by := null;
      new.homework_checked_at := null;
    end if;
    return new;
  end $$;
revoke execute on function course_meetings_new_past() from public, anon, authenticated;

create trigger course_meetings_new_past before insert on course_meetings
  for each row execute function course_meetings_new_past();
