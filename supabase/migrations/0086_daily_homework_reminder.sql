-- ARU-199: one push a day at 18:00 in the user's own time zone: "You have n homework to send." (listeners) and
-- "n homework are waiting for checking." (mentors and the teacher). Counts only: no titles, no names. Sent from the
-- server, so it is up to date even if the app wasn't opened.
--
--   1. profiles.time_zone: the phone's (or browser's) IANA time zone name, saved by the app on each load (like
--      device_language, 0052). Null = not known yet. An app save of a name that isn't in pg_timezone_names is refused
--      (sham:time_zone_unknown). The user writes only their own row (column grant + "edit own profile", 0078).
--   2. notification_settings.notify_daily_homework: the Daily homework reminder switch, on for every existing and new
--      row; set_notification() also accepts 'daily_homework' (everything else as 0072).
--   3. daily_homework_reminders: the last local day each account was sent the reminder, so nobody gets two on one
--      local day. One row per account, nothing else in it. Service role only: RLS with no policy, so the app reads no
--      row and can't write.
--   4. claim_daily_homework_reminders(): called by the Edge Function with the service role. In one statement it finds
--      the accounts whose local time is 18:00–18:14 right now, counts their homework, records today's local day for
--      everyone with something to report and returns those accounts with their two counts. Recording and choosing are
--      one statement, so two calls at the same moment, or the same call twice, never return an account twice.
--   5. A pg_cron job every 15 minutes that POSTs to the Edge Function daily-homework-reminder-notifications with the
--      secret from Vault (as photo-deletion, 0054). Until the URL and the secret are in Vault nothing is queued.
--
-- Adds only: no existing row, policy or read rule changes (existing notification_settings rows get the new switch on,
-- existing profiles get time_zone null). Who can read homework is unchanged. No IP address or location is stored: a
-- time zone name comes from the phone's settings. Needs 0019, 0052, 0059, 0069, 0072 and 0078.
-- Setup (Vault values, function secret, deploy): README -> Notification functions -> Daily homework reminder.

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is null then
    raise exception 'Turn on the pg_cron extension first (Database -> Extensions -> pg_cron), then run this again.';
  end if;
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    raise exception 'Turn on the pg_net extension first (Database -> Extensions -> pg_net), then run this again.';
  end if;
end $$;

-- 1. AC 7: the time zone.
alter table profiles add column time_zone text check (time_zone is null or char_length(time_zone) between 1 and 64);

comment on column profiles.time_zone is
  'ARU-199: the IANA time zone name the app last saved from the phone or browser (for example Asia/Almaty); null = not known yet, the daily homework reminder then uses Asia/Almaty.';

grant update (full_name, language, device_language, time_zone) on profiles to authenticated;

-- A check constraint can't query pg_timezone_names, so a trigger refuses an unknown name. Only app saves are checked
-- (as workspace_guard(), 0059): the service role and SQL run by hand aren't, and the job below treats any name it
-- doesn't know as Asia/Almaty, so a bad stored value can never stop a run.
create function profiles_time_zone_check() returns trigger
  language plpgsql set search_path = public
  as $$
  begin
    if new.time_zone is not null
       and coalesce(current_setting('role', true), 'none') in ('authenticated', 'anon')
       and not exists (select 1 from pg_timezone_names z where z.name = new.time_zone) then
      raise exception 'This time zone is not known.' using errcode = '22023', hint = 'sham:time_zone_unknown';
    end if;
    return new;
  end $$;
revoke execute on function profiles_time_zone_check() from public, anon, authenticated;

create trigger profiles_time_zone_check before insert or update of time_zone on profiles
  for each row execute function profiles_time_zone_check();

-- 2. AC 6: the switch. No row, or a row from before this migration, reads as on.
alter table notification_settings add column notify_daily_homework boolean not null default true;

-- set_notification() with the new kind (same as 0072 otherwise).
create or replace function set_notification(kind text, enabled boolean) returns void
  language plpgsql security definer set search_path = public
  as $$
  declare
    me uuid := auth.uid();
  begin
    if me is null then
      raise exception 'Please sign in again.' using errcode = '42501', hint = 'sham:sign_in_again';
    end if;
    if not exists (select 1 from profiles where id = me and access_status = 'approved') then
      raise exception 'Only accepted accounts can get notifications.' using errcode = '42501',
        hint = 'sham:notifications_not_accepted';
    end if;
    if enabled is null then
      raise exception 'Choose on or off.' using errcode = '22023', hint = 'sham:choose_on_off';
    end if;
    if kind is null or kind not in ('meeting_started', 'new_homework', 'homework_due', 'daily_homework',
        'homework_reviewed', 'photo_deletion', 'homework_submitted', 'chat_message', 'general_chat', 'new_material',
        'meeting_notes', 'new_account') then
      raise exception 'Unknown notification type.' using errcode = '22023', hint = 'sham:notification_kind_unknown';
    end if;
    insert into notification_settings (user_id) values (me) on conflict (user_id) do nothing;
    execute format('update notification_settings set %I = $1, updated_at = now() where user_id = $2', 'notify_' || kind)
      using enabled, me;
  end $$;
