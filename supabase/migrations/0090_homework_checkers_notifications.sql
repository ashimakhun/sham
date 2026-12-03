-- ARU-224: homework checkers, part 2. The "Homework submitted" push, the mentors' daily 18:00 "to check" count and a
-- meeting's Homework sent list (with its Remind button) follow the course's checkers (0088, ARU-223).
--
--   1. homework_submitted_recipient(homework) (0045): one row per recipient. A course with checkers (at least one
--      course_homework_checkers row): every checker. A course with no checker rows: its owner, as before. Every
--      recipient as before: Approved, a teacher or mentor, never the sender; and of the course's workspace. With
--      checker rows but nobody who qualifies (the only checker is the sender), nobody: the owner is not a fallback.
--   2. claim_daily_homework_reminders() (0086): a mentor's to_check counts only submitted homework, not their own, of
--      courses where they are a checker, or courses they own that have no checkers. The teacher's count is unchanged
--      (every submitted homework of the workspace). Everything else in the function is 0086's, word for word.
--   3. can_see_homework_sent(course) (0083) is turned round: the teacher, the course's owner and the course's checkers
--      (checks_course_homework(), 0088). Before: the teacher, the owner and mentors who are NOT listeners. So
--      homework_sent_list(), homework_reminder_status(), remind_missing_homework() and the homework_reminders read
--      rule, which all call it, follow.
--   4. remind_missing_homework(assignment): someone not allowed gets the new sham:homework_reminder_checkers_only (the
--      old sham:homework_reminder_not_allowed text names "mentors who aren't listeners", which is no longer true; its
--      catalog text stays, ARU-111). A checker is also a listener, so the sender is left out: the returned number and
--      the "nobody is missing" check count the missing listeners other than the caller.
--   5. homework_reminder_recipients(reminder): the reminder's sender is never a recipient (nobody is notified about
--      their own action).
--
-- Only functions are replaced (create or replace, so every grant stays): no table, policy, trigger, cron job or row
-- changes. "Homework sent: x of y" (assignment_sent_counts(), 0056) is untouched. No Edge Function changes: the
-- homework-submitted function already sends one push per returned row. Needs 0045, 0083, 0086 and 0088.

-- 1. AC 1 / AC 2: who gets "New homework to check" for one homework, computed when the Edge Function asks.
create or replace function homework_submitted_recipient(homework uuid)
  returns table (course_title text, assignment_title text, sender_name text, user_id uuid)
  language sql stable security definer set search_path = public
  as $$
    select c.title, a.title, s.full_name, p.id
    from homework h
    join homework_assignments a on a.id = h.assignment_id
    join courses c on c.id = h.course_id
    join profiles s on s.id = h.student_id
    join profiles p on p.workspace_id = c.workspace_id
    where h.id = homework_submitted_recipient.homework
      and p.access_status = 'approved'
      and p.role in ('teacher', 'mentor')
      and p.id <> h.student_id
      and (
        exists (select 1 from course_homework_checkers k where k.course_id = c.id and k.user_id = p.id)
        or (
          p.id = c.created_by
          and not exists (select 1 from course_homework_checkers k where k.course_id = c.id)
        )
      )
    order by p.id
  $$;
revoke execute on function homework_submitted_recipient(uuid) from public, anon, authenticated;
grant execute on function homework_submitted_recipient(uuid) to service_role;

