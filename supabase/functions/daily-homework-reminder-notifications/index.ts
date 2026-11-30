// ARU-199: the daily homework reminder: one push a day at 18:00 the user's time with the homework they still have to
// send and the homework waiting for them to check. Called every 15 minutes by the pg_cron job daily-homework-reminders
// (migration 0086, through pg_net, with the secret in x-cron-secret). The logic is in ../_shared/daily-homework.ts
// (tested with Jest); this file only wires it to Supabase and push.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets, or `npx supabase secrets set ...`):
//   EXPO_ACCESS_TOKEN               optional (ARU-166): only if push security is turned on in Expo.
//   DAILY_REMINDER_SECRET           a random string; the same value goes into Vault as 'daily_reminder_secret'
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Deploy without JWT verification (the cron job sends the secret, not a Supabase JWT):
//   npx supabase functions deploy daily-homework-reminder-notifications --no-verify-jwt

import { createClient } from 'npm:@supabase/supabase-js@2';

import { type DailyHomeworkRow, handleDailyHomeworkRequest } from '../_shared/daily-homework.ts';
import { type PushServiceClient, sendPushMessages } from '../_shared/push.ts';

const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN') || undefined;
const secret = Deno.env.get('DAILY_REMINDER_SECRET') ?? '';
const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((request) =>
  handleDailyHomeworkRequest(request, secret, {
    async claim() {
      // No arguments: the database uses its own clock.
      const { data, error } = await supabase.rpc('claim_daily_homework_reminders');
      if (error) throw new Error(error.message);
      return (data ?? []) as DailyHomeworkRow[];
    },
    send: (messages) => sendPushMessages(supabase as unknown as PushServiceClient, fetch, messages, { accessToken }),
    log: (line) => console.log(line),
  }),
);
