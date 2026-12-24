/**
 * lib/month-friends.ts — the part of Month in Tears that is about others.
 *
 * Only for the person whose month it is, never on the poster: these are other
 * people's hugs and words. Without a connection it is simply not there.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { monthRange, type MonthKey, type Reactions } from './month';

export interface MonthFriends { received: Reactions; given: Reactions }

type Row = { user_id: string; cries: { user_id: string } | null };

/** What was given and received during the month. Null when it could not be found out. */
export async function getMonthFriends(key: MonthKey): Promise<MonthFriends | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const me = session?.user.id;
    if (!me) return null;
    const { from, to } = monthRange(key);

    const received = (table: string) => supabase.from(table)
      .select('user_id, cries!inner(user_id)').eq('cries.user_id', me).neq('user_id', me)
      .gte('created_at', from).lt('created_at', to);
    const given = (table: string) => supabase.from(table)
      .select('user_id, cries(user_id)').eq('user_id', me)
      .gte('created_at', from).lt('created_at', to);

    const [blocked, ...answers] = await Promise.all([
      supabase.from('blocks').select('blocked_id').eq('blocker_id', me),
      received('cry_hugs'), received('likes'), received('comments'),
      given('cry_hugs'), given('likes'), given('comments'),
    ]);
    if (blocked.error || answers.some(a => a.error)) return null;

    // Someone who was blocked was not there for them.
    const out = new Set((blocked.data ?? []).map(b => b.blocked_id));
    const [h, l, c, gh, gl, gc] = answers.map(a => (a.data ?? []) as unknown as Row[]);
    const from_ = (rows: Row[]) => rows.filter(r => !out.has(r.user_id)).length;
    // A reaction to one's own cry is not one to somebody else.
    const to_ = (rows: Row[]) => rows.filter(r => r.cries?.user_id !== me).length;
    return {
      received: { hugs: from_(h), likes: from_(l), comments: from_(c) },
      given: { hugs: to_(gh), likes: to_(gl), comments: to_(gc) },
    };
  } catch {
    return null;
  }
}

// ─── The quiet invitation ─────────────────────────────────────────────────────

const inviteKey = (userId: string) => `teardrop_month_invite_${userId}`;

/**
 * Whether to show "Invite a friend" on this month's card, for someone who
 * follows nobody. Left alone two months in a row it does not come back: many
 * use the app only for themselves, and that is fine.
 */
export async function offerInvite(userId: string, month: MonthKey): Promise<boolean> {
  try {
    const seen: MonthKey[] = JSON.parse((await AsyncStorage.getItem(inviteKey(userId))) ?? '[]');
    if (seen.includes(month)) return true;
    if (seen.length >= 2) return false;
    await AsyncStorage.setItem(inviteKey(userId), JSON.stringify([...seen, month]));
    return true;
  } catch {
    return false;
  }
}

/** They used it, so it may be there next month too. */
export function inviteUsed(userId: string): Promise<void> {
  return AsyncStorage.removeItem(inviteKey(userId)).catch(() => {});
}