-- 2. AC 3 / AC 4: the daily reminder. 0086 with the "to check" count split by role:
--   teacher: every submitted homework of the workspace that isn't their own (as 0086: for the teacher its
--     hidden-course condition was always true).
--   mentor: submitted homework, not their own, of a course of the workspace where they are a checker, or that they
--     own and that has no checker rows. An owner and a checker are participants, so a hidden course counts for them
--     (the hidden-course rule of 0086 held for them too). Homework with no course (none since ARU-14) would count
--     for the teacher only, as only the teacher can read it since 0088.
create or replace function claim_daily_homework_reminders(at_time timestamptz default now())
  returns table (user_id uuid, to_send integer, to_check integer)
  language plpgsql security definer set search_path = public
  as $$
  begin
    return query
    with zones as materialized (
      select z.name from pg_timezone_names z
    ),
    local_now as materialized (
      select
        p.id,
        p.role,
        p.workspace_id,
        (at_time at time zone coalesce(k.name, 'Asia/Almaty')) as local_ts
      from profiles p
      left join zones k on k.name = p.time_zone
      where p.access_status = 'approved'
        and p.workspace_id is not null
    ),
    due as materialized (
      select l.id, l.role, l.workspace_id, l.local_ts::date as local_day
      from local_now l
      left join notification_settings s on s.user_id = l.id
      left join daily_homework_reminders d on d.user_id = l.id
      where l.local_ts::time >= time '18:00'
        and l.local_ts::time < time '18:15'
        and coalesce(s.notify_daily_homework, true)
        and (d.local_day is null or d.local_day < l.local_ts::date)
        and exists (select 1 from push_devices pd where pd.user_id = l.id)
    ),
    counted as materialized (
      select
        d.id,
        d.local_day,
        case when d.role in ('student', 'mentor') then (
          select count(*)::int
          from homework_assignments a
          join courses c on c.id = a.course_id and c.workspace_id = d.workspace_id
          join course_members m on m.course_id = a.course_id and m.user_id = d.id
          where not exists (select 1 from homework h where h.assignment_id = a.id and h.student_id = d.id)
        ) else 0 end as to_send,
        case
          when d.role = 'teacher' then (
            select count(*)::int
            from homework h
            where h.status = 'submitted'
              and h.workspace_id = d.workspace_id
              and h.student_id <> d.id
          )
          when d.role = 'mentor' then (
            select count(*)::int
            from homework h
            join courses c on c.id = h.course_id and c.workspace_id = d.workspace_id
            where h.status = 'submitted'
              and h.workspace_id = d.workspace_id
              and h.student_id <> d.id
              and (
                exists (select 1 from course_homework_checkers k where k.course_id = c.id and k.user_id = d.id)
                or (
                  c.created_by = d.id
                  and not exists (select 1 from course_homework_checkers k where k.course_id = c.id)
                )
              )
          )
          else 0
        end as to_check
      from due d
    ),
    claimed as (
      insert into daily_homework_reminders as r (user_id, local_day, sent_at)
      select c.id, c.local_day, at_time
      from counted c
      where c.to_send > 0 or c.to_check > 0
      on conflict on constraint daily_homework_reminders_pkey do update
        set local_day = excluded.local_day, sent_at = excluded.sent_at
        where r.local_day < excluded.local_day
      returning r.user_id
    )
    select c.id, c.to_send, c.to_check
    from counted c
    join claimed x on x.user_id = c.id
    order by c.id;
  end $$;
revoke execute on function claim_daily_homework_reminders(timestamptz) from public, anon, authenticated;
grant execute on function claim_daily_homework_reminders(timestamptz) to service_role;

-- 3. AC 5: who reads a meeting's Homework sent list and its reminders, and may send one: the rule of
-- checks_course_homework() (0088): the teacher, the course's owner or a mentor checker of the course, the course not
-- hidden from them. As 0083: an Approved account, and a course that exists in their own workspace.
create or replace function can_see_homework_sent(course uuid) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select coalesce(
      is_approved()
      and exists (select 1 from courses c where c.id = course and c.workspace_id = my_workspace())
      and checks_course_homework(course),
      false)
  $$;
revoke execute on function can_see_homework_sent(uuid) from public, anon;
grant execute on function can_see_homework_sent(uuid) to authenticated;

-- 4. AC 5: send the reminder. 0083 with the new refusal, and the caller left out of the missing listeners (a checker
-- is a listener, and may not have sent their own homework yet).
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
        using errcode = '42501', hint = 'sham:homework_reminder_checkers_only';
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
revoke execute on function remind_missing_homework(uuid) from public, anon;
grant execute on function remind_missing_homework(uuid) to authenticated;

-- 5. AC 5: who gets the push for a reminder: 0083, minus the reminder's sender.
create or replace function homework_reminder_recipients(reminder uuid)
  returns table (user_id uuid, assignment_title text, course_title text)
  language sql stable security definer set search_path = public
  as $$
    select m.user_id, a.title, c.title
    from homework_reminders r
    join homework_assignments a on a.id = r.assignment_id
    join courses c on c.id = a.course_id
    join course_members m on m.course_id = a.course_id
    join profiles p on p.id = m.user_id
    where r.id = reminder
      and r.sent_at > now() - interval '1 hour'
      and p.access_status = 'approved'
      and p.workspace_id = c.workspace_id
      and m.user_id is distinct from r.sent_by
      and not exists (select 1 from homework h where h.assignment_id = a.id and h.student_id = m.user_id)
    order by m.user_id
  $$;
revoke execute on function homework_reminder_recipients(uuid) from public, anon, authenticated;
grant execute on function homework_reminder_recipients(uuid) to service_role;