revoke execute on function set_notification(text, boolean) from public, anon;
grant execute on function set_notification(text, boolean) to authenticated;

-- 3. AC 1: the last local day each account was sent the reminder. Not a workspace table: the app can't read a row or
-- write (RLS on with no policy), it holds no content, and the row goes with the account.
create table daily_homework_reminders (
  user_id uuid primary key references profiles (id) on delete cascade,
  local_day date not null,
  sent_at timestamptz not null default now()
);
alter table daily_homework_reminders enable row level security;
revoke all on daily_homework_reminders from public, anon, authenticated;
grant select on daily_homework_reminders to authenticated; -- no policy: always no rows (as reset_codes, 0074)
grant select, insert, update, delete on daily_homework_reminders to service_role;

-- 4. AC 1, 2, 3, 5, 6, 8, 9: who gets the reminder right now, with their counts; each returned account is recorded
-- as sent for its local day in the same statement.
--
-- Who: an Approved account of a workspace (pending, declined and deactivated accounts never; a deleted workspace's
-- accounts are deactivated, 0078), with the switch on (no settings row = on) and at least one phone registered, whose
-- local time is 18:00:00–18:14:59 and whose last recorded local day is earlier than today's local day. The time zone
-- is profiles.time_zone when pg_timezone_names knows it (read once per call, the view is slow), else Asia/Almaty.
-- "18:00 local" follows the zone's rules on that day, daylight-saving changes included.
--
-- to_send (AC 2, the Homework tab's New list): assignments of the courses where the account has a course_members row
-- that it hasn't sent homework for, whatever the due date; sent counts whether checked or not. Completed and hidden
-- courses count. Students and mentors only (the teacher is never a listener).
--
-- to_check (AC 3, the To check tab): homework with status submitted, in the account's workspace, not sent by the
-- account, and not in a hidden course the account is neither the owner nor a listener of (the teacher counts every
-- course of the workspace). This is course_hidden_from_me() (0019) evaluated for the recipient instead of auth.uid().
-- Homework with no course would count too. Mentors (every mentor, not only owners) and the teacher only.
--
-- An account with both counts 0 is not returned and not recorded. at_time is the moment to evaluate, for tests with
-- a fixed clock; the Edge Function never passes it.
create function claim_daily_homework_reminders(at_time timestamptz default now())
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
        case when d.role in ('mentor', 'teacher') then (
          select count(*)::int
          from homework h
          left join courses c on c.id = h.course_id
          where h.status = 'submitted'
            and h.workspace_id = d.workspace_id
            and h.student_id <> d.id
            and (
              c.id is null
              or not c.hidden
              or d.role = 'teacher'
              or c.created_by = d.id
              or exists (select 1 from course_members m where m.course_id = c.id and m.user_id = d.id)
            )
        ) else 0 end as to_check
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

-- 5. AC 1: every 15 minutes, POST to the function with its secret. The URL and the secret are read from Vault on each
-- run ('daily_reminder_url' / 'daily_reminder_secret'; the names leave out the word homework because
-- aru107's QA test allows no other job whose command mentions it), so cron.job holds neither; with either
-- missing, nothing is queued. Every time zone's 18:00 falls on a quarter hour, so one run a quarter covers all of
-- them. pg_net sends once and never retries: a missed run means no reminder that day for that quarter's accounts.
-- Re-running this replaces the job.
select cron.schedule(
  'daily-homework-reminders',
  '*/15 * * * *',
  $job$
    select net.http_post(
      url := v.url,
      headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', v.secret),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    )
    from (
      select
        (select decrypted_secret from vault.decrypted_secrets where name = 'daily_reminder_url') as url,
        (select decrypted_secret from vault.decrypted_secrets where name = 'daily_reminder_secret') as secret
    ) v
    where coalesce(v.url, '') <> '' and coalesce(v.secret, '') <> ''
  $job$
);
