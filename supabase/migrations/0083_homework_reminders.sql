-- ARU-193: a meeting's homework: who sent and who didn't, and one push reminder to everyone who didn't, at most once
-- every 24 hours per homework.
--
-- Who may read the names or send a reminder (AC 10) is the app's canSeeAttendance() rule, checked here on the server
-- by can_see_homework_sent(): the teacher, the course's owner, or a mentor who is NOT a listener of the course, for a
-- course of their own workspace that isn't hidden from them. This is deliberately tighter than the attendance read
-- policy (0019), which lets every mentor read: a mentor who listens to the course gets nothing here.
--
--   1. can_see_homework_sent(course): the rule above, used by everything below.
--   2. homework_sent_list(assignment): the course's current listeners (every course_members row, the same set
--      assignment_sent_counts() counts in 0056) with their name and whether they sent homework for the assignment.
--      No rows for anyone else.
--   3. homework_reminders (assignment, course, who sent it, when): workspace pattern of 0059 (workspace_id,
--      restrictive policy, zz_workspace_guard). Select for the same people; no insert, update or delete from the app.
--   4. homework_reminder_status(assignment): the last reminder's time, when the next one is possible and whether one
--      can be sent now, by the server's clock (so a phone with a wrong clock can't offer the button early).
--   5. remind_missing_homework(assignment): checks the caller, the course and the meeting, takes a lock so two calls
--      at the same moment can't both pass, refuses within 24 hours of the last reminder, records the reminder and
--      returns how many listeners are missing at that moment (with or without push, AC 8).
--   6. An after-insert trigger queues one pg_net POST {"reminder_id": "<id>"} to the Edge Function
--      homework-reminder-notifications (URL and secret from Vault, as 0038); homework_reminder_recipients(reminder)
--      tells it who to push: the missing listeners whose account is Approved (as new_homework_recipients(), 0040).
--
-- Changes no existing table, policy, function or row; homework stays readable exactly as before. Not in the realtime
-- publication (the screen reloads when it opens). No cron job. Needs 0056, 0059 and 0069.
-- Setup (Vault secrets, function secret, deploy): README -> Notification functions -> Homework reminders.

-- pg_net, only where the server offers it and it isn't there yet (without it the trigger just logs a warning).
do $$
begin
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
exception when others then
  raise warning 'pg_net could not be enabled (%); homework reminders stay off until it is.', sqlerrm;
end $$;

-- 1. AC 10: the teacher, the course's owner, or a mentor with no course_members row for the course; Approved account
-- (my_role() and is_approved() are null / false for waiting, declined and deactivated accounts), own workspace, and
-- the course not hidden from them (course_hidden_from_me() also covers another workspace's course, 0059).
create function can_see_homework_sent(course uuid) returns boolean
  language sql stable security definer set search_path = public
  as $$
    select coalesce(
      is_approved()
      and exists (select 1 from courses c where c.id = course and c.workspace_id = my_workspace())
      and not course_hidden_from_me(course)
      and (
        my_role() = 'teacher'
        or exists (select 1 from courses c where c.id = course and c.created_by = auth.uid())
        or (
          my_role() = 'mentor'
          and not exists (select 1 from course_members m where m.course_id = course and m.user_id = auth.uid())
        )
      ),
      false)
  $$;
revoke execute on function can_see_homework_sent(uuid) from public, anon;
grant execute on function can_see_homework_sent(uuid) to authenticated;

-- 2. AC 2 / AC 3: one row per current listener, sorted by name. "Sent" is the tile's rule: any homework for the
-- assignment, checked or not. Former listeners aren't listed. Security definer (it reads every listener's homework),
-- so the access rule is inside; anyone not allowed just gets no rows.
create function homework_sent_list(assignment uuid)
  returns table (user_id uuid, full_name text, sent boolean)
  language sql stable security definer set search_path = public
  as $$
    select
      m.user_id,
      p.full_name,
      exists (select 1 from homework h where h.assignment_id = a.id and h.student_id = m.user_id)
    from homework_assignments a
    join course_members m on m.course_id = a.course_id
    join profiles p on p.id = m.user_id
    where a.id = assignment
      and can_see_homework_sent(a.course_id)
    order by p.full_name, m.user_id
  $$;
revoke execute on function homework_sent_list(uuid) from public, anon;
grant execute on function homework_sent_list(uuid) to authenticated;

-- 3. The reminders. course_id is always the assignment's course (set by remind_missing_homework(); the app can't
-- write here), kept on the row for the workspace guard and the policy. Rows go with the assignment, the course or the
-- workspace; a deleted sender leaves the row with no sender.
create table homework_reminders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default default_workspace() references workspaces (id),
  assignment_id uuid not null references homework_assignments (id) on delete cascade,
  course_id uuid not null references courses (id) on delete cascade,
  sent_by uuid references profiles (id) on delete set null,
  sent_at timestamptz not null default now()
);
create index homework_reminders_assignment_idx on homework_reminders (assignment_id, sent_at desc);
create index homework_reminders_course_idx on homework_reminders (course_id);
create index homework_reminders_workspace_idx on homework_reminders (workspace_id);

