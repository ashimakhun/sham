// ARU-193: a push reminder to the listeners who haven't sent a meeting's homework, when the teacher, the course owner
// or a mentor taps "Remind all who didn't send". Called through pg_net by the after-insert trigger on
// homework_reminders (migration 0083), with "Authorization: Bearer <secret>". The logic is in
// ../_shared/homework-reminder.ts (tested with Jest); this file only wires it to Supabase and push.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets, or `npx supabase secrets set ...`):
//   EXPO_ACCESS_TOKEN               optional (ARU-166): only if push security is turned on in Expo.
//   HOMEWORK_REMINDER_NOTIFY_SECRET a random string; the same value goes into Vault as 'homework_reminder_notify_secret'
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Deploy without JWT verification (the trigger sends the secret, not a Supabase JWT):
//   npx supabase functions deploy homework-reminder-notifications --no-verify-jwt

import { createClient } from 'npm:@supabase/supabase-js@2';

import { handleHomeworkReminderRequest, type HomeworkReminderRecipient } from '../_shared/homework-reminder.ts';
import { type PushServiceClient, sendPushMessages } from '../_shared/push.ts';

const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN') || undefined;
const secret = Deno.env.get('HOMEWORK_REMINDER_NOTIFY_SECRET') ?? '';
const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((request) =>
  handleHomeworkReminderRequest(request, secret, {
    async recipients(reminderId) {
      const { data, error } = await supabase.rpc('homework_reminder_recipients', { reminder: reminderId });
      if (error) throw new Error(error.message);
      return (data ?? []) as HomeworkReminderRecipient[];
    },
    // ARU-198: the reminder's assignment, so a tap opens Send homework for it (read with the service role).
    async assignmentOf(reminderId) {
      const { data, error } = await supabase.from('homework_reminders').select('assignment_id').eq('id', reminderId).maybeSingle();
      if (error) throw new Error(error.message);
      return (data as { assignment_id?: string } | null)?.assignment_id ?? null;
    },
    send: (messages) => sendPushMessages(supabase as unknown as PushServiceClient, fetch, messages, { accessToken }),
    log: (line) => console.log(line),
  }),
);
