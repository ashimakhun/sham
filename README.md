# Sham

An educational mobile app where teachers, mentors and students work together:

- **Workspaces** (ARU-145, ARU-146): each school is a workspace with its own teacher, people and data. At sign-up a
  user creates a workspace (and becomes its teacher) or joins one with its invite code, which the teacher copies
  from Manage roles.
- **Teachers and mentors** create courses and add students and mentors to them as listeners.
- **The course owner** (or the teacher) schedules meetings, named by their date and time (ARU-129); after a
  completed meeting they assign homework, and listeners mark that they attended. The pencil in the course name card
  opens **Edit course** (description, ARU-182; discipline and owner, ARU-103; usual schedule, ARU-268, shown under the
  owner's name).
- **Meeting notes** (ARU-142, ARU-143): listeners, the owner and the teacher each write their own signed notes on a
  completed meeting; a **Publish** switch keeps them private or shares them with the course (and can send a push
  notification, ARU-151).
- **Listeners** send homework (text + optional photo) for an assignment from the **New** list on the Homework tab.
- **The course owner, the course's checkers and the teacher** see a course's homework, leave a comment and mark it
  as checked (never their own). The owner or the teacher picks checkers among the course's mentor listeners with the
  **Checks homework** switch on the Listeners page (ARU-223); with no checkers only the owner and the teacher see it.
  The "New homework to check" push and a mentor's daily "waiting for checking" count go to the course's checkers
  (to its owner when it has none), and a meeting's who-sent list with **Remind** is for the owner, the checkers and
  the teacher (ARU-224).
- **All homework lives on the Homework tab** (ARU-80; course details no longer lists it); its **Checked** list has a
  course filter.
- **Each course** has a chat with a new-message counter for its owner, listeners and the teacher.
- **General chat** for every accepted account, any role, opened from the Profile tab.
- **Teachers and mentors** share formatted posts (lessons, notes, links) on the Materials tab's **Blog**, filterable
  by author, which everyone can like; and PDF books in the **Knowledge base**, optionally linked to a course and
  optionally visible only to that course's participants.
- **Listeners** rate a course once it has started (1–5 stars and a review); everyone who sees the course reads it.
- **Hidden courses** are seen only by their owner, their listeners and the teacher.
- **Disciplines** (ARU-63): the teacher groups courses into disciplines; the Courses tab shows **Courses** (your courses,
  then those with no discipline) and **Disciplines** (each with the rating and reviews of its courses).
  A discipline can have a **description** (ARU-196), formatted like a course description: the teacher writes it on New
  discipline and changes it on the discipline page; its card shows 2 plain lines and, when cut short, **Show description**.
- **Accountants** (ARU-65): the teacher turns Accountant on for mentors; accountants pick the paid courses and give
  each a monthly payment period (Profile tab). Each paid course has one accountant, who alone sees and changes its
  payments (ARU-232); a course without one can be taken over.
- **Payments** (ARU-66): accountants and the teacher open a paid course from the Accountant section and mark each
  listener Paid for the month, undo it, or set them Exempt; "Unpaid this month" lists who still owes during the
  payment period. Since ARU-161 listeners see no payment deadline, overdue line or red border in the app (on iOS,
  Android and web): they pay and send proof outside the app, and the accountant marks them Paid.
- **Payment requests** (ARU-99): since ARU-161 listeners no longer send payment requests in the app (no **Pay** or
  **Send again**; the old `/courses/<id>/pay` address opens the course). Requests sent before stay visible to staff:
  in the Accountant section each paid course is a row with ">" and a count of waiting requests; its payments page has
  the period, Change period, Unselect and, under each listener, their request with View proof. The database rules
  are unchanged.
- **New accounts** wait for the teacher's approval before they can use the app.
- **Delete account** (ARU-75): students and mentors (and waiting or declined accounts) delete their own account after
  re-entering their password. Personal data is removed; chat messages and work done for others stay, shown as
  **Deleted account**. A mentor who owns courses must hand them over first. The teacher's account can only be deleted
  together with the whole workspace (below).
- **Delete workspace** (ARU-180): the teacher deletes their account together with the workspace and everything in it,
  after typing the workspace name and the password. The workspace's other accounts are deactivated, not deleted: they
  keep their login but see only "Your workspace was deleted" (Sign out, Delete account) until they join another
  workspace (part 2).
- **Join or create a workspace after a deletion** (ARU-181): on "Your workspace was deleted" a deactivated account
  joins another workspace with its invite code (as a student waiting for approval; the new teacher gets the usual
  new-account notification) or creates its own (as its teacher). Username, password, recovery code, agreements and
  language are kept; nothing of the deleted workspace comes back.
- **Change password** (ARU-76): any approved user changes their own password from the Profile tab, with the current
  password checked first.
- **Username sign-in** (ARU-164): new accounts sign up with a **display name** (doesn't have to be a real name), a
  **username** and a password; no email. Usernames are unique, case-insensitive, 3–30 characters of `a–z 0–9 _ . -`.
  Supabase Auth gets an internal address `<username>@users.sham.invalid` that can never receive mail. Accounts made
  before ARU-164 still sign in with their email (until ARU-168).
- **Recovery code and Forgot password?** (ARU-165): every account with a username gets a personal recovery code
  (shown once, only its hash is stored). **Forgot password?** on the sign-in screen takes the username, the recovery
  code and a new password; 5 wrong codes lock recovery for that username for 15 minutes. Profile → **Recovery code**
  makes a new code after the current password is checked. The email reset (ARU-77) is gone; the old
  `/reset-password` link opens the sign-in screen. See [Password recovery](#password-recovery-aru-165).
- **Homework photos** (ARU-105, ARU-107, ARU-112): compressed when picked and deleted 6 months after the homework is
  checked; senders get a warning banner (and push warnings) and can download their photos as a ZIP.
- **Push notifications** (ARU-166; through the Sham Telegram bot until ARU-171 removed it): meeting started, new
  homework, homework reviewed, photo deletion, homework submitted, chat messages, new materials, meeting notes and new
  accounts, each with its own switch on **Profile → Notifications**.
- **English and Russian** (ARU-108 to ARU-113): the phone's language by default, with a Language switch on Profile.

How each feature behaves today is described in the Linear project document **Sham: product documentation**.

Built with [Expo](https://expo.dev) (SDK 58, React Native, TypeScript), Expo Router and [Supabase](https://supabase.com) (auth, Postgres, storage, realtime).

## Setup

1. Copy `.env.example` to `.env.local` and fill in the Supabase project URL and publishable key.
2. In the Supabase SQL Editor run every file in `supabase/migrations`, in order:
   `0001_init.sql`, `0002_realtime.sql`, `0003_courses.sql`, `0004_course_members.sql`,
   `0005_homework_by_course.sql`, `0006_course_chat.sql`, `0007_course_owner.sql`,
   `0008_listener_functions_check_membership.sql` (ARU-16: listener functions act only on actual listeners),
   `0009_roles_screen.sql`,
   `0010_course_meetings.sql` (ARU-10: course meetings; adds a table, deletes nothing),
   `0011_edit_meetings.sql` (ARU-15: editing meetings; adds a column and a function),
   `0012_meeting_notes.sql` (ARU-28: meeting notes; adds three columns, a trigger and a function),
   `0013_mentor_materials.sql` (ARU-26: mentors share and delete their own materials; replaces two policies),
   `0014_homework_assignments.sql` (ARU-32: adds a table, a column, an index and a trigger; replaces the homework
   insert rule, so homework is only sent for an assignment; deletes nothing),
   `0015_assign_homework_anon_error.sql` (ARU-36: signed-out callers get the permission error when assigning homework),
   `0016_chat_read_positions.sql` (ARU-31: new message counts; adds a table and functions and sets everyone already in
   a chat to "read up to now"),
   `0017_meeting_attendance.sql` (ARU-33: listeners mark attendance of completed meetings; adds a table and two
   functions, deletes nothing),
   `0018_material_files.sql` (ARU-30: Knowledge base PDFs; adds a table, a trigger, the private `materials` storage
   bucket (PDF only, 25 MB) and its policies, deletes nothing),
   `0019_hidden_courses.sql` (ARU-40: hidden courses; adds a column (existing courses stay visible), three helper
   functions and restrictive policies, and updates the course functions to check visibility; deletes nothing),
   `0020_course_only_material_files.sql` (ARU-42: course-only Knowledge base PDFs; adds a column (existing items stay
   visible to everyone) and a function, replaces the two read policies, deletes nothing),
   `0021_account_approval.sql` (ARU-43: new accounts wait for the teacher's approval; adds an access status (every
   existing account is approved), two functions and a trigger, and adds the approval check to the helper functions
   and open read policies; deletes nothing),
   `0022_attendance_from_start.sql` (ARU-45: attendance can be marked once a meeting has started, not only when it is
   completed, and never on a canceled meeting; replaces two functions, deletes nothing),
   `0023_telegram_links.sql` (ARU-48: Telegram notifications setup; adds two tables and five functions, changes
   nothing else; removed by 0071, see [Removing the Telegram bot](#removing-the-telegram-bot-aru-171)),
   `0024_material_likes.sql` (ARU-52: likes on Blog posts; adds a table, deletes nothing; it doesn't depend on 0023),
   `0025_course_feedback.sql` (ARU-53: listeners rate a started course; adds a table, a helper and a trigger, deletes
   nothing; it doesn't depend on 0023 or 0024),
   `0026_profile_name_not_blank.sql` (ARU-55: an edited name can't be blank; adds a trigger),
   `0027_profile_name_unicode_blank.sql` (ARU-56: Unicode spaces count as blank too; replaces that trigger's function),
   `0028_meeting_homework_checked.sql` (ARU-60: mark a completed meeting's homework checked, which moves it to the
   course's MEETING HISTORY; adds two nullable columns and a function, deletes nothing; existing meetings start
   unchecked),
   `0029_general_chat.sql` (ARU-61: the general chat; adds a table with policies and puts it in realtime, deletes
   nothing; it doesn't depend on 0028),
   `0030_chat_server_time.sql` (ARU-67: the server sets every chat message's time, in the general and course chats;
   changes insert grants only),
   `0031_disciplines.sql` (ARU-63: disciplines; adds a table, a nullable `courses.discipline_id` and two functions,
   deletes nothing; existing courses get no discipline; it doesn't
   depend on 0028-0030),
   `0032_accountant.sql` (ARU-65: the teacher turns Accountant on for mentors, who pick paid courses with a monthly
   payment period; adds `profiles.is_accountant`, the `course_billing` table and `set_accountant()`, and replaces
   `set_user_role()` so a mentor who becomes a student stops being an accountant; deletes nothing),
   `0033_teacher_sets_any_course_discipline.sql` (ARU-70: the teacher sets the discipline of any course; replaces
   `set_course_discipline`, no table or data changes; it doesn't depend on 0032),
   `0034_general_chat_reads.sql` (ARU-72: new message count for the general chat; adds the `general_chat_reads` table
   with policies, a trigger and functions, deletes nothing; accounts already approved start with everything read),
   `0035_meeting_start_notifications.sql` (ARU-41: Telegram message when a meeting starts; adds
   `course_meetings.start_notified_at`, `claim_started_meetings()` and a `pg_cron` job, and replaces `update_meeting()`;
   deletes nothing. Turn on **pg_cron** and **pg_net** first, see [Push notifications](#push-notifications-aru-166)),
   `0036_chat_message_notifications.sql` (ARU-44: Telegram message for new course chat messages; adds the
   `chat_message_recipients()` function and an after-insert trigger on `course_messages`, turns on `pg_net` where the
   server offers it; no table, column or policy changes, deletes nothing; needs 0023; until the Vault secrets below
   are stored the trigger does nothing; see [Push notifications](#push-notifications-aru-166)),
   `0037_homework_reviewed_notifications.sql` (ARU-49: Telegram message to a homework's sender when it is checked;
   adds `homework_reviewed_recipient()` and an `after update` trigger on `homework`, turns on `pg_net` where the
   server offers it; no table, column, policy or data changes. See
   [Push notifications](#push-notifications-aru-166) → Homework reviewed),
   `0038_new_homework_notifications.sql` (ARU-50: Telegram message to a course's listeners when new homework is
   assigned; adds `new_homework_recipients()` and an after-insert trigger on `homework_assignments`, turns on `pg_net`
   if the server offers it; no table, column or policy changes, deletes nothing. Works without the Vault secrets (it
   then sends nothing), see [Push notifications](#push-notifications-aru-166)),
   `0039_accountant_payments.sql` (ARU-66: accountants and the teacher mark which listeners of a paid course paid each
   month or are exempt; adds the `course_payments` and `course_payment_exemptions` tables with RLS (accountants and
   the teacher, current listeners of paid courses only, hidden courses as in 0019), `can_manage_payment()` and
   `my_payment_dues(today)` (a listener's own due courses for their device-local date), and puts both tables in the
   realtime publication; changes and deletes no existing data; needs 0032),
   `0040_delete_account.sql` (ARU-75: deleting your own account; makes the non-cascading references to `profiles`
   nullable with `on delete set null` (chat authors, homework checker, listener adder, meeting creator / status /
   notes editor, assignment creator, paid-course selector, discipline creator, `profiles.mentor_id`) and, if 0039 is
   applied, cascades ARU-66's payment marks / exemptions of a listener and nulls their marker; adds a before-delete
   trigger on `profiles` that refuses the teacher and course owners, the service-role-only functions
   `account_deletion_problem()` and `account_storage_objects()`, and null-safe comparisons in the unread counters and
   the chat / new-homework notification recipient functions. Existing rows don't change; `courses.created_by` still
   blocks. Then deploy the `delete-account` Edge Function, see [Delete account](#delete-account-aru-75)).
   `0041_delete_course.sql` (ARU-85: the teacher deletes a course with everything in it; adds
   `course_homework_photos(course)` (the course's homework photos still in Storage, teacher only) and
   `delete_course(course)` (the course's homework, then the course, in one transaction; its other rows cascade and
   Knowledge base PDFs keep "No course"), plus Storage policies that let the teacher read and delete every photo in
   the `homework` bucket; changes and deletes no existing data. The app removes the photos through the Storage API
   before calling `delete_course`, so no Edge Function or extra setup is needed),
   `0042_delete_discipline.sql` (ARU-83: the teacher deletes a discipline with every course in it; adds
   `discipline_homework_photos(discipline)` and `delete_discipline(discipline)`, which calls 0041's `delete_course()`
   for each course (hidden ones too) and then deletes the discipline, in one transaction; teacher only; changes no
   existing data; needs 0041),
   `0043_teacher_deletes_any_material_file.sql` (ARU-86: the teacher deletes any Knowledge base PDF, row and file in
   the `materials` bucket; adds two delete policies, keeps the authors' own; changes no data).
   `0044_new_account_notifications.sql` (ARU-84: Telegram message to the teacher when a new account waits for
   approval; adds `telegram_links.notify_new_account` (default true, existing links get true), the kind `new_account`
   in `set_telegram_notification()`, `new_account_notification()` and an after-insert trigger on `profiles` (pending
   sign-ups only), turns on `pg_net` if the server offers it; no policy changes, deletes nothing. Sign-up never fails
   because of it; see [Push notifications](#push-notifications-aru-166) → New accounts),
   `0045_homework_submitted_notifications.sql` (ARU-89: Telegram message to a course's owner when a listener submits
   homework; adds `telegram_links.notify_homework_submitted` (default true), the kind `homework_submitted` in
   `set_telegram_notification()` (keeps 0044's kinds), `homework_submitted_recipient()` and an after-insert trigger
   on `homework`, turns on `pg_net` if the server offers it; no policy changes, deletes nothing; needs 0044. Works
   without the Vault secrets (it then sends nothing), see [Push notifications](#push-notifications-aru-166) →
   Homework submitted),
   `0046_every_chat_message_notifications.sql` (ARU-87: a Telegram message for every chat message; replaces
   `chat_message_recipients()` without the read-position rules (one message per post, not per batch), adds
   `telegram_links.notify_general_chat` (default true), the kind `general_chat` in `set_telegram_notification()`
   (keeps 0044/0045's kinds), `general_message_recipients()` and an after-insert trigger on `general_messages` that
   calls the same `chat-message-notifications` function with the same Vault secrets; no policy changes, deletes
   nothing; needs 0036 and 0045. Redeploy `chat-message-notifications` after it, see
   [Push notifications](#push-notifications-aru-166) → New chat messages),
   `0047_payment_requests.sql` (ARU-99: a listener of a paid course sends one proof of payment per course and month;
   adds the table `course_payment_requests` (in realtime), the private bucket `payment-proofs` (photos and PDFs, 10 MB)
   with its policies (own folder; accountants and the teacher read current listeners' proofs; the teacher reads and
   deletes every proof), `course_payment_proofs()` / `discipline_payment_proofs()` for course and discipline deletion,
   and replaces `account_storage_objects()` to include the new bucket; deletes nothing; needs 0039, 0040 and 0042),
   `0048_new_material_notifications.sql` (ARU-102: Telegram message when a new Blog post or Knowledge base PDF is
   shared; adds `telegram_links.notify_new_material` (default true), the kind `new_material` in
   `set_telegram_notification()` (keeps 0044/0045/0046's kinds), `new_material_recipients()` and after-insert
   triggers on `materials` and `material_files`, turns on `pg_net` if the server offers it; no policy changes,
   deletes nothing; needs 0046. Works without the Vault secrets (it then sends nothing), see
   [Push notifications](#push-notifications-aru-166) → New materials),
   `0049_homework_photo_limits.sql` (ARU-105: the `homework` bucket accepts only JPEG files up to 10 MB (the app
   resizes and compresses photos when they're picked); adds `homework_photo_in_use()` and two storage policies that
   let a sender read and delete their own photo in their own folder while no homework row points to it, so a failed
   send leaves no photo behind; existing files and policies are unchanged, deletes nothing),
   `0050_homework_photo_rule.sql` (ARU-107: the 6-month rule for homework photos, without deleting anything yet;
   a trigger makes `homework.checked_at` server-set (set when checked, cleared when unchecked, any client value
   overwritten; checked homework without one gets the migration's time), adds the one-row `app_settings` table
   (`photo_deletion_start`, null until ARU-112's daily job runs), `photo_deletion_date()`, the `photo_zip_links` table
   and the service-role functions `homework_photos_for_zip()` and `claim_photo_zip_link()` for **Download my photos**;
   deletes nothing. Then deploy the `homework-photos-zip` Edge Function, see
   [Download my photos](#download-my-photos-aru-107)),
   `0051_profile_language.sql` (ARU-108: Russian version, part 1; adds `profiles.language` ('en', 'ru' or null =
   follow the phone; existing accounts get null) and puts it in the profile update grant next to `full_name`, so users
   change only their own; no other policy changes, deletes nothing),
   `0052_profile_device_language.sql` (ARU-110: Russian version, part 4; adds `profiles.device_language` ('en', 'ru'
   or null), the phone language the app saves for a user who never chose one, so Telegram notifications follow it;
   in the profile update grant next to `full_name` and `language`, so users change only their own; existing accounts
   get null; no other policy changes, deletes nothing),
   `0053_db_error_codes.sql` (ARU-111: Russian version, part 5; every message a database function raises for users
   gets a stable code in its hint (`sham:<code>`, values in detail as JSON), so the app shows it in the user's
   language; the English messages, errcodes, signatures and grants are unchanged; recreates the latest definition of
   31 functions with `create or replace`; no table, column or policy changes, deletes nothing),
   `0054_homework_photo_deletion.sql` (ARU-112: the daily photo-deletion job; adds `homework.photo_removed_at`, the
   service-role-only `photo_deletion_warnings` table, `telegram_links.notify_photo_deletion` (on for existing links),
   the kind `photo_deletion` in `set_telegram_notification()`, five service-role functions and a daily `pg_cron` job;
   needs **pg_cron** and **pg_net**; deletes nothing until the Edge Function is deployed and its URL and secret are in
   Vault, see [Daily photo deletion](#daily-photo-deletion-aru-112)),
   `0055_meeting_listener_notes.sql` (ARU-125: a course's current listeners add their own signed notes to a completed
   meeting, one entry each; adds the table `meeting_listener_notes` (in realtime; `author_id` nullable with
   `on delete set null`, so a deleted account's notes stay as "Deleted account") with read access as course meetings
   and the hidden-course policies of 0019, and the functions `add_meeting_listener_notes()`,
   `update_meeting_listener_notes()` and `delete_meeting_listener_notes()`, the only way to write it; changes no
   existing table or policy, deletes nothing; needs 0031 and, for its number, 0053 and 0054),
   `0056_assignment_sent_counts.sql` (ARU-130: the read-only function `assignment_sent_counts(uuid[])`, how many current
   listeners sent homework for each assignment, out of all current listeners; counts only, for courses whose meetings
   the caller can see, empty otherwise; changes no table, policy or publication),
   `0057_one_kind_of_notes.sql` (ARU-142: one kind of meeting notes. The course's current listeners, its current owner
   and the teacher write their own signed notes in `meeting_listener_notes` and are the only ones who read them
   (mentors outside the course no longer do); copies the official notes (0012) into signed notes once, via
   `copy_official_notes()`; relaxes the body check to 20,002 characters for merged notes; revokes
   `set_meeting_notes()`; the old `course_meetings.notes*` columns and trigger stay as a backup, nothing is dropped),
   `0058_notes_publish_switch.sql` (ARU-143: the Publish switch. Adds `meeting_listener_notes.is_public` (default
   false; every note that exists when it runs becomes public). A private note is read and deleted only by its author;
   a public one is read by the course's listeners, its owner and the teacher, who can also delete it. Replaces
   `add_` / `update_meeting_listener_notes()` with versions taking `publish` (a flag-only change isn't an edit), and
   `profiles_before_delete()` deletes an account's private notes),
   `0059_workspaces.sql` (ARU-145: workspaces, part 1. Adds `workspaces` with one workspace "Sham" that gets every
   existing account and row, `profiles.workspace_id` and a `workspace_id` on every workspace-scoped table (not
   app_settings, telegram_link_codes or photo_zip_links). App users read only their own workspace (restrictive
   policies, and `course_hidden_from_me()` hides other workspaces' courses), and the `workspace_guard()` trigger
   refuses any app write, also through a function, that touches or links another workspace. One teacher per
   workspace; `access_requests()`, the delete course / discipline helpers, the notification recipient functions and
   the homework / materials / payment-proofs files stay in the caller's or event's workspace. Nothing is deleted;
   with one workspace the app behaves as before),
   `0060_workspace_signup.sql` (ARU-146: workspaces, part 2. Adds `workspace_invite_codes` (one 8-character code per
   workspace, made by the database; the existing workspace gets one), `my_workspace_invite()` (the name and code, for
   the workspace's teacher only) and a new `handle_new_user()`: a sign-up must carry `workspace_name` (creates a
   workspace; the account is its approved teacher) or `invite_code` (joins that workspace as a waiting student).
   Anything else is refused and no account is created. Only an auth user added in the SQL Editor without either
   still joins the oldest workspace),
   `0061_payment_overdue.sql` (ARU-148: `my_payment_dues(today)` also returns the caller's unpaid courses after the
   period's end day until the end of the month, with a new `overdue` column; same access and grants; changes no data),
   `0062_meeting_notes_notifications.sql` (ARU-151: Telegram message to the course when someone publishes meeting
   notes; adds `telegram_links.notify_meeting_notes` (default true), the kind `meeting_notes` in
   `set_telegram_notification()` (keeps every earlier kind), `meeting_listener_notes.announced` (set by the database;
   every note that is public when it runs counts as announced), `meeting_notes_recipients()` and the triggers that
   queue the `pg_net` call; no RLS changes; needs the Vault secrets and the function from
   [Push notifications](#push-notifications-aru-166) → Meeting notes),
   `0063_revoke_anon_security_definer.sql` (ARU-154: signed-out visitors can no longer execute `handle_new_user()`,
   `homework_assignments_before_insert()`, `my_role()` or `is_my_student()`; signed-in users keep the last two; no RLS
   or data changes),
   `0064_content_reports.sql` (ARU-158: reporting content. Adds `content_reports` (the teacher of the workspace reads
   it; written only through `report_content()` and `resolve_report()`), and `delete_content()`, through which the
   teacher deletes any course or general chat message, Blog post or review and a course's owner any message in its
   chat (no new delete policies: direct deletes keep their earlier rules); changes no data; see
   [Handling reports](#handling-reports-aru-158)),
   `0065_offensive_word_filter.sql` (ARU-163: new table `blocked_words` with a starting English and Russian list (RLS
   on, no policies: no app role can read or change it), and before insert / update triggers that refuse course and
   general chat messages, meeting notes and Blog post titles / texts containing a listed word with the new code
   `sham:text_not_allowed`; updates that don't change the text aren't checked; existing rows aren't changed; see
   [Offensive word filter](#offensive-word-filter-aru-163)),
   `0066_user_blocks.sql` (ARU-162: blocking a person. Adds `user_blocks` (own rows only: each user reads, adds and
   removes their own blocks; approved accounts, never oneself, only people of their workspace; removed with either
   account), leaves blocked authors out of the blocker's new-message counts (`chat_unread_counts()`,
   `general_chat_unread_count()`) and Telegram recipients (`chat_message_recipients()`, `general_message_recipients()`,
   `new_material_recipients()`, `meeting_notes_recipients()`); changes no data; not in the realtime publication),
   `0067_username_sign_in.sql` (ARU-164: new table `usernames` (own row readable, no app writes; freed when the
   account is deleted); `handle_new_user()` requires a valid username, a matching internal address
   `<username>@users.sham.invalid` and a display name of 1–80 characters, and no longer uses the email as the name
   (SQL Editor inserts stay exempt); `access_requests()` returns `username` instead of `email`; turn off Confirm email
   first, see step 3; deletes no data),
   `0068_no_session_ip.sql` (ARU-167: a `before insert or update` trigger on Supabase Auth's `auth.sessions` sets `ip`
   and `user_agent` to null, and existing sessions are cleared (nobody is signed out); no public table, RLS or app
   changes),
   `0069_push_notifications.sql` (ARU-166: push notifications. Adds `push_devices` (one row per phone: a random
   install id, the Expo push token, the platform and the time; nothing else) and `notification_settings` (one switch
   per notification kind; no row means every switch on); both are read by their owner only and written only through
   the new `register_push_device()`, `unregister_push_device()` and `set_notification()`, and both follow the
   workspace rules. Copies every Telegram link's switch values into `notification_settings`, and
   `new_material_recipients()` / `meeting_notes_recipients()` no longer need a Telegram link; deletes no data; see
   [Push notifications](#push-notifications-aru-166)),
   `0070_existing_usernames.sql` (ARU-168: older accounts without a username. Adds `app_settings.username_deadline`
   (now + 60 days), `choose_username(username, display_name)` (own account only, signed in) and the daily pg_cron job
   `username-deadline` (`move_unclaimed_accounts()`, postgres only), which after the deadline gives every remaining
   older account except teachers a `user-xxxxxx` username. Both erase the real email and sign-up name from Auth, see
   [Usernames for older accounts](#usernames-for-older-accounts-aru-168); pg_cron must be on; changes no rows itself
   except the new setting),
   `0071_remove_telegram.sql` (ARU-171: removes Telegram completely. Drops `telegram_links` (every stored chat ID) and
   `telegram_link_codes` with their policies and triggers, and the functions `create_telegram_link_code()`,
   `set_telegram_notification()`, `disconnect_telegram()`, `link_telegram_chat()` and `unlink_telegram_chat()`.
   `notification_settings` is not touched (0069 copied the switches); run it after 0069; see
   [Removing the Telegram bot](#removing-the-telegram-bot-aru-171)),
   `0072_local_reminders.sql` (ARU-170: meeting started and photo deletion become reminders the phone schedules
   itself. Adds `notification_settings.notify_homework_due` (on by default) and the `homework_due` kind to
   `set_notification()`; unschedules the `meeting-start-notifications` cron job and drops `claim_started_meetings()`.
   `photo_deletion_warnings`, `claim_photo_deletion_warnings()` and `course_meetings.start_notified_at` stay, unused;
   no RLS change, deletes no data; see [Reminders](#reminders-aru-170)),
   `0073_recovery_codes.sql` (ARU-165: recovery codes. Adds `recovery_codes` (one row per account: the code's SHA-256
   hash, `saved_at`; deleted with the account) and `recovery_attempts` (wrong attempts and the 15-minute lock per
   username); RLS on with no policies, so the app reads neither. Signed-in functions `my_recovery_code_saved()`,
   `make_recovery_code()` (refused once a code is saved) and `save_recovery_code(code)`; Edge-Function-only (service
   role) `replace_recovery_code()`, `recovery_check()` and `recovery_finish()`, which also ends every session of the
   account by deleting its `auth.sessions` rows. Needs no extension; changes no existing rows; deploy the two Edge
   Functions, see [Password recovery](#password-recovery-aru-165)),
   `0074_reset_codes.sql` (ARU-169: the teacher's one-time reset codes. Adds `reset_codes` (at most one per account:
   SHA-256 hash, `expires_at` 24 hours ahead, `created_by`; deleted with the account); RLS on with no policies, so the
   app reads none. Teacher-only `make_reset_code(target)` (accepted students and mentors of the own workspace, not
   self, only with a username; returns the plain code once with its expiry) and `workspace_usernames()` (usernames of
   the accepted accounts in the teacher's workspace, for Manage roles). Replaces `recovery_check()` (also accepts a
   valid, unexpired reset code; same lock) and `recovery_finish()` (also deletes the reset code). The Edge Functions
   are unchanged and need no redeploy; changes no existing rows),
   `0075_legal_agreements.sql` (ARU-159: agreement to the Privacy Policy and Terms of Use. Adds `legal_agreements`
   (user, version, server time; unique per user and version; deleted with the account); RLS: each account reads its
   own rows only, nobody writes directly. Replaces `handle_new_user()` (every 0067 rule kept): a sign-up must send
   `terms_version`, a whole number of at least 1, saved as the account's first agreement, else it is refused
   (`sham:signup_update_app`; SQL Editor admins are still exempt). Adds `agree_to_terms(version)` for signed-in
   users (not anon). Deletes no data; existing accounts have no agreement, so the app asks each of them once. Ship it
   together with the app update: an older app's sign-ups are refused once it runs; see
   [Legal pages](#legal-pages-aru-159)),
   `0076_course_description.sql` (ARU-182: adds `set_course_description(course, description)`, a security definer
   function for the course owner and the teacher (any course in their workspace, hidden ones too); the text is saved
   trimmed and an unchanged value writes nothing. Authenticated only; no table, column, policy or data changes),
   `0077_deactivated_status.sql` and then `0078_delete_workspace.sql` (ARU-180: Delete workspace. 0077 only adds the
   access status `deactivated` (Postgres can't use a new enum value in the transaction that adds it, so the rest is in
   0078). 0078 makes `profiles.workspace_id` nullable, only together with `deactivated` (check constraint); lets every
   account read its own profile row even with no workspace; lets a deactivated account update its own granted
   columns (name, languages); lets `profiles_before_delete()` remove the teacher only inside `delete_workspace()`;
   adds the service-role-only `workspace_deletion_target()`, `workspace_storage_objects()` and `delete_workspace()`
   (one transaction: re-checks the files, deletes every row of the workspace, deactivates the other accounts, deletes
   the teacher's Auth user and the workspace), and the teacher's `workspace_deletion_summary()`. Changes no existing
   rows. Redeploy the `delete-account` Edge Function, see [Delete account](#delete-account-aru-75)),
   `0079_rejoin_workspace.sql` (ARU-181: a deactivated account joins another workspace by invite code
   (`rejoin_workspace(invite_code)`, as a waiting student) or creates its own (`create_my_workspace(name)`, as its
   teacher). Both are security definer, authenticated only, act only on the caller and refuse anyone not deactivated
   ("You already belong to a workspace.", `sham:workspace_already_member`). `profiles_workspace_guard()` lets the
   workspace change only inside them, for the caller's own deactivated row; a new update trigger sends the existing
   new-account notification when a deactivated account becomes pending. No table, column, policy or data changes),
   `0080_signup_language.sql` (ARU-189: `handle_new_user()`, every 0075 rule kept, also saves the language picked on
   the Create account form (`language` in the sign-up's user data) in `profiles.language` when it is exactly `'en'` or
   `'ru'`; any other value, or none, is ignored (null: the phone's language) and never refuses the sign-up. No table,
   column, policy or grant changes; changes no existing rows),
   `0081_homework_photos.sql` (ARU-191: up to 10 photos per homework. Adds `homework_files` (homework, path,
   position, kind `photo`, workspace; readable with its homework, workspace-guarded) and copies every existing
   `homework.photo_path` into it as position 1. App users add rows only through `submit_homework(...)`, which saves the
   homework and all its photos in one transaction (paths in `<uid>/<homework id>/`, at most 10:
   `sham:homework_too_many_photos`); nobody changes them afterwards. `photo_path` stays for older app builds: a trigger
   copies it into the list. Every photo reader (storage policies, listener removal, course / discipline deletion,
   the ZIP, the daily deletion job) reads the list; `photo_zip_links` gets `photo_paths`. Then redeploy the
   `homework-photos-zip` Edge Function (see [Download my photos](#download-my-photos-aru-107)); `photo-deletion` is
   unchanged and needs no redeploy),
   `0082_complete_course.sql` (ARU-197: adds `courses.completed_at` / `completed_by` (null = active; a new course is
   always active) and `complete_course(course)` / `reopen_course(course)` for the course owner and the teacher.
   Completing also cancels the course's Scheduled meetings. A completed course refuses new meetings, homework
   assignments and listeners (a before-insert trigger with `sham:course_completed_no_*` codes plus restrictive insert
   policies); existing rows are untouched. The feedback insert policy also accepts a completed course. No read rule
   changes; deletes nothing; no Edge Function needs redeploying),
   `0083_homework_reminders.sql` (ARU-193: who sent a meeting's homework and who didn't, and a push reminder to
   everyone who didn't, at most once every 24 hours per homework. Adds `homework_reminders` (workspace-guarded; the
   app only reads it) and the functions `homework_sent_list()`, `homework_reminder_status()` and
   `remind_missing_homework()`, all for the teacher, the course owner and mentors who aren't listeners of the course.
   Changes no existing table, policy or row. Then deploy the new `homework-reminder-notifications` Edge Function, see
   [Homework reminders](#homework-reminders-aru-193)),
   `0084_homework_pdf.sql` (ARU-192: a homework has photos or one PDF. Adds the private bucket `homework-files` (PDF
   only, 25 MB), `homework_pdfs` (homework, path `<uid>/<homework id>/file.pdf`, name, size taken from Storage,
   workspace; readable with its homework, workspace-guarded) and `homework.pdf_removed_at` (set only by the daily job).
   `submit_homework(...)` gets optional `pdf_path` / `pdf_name` (older six-argument calls still work); triggers refuse
   photos together with a PDF (`sham:homework_photos_or_pdf`), a PDF outside the sender's folder
   (`sham:homework_pdf_not_yours`) and one that isn't in Storage (`sham:homework_pdf_missing`). Every place that
   covers the `homework` bucket gets a `homework-files` twin: storage policies, hidden-course and workspace rules,
   listener / course / discipline / account / workspace clean-up, the daily job and the ZIP. **Apply it together with
   redeploying `homework-photos-zip` and `photo-deletion`**: `homework_photos_for_zip()` changes its return type, so a
   ZIP request between the two steps fails),
   `0085_homework_path_no_dots.sql` (ARU-216: a homework file path may not climb out of its folder. Adds
   `homework_path_is_clean(path)` and triggers on `homework.photo_path`, `homework_files.path` and
   `homework_pdfs.path` that refuse an empty, `.` or `..` part, a backslash or a control character
   (`sham:homework_photo_not_yours` / `sham:homework_pdf_not_yours`), so `submit_homework()`, an older build and a
   direct row are all covered. Existing rows are unchanged; check first that
   `select count(*) from homework_photo_paths where not homework_path_is_clean(path)` is 0. **Redeploy
   `homework-photos-zip` (`--no-verify-jwt`), `photo-deletion` (`--no-verify-jwt`) and `delete-account` (JWT
   verification on)** too, in any order with the migration. `homework-photos-zip` builds a Storage address from a
   stored path, so it uses `_shared/storage-path.ts`, which refuses a path with a `.` / `..` or empty part, a leading
   slash, a backslash, a control character or `%2e` / `%2f` / `%5c`: the ZIP leaves such a file out instead of
   fetching it and logs `storage path refused (<bucket>): <reason>`. ARU-221: it also never follows a redirect from
   Storage; a 3xx answer cuts the ZIP off like any other Storage error. ARU-220: the deletion job and account /
   workspace deletion do **not** use that check. They remove files with `storage.remove()`, which sends the names in
   the request body, so they remove every listed file whatever its name. Account deletion answers "deleted" only
   after every listed file was removed; a file that can't be removed stops it with the "files" error and the account
   is kept. In the daily job a failed call is tried again one name at a time, and when names that can't be removed
   fill the list (oldest 1000 first) the job asks for a longer list, so the other files are still removed),
   `0086_daily_homework_reminder.sql` (ARU-199: one push a day at 18:00 the user's own time with the homework they
   still have to send and the homework waiting for them to check. Adds `profiles.time_zone` (saved by the app; an
   unknown name is refused), the `notify_daily_homework` switch (on for everyone) with `daily_homework` in
   `set_notification()`, the service-role-only table `daily_homework_reminders` (the last local day each account was
   sent), `claim_daily_homework_reminders()` and the pg_cron job `daily-homework-reminders` (every 15 minutes).
   Changes no existing row, policy or read rule. Then deploy the new `daily-homework-reminder-notifications` Edge
   Function, see [Daily homework reminder](#daily-homework-reminder-aru-199)),
   `0087_discipline_description.sql` (ARU-196: `disciplines.description text not null default ''`, stored trimmed by a
   trigger, no length check; adds `description` to the insert and update column grants; no policy or data changes,
   existing disciplines get `''`),
   `0088_homework_checkers.sql` (ARU-223: homework checkers, part 1. Adds `course_homework_checkers` (course, mentor
   listener; workspace-guarded, in realtime, readable by the course's owner, listeners and the teacher; the row goes
   with the listener, the course or the account, and when the mentor's role changes) and `set_homework_checker()` for
   the course owner and the teacher. **Narrows access**: homework, its photos and PDF are read and checked only by
   the sender, the course owner, the course's checkers and the teacher (before: every mentor); only the current owner
   or the teacher changes a course's owner (`change_course_owner()`, `sham:owner_change_owner_only`) or removes its
   listeners (`remove_listener()`, `listener_homework_photos()` / `listener_homework_pdfs()` and the listener-file
   storage delete rules, `sham:listener_remove_owner_only`). Changes no row; no Edge Function needs redeploying. The
   "Homework submitted" push, the daily count and the who-sent list still use the old rule until ARU-224).
   Each migration has its own number; `npm run test:db` fails if two files share one.
   After `0088_homework_checkers.sql` (ARU-223) run `0089_material_comments.sql` (ARU-226: comments on Blog posts.
   Adds the table `material_comments` (post, author, text, created and edited times, workspace) with RLS: approved
   users of the workspace read it; `author_id` is nullable with `on delete set null`, so a deleted account's comments
   stay; a deleted post takes its comments with it; the restrictive workspace policy and guard of 0059 and the word
   filter of 0065 apply. The functions `add_material_comment()`, `update_material_comment()` and
   `delete_material_comment()` are the only way to write it: anyone approved adds, only the author edits, and the
   author, the post's author (while a teacher or mentor) and the teacher delete. Adds the report kind `blog_comment`
   to `content_reports`, `report_content()`, `report_content_exists()` and `delete_content()`. Not in the realtime
   publication: comments reload when a post opens or is pulled to refresh. Changes no existing row and deletes
   nothing; no Edge Function changes).
   After `0089_material_comments.sql` run `0090_homework_checkers_notifications.sql` (ARU-224: homework checkers,
   part 2. Replaces five functions, nothing else: `homework_submitted_recipient()` returns one row per recipient
   (every checker of the course, or its owner when it has no checkers; never the sender);
   `claim_daily_homework_reminders()` counts for a mentor only the homework of courses they check, or own when the
   course has no checkers (the teacher's count is unchanged); `can_see_homework_sent()` is now the teacher, the
   course's owner and its checkers (before: mentors who are **not** listeners), which `homework_sent_list()`,
   `homework_reminder_status()`, `remind_missing_homework()` and the `homework_reminders` read rule follow;
   `remind_missing_homework()` refuses others with the new `sham:homework_reminder_checkers_only` and doesn't count
   its caller; `homework_reminder_recipients()` leaves out the reminder's sender. Changes no table, policy, grant or
   row; no Edge Function needs redeploying).
   After `0090` (ARU-224) run `0091_material_comment_likes.sql` (ARU-227: likes on Blog comments and the
   **Comments and likes** pushes. Adds the table `material_comment_likes` (comment, user, time, workspace; one like
   per user and comment) with RLS as `material_likes`: approved users of the workspace read every like, a user adds
   only their own like and never on their own comment (`sham:comment_like_own`), removes only their own, and nobody
   updates; a deleted comment or account takes its likes with it. Adds the switch `notify_comments` to
   `notification_settings` (on for everyone) with `comments` in `set_notification()`; the service-role-only table
   `material_comment_like_pushes` (which comment-like pushes were already queued, so unlike + like sends no second
   one); `comment_notification_recipients()` (service role only); `queue_comment_notification()` and insert triggers
   on `material_comments` and `material_comment_likes`. `workspace_of()` learns `comment_id`. Both new tables carry
   the restrictive workspace policy and guard of 0059 and are not in the realtime publication. Changes no existing
   row and deletes nothing. **Redeploy the Edge Function `new-material-notifications` after running it**, see
   [Comments and likes](#comments-and-likes-aru-227); no new secret or Vault value).
   After `0091` (ARU-227) run `0092_one_accountant_per_course.sql` (ARU-232: each paid course has at most one
   accountant. Adds `course_billing.accountant_id` (on delete set null; filled from `selected_by` when that person is
   still an approved mentor accountant who can see the course, otherwise null = no accountant) and covers it in the
   workspace guard; adds `select_paid_course()` and `take_paid_course()` (`sham:billing_taken`,
   `sham:billing_accountant_only`); unselecting a course that isn't yours raises `sham:billing_unselect_not_yours`;
   only the course's accountant (or the teacher) changes its period; `can_manage_payment()` limits payments,
   exemptions, payment requests and proofs to the course's own accountant (the teacher unchanged). Triggers free a
   course (accountant null) when its accountant is turned off, made a student or otherwise no longer an approved
   accountant, and when they lose access to a hidden course. Deletes nothing; no Edge Function needs redeploying).
   After `0092` (ARU-232) run `0093_ru_db_error_role_words.sql` (ARU-238: 36 functions are redefined from their
   latest bodies with only the error hint changed, so 38 error codes become `<code>_v2`, whose Russian texts say
   «преподаватель» for the course owner and «учитель» for the teacher. The checks, SQL error codes and English
   messages are unchanged, and the old codes stay in the catalogs for older app versions. Changes no table, policy,
   grant or row; no Edge Function needs redeploying).
   After `0093` (ARU-238) run `0094_attendance_yes_no.sql` (ARU-235: listeners answer "attended" or "didn't attend".
   Adds `meeting_attendance.attended` (not null, default true, so existing marks read as attended; no row = not
   answered) and `set_attendance(meeting, attended)` with the same checks and errors as `mark_attendance()` (a null
   answer is `sham:choose_on_off`; the same answer again changes nothing). `mark_attendance()` now also turns a "no"
   into "yes" for older app versions; `unmark_attendance()` is unchanged. No new policy; deletes nothing).
   After `0094` (ARU-235) run `0095_reassign_paid_course.sql` (ARU-239: adds the teacher-only
   `reassign_paid_course(course, accountant)`, which moves a paid course to another accountant who can handle it, or
   to nobody (`sham:billing_reassign_teacher_only`, `sham:billing_reassign_not_accountant`,
   `sham:billing_reassign_not_paid`). Only `course_billing.accountant_id` changes; no table, column or policy change;
   deletes nothing; no Edge Function needs redeploying).
   After `0095` (ARU-239) run `0096_optional_post_title.sql` (ARU-256: a Blog post can be published without a title.
   `materials.title` may be null; the check becomes `title is null or length(trim(title)) > 0`, so `''` and
   only-spaces are still refused. It only loosens a constraint: no row, policy, grant, trigger or function changes,
   and older app versions keep working (they may show an empty title line on a post without a title). Then redeploy
   the **`new-material-notifications`** Edge Function, which picks the no-title push texts for such a post:
   `supabase functions deploy new-material-notifications --no-verify-jwt`. Run the migration first or together with
   the app update; the function can be redeployed before or after it).
   After `0096` (ARU-256) run `0097_course_title.sql` (ARU-260: adds `set_course_title(course, title)`, a security
   definer function the course owner, or the teacher on any course in their workspace, uses to rename a course on
   Edit course. The name is stored trimmed and is required (`sham:course_title_required`); anyone else is refused
   (`sham:course_title_owner_only`) and a hidden or unknown course is "Course not found". An unchanged name writes
   nothing. No table, column, policy or grant on a table changes; deletes nothing; no Edge Function needs
   redeploying, since they read the current title).
   After `0097` (ARU-260) run `0098_delete_meeting.sql` (ARU-265: adds `delete_meeting(meeting)`, a security definer
   function the course owner, or the teacher on any course in their workspace, uses to delete a meeting added by
   mistake from the ⋯ on its tile. Its attendance, notes, homework assignment and homework reminders go with it (on
   delete cascade); a meeting whose assignment has any homework is refused (`sham:meeting_delete_has_homework`),
   anyone else is refused (`sham:meeting_delete_role`) and a hidden, unknown or other workspace's meeting is "Meeting
   not found". `course_meetings` still has no delete policy. No table, column or policy changes; no Edge Function
   needs redeploying).
   After `0098` (ARU-265) run `0099_past_meetings.sql` (ARU-264: the course owner or the teacher adds a meeting that
   already happened. Adds a second insert policy on `course_meetings` for `status = 'completed'` with a start at or
   before now(), and a BEFORE INSERT trigger that stamps the status change and the homework check as done by the
   caller (so the meeting goes straight to Meeting history) and sets `start_notified_at` (no "Meeting started" push).
   A completed insert with a start still in the future is refused (`sham:past_meeting_in_future`). No table or column
   changes; existing rows are untouched; no Edge Function needs redeploying. Older app versions keep working: they
   still only schedule future meetings).
   After `0099` (ARU-264) run `0100_course_usual_schedule.sql` (ARU-268: adds the nullable column
   `courses.usual_schedule`, at most 100 characters, and `set_course_schedule(course, schedule)`, a security definer function the course owner, or the
   teacher on any course in their workspace, uses to set the course's usual schedule on Edit course. Stored trimmed;
   empty removes it; longer is refused (`sham:course_schedule_too_long`); anyone else is refused
   (`sham:course_schedule_owner_only`) and a hidden or unknown course is "Course not found". Existing courses get no
   schedule; no policy or grant on a table changes; deletes nothing; no Edge Function needs redeploying).
3. Turn off **Authentication → Email → Confirm email**, in development and production, **before** applying
   `0067_username_sign_in.sql` (ARU-164). Username accounts sign up with an internal address that can't receive mail,
   so with it on, new accounts could never be confirmed.
4. For **Forgot password?** and Profile → **Recovery code** (ARU-165), deploy the `recover-password` and
   `new-recovery-code` Edge Functions, see [Password recovery](#password-recovery-aru-165). No email settings are
   needed.

### Usernames for older accounts (ARU-168)

Accounts made before ARU-164 (or added in the SQL Editor) have no `usernames` row. On their next start the app shows
**Choose a username** before anything else; Save runs `choose_username()`, which saves the username and display name
and **moves the account over**: its Auth address becomes `<username>@users.sham.invalid`, and the real email and the
sign-up name are erased from `auth.users` (address, pending email change, email tokens, user metadata),
`auth.identities.identity_data`, `auth.audit_log_entries.payload` and `auth.one_time_tokens`. Sessions stay valid.

The deadline is `app_settings.username_deadline` (set to 60 days after `0070` ran). From then on the daily job
`username-deadline` (02:43 UTC) moves every remaining older account **except teachers** with a generated `user-xxxxxx`
username (an email-like display name becomes that username). A teacher keeps signing in with the email until they
choose a username themselves, so the workspace is never left without a way in. Running the job again changes nothing.

To check one account's move (SQL Editor; put the account's id in `:id` and its old email in `:old`):

```sql
select u.email, u.email_change, u.email_change_token_new, u.email_change_token_current, u.confirmation_token,
       u.recovery_token, u.raw_user_meta_data,
       (select username from public.usernames where user_id = u.id) as username,
       (select json_agg(identity_data) from auth.identities where user_id = u.id) as identities,
       (select count(*) from auth.audit_log_entries where payload::text ilike '%' || :'old' || '%') as audit_rows_with_old_email,
       (select count(*) from auth.one_time_tokens where user_id = u.id) as one_time_tokens
from auth.users u where u.id = :'id';
```

Expected: the internal address, empty email-change and token columns, metadata without `email` / `full_name` / `name`,
identities with only `sub`, the internal `email` and the verified flags, and 0 for the two counts. To run the job by
hand: `select public.move_unclaimed_accounts();` (returns how many accounts it moved; does nothing before the deadline).

### Password recovery (ARU-165)

Sham keeps no email, so a forgotten password is reset with the person's own **recovery code**: 16 characters of
`ABCDEFGHJKMNPQRSTUVWXYZ23456789` (`XXXX-XXXX-XXXX-XXXX`), made by the database. Only its SHA-256 hash is stored
(`recovery_codes`, migration `0073_recovery_codes.sql`).

- **Getting a code.** An account with a username and no saved code sees **Save your recovery code** before anything
  else (after Choose a username, before the waiting / declined screen and the tabs). Leaving it without Continue
  makes a new code next time; the unsaved one stops working.
- **New code.** Profile → **Recovery code** checks the current password in the `new-recovery-code` Edge Function,
  then replaces the code (the old one stops working at once).
- **Forgot password?** (sign-in screen): username + recovery code + new password, through the `recover-password`
  Edge Function. It sets the password with the Auth admin API, ends every session of the account (their refresh
  tokens stop working; other devices sign out with "You were signed out because your password was changed." when the
  app opens or comes back to the foreground, or at the latest when their access token expires), deletes the used
  code and signs this device in; the Save screen then shows a new code. 5 wrong codes for a username (also unknown
  ones) lock recovery for it for 15 minutes; normal sign-in isn't affected.

Setup:

1. Run `0073_recovery_codes.sql` (see [Setup](#setup)).
2. Deploy both functions. They need no secrets of their own (`SUPABASE_URL`, `SUPABASE_ANON_KEY` and
   `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase):
   ```bash
   npx supabase functions deploy new-recovery-code                   # JWT verification on: signed-in users only
   npx supabase functions deploy recover-password --no-verify-jwt    # callers are signed out
   ```
3. Check: sign up a test account, save its code, sign out, use **Forgot password?** with the code; then
   `select count(*) from auth.sessions where user_id = '<id>'` shows only the new session.

**A student or mentor lost both the password and the recovery code** (ARU-169, migration `0074_reset_codes.sql`):
the teacher opens Manage roles, taps **Reset password** on the person's row and gets a one-time **reset code**
(same format, valid for 24 hours, shown once; a new one replaces the old). The teacher passes on **both the code and
the `@username`** shown with it (accounts moved by ARU-168's 60-day job don't know their generated username). The
person types them on **Forgot password?** in place of a recovery code, with a new password: the same lock, messages
and result as a recovery code (all sessions end, the old recovery code and the reset code stop working, the Save
screen shows a new code). Any successful recovery also ends a pending reset code. The teacher never sees or sets a
password.

**The teacher lost both** (or an older account that hasn't chosen a username yet, so has no code): an admin sets a
new password in the SQL Editor and passes it on in person; the person then changes it in Profile → Change password
and makes a new recovery code.

```sql
update auth.users set encrypted_password = extensions.crypt('<new password>', extensions.gen_salt('bf'))
where id = '<account id>';
delete from auth.sessions where user_id = '<account id>';  -- sign the account out everywhere
```

### Upgrading an existing project to 0005 (ARU-14)

`0005_homework_by_course.sql` **permanently deletes all homework** (homework now always belongs to a course).
Run it when nobody is using the app: every open app reloads once per deleted row. Right after it, empty the
`homework` bucket once in **Storage → homework → select all → Delete**, because SQL cannot delete Storage files.
The deleted homework and photos cannot be restored.

### Upgrading an existing project to 0009 (ARU-13)

There can be only one teacher. If your database already has two or more, `0009_roles_screen.sql` stops with
"More than one teacher exists: …; make all but one a mentor first". Run
`update profiles set role = 'mentor' where id = (select id from auth.users where email = '…');` for each extra
teacher in the SQL Editor, then run the migration again.

### Push notifications (ARU-166)

Since ARU-166 every notification arrives on the phone as a push, sent by the notification Edge Functions through
Expo's push service (in front of Apple's APNs and Google's FCM, `supabase/functions/_shared/push.ts`). Each person
picks what they get on **Profile → Notifications** (the switches are saved on the account, the same on every phone).
Push texts never name a person: they say what happened and where (for example "New message in the Algebra chat").

* **A development build is needed** (`expo-notifications` is a native module). Push doesn't work in Expo Go or on the
  web: the Notifications page says "Notifications work in the installed Sham app." there, and nothing is registered.
* The phone asks for permission the first time the person opens **Profile → Notifications** (or turns a switch on
  there), never at app start or sign-in. On Android the app first creates its **General** channel.
* What's stored per phone (`push_devices`): a random install id, the Expo push token, `ios` / `android` and the time.
  No name, email, phone number or device model. The app registers again on every open and return to the foreground;
  Sign out removes the phone's registration first. **Offline sign-out:** the registration stays until someone signs
  in on that phone (it moves to them) or Expo reports the token invalid (it's then deleted on the next send).

**Setup (a person, once):**

1. Run `0069_push_notifications.sql` (see [Setup](#setup)).
2. Android: create a Firebase project for `com.ashimakhun.sham`, make an **FCM V1 service account key** (Firebase
   console → Project settings → Service accounts → Generate new private key) and upload it:
   `npx eas-cli@latest credentials` → Android → `development` (and `production`) → **Google Service Account** →
   **Manage your Google Service Account Key for Push Notifications (FCM V1)** → upload the JSON file.
3. iOS: `npx eas-cli@latest credentials` → iOS → **Push Notifications: Manage your Apple Push Notifications Key** →
   let EAS create an APNs key (needs the paid Apple Developer account).
4. Build and install a development build on a phone: `npx eas-cli@latest build --profile development --platform ios`
   (and `--platform android`).
5. Deploy the notification functions again (they now send push): `npx supabase functions deploy
   chat-message-notifications homework-reviewed-notifications homework-submitted-notifications
   meeting-notes-notifications new-account-notifications new-homework-notifications
   new-material-notifications photo-deletion --no-verify-jwt` (since ARU-170 there is no
   `meeting-start-notifications`, and `photo-deletion` sends nothing, see [Reminders](#reminders-aru-170)).
6. Optional: only if **push security** (enhanced security for push notifications) is turned on for the project in
   Expo, create an access token on expo.dev and set it: `npx supabase secrets set EXPO_ACCESS_TOKEN=<token>`.
   Without it nothing changes.

**Checking one push:** sign in on the development build with an approved account, open **Profile → Notifications**
and allow notifications. The phone's row appears in `push_devices` (Table editor). Then either trigger an event (for
example post in a course chat from another account) or send a test with Expo's push tool
(https://expo.dev/notifications) to the token in that row. A push shows as a banner even while Sham is open; tapping
it opens Sham. Each function's response (in `net._http_response`) reports `recipients`, `sent`, `skipped`, `failed`
and `removed`.

#### Reminders (ARU-170)

Three notifications are **reminders the phone schedules itself** from the data the app already loaded; the server
sends nothing for them (`src/lib/reminders.ts` decides what, `src/lib/reminderScheduler.ts` schedules it with
`expo-notifications`). Title "Sham", in the app language at scheduling time, on the **General** Android channel:

* **Meeting started:** at the start time of every Scheduled meeting of a course the person listens to.
* **Homework due soon** (a new switch, right after **New homework**, students and mentors): **24 hours before** an
  assignment's due time, only while more than 24 hours are left and the person hasn't sent homework for it.
* **Photo deletion:** at **09:00 phone time** on the day 30 days and the day 7 days before a stored photo's deletion
  date; photos whose marks fall on the same day share one reminder with the count and the earliest date.

The app reschedules after every load (app start, pull to refresh, a live update, back to the foreground), a language
change or a switch flip, only for Approved accounts with notification permission granted (on iOS and Android, also in
Expo Go; never on the web). At most the 60 soonest are scheduled (iOS keeps 64); later loads add the rest. Sign out
and account deletion cancel them first, also offline. Only the app's own reminders (identifiers starting with
`sham-reminder:`) are ever cancelled. **A change made while the app is closed** (a meeting moved or canceled, a new
due time) **is picked up only the next time the app opens and loads**, so a reminder for a canceled meeting can still
fire if Sham wasn't opened since. Android may deliver a few minutes late (no exact-alarm permission is asked).

**Old app builds:** once `0072_local_reminders.sql` has run, phones still on a build without ARU-170 get no meeting
started or photo deletion notice at all. Ship the migration together with the app update.

**Setup (a person, once, after `0072_local_reminders.sql` has run):** delete the old function and its Vault secrets:

```bash
npx supabase functions delete meeting-start-notifications
```
```sql
delete from vault.secrets where name in ('meeting_notify_url', 'meeting_notify_secret');
```

### Removing the Telegram bot (ARU-171)

Since ARU-166 notifications are sent as push, and ARU-171 removed everything Sham kept for Telegram: the Telegram
page, the bot's webhook function, the link codes and every stored chat ID (`0071_remove_telegram.sql`). A person does
these steps once, after the PR is merged and `0071_remove_telegram.sql` has run:

1. Remove the bot's webhook at Telegram, then delete the deployed function:
   ```bash
   curl "https://api.telegram.org/bot<token>/deleteWebhook"
   npx supabase functions delete telegram-webhook
   ```
2. Unset the secrets: `npx supabase secrets unset TELEGRAM_BOT_TOKEN TELEGRAM_WEBHOOK_SECRET`, and remove
   `EXPO_PUBLIC_TELEGRAM_BOT_USERNAME` from `.env.local` and the EAS environment.
3. Optional: delete the bot in Telegram (**@BotFather** → `/deletebot`).

Telegram messages already in people's chats stay there; Sham can't delete them. After the webhook is removed,
anything sent to the bot gets no answer and nothing reaches Sham. Old app builds (from before ARU-166) still have the
Telegram page: it shows its existing load error, and nothing else in them breaks.

### Notification functions

Each notification is sent by its own Edge Function as a push (see [Push notifications](#push-notifications-aru-166)),
to the people below who left that switch on in **Profile → Notifications** and have a phone registered. The shared
sender is `supabase/functions/_shared/push.ts`.

#### Meeting started (ARU-41)

> **Since ARU-170 this is a reminder the phone schedules itself** (see [Reminders](#reminders-aru-170)):
> `0072_local_reminders.sql` unschedules the job below and drops `claim_started_meetings()`, and the function is
> deleted. The steps below are kept for history only; don't run them on a new project.

Listeners got "<course title> meeting has started" within 2 minutes of a Scheduled meeting's start, if they left
**Meeting started** on. A `pg_cron` job called the Edge Function `meeting-start-notifications` every
minute; the function claimed the meetings that just started (`claim_started_meetings()`, at most once each) and sent.

1. Dashboard → **Database → Extensions**: turn on **pg_cron** and **pg_net**.
2. Run `supabase/migrations/0035_meeting_start_notifications.sql` (it stops with a message if step 1 is missing).
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set MEETING_NOTIFY_SECRET=<secret>
   ```
4. Deploy the function (the cron job sends the secret in `x-cron-secret`, not a Supabase JWT):
   ```bash
   npx supabase functions deploy meeting-start-notifications --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor). The job reads both on every run, so neither is in
   `cron.job`:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/meeting-start-notifications', 'meeting_notify_url');
   select vault.create_secret('<secret>', 'meeting_notify_secret');
   ```
6. Check: `select * from cron.job_run_details order by start_time desc limit 5;` shows a run every minute, and
   `select status_code, content from net._http_response order by created desc limit 5;` shows `200` with
   `{"meetings":0,"sent":0,…}`. A `401` means the two secrets differ.

To change a Vault value later: `select vault.update_secret((select id from vault.secrets where name = 'meeting_notify_secret'), '<new>');`.

#### New chat messages (ARU-44, ARU-87)

When someone posts in a course chat, the other people in that chat (owner, listeners, every teacher; Approved only)
get "New message in the <course title> chat" if they have **Chat messages** on. Since ARU-87
(migration 0046) this is **one message per post**, whether or not they have opened the chat since the last one (the
ARU-44 "one per batch of unread messages" rule is gone). An after-insert trigger on `course_messages` (migration 0036)
queues one `pg_net` call to the Edge Function `chat-message-notifications`, which asks `chat_message_recipients()`
(service role only) who gets it.

The general chat (ARU-87) works the same way with its own switch, **General chat**: every Approved user except the
author gets "New message in the general chat" for each post (no text, no author). An after-insert trigger on
`general_messages` (migration 0046) calls the same function with `{"general_message_id": "<id>"}` and the same Vault
secrets, and the function asks `general_message_recipients()`. So after migration 0046 only step 3 below (redeploy)
is needed; no new secret.

Failures are logged and dropped, never retried, and never stop a message from being posted. There is no throttling by
design: a busy chat sends one push per post. The push sender sends up to 100 notifications per request within a
50-second budget; any it can't send in time are logged as failed and dropped. The trigger's
`pg_net` timeout is 30 s, so for a very large general chat `net._http_response` may show a timeout while the function
is still sending.

1. **Database → Extensions**: turn on `pg_net` (then run migration 0036 if it isn't applied yet).
2. Pick a random secret (e.g. `openssl rand -hex 32`) and set it as the function's secret:
   ```bash
   npx supabase secrets set CHAT_NOTIFY_SECRET=<random secret>
   ```
3. Deploy the function (the trigger sends the secret, not a Supabase JWT):
   ```bash
   npx supabase functions deploy chat-message-notifications --no-verify-jwt
   ```
4. In the SQL Editor, store the function's URL and the same secret in Vault:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/chat-message-notifications', 'chat_notify_url');
   select vault.create_secret('<the same random secret>', 'chat_notify_secret');
   ```
   To change one later: `select vault.update_secret((select id from vault.secrets where name = 'chat_notify_secret'), '<new>');`
   (and set `CHAT_NOTIFY_SECRET` to the same value).

Check a post: `select status_code, content from net._http_response order by created desc limit 5;` shows the
function's answer (`{"message_id": …, "recipients": n, "sent": …, "skipped": …, "failed": […]}`, or
`{"general_message_id": …, …}` for the general chat); the function's log (dashboard → Edge Functions →
chat-message-notifications → Logs) has one line per post.

#### Homework reviewed (ARU-49)

When a mentor or the teacher marks homework as checked (status `submitted` → `checked`), its sender gets "Your
homework for <course title> was reviewed", if they are still Approved, can still see the course,
and left **Homework reviewed** on. An `after update` trigger on `homework` (migration 0037) reads the URL and secret
from Vault and queues one `pg_net` POST `{"homework_id": "<id>"}` with `Authorization: Bearer <secret>` to the Edge
Function `homework-reviewed-notifications`, which asks `homework_reviewed_recipient()` (service role only) who gets
it and sends. Checking never fails because of this: with `pg_net` off, a Vault value missing or the call failing,
the trigger only logs a warning and nothing is sent. A failed send is logged and dropped, never retried.

1. Dashboard → **Database → Extensions**: make sure **pg_net** is on (the migration turns it on when it can).
2. Run `supabase/migrations/0037_homework_reviewed_notifications.sql`.
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set HOMEWORK_REVIEWED_NOTIFY_SECRET=<secret>
   ```
4. Deploy the function (the trigger sends the shared secret, not a Supabase JWT):
   ```bash
   npx supabase functions deploy homework-reviewed-notifications --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor):
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/homework-reviewed-notifications', 'homework_reviewed_notify_url');
   select vault.create_secret('<secret>', 'homework_reviewed_notify_secret');
   ```
6. Check: mark a homework checked, then
   `select status_code, content from net._http_response order by created desc limit 5;` shows `200` with
   `{"recipients":1,"sent":1,…}` (`recipients` is 0 when the sender isn't Approved or can't see the course;
   `skipped` is 1 when they have no phone registered or turned the switch off). A `401` means the two secrets
   differ; the function's logs (dashboard → Edge Functions → homework-reviewed-notifications → Logs) show each call.

To change a Vault value later: `select vault.update_secret((select id from vault.secrets where name = 'homework_reviewed_notify_secret'), '<new>');`.

#### New homework (ARU-50)

When the course owner or the teacher assigns homework, the course's Approved listeners (students and mentors, never
the assigner) get "New homework assigned to you in <course title>" within seconds, if they left
**New homework** on. An after-insert trigger on `homework_assignments` queues one `pg_net` call to the Edge Function
`new-homework-notifications` with the assignment id; the function asks `new_homework_recipients()` for the listeners
at that moment and sends through the push sender. If anything is missing or down, assigning still works and the
message is dropped (never resent later).

1. Dashboard → **Database → Extensions**: make sure **pg_net** is on.
2. Run `supabase/migrations/0038_new_homework_notifications.sql`.
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set NEW_HOMEWORK_NOTIFY_SECRET=<secret>
   ```
4. Deploy the function (the trigger sends `Authorization: Bearer <secret>`, not a Supabase JWT):
   ```bash
   npx supabase functions deploy new-homework-notifications --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor). Until both exist the trigger sends nothing:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/new-homework-notifications', 'new_homework_notify_url');
   select vault.create_secret('<secret>', 'new_homework_notify_secret');
   ```
6. Check: assign homework, then `select status_code, content from net._http_response order by created desc limit 5;`
   shows `200` with `{"recipients":…,"sent":…}`. A `401` means the two secrets differ.

To change a Vault value later: `select vault.update_secret((select id from vault.secrets where name = 'new_homework_notify_secret'), '<new>');`.

#### New accounts (ARU-84)

When someone creates an account (a new profile waiting for approval), the teacher gets "New account waiting for your
approval: <name>. Open Sham → Manage roles to accept or decline." within seconds, if they left
**New accounts** on (a switch only the teacher sees). An after-insert trigger on `profiles` (only rows inserted as
`pending`) queues one `pg_net` POST `{"user_id": "<id>"}` with `Authorization: Bearer <secret>` to the Edge Function
`new-account-notifications`, which asks `new_account_notification()` (service role only) whether the account is still
waiting and who the teacher is, then sends. Accepting, declining, role or name changes send nothing; an account
accepted, declined or deleted before the call is processed sends nothing. Sign-up never fails because of this (the
trigger runs inside the Auth sign-up and only logs a warning); a failed send is dropped, never retried.

1. Dashboard → **Database → Extensions**: make sure **pg_net** is on.
2. Run `supabase/migrations/0044_new_account_notifications.sql`.
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set NEW_ACCOUNT_NOTIFY_SECRET=<secret>
   ```
4. Deploy the function (the trigger sends `Authorization: Bearer <secret>`, not a Supabase JWT):
   ```bash
   npx supabase functions deploy new-account-notifications --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor). Until both exist the trigger sends nothing:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/new-account-notifications', 'new_account_notify_url');
   select vault.create_secret('<secret>', 'new_account_notify_secret');
   ```
6. Check: create an account, then `select status_code, content from net._http_response order by created desc limit 5;`
   shows `200` with `{"recipients":1,"sent":1,…}` (`skipped` is 1 when the teacher has no phone registered or turned
   **New accounts** off). A `401` means the two secrets differ.

To change a Vault value later: `select vault.update_secret((select id from vault.secrets where name = 'new_account_notify_secret'), '<new>');`.

#### Homework submitted (ARU-89)

When a listener submits homework, every homework checker of the course (ARU-224), or the course's current owner when
it has no checkers (each a teacher or mentor, if Approved, and never the sender), gets "New homework to
check from <sender name> in <course title>: <assignment title>" within seconds, if they left
**Homework submitted** on (teachers and mentors see this switch; students don't). An after-insert trigger on
`homework` queues one `pg_net` POST `{"homework_id": "<id>"}` with `Authorization: Bearer <secret>` to the Edge
Function `homework-submitted-notifications`, which asks `homework_submitted_recipient()` (service role only) for the
recipients at that moment (one row each) and sends one push per row. A course with checkers never notifies its owner,
also when its only checker is the sender (then nobody is notified). Checking, unchecking and comment edits send nothing. Submitting never fails because
of this; a failed send is dropped, never retried.

1. Dashboard → **Database → Extensions**: make sure **pg_net** is on.
2. Run `supabase/migrations/0045_homework_submitted_notifications.sql` (after 0044).
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set HOMEWORK_SUBMITTED_NOTIFY_SECRET=<secret>
   ```
4. Deploy the function (the trigger sends `Authorization: Bearer <secret>`, not a Supabase JWT):
   ```bash
   npx supabase functions deploy homework-submitted-notifications --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor). Until both exist the trigger sends nothing:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/homework-submitted-notifications', 'homework_submitted_notify_url');
   select vault.create_secret('<secret>', 'homework_submitted_notify_secret');
   ```
6. Check: submit homework, then `select status_code, content from net._http_response order by created desc limit 5;`
   shows `200` with `{"recipients":1,"sent":1,…}`. A `401` means the two secrets differ.

To change a Vault value later: `select vault.update_secret((select id from vault.secrets where name = 'homework_submitted_notify_secret'), '<new>');`.

#### New materials (ARU-102)

When a teacher or mentor shares a new **Blog** post or **Knowledge base** PDF, everyone who can see it in the app
(every Approved account; for a course-only PDF only the teacher, the course's owner and its listeners), except its
author, gets "New blog post from <author name>: <post title>" or "New file in the knowledge base from <author name>:
<file name>" within seconds, if they left **New materials** on (every role sees this switch).
After-insert triggers on `materials` and `material_files` queue one `pg_net` POST `{"type": "blog" | "file", "id":
"<id>"}` with `Authorization: Bearer <secret>` to the Edge Function `new-material-notifications`, which asks
`new_material_recipients()` (service role only) who gets it at that moment and sends. Edits and deletions send
nothing; an item deleted before the call is processed sends nothing. Publishing never fails because of this; a
failed send is dropped, never retried.

1. Dashboard → **Database → Extensions**: make sure **pg_net** is on.
2. Run `supabase/migrations/0048_new_material_notifications.sql` (after 0046).
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set NEW_MATERIAL_NOTIFY_SECRET=<secret>
   ```
4. Deploy the function (the triggers send `Authorization: Bearer <secret>`, not a Supabase JWT):
   ```bash
   npx supabase functions deploy new-material-notifications --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor). Until both exist the triggers send nothing:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/new-material-notifications', 'new_material_notify_url');
   select vault.create_secret('<secret>', 'new_material_notify_secret');
   ```
6. Check: share a Blog post, then `select status_code, content from net._http_response order by created desc limit 5;`
   shows `200` with `{"recipients":…,"sent":…}`. A `401` means the two secrets differ.

To change a Vault value later: `select vault.update_secret((select id from vault.secrets where name = 'new_material_notify_secret'), '<new>');`.

#### Comments and likes (ARU-227)

Two pushes behind one switch, **Comments and likes** (every role sees it, right after New materials, on by default):

- When someone comments on a Blog post, the post's author gets "New comment on your post <post title>".
- When someone likes a comment, the comment's author gets "Your comment on <post title> got a like", once per person
  and comment: unliking and liking again sends nothing more.

Neither names a person or carries the comment's text. Nobody gets one for their own comment or like, for a person
they blocked, when the comment was deleted before sending, or when their account isn't Approved; a tap opens the
post. After-insert triggers on `material_comments` and `material_comment_likes` (migration 0091) queue one `pg_net`
POST `{"type": "comment" | "comment_like", "id": "<comment id>", "actor": "<who commented or liked>"}` to the same
Edge Function as New materials, `new-material-notifications`, with the same Vault entries
(`new_material_notify_url`, `new_material_notify_secret`). The function asks `comment_notification_recipients()`
(service role only) who gets it at that moment and sends with kind `comments`. Editing a comment sends nothing.
Commenting and liking never fail because of this; a failed send is dropped, never retried.

1. Run `supabase/migrations/0091_material_comment_likes.sql` (after 0089 and 0090).
2. Redeploy the function, so it knows the two new types (no new secret, no new Vault value):
   ```bash
   npx supabase functions deploy new-material-notifications --no-verify-jwt
   ```
3. Check: comment on someone else's Blog post, then
   `select status_code, content from net._http_response order by created desc limit 5;` shows `200` with
   `{"recipients":…,"sent":…}`. A `400` means the function wasn't redeployed yet (the old version only knows Blog
   posts and PDFs).

#### Meeting notes (ARU-151)

When someone publishes notes on a course meeting (saves them with **Publish** on, or turns Publish on later), the
people who can read them in the app (the course's current listeners, its current owner and the teacher; Approved, same
workspace), except the author, get "New notes from <author name> on a <course title> meeting" in their language within
seconds, if they left **Meeting notes** on (every role sees this switch). A note sends at most
one message in its life: text edits, notes made private, and notes made private and public again send nothing, and
notes that were already public when 0062 ran never send. Before-insert/update and after-insert/update triggers on
`meeting_listener_notes` mark the note announced and queue one `pg_net` POST `{"id": "<note id>"}` with
`Authorization: Bearer <secret>` to the Edge Function `meeting-notes-notifications`, which asks
`meeting_notes_recipients()` (service role only) who gets it at that moment and sends. A note that is private, deleted
or has lost its author by then sends nothing. Saving notes never fails because of this; a failed send is dropped,
never retried.

1. Dashboard → **Database → Extensions**: make sure **pg_net** is on.
2. Run `supabase/migrations/0062_meeting_notes_notifications.sql` (after 0058 and 0059).
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set MEETING_NOTES_NOTIFY_SECRET=<secret>
   ```
4. Deploy the function (the trigger sends `Authorization: Bearer <secret>`, not a Supabase JWT):
   ```bash
   npx supabase functions deploy meeting-notes-notifications --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor). Until both exist the trigger sends nothing:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/meeting-notes-notifications', 'meeting_notes_notify_url');
   select vault.create_secret('<secret>', 'meeting_notes_notify_secret');
   ```
6. Check: publish notes on a completed meeting, then
   `select status_code, content from net._http_response order by created desc limit 5;` shows `200` with
   `{"recipients":…,"sent":…}`. A `401` means the two secrets differ.

To change a Vault value later: `select vault.update_secret((select id from vault.secrets where name = 'meeting_notes_notify_secret'), '<new>');`.

#### Homework reminders (ARU-193)

On the **Homework sent** screen (opened from "Homework sent: x of y" on a completed meeting's tile) the teacher, the
course owner or one of the course's homework checkers (ARU-224; before: any mentor who isn't a listener of the course)
taps **Remind all who didn't send**. Each listener who hasn't sent that homework (Approved accounts; never the person
who sent the reminder, who can be a checker and so a listener) gets the push "Homework reminder: send «<homework>» for <course>." in
their language, if they left **Homework due soon** on and have a phone registered. At most one reminder per homework
every 24 hours: `remind_missing_homework()` refuses a second one, also when two people tap at the same moment. It
records the reminder in `homework_reminders`; an after-insert trigger queues one `pg_net` POST
`{"reminder_id": "<id>"}` with `Authorization: Bearer <secret>` to the Edge Function `homework-reminder-notifications`,
which asks `homework_reminder_recipients()` (service role only) who is still missing and sends. A failed send is
dropped, never retried. No cron job.

1. Dashboard → **Database → Extensions**: make sure **pg_net** is on.
2. Run `supabase/migrations/0083_homework_reminders.sql`.
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set HOMEWORK_REMINDER_NOTIFY_SECRET=<secret>
   ```
4. Deploy the function (the trigger sends `Authorization: Bearer <secret>`, not a Supabase JWT):
   ```bash
   npx supabase functions deploy homework-reminder-notifications --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor). Until both exist reminders are recorded but nothing is sent:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/homework-reminder-notifications', 'homework_reminder_notify_url');
   select vault.create_secret('<secret>', 'homework_reminder_notify_secret');
   ```
6. Check: send a reminder, then `select status_code, content from net._http_response order by created desc limit 5;`
   shows `200` with `{"recipients":…,"sent":…}`. A `401` means the two secrets differ.

#### Daily homework reminder (ARU-199)

Once a day, at 18:00 in the user's own time zone, an Approved account with a phone registered gets one push, if it
left **Daily homework reminder** on (every role sees this switch) and has something to report: "You have 3 homework to
send." (students and mentors: assignments of the courses they listen to that they haven't sent, overdue ones included)
and / or "5 homework are waiting for checking." (the teacher: every submitted homework of the workspace; a mentor,
since ARU-224: homework of the courses they check, and of the courses they own that have no checkers, never their
own), in their language. Counts only: no titles, no names. With nothing to send and nothing to check there is no push.
The app saves the phone's (or browser's) time zone on the account each time it loads (`profiles.time_zone`); until
it is known, or if the stored name isn't one the server knows, 18:00 **Asia/Almaty** is used. No IP address or
location is read or stored.

The pg_cron job `daily-homework-reminders` runs every 15 minutes and queues one `pg_net` POST with the secret in
`x-cron-secret` to the Edge Function `daily-homework-reminder-notifications`. The function calls
`claim_daily_homework_reminders()` (service role only), which picks the accounts whose local time is 18:00–18:14,
counts their homework at that moment and records them in `daily_homework_reminders` in the same statement, so nobody
gets two on one local day even if the job runs twice or two runs overlap. A failed send is dropped, never retried; a
missed run means no reminder that day for that quarter hour's accounts.

1. Dashboard → **Database → Extensions**: make sure **pg_cron** and **pg_net** are on.
2. Run `supabase/migrations/0086_daily_homework_reminder.sql`. Until step 5 the job queues nothing.
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set DAILY_REMINDER_SECRET=<secret>
   ```
4. Deploy the function (the cron job sends the secret, not a Supabase JWT):
   ```bash
   npx supabase functions deploy daily-homework-reminder-notifications --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor). Until both exist nothing is queued and nobody is recorded:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/daily-homework-reminder-notifications', 'daily_reminder_url');
   select vault.create_secret('<secret>', 'daily_reminder_secret');
   ```
6. Check: after the next quarter hour, `select status_code, content from net._http_response order by created desc limit 5;`
   shows `200` with `{"recipients":…,"sent":…}` (`"recipients":0` outside anybody's 18:00). A `401` means the two
   secrets differ. `select * from cron.job where jobname = 'daily-homework-reminders';` shows the schedule
   `*/15 * * * *`.

To change a Vault value later: `select vault.update_secret((select id from vault.secrets where name = 'daily_reminder_secret'), '<new>');`.

### Delete account (ARU-75)

The Delete account screen calls the Edge Function `delete-account` with the user's access token and password. It
only ever deletes the caller: it checks the password (a sign-in on a throwaway client), refuses the teacher and
course owners (`account_deletion_problem()`), removes the caller's Storage files (`account_storage_objects()`:
`homework/<id>/…`, `materials/<id>/…` and anything they own) and then deletes the Auth user, which removes the profile
and every personal row and clears the shared references in one transaction (set null: the references 0040 lists,
plus listeners' meeting notes, `meeting_listener_notes.author_id`, from 0055). If a step fails, the account stays and
tapping again continues. Other devices sign out with "Your account was deleted" when the app starts or comes back to
the foreground (it asks Auth whether the user still exists).

1. Run `supabase/migrations/0040_delete_account.sql`.
2. Deploy the function, keeping JWT verification on (only signed-in users may call it). It needs no secrets of its
   own: `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase.
   ```bash
   npx supabase functions deploy delete-account
   ```
3. Check: sign in as a test student and delete the account from Profile → **Delete account**; the user disappears
   from **Authentication → Users** and from `profiles`, and its files from the `homework` bucket.

**Delete workspace (ARU-180).** The teacher's Profile → **Delete account** opens **Delete workspace**: it names the
workspace and how many other accounts it has, and needs the workspace name (case and outer spaces ignored) and the
password. The app calls the same `delete-account` function with `workspace_name`. For the teacher only
(`workspace_deletion_target()`), it checks the password and the name, removes every file of the workspace's people
in `homework`, `materials` and `payment-proofs` (`workspace_storage_objects()`), then makes one database call,
`delete_workspace()`, which in one transaction re-checks that no file is left (a late upload stops it; tapping again
removes it), deletes every row of the workspace (push devices and notification settings of everyone included),
deactivates the other accounts (no workspace, no mentor, not an accountant; role, username, password, recovery code
and agreements kept), and deletes the teacher's Auth user with SQL, so it's all or nothing (the function never calls
`auth.admin.deleteUser()` for the teacher). The teacher's other devices sign out with "Your account and workspace
were deleted"; members see "Your workspace was deleted" when the app starts or comes back to the foreground. Without
`workspace_name` the teacher is still refused ("The teacher's account can't be deleted."). Needs 0077 / 0078 and a
redeploy of `delete-account`.

### Handling reports (ARU-158)

Users report a chat message, meeting notes, a Blog post, a Blog comment (ARU-226), a Knowledge base PDF or a course review (long-press a chat
message, or the **⋯** menu elsewhere) with a reason and an optional comment. Each report keeps the content's text and
author as they were, so it stays readable after the content changes or is deleted. The workspace's teacher handles
reports in **Profile → Reports** (the button shows the number of open reports): **Delete content** deletes it for
everyone (a PDF with its file) and marks every open report on it Removed; **Dismiss** keeps the content. A report about
the teacher's own content can be deleted by the teacher but only dismissed by the operator.

**Reports must be answered within 24 hours** (the Terms of Use promise this). The operator checks every workspace's
open reports with the queries in [`supabase/reports.sql`](supabase/reports.sql) in the SQL Editor at least once a
day: (a) lists open reports of all workspaces, oldest first, with how long each has been open and whether its author
is the teacher; (b) marks a report Removed or Dismissed (including reports about the teacher's own content); (c)
deletes reported content (a PDF's file is then deleted in **Storage → materials**). No notification is sent about new
reports yet. The app never shows one workspace's reports to another.

1. Run `supabase/migrations/0064_content_reports.sql` (after 0063). Deleted chat messages disappear live from open
   chats: `course_messages` and `general_messages` are already in the realtime publication.

### Legal pages (ARU-159)

The Privacy Policy and Terms of Use are static pages in [`legal/`](legal), in English and Russian, published with
GitHub Pages from this public repo. Anyone can open them without signing in. The app links to them (sign-up checkbox,
Profile, the waiting / declined screen and the "We've updated our Terms" screen) in the app's language; the
addresses, the version and the contact email are in `src/lib/legal.ts`.

1. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, folder
   `/ (root)`, then **Save**. After a minute the pages are live.
2. Enter these addresses in App Store Connect (**App Privacy → Privacy Policy URL**, and the Terms of Use / EULA link
   in the app description if wanted):
   - Privacy Policy (English): https://ashimakhun.github.io/sham/legal/privacy.html
   - Privacy Policy (Russian): https://ashimakhun.github.io/sham/legal/privacy-ru.html
   - Terms of Use (English): https://ashimakhun.github.io/sham/legal/terms.html
   - Terms of Use (Russian): https://ashimakhun.github.io/sham/legal/terms-ru.html
3. **Changing the documents:** copy the new final texts into all four pages, update the version and date at the top
   of each, and raise `LEGAL_VERSION` (and `LEGAL_EFFECTIVE_DATE`) in `src/lib/legal.ts` in the same release. Every
   account then sees "We've updated our Terms" once and taps **I agree** (`agree_to_terms()`), on any device.
4. Who agreed to what: `select user_id, version, agreed_at from legal_agreements order by agreed_at desc;` in the SQL
   Editor (the app shows nobody else's agreements).

### Download my photos (ARU-107)

Homework photos are kept for 6 months after the homework is checked (the deletion itself is ARU-112's daily job;
nothing is deleted yet). A sender downloads their own stored photos as a ZIP from the Homework tab's **Checked** list
(students; mentors on the Listener side), or from the warning banner. The app asks the Edge Function
`homework-photos-zip` (POST, with the user's token) for a one-time link valid for 60 seconds, and opens it like a photo's
Download. The link (GET) streams `sham-homework-photos-<date>.zip` with at most 50 photos; more than 50 are offered by
course on **Download by course**. Only a hash of each link is stored (`photo_zip_links`); no ZIP is stored.

1. Run `supabase/migrations/0050_homework_photo_rule.sql`.
2. Deploy the function without JWT verification (the link is opened without an auth header; the POST checks the
   user's token itself and the GET accepts only an unused, unexpired link). It needs no secrets of its own:
   ```bash
   npx supabase functions deploy homework-photos-zip --no-verify-jwt
   ```
3. Check: as a student with a homework photo, tap **Download my photos** on Checked; a ZIP downloads. Opening the same
   link again shows "This download link has expired or was already used".

The warning banner ("<N> homework photos will be deleted on <date>") stays hidden until ARU-112's job sets
`app_settings.photo_deletion_start`.

### Daily photo deletion (ARU-112)

Once a day (03:17 UTC) a `pg_cron` job calls the Edge Function `photo-deletion`. Each run:

- **First run:** sets `app_settings.photo_deletion_start` to that day (UTC) + 30 days and deletes no homework photo. From
  then on the app shows each photo's deletion date and the warning banner, and no photo is deleted before that date.
- **Deletion:** for checked homework whose deletion date (`photo_deletion_date()`) is today or earlier, deletes the
  file from the `homework` bucket, then clears `photo_path` and sets `photo_removed_at`. The homework itself stays; the
  details screen shows "Photo removed 6 months after checking". Unchecked homework, payment proofs and materials are
  never touched. At most 1000 photos per run, most overdue first; the rest go the next day. A file that fails to delete
  keeps its path and is retried the next day.
- **Leftovers:** deletes files in the `homework` bucket that no homework points to and that are older than 24 hours
  (photos of failed sends, ARU-105). Every run, the first included.
- **Warnings:** since ARU-170 the job sends none and records no `photo_deletion_warnings` rows; its response has no
  warning counts. The 30- and 7-day warnings are reminders on the sender's phone (see [Reminders](#reminders-aru-170)).

Until the steps below are done, nothing is deleted and the start date stays empty.

1. Dashboard → **Database → Extensions**: turn on **pg_cron** and **pg_net** (already on if you set up
   [Meeting started](#meeting-started-aru-41)).
2. Run `supabase/migrations/0054_homework_photo_deletion.sql` (it stops with a message if step 1 is missing).
3. Make a random secret (`openssl rand -hex 24`) and set it as the function's secret:
   ```bash
   npx supabase secrets set PHOTO_DELETION_SECRET=<secret>
   ```
4. Deploy the function (the cron job sends the secret in `x-cron-secret`, not a Supabase JWT):
   ```bash
   npx supabase functions deploy photo-deletion --no-verify-jwt
   ```
5. Store the URL and the same secret in Vault (SQL Editor). The job reads both on every run, so neither is in
   `cron.job`:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/photo-deletion', 'photo_deletion_url');
   select vault.create_secret('<secret>', 'photo_deletion_secret');
   ```
6. Check the next day: `select status_code, content from net._http_response order by created desc limit 5;` shows
   `200` with `{"start_date_set":true,"start_date":"…","deleted":0,"failed":0,"leftovers_deleted":…,…}` on the first
   run. A `401` means the two secrets differ. To run it at once instead of waiting, call the function yourself:
   ```bash
   curl -X POST -H "x-cron-secret: <secret>" https://<project-ref>.supabase.co/functions/v1/photo-deletion
   ```

## Run it

```bash
npm install
npm start          # then press i (iOS Simulator), a (Android) or scan the QR code with Expo Go
npm run web        # run in the browser
```

Restart `npm start` after changing `.env.local`.

## Users and roles

**Workspaces (ARU-145).** Every account and all its data (courses, people, chats, materials, payments …) belong to
one **workspace**, and nothing is shared between workspaces: the database only ever shows an account the rows of its
own workspace and refuses anything that would link two workspaces. Each workspace has at most one teacher; "the
teacher" below always means the teacher of the account's own workspace. At sign-up (ARU-146) a user either
**creates a workspace**, and becomes its teacher at once, or **joins a workspace** with its invite code. The teacher
sees the code at the top of **Profile → Manage roles** and copies it to share it. An account's workspace can only be changed from the SQL Editor. The
photo-deletion schedule and the daily jobs are shared; notifications only go to accounts of the
event's workspace.

Everyone who joins a workspace in the app starts as a **student** whose request to join **waits for the teacher**:
until the teacher accepts it (**Profile → Manage roles → Requests**), the account sees only a "Waiting for approval"
screen and the database returns nothing but its own profile. A declined account sees "Request declined"; the teacher
can still accept it later from the Declined section. A workspace created at sign-up already has its teacher. For a
workspace with no teacher (the workspace that existed before ARU-146, if it has none), make the first teacher once with the query in
[`supabase/manage-roles.sql`](supabase/manage-roles.sql) (it lists the workspaces; pick one by id); there is
exactly one teacher per workspace, and after that the database rejects any change to or from teacher there. The teacher then switches users between student and mentor in the app
(**Profile → Manage roles**). A mentor who owns courses can't be made a student until their courses are given a
new owner. A user sees their new role after pull-to-refresh or reopening the app. There is no per-student
mentor: adding someone to a course as a listener makes the course owner their mentor for that course.

### Offensive word filter (ARU-163)

Course and general chat messages, meeting notes and Blog posts (title and text) that contain a word from the
offensive word list are refused: "This text contains words that aren't allowed. Please change it." The check runs in
the database (migration `0065_offensive_word_filter.sql`), so it applies to every app version and API call. Words
match as whole words, ignoring case (Latin and Cyrillic). There is one global list, in the table `blocked_words`; no
app screen shows it. Add, remove or list words in the SQL Editor with
[`supabase/manage-words.sql`](supabase/manage-words.sql); a change applies to the next send or save.

## Checks

```bash
npm run typecheck
npx expo lint
npm test           # screen tests (jest-expo)
npm run test:db    # applies supabase/migrations to a throwaway Postgres and tests the access rules
```

GitHub Actions runs both on every pull request and on pushes to `main` (`.github/workflows/ci.yml`).

## Languages (ARU-108)

Sham is in English and Russian. The app starts in the phone's (or browser's) language: Russian for any `ru-*` locale,
English otherwise. **Profile → Language** overrides it and is saved on the account (`profiles.language`), so it is the
same on every device; the sign-in screen uses the language last shown on the device.

All texts live in one catalog: `src/i18n/en.json` and `src/i18n/ru.json` (the same text IDs, grouped by screen) and
`src/i18n/notes.json` (where each text appears, for the product owner's spreadsheet). Screens read them with
`useI18n().t('<id>', { …params })`; counts use plural forms (`<id>_one` / `_few` / `_many` / `_other`); dates use
`formatDate` / `formatWeekdayDate` / `formatDateTime` from the same hook, in the chosen language. `npm test` fails when
an ID is missing from one file, a Russian text or a note is empty, or the `{placeholders}` differ.
Moved to the catalog so far (part 1): sign-in and create account, Forgot password (ARU-165) and Change password, the waiting / declined
screens, the tab bar and the Profile tab; (part 2, ARU-109) the Homework and Courses tabs, homework, course, listener,
feedback, meeting and discipline screens; (part 3, ARU-113) Materials, the chats, Pay, the accountant screens, Manage
roles, the notification switches (the Telegram page until ARU-171) and Delete account. Every screen is now in both
languages. Database errors (ARU-111): a function's `raise exception` carries `hint = 'sham:<code>'` (and its values in `detail`
as JSON); `dbErrorMessage()` in `src/i18n/index.ts` shows the server's English message in English and the catalog
text `db.<code>` in Russian, with "Нет доступа к этому действию." for an access refusal without a code and the
generic text otherwise. A new user-facing `raise exception` needs a code and a `db.<code>` catalog entry
(`supabase/tests/aru111_db_error_codes.test.sql` and `__tests__/aru111-db-errors.test.ts` check both).

Push notifications (ARU-110, sent as push since ARU-166) go out in each recipient's language: the one they chose in
Profile, else the phone language the app saved on their account at start (`profiles.device_language`), else English.
Their texts are in `supabase/functions/_shared/notification-texts.ts` (English, Russian and a note each, checked by
`notification-texts.test.ts`); a new notification kind adds its texts there and builds its messages with
`localizedMessage()` (`supabase/functions/_shared/notification.ts`).

Shared pieces follow the chosen language too: `ErrorText` shows an app message the catalog knows in that language and
any other text (a database error) as it came (`translateKnown`, with the app's messages listed in `APP_MESSAGE_IDS` in
`src/i18n/index.ts`); `formatDate` / `formatDateTime` in `src/lib/theme.ts`, the shared confirmation's Cancel and the
"Deleted account" fallback read the current language (`currentLanguage()`, set by `LanguageProvider`). Shared
components import the hook from `src/i18n/context.tsx`, which doesn't load the store.

## Project structure

```
src/app/                  screens (Expo Router — every file is a route)
  index.tsx               sign in / create account
  (tabs)/                 Homework · Courses (My courses / All courses) · Materials · Profile tabs
  homework/new.tsx        a listener sends homework for an assignment (opened from New)
  homework/[id].tsx       homework details; mentor marks it checked
  homework/photos.tsx     Download by course: a sender's homework photos as ZIPs of at most 50 (ARU-107)
  courses/new.tsx         teacher or mentor creates a course (visible or hidden)
  courses/[id].tsx        course details, meetings, a Listeners row, linked Knowledge base PDFs, feedback and homework
  courses/[id]/feedback.tsx  a listener adds or edits their feedback (stars + review)
  courses/[id]/members.tsx  Listeners page: the list; teacher or mentor removes (X) and adds (ARU-97)
  courses/[id]/listeners.tsx  teacher or mentor adds listeners
  courses/[id]/chat.tsx   course chat (owner, listeners and the teacher)
  general-chat.tsx        general chat for every accepted account (from Profile)
  change-password.tsx     the signed-in user changes their own password (from Profile)
  forgot-password.tsx     Forgot password?: username + recovery code + new password (signed out, ARU-165)
  recovery-code.tsx       Profile → Recovery code: a new recovery code after the current password (ARU-165)
  reset-password.tsx      the old email-reset link: redirects to the root (ARU-165)
  courses/[id]/edit.tsx   Edit course (pencil in the course name card): description (ARU-182), discipline and owner, teacher or mentor (ARU-103)
  courses/[id]/owner.tsx  teacher or mentor changes the course owner (opened from Edit course)
  courses/[id]/meetings/  schedule / edit a meeting; [meetingId]/notes.tsx notes; [meetingId]/assign-homework.tsx;
                          [meetingId]/attendance.tsx who attended; [meetingId]/homework-sent.tsx who sent
                          homework and the reminder (ARU-193)
  roles.tsx               teacher accepts / rejects new accounts and switches users between student and mentor
  accountant/courses.tsx  an accountant selects / unselects paid courses
  accountant/[id].tsx     a paid course's period (Change period, Unselect) and listeners: Paid / Unpaid / Exempt this
                          month, payment requests with View proof (accountants and the teacher)
  courses/[id]/pay.tsx    the old Pay address: redirects to the course (ARU-161; listeners no longer pay in the app)
  materials/new.tsx       teacher or mentor shares a Blog post
  materials/[id].tsx      Blog post details and likes
  materials/files/        Knowledge base PDFs: new.tsx upload, [id].tsx details and Open PDF, [id]/edit.tsx edit
src/components/           shared UI (AccessGate.tsx: the only screen a waiting or declined account sees)
src/lib/supabase.ts       Supabase client
src/lib/store.tsx         data loading, actions, live updates
supabase/migrations/      database schema + row-level security (the real access rules)
supabase/manage-roles.sql admin queries: list users, make the first teacher
```

## Roles and access

**Sham never stores IP addresses or user agents (ARU-167).** Supabase Auth's `auth.sessions` gets them cleared at
write time by the `clear_session_ip()` trigger (migration `0068_no_session_ip.sql`), and a CI check
(`__tests__/aru167-no-ip-guard.test.ts`, part of `npm test`) fails on any `public` column named `ip`, `ip_address` or
`user_agent` or of type `inet` / `cidr`, and on any reading of `x-forwarded-for`, `x-real-ip` or `cf-connecting-ip`.

Every rule below applies within the account's own workspace (ARU-145): "all" means all of that workspace, "the
teacher" is that workspace's teacher, and nobody can see or change anything in another workspace.

| Action                     | Student   | Mentor             | Teacher |
| -------------------------- | --------- | ------------------ | ------- |
| See homework               | own       | own + courses they own or check (ARU-223) | all     |
| See homework assignments   | courses they're in | ✓ (all courses) | ✓    |
| Assign homework to a completed meeting | | own courses        | any course |
| Send homework (for an assignment) | courses they're in | courses they're in |  |
| Remove own leftover photo of a failed send (own folder, no homework points to it; ARU-105) | ✓ | ✓ |  |
| Download own homework photos as a ZIP (one-time link, ARU-107) | own photos | own photos (sent as a listener) |  |
| Set `homework.checked_at` directly (ARU-107: the server sets it when checking) | (nobody) | (nobody) | (nobody) |
| Mark homework checked      |           | courses they own or check (not their own; ARU-223) | any (not their own) |
| Pick a course's homework checkers (mentor listeners, ARU-223) | | own courses | any course |
| See courses (database)     | all except hidden ones they're not in (title and description only unless they're in it) | all except hidden ones they don't own or attend | all |
| Courses list (Courses tab, ARU-63) | courses they're in + courses with no discipline | own and attended courses + courses with no discipline | own courses + courses with no discipline (hidden ones too); every course through a discipline card |
| See disciplines, their rating and reviews | visible ones | visible ones | ✓ (hidden ones too) |
| Create a discipline, hide / unhide it |   |                    | ✓       |
| Read a discipline's description (ARU-196) | visible ones | visible ones | ✓ (hidden ones too) |
| Write / change a discipline's description (ARU-196) | |          | ✓       |
| Delete a discipline and every course in it (ARU-83) | |         | ✓ (visible and hidden disciplines) |
| Open Edit course (pencil on course details, ARU-103) | | own courses (ARU-223) | ✓ |
| Set / change / clear a course's discipline (ARU-70) | | own courses   | any course |
| Change a course's description (ARU-182) | | own courses   | any course (hidden ones too) |
| Create courses             |           | ✓                  | ✓       |
| Delete a course and everything in it (ARU-85) | |          | ✓ (any course, hidden ones too) |
| Create a hidden course     |           | ✓                  | ✓       |
| See a hidden course and its content | (listeners only) | owner and listeners only | ✓ (all) |
| Change course owner        |           | own courses (current owner, ARU-223) | ✓       |
| Own a course               | never     | ✓ (not if a listener) | ✓    |
| Be a course listener       | ✓         | ✓ (not own course) |         |
| See course listeners       | own courses | ✓                | ✓       |
| Add listeners              |           | ✓ (any course they can reach¹) | ✓       |
| Remove listeners           |           | own courses (ARU-223) | ✓       |
| Course chat (read / post)  | courses they're in | own courses + courses they're in | all |
| General chat (read / post; no edit) | ✓ | ✓ | ✓ |
| Delete any course chat message (ARU-158; nobody deletes their own) | | own courses (current owner) | ✓ (all courses) |
| Delete any general chat message (ARU-158) | | | ✓ |
| Report a chat message, notes, a Blog post, a Blog comment (ARU-226), a PDF or a review they can see, not their own (ARU-158) | ✓ | ✓ | ✓ |
| See reports (Profile → Reports), delete reported content, dismiss reports (ARU-158; not about their own content: operator only) | | | ✓ |
| Block / unblock a person, see own Blocked people (ARU-162; hides their chat messages, notes, Blog posts, Blog comments (ARU-226) and reviews from me; private: nobody else sees blocks) | ✓ | ✓ | ✓ |
| Delete any Blog post or course review (ARU-158) | | | ✓ |
| General chat new message count (`general_chat_reads`, own row only) | ✓ | ✓ | ✓ |
| See course meetings        | courses they're in | ✓ (all courses)  | ✓       |
| Schedule meetings, mark completed / canceled | | own courses    | any course |
| Edit / reschedule a scheduled meeting | | own courses           | any course |
| Delete a meeting with no homework sent (ARU-265, ⋯ on the tile) | | own courses | any course |
| Read meeting notes (ARU-142; ARU-143: public ones, plus their own private ones) | courses they're in | own courses + courses they're in | ✓ |
| Add / edit own notes on a completed meeting (ARU-142; one each) | courses they're in | own courses + courses they're in | any course |
| Delete own notes | courses they're in | ✓ | ✓ |
| Delete anyone's public notes (ARU-125; ARU-143: a private note only by its author) | | own courses | any course |
| Mark a completed meeting's homework checked (ARU-126: no undo in the app) | | any course they can see, not one they're a listener of | any course |
| Mark / undo own attendance of a started meeting | courses they're in | courses they're in |  |
| See how many listeners sent homework for an assignment (ARU-130; count only) | courses they're in | all courses (not hidden ones they aren't in) | ✓ |
| See who sent homework for an assignment and who didn't, and remind those who didn't (ARU-193, ARU-224; once every 24 hours) | | courses they own or check | ✓ |
| See who attended a meeting | own marks only | ✓ (own courses and courses they don't listen to; own marks only where a listener) | ✓ |
| See materials              | ✓         | ✓                  | ✓       |
| Share / delete materials   |           | ✓ (own materials)  | ✓ (own) |
| Like Blog posts, see who liked them | ✓ | ✓                | ✓       |
| Read the comments on any Blog post, add a comment (ARU-226; formatted like posts, up to 10,000 characters, word filter applies) | ✓ | ✓ | ✓ |
| Edit own comment (ARU-226; shown as "Edited"; never a deleted account's) | ✓ | ✓ | ✓ |
| Delete own comment (ARU-226) | ✓ | ✓ | ✓ |
| Delete any comment on own Blog post (ARU-226; only while still a teacher or mentor) | | ✓ | ✓ |
| Delete any comment in the workspace (ARU-226; also from Profile → Reports) | | | ✓ |
| Like / unlike someone else's comment on a Blog post (ARU-227; once per comment; also a deleted account's comment) | ✓ | ✓ | ✓ |
| Like own comment (ARU-227; the heart is not a button, and the database refuses it) | | | |
| See the like count and who liked any comment they can see (ARU-227; **Liked by**, newest first) | ✓ | ✓ | ✓ |
| Add / edit / delete own course feedback | if a listener and the course started | if a listener and the course started | |
| Read course feedback and average | courses they can see (hidden: only if in it) | same | ✓ (all) |
| See Knowledge base, open PDFs | ✓      | ✓                  | ✓       |
| Upload PDFs (25 MB at most) |          | ✓                  | ✓       |
| Edit name / description / course of PDFs | | ✓ (own)   | ✓ (own) |
| Delete Knowledge base PDFs (ARU-86) |      | ✓ (own)   | ✓ (any) |
| Make a course-linked PDF course-only | | ✓ (own)       | ✓ (own) |
| See a course-only Knowledge base PDF | if in its course | if in its course, or its author | ✓ |
| Create a workspace at sign-up (and become its teacher, ARU-146) | | | ✓ |
| Join a workspace with its invite code at sign-up (waits for approval) | ✓ | (joins as a student) | |
| See / copy the workspace's invite code (Manage roles, ARU-146) | | | ✓ |
| Switch student ↔ mentor    |           |                    | ✓       |
| See others' `@username` on Manage roles (ARU-169) | | | ✓ (own workspace) |
| Make a one-time reset code (ARU-169) | | | ✓ (accepted students and mentors of own workspace, not self) |
| Use a reset code on Forgot password (signed out, own username) | ✓ | ✓ | |
| See or set someone else's password | | | (nobody) |
| Accept or reject new accounts |        |                    | ✓       |
| Delete own account (ARU-75) | ✓ | ✓ (owning no course) | only with the workspace (below) |
| Delete own account and the whole workspace; the other accounts are deactivated (ARU-180) | | | ✓ (own workspace) |
| Deactivated account (workspace deleted): sign out, delete own account; reads only its own profile | ✓ | ✓ | |
| Deactivated account: join another workspace with its invite code, as a waiting student (`rejoin_workspace`, ARU-181) | ✓ (own account) | ✓ (own account; joins as a student) | |
| Deactivated account: create a new workspace and become its teacher (`create_my_workspace`, ARU-181) | ✓ (own account) | ✓ (own account) | |
| Register / unregister own phone for push (`push_devices`, ARU-166; waiting / declined accounts: unregister only) | ✓ (own) | ✓ (own) | ✓ (own) |
| See and change own notification switches (Profile → Notifications, `notification_settings`, ARU-166) | ✓ (own) | ✓ (own) | ✓ (own) |
| See anyone else's phones or switches | | | (nobody) |
| Get push notifications (ARU-166): the people in the rows below, with that switch on, on every registered phone | as below | as below | as below |
| Get a push for every new course chat message (ARU-44, ARU-87; **Chat messages** on) | courses they're in | own courses + courses they're in | all courses |
| Get a push for every new general chat message (ARU-87; **General chat** on) | ✓ | ✓ | ✓ |
| Get "Your homework … was reviewed" (ARU-49; **Homework reviewed** on) | own homework, when checked | own homework (sent as a listener), when checked | (never sends homework) |
| Get "New homework" (ARU-50; **New homework** on) | courses they're in | courses they're in (not their own) |  |
| Get "New account waiting for your approval" (ARU-84; **New accounts** on) |  |  | ✓ (every new sign-up, and every deactivated account that joins, ARU-181) |
| Get "New homework to check" (ARU-89, ARU-224; **Homework submitted** on; never for their own homework) | never | courses they check; courses they own that have no checkers | courses they own that have no checkers |
| Get "New blog post" / "New file in the knowledge base" (ARU-102; **New materials** on) | items they can see, not their own | items they can see, not their own | items they can see, not their own |
| Get "New comment on your post" (ARU-227; **Comments and likes** on) | — (students write no posts) | comments by others on their own posts | comments by others on their own posts |
| Get "Your comment … got a like" (ARU-227; **Comments and likes** on; once per person and comment) | likes by others on their own comments | likes by others on their own comments | likes by others on their own comments |
| Get "New notes on a … meeting" (ARU-151; **Meeting notes** on) | courses they're in, not their own notes | courses they own or are in, not their own notes | all courses, not their own notes |
| Get the daily homework reminder at 18:00 their time (ARU-199; **Daily homework reminder** on; only with something to report) | homework still to send | homework still to send + homework waiting to be checked in the courses they check and in the courses they own that have no checkers (ARU-224) | homework waiting to be checked (all courses) |
| Turn Accountant on / off for a mentor (ARU-65) | |         | ✓       |
| Take over a paid course nobody handles (ARU-232) |         | accountants (courses they can see) |  |
| Select / unselect paid courses |         | accountants (select any unpaid course they can see; unselect only their own, ARU-232) |  |
| See paid courses, change their payment period | | accountants (see all they can see with who handles each; change only their own, ARU-232) | ✓ (all) |
| See / set / undo Paid marks and exemptions, see "Unpaid this month" (ARU-66) | | accountants (the paid courses they handle, ARU-232) | ✓ (all paid courses) |
| See own payment deadline or overdue line on a course card (`my_payment_dues`, ARU-66 / ARU-148) | not in the app since ARU-161 | not in the app since ARU-161 |  |
| Send / replace own payment request with a proof (ARU-99) | not in the app since ARU-161 (the database still accepts one) | not in the app since ARU-161 |  |
| See payment requests and proofs, request count (ARU-99) | none in the app (ARU-161) | accountants (current listeners of the paid courses they handle, ARU-232) | ✓ (all) |
| Delete payment proofs (only by deleting a course or discipline, ARU-99) | | | ✓ |
| Choose the app language (Profile → Language, saved in `profiles.language`, ARU-108) | own | own | own |
| Change own password (Supabase Auth, current password required, ARU-76) | own | own | own |
| See and save own first recovery code (ARU-165; also waiting / declined accounts) | own | own | own |
| Make a new recovery code (current password checked on the server, ARU-165) | own | own | own |
| Open the Privacy Policy and Terms of Use pages (public, also signed out; ARU-159) | ✓ | ✓ | ✓ |
| Agree to the documents (at sign-up, and to a new version: `agree_to_terms()`, also waiting / declined accounts; ARU-159) | own | own | own |
| Read agreements (`legal_agreements`, ARU-159) | own only | own only | own only (not others') |
| Forgot password with own username + recovery code (signed out, any account, ARU-165) | own | own | own |
| Read, make or replace another person's recovery code | (nobody) | (nobody) | (nobody) |
| Sign up with a username and display name (signed out, ARU-164) | ✓ | ✓ | ✓ |
| See own username (`usernames`, own row only; also waiting / declined accounts, ARU-164) | own | own | own |
| See others' usernames (access requests of own workspace, `access_requests()`, ARU-164) |  |  | ✓ |
| Choose own username and display name, once, as an older account (`choose_username()`, any approval state, ARU-168) | own | own | own |
| Moved to a generated `user-xxxxxx` username by the 60-day job (older accounts only, ARU-168) | ✓ | ✓ | (never) |
| Choose or change someone else's username |  |  | (nobody) |
| Become / stop being teacher (other than by creating a workspace at sign-up) |          |                    | (nobody) |
| Delete own account (ARU-75; password again; also waiting / declined accounts) | ✓ | ✓ (not while owning a course) | (never) |
| Delete someone else's account |         |                    | (nobody) |

¹ Since ARU-63 a mentor reaches a course through the Courses list (courses they own or attend, and courses with no
discipline), the Profile tab or a Knowledge base PDF's course link. Courses in a discipline that they neither own nor
attend aren't listed; database access to them is unchanged.

## Development workflow

New work goes through three Claude agents (requirements → dev → QA) coordinated in Linear. Every PR is
reviewed and merged by a person. See [`docs/agent-pipeline.md`](docs/agent-pipeline.md); the agents'
instructions are in [`.claude/skills/`](.claude/skills/).

A few rules are enforced in the app only, not by the database: a student sees only the title and description of
courses they are not in (course titles stay readable so they can be listed); a mentor who is a listener of a course
doesn't see the others' attendance there; checked homework and a meeting's homework check can't be undone in the app
(the database would allow it); Pay shows only from the payment period's first day to the month's end; and Set
exempt shows only on Unpaid listeners. The full list is in section 5 of "Sham: product documentation".

## Work in progress

- **Bug ARU-153:** saving your first note on a meeting doesn't close the Notes editor (it stays open with Save
  greyed out). In the dev pipeline.
- Waiting for the product owner (Needs Clarification): several photos per homework (ARU-150) and moving file
  storage to Cloudflare R2 (ARU-106).

How every feature behaves today is described in the Linear project documents **Sham: product documentation** and
**Sham: role checklists** (one manual test checklist per role).

## Next steps

1. Private (one-to-one) chat between teacher, mentors and students; each course already has a group chat.