alter table homework_reminders enable row level security;
revoke all on homework_reminders from anon, authenticated;
grant select on homework_reminders to authenticated;

create policy "reminders readable by who sees the homework sent list" on homework_reminders for select to authenticated
  using (can_see_homework_sent(course_id));
create policy "workspace: only my workspace" on homework_reminders as restrictive for select to authenticated
  using (workspace_id = (select my_workspace()));
create trigger zz_workspace_guard before insert or update or delete on homework_reminders
  for each row execute function workspace_guard('course_id', 'sent_by');

-- 4. AC 6: what the screen shows instead of the button, by the server's clock. One row, with nulls and
-- can_remind = true when no reminder was sent yet; no rows for anyone not allowed.
create function homework_reminder_status(assignment uuid)
  returns table (sent_at timestamptz, next_at timestamptz, can_remind boolean)
  language sql stable security definer set search_path = public
  as $$
    select
      r.sent_at,
      r.sent_at + interval '24 hours',
      r.sent_at is null or r.sent_at <= now() - interval '24 hours'
    from homework_assignments a
    left join lateral (
      select max(hr.sent_at) as sent_at from homework_reminders hr where hr.assignment_id = a.id
    ) r on true
    where a.id = assignment
      and can_see_homework_sent(a.course_id)
  $$;
revoke execute on function homework_reminder_status(uuid) from public, anon;
grant execute on function homework_reminder_status(uuid) to authenticated;

-- 5. AC 5, 6, 9, 10: send the reminder. Returns the number of listeners who haven't sent at this moment.
create function remind_missing_homework(assignment uuid) returns integer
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
      raise exception 'Only the course owner, the teacher and mentors who aren''t listeners of the course can send a homework reminder.'
        using errcode = '42501', hint = 'sham:homework_reminder_not_allowed';
    end if;
    if v_status is distinct from 'completed' then
      raise exception 'A reminder can only be sent for a completed meeting.'
        using errcode = '55000', hint = 'sham:homework_reminder_not_completed';
    end if;

    -- AC 6: one call at a time for this homework. The second of two parallel calls waits here, then sees the first
    -- one's row (each statement reads what is committed by then) and is refused below.
    perform pg_advisory_xact_lock(hashtextextended('homework_reminder:' || assignment::text, 0));

    select max(r.sent_at) into v_last from homework_reminders r where r.assignment_id = assignment;
    if v_last is not null and v_last > clock_timestamp() - interval '24 hours' then
      raise exception 'A reminder was already sent for this homework in the last 24 hours.'
        using errcode = '55000', hint = 'sham:homework_reminder_too_soon';
    end if;

    -- AC 9: who is missing right now (the tile's listener set, AC 2).
    select count(*)::int into v_missing
      from course_members m
      where m.course_id = v_course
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

-- 6a. AC 7, 8, 9: who gets the push for a reminder, computed when the Edge Function asks (seconds after the
-- reminder): the course's current listeners who still haven't sent, Approved accounts of the course's workspace only
-- (ANALYSIS note 2). The Homework due soon switch and "no phone registered" are the push sender's job (push.ts).
-- Only for a reminder sent in the last hour, so an old id can never push again. Service role only.
create function homework_reminder_recipients(reminder uuid)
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
      and not exists (select 1 from homework h where h.assignment_id = a.id and h.student_id = m.user_id)
    order by m.user_id
  $$;
revoke execute on function homework_reminder_recipients(uuid) from public, anon, authenticated;
grant execute on function homework_reminder_recipients(uuid) to service_role;

-- 6b. After each recorded reminder, queue one POST {"reminder_id": "<id>"} with "Authorization: Bearer <secret>" and
-- a 5 s timeout. The URL and the secret come from Vault; if either is missing nothing is queued. Everything is inside
-- its own exception block, so no failure here can make the reminder fail. pg_net sends once and never retries.
create function homework_reminders_notify() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  declare
    v_url text;
    v_secret text;
  begin
    begin
      select decrypted_secret into v_url from vault.decrypted_secrets where name = 'homework_reminder_notify_url' limit 1;
      select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'homework_reminder_notify_secret' limit 1;
      if coalesce(v_url, '') <> '' and coalesce(v_secret, '') <> '' then
        perform net.http_post(
          url := v_url,
          body := jsonb_build_object('reminder_id', new.id),
          params := '{}'::jsonb,
          headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
          timeout_milliseconds := 5000
        );
      end if;
    exception when others then
      raise warning 'homework reminder % not queued: % %', new.id, sqlstate, sqlerrm;
    end;
    return null;
  end $$;
revoke execute on function homework_reminders_notify() from public, anon, authenticated;

create trigger homework_reminders_notify after insert on homework_reminders
  for each row execute function homework_reminders_notify();
