/**
 * send-push Edge Function
 *
 * Triggered by a Postgres pg_net webhook when a row is inserted into `notifications`.
 * Looks up the recipient's Expo push token and sends the notification via Expo Push API.
 * Respects the recipient's notification_preferences stored in their profile.
 *
 * Environment variables (set in Supabase dashboard → Edge Functions → send-push → Secrets):
 *   WEBHOOK_SECRET  — shared secret set in the DB trigger to verify origin
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

interface NotificationRow {
  id: string;
  user_id: string;
  type: 'like' | 'comment' | 'reply' | 'comment_like' | 'hug' | 'friend_request' | 'follow' | 'report' | 'new_cry';
  actor_id: string;
  cry_id: string | null;
  reference_id: string | null;
  created_at: string;
}

/** Maps notification type → notification_preferences key */
const PREF_KEY: Record<string, string> = {
  like:           'new_likes',
  hug:            'new_likes',
  comment:        'new_comments',
  reply:          'new_comments',
  comment_like:   'new_likes',
  follow:         'new_followers',
  friend_request: 'friend_requests',
  new_cry:        'friend_cries',
};

Deno.serve(async (req: Request) => {
  // ── Auth check ─────────────────────────────────────────────────────────────
  // Closed by default: without a configured secret nothing gets through.
  const webhookSecret = Deno.env.get('WEBHOOK_SECRET');
  if (!webhookSecret) {
    console.error('[send-push] WEBHOOK_SECRET is not set, refusing all requests');
    return new Response('Not configured', { status: 503 });
  }
  if (req.headers.get('x-webhook-secret') !== webhookSecret) {
    return new Response('Unauthorized', { status: 401 });
  }

  let body: { id?: string; record?: { id?: string }; new?: { id?: string } };
  try {
    body = await req.json();
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  // pg_net sends the raw row as JSON; Supabase DB webhooks wrap it in { record, ... }.
  // Only the id is taken from the request. Everything else is read back from the
  // table, so a request can only ever repeat a real, recent notification.
  const id = body.record?.id ?? body.new?.id ?? body.id;
  if (!id || typeof id !== 'string') {
    return new Response('Missing payload fields', { status: 400 });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const supabase    = createClient(supabaseUrl, serviceKey);

  const { data: row } = await supabase
    .from('notifications')
    .select('id, user_id, type, actor_id, cry_id, reference_id, created_at')
    .eq('id', id)
    .maybeSingle<NotificationRow>();
  if (!row?.user_id || !row?.type) {
    return new Response('Unknown notification', { status: 404 });
  }
  if (Date.now() - new Date(row.created_at).getTime() > 10 * 60 * 1000) {
    return new Response('Notification too old', { status: 410 });
  }

  // ── Fetch recipient's push token + notification preferences ────────────────
  const { data: recipient } = await supabase
    .from('profiles')
    .select('push_token, notification_preferences')
    .eq('id', row.user_id)
    .single();

  if (!recipient?.push_token) {
    // No token → user hasn't granted permission; nothing to send
    return new Response(JSON.stringify({ sent: false, reason: 'no_token' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── Check notification preferences ────────────────────────────────────────
  const prefs: Record<string, boolean> = recipient.notification_preferences ?? {};
  const prefKey = PREF_KEY[row.type];
  if (prefKey && prefs[prefKey] === false) {
    // User has explicitly disabled this notification type
    console.log(`[send-push] skipped — user ${row.user_id} disabled ${prefKey}`);
    return new Response(
      JSON.stringify({ sent: false, reason: 'pref_disabled', pref: prefKey }),
      { headers: { 'Content-Type': 'application/json' } },
    );
  }

  // ── Fetch actor's display name ──────────────────────────────────────────────
  const { data: actor } = await supabase
    .from('profiles')
    .select('display_name, username')
    .eq('id', row.actor_id)
    .single();

  const actorName = actor?.display_name ?? actor?.username ?? 'Someone';

  // ── Build notification copy ─────────────────────────────────────────────────
  let title = 'Teardrop';
  let body_text = '';

  switch (row.type) {
    case 'like':
      title = `${actorName} liked your cry 💧`;
      body_text = 'Tap to see your cry';
      break;
    case 'hug':
      title = `${actorName} sent you a hug 🫂`;
      body_text = 'Tap to see your cry';
      break;
    case 'comment':
    case 'reply': {
      title = row.type === 'reply'
        ? `${actorName} replied 💬`
        : `${actorName} commented 💬`;
      // Fetch comment content if available
      if (row.reference_id) {
        const { data: comment } = await supabase
          .from('comments')
          .select('content')
          .eq('id', row.reference_id)
          .single();
        body_text = comment?.content ?? 'Tap to see the comment';
      } else {
        body_text = 'Tap to see the comment';
      }
      break;
    }
    case 'comment_like': {
      title = `${actorName} liked your comment 💧`;
      // reference_id is the comment that was liked — show it back to the author
      if (row.reference_id) {
        const { data: comment } = await supabase
          .from('comments')
          .select('content')
          .eq('id', row.reference_id)
          .single();
        body_text = comment?.content ?? 'Tap to see the comment';
      } else {
        body_text = 'Tap to see the comment';
      }
      break;
    }
    case 'follow':
      title = `${actorName} started following you 👤`;
      body_text = 'Tap to see their profile';
      break;
    case 'report':
      // Moderator-only. Deliberately urgent wording: the clock on Guideline
      // 1.2 is 24 hours from the moment this is sent.
      title = 'New report ⚑';
      body_text = 'Someone reported content. Review within 24 hours.';
      break;
    case 'friend_request':
      title = `${actorName} sent you a friend request`;
      body_text = 'Tap to respond';
      break;
    // Deliberately says nothing about the cry itself: which emotion it was and
    // what the note said belong to the person who wrote them, and a lock screen
    // is read by whoever is holding the phone.
    case 'new_cry':
      title = `${actorName} just shared a cry 💧`;
      body_text = 'Tap to see it and send a hug';
      break;
    default:
      title = `New notification from ${actorName}`;
      body_text = 'Tap to open Teardrop';
  }

  // ── Build deep-link data ────────────────────────────────────────────────────
  const data: Record<string, string> = { type: row.type };
  if (row.cry_id) data.cry_id = row.cry_id;
  if (row.actor_id) data.actor_id = row.actor_id;

  // ── Send via Expo Push API ──────────────────────────────────────────────────
  const message = {
    to: recipient.push_token,
    title,
    body: body_text,
    data,
    sound: 'default',
    priority: 'high',
    channelId: 'default',
  };

  const expoRes = await fetch(EXPO_PUSH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'Accept-Encoding': 'gzip, deflate',
    },
    body: JSON.stringify(message),
  });

  const expoData = await expoRes.json();
  console.log('[send-push] Expo response:', JSON.stringify(expoData));

  // ── Drop a dead token ───────────────────────────────────────────────────────
  // After a reinstall the old token can be rejected straight away in the
  // ticket. Clearing it stops every later send to this person going nowhere;
  // the app stores a fresh one once permission is given again. (When Expo only
  // finds out later, it shows up in the receipts, which nothing reads yet.)
  const tickets = Array.isArray(expoData?.data) ? expoData.data : [expoData?.data];
  const dead = tickets.some(
    (t: any) => t?.status === 'error' && t?.details?.error === 'DeviceNotRegistered',
  );
  if (dead) {
    await supabase
      .from('profiles')
      .update({ push_token: null })
      .eq('id', row.user_id)
      .eq('push_token', recipient.push_token);
    console.log(`[send-push] cleared dead token for ${row.user_id}`);
  }

  return new Response(JSON.stringify({ sent: true, expo: expoData }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
