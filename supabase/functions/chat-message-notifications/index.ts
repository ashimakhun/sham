// ARU-44: a push notification "New message in the <course title> chat" when someone else writes in a course chat; since
// ARU-87 (0046) for every message, and also "New message in the general chat" for the general chat. Called through
// pg_net by the after-insert triggers on course_messages (0036, {"message_id"}) and general_messages (0046,
// {"general_message_id"}), with `Authorization: Bearer <CHAT_NOTIFY_SECRET>`. The logic is in ../_shared/chat-message.ts (tested with Jest); this file
// only wires it to Supabase and push.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets, or `npx supabase secrets set ...`):
//   EXPO_ACCESS_TOKEN optional (ARU-166): only if push security is turned on in Expo. The function sends push (ARU-166).
//   CHAT_NOTIFY_SECRET  a random string; the same value goes into Vault as 'chat_notify_secret'
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Deploy without JWT verification (the trigger sends the secret, not a Supabase JWT):
//   npx supabase functions deploy chat-message-notifications --no-verify-jwt

import { createClient } from 'npm:@supabase/supabase-js@2';

import {
  type ChatMessageRecipients,
  type GeneralMessageRecipients,
  handleChatMessageRequest,
} from '../_shared/chat-message.ts';
import { type PushServiceClient, sendPushMessages } from '../_shared/push.ts';

const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN') || undefined;
const secret = Deno.env.get('CHAT_NOTIFY_SECRET') ?? '';
const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((request) =>
  handleChatMessageRequest(request, secret, {
    async recipients(messageId) {
      const { data, error } = await supabase.rpc('chat_message_recipients', { message: messageId });
      if (error) throw new Error(error.message);
      return ((data ?? []) as ChatMessageRecipients[])[0] ?? null;
    },
    async generalRecipients(messageId) {
      const { data, error } = await supabase.rpc('general_message_recipients', { message: messageId });
      if (error) throw new Error(error.message);
      return ((data ?? []) as GeneralMessageRecipients[])[0] ?? null;
    },
    // ARU-198: the course of the message, so a tap opens that course's chat (read with the service role).
    async courseOf(messageId) {
      const { data, error } = await supabase.from('course_messages').select('course_id').eq('id', messageId).maybeSingle();
      if (error) throw new Error(error.message);
      return (data as { course_id?: string } | null)?.course_id ?? null;
    },
    send: (messages) => sendPushMessages(supabase as unknown as PushServiceClient, fetch, messages, { accessToken }),
    log: (line) => console.log(line),
  }),
);
