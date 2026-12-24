/**
 * Social layer — friend requests, follows, search, likes, comments.
 * All calls require an active Supabase session.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { pushMoment } from './push-ask';
import type { ProfileCry } from './profile-cries';
import { getMyPrivateProfile } from './profile';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface UserResult {
  id: string;
  username: string;
  display_name: string;
  avatar_uri: string | null;
  is_public: boolean;
  /** Relationship from the current user's perspective */
  relation: 'none' | 'following' | 'request_sent' | 'request_received' | 'self';
  /** Why they are suggested. Not there for people who were searched for. */
  why?: string;
}

export interface FriendRequest {
  id: string;
  from_user_id: string;
  to_user_id: string;
  status: 'pending' | 'accepted' | 'rejected';
  created_at: string;
  from_profile?: { username: string; display_name: string; avatar_uri: string | null };
}

export interface SocialCry {
  id: string;
  user_id: string;
  created_at: string;
  latitude: number;
  longitude: number;
  emotion: string;
  intensity: number;
  note: string | null;
  photo_uri: string | null;
  audio_uri: string | null;
  country: string | null;
  country_code: string | null;
  /** The city. See lib/city.ts. */
  place_name: string | null;
  visibility: 'everyone' | 'followers' | 'close_friends' | 'only_me';
  tags: string[] | null;
  like_count: number;
  comment_count: number;
  liked_by_me: boolean;
  hug_count: number;
  hugged_by_me: boolean;
  profile: { username: string; display_name: string; avatar_uri: string | null; selected_tears?: string[]; allow_comments?: boolean };
}

export interface BlockedUser {
  id: string;
  username: string;
  display_name: string;
  avatar_uri: string | null;
  blocked_at: string;
}

export interface CloseFriend {
  id: string;        // close_friends row id
  friend_id: string;
  username: string;
  display_name: string;
  avatar_uri: string | null;
}

export interface ProfileSettings {
  profile_visibility: 'everyone' | 'followers' | 'only_me';
  allow_comments: boolean;
  /** When false, others see reaction counts on your cries but not who reacted. */
  show_reactions: boolean;
  /** When false, others see follower counts but cannot open the lists. */
  show_follow_lists: boolean;
  /**
   * One key per push type the app actually sends. There is no key for cries
   * from people you follow: no such push exists, and the switch that used to
   * offer it turned nothing off. See supabase/functions/send-push for the
   * mapping this has to stay in step with.
   */
  notification_preferences: {
    new_likes: boolean;
    new_comments: boolean;
    new_followers: boolean;
    friend_requests: boolean;
    /** Someone you follow logged a cry you are allowed to see. */
    friend_cries: boolean;
    /** Month in Tears, on the 1st. Sent from the database, not by send-push. */
    month_in_tears: boolean;
  };
}

export interface Comment {
  id: string;
  user_id: string;
  cry_id: string;
  content: string;
  created_at: string;
  parent_comment_id: string | null;
  like_count: number;
  liked_by_me: boolean;
  profile: { username: string; display_name: string; avatar_uri: string | null };
}

export interface Notification {
  id: string;
  user_id: string;
  type: 'like' | 'comment' | 'reply' | 'comment_like' | 'hug' | 'friend_request' | 'follow' | 'report' | 'new_cry';
  actor_id: string;
  cry_id: string | null;
  reference_id: string | null;
  read: boolean;
  created_at: string;
  actor: { username: string; display_name: string; avatar_uri: string | null };
  cry?: { emotion: string; intensity: number } | null;
  comment_content?: string | null;
}

// ─── Search ───────────────────────────────────────────────────────────────────

export async function searchUsers(query: string): Promise<UserResult[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];

  // Cap length (usernames are ≤20 chars) so we never send a pathological pattern.
  const q = query.toLowerCase().trim().replace(/^@/, '').slice(0, 30);
  if (!q) return [];

  // Escape LIKE wildcards so the input is matched literally. Without this a bare
  // "%" matches every user, and "_" (a valid username char) acts as a wildcard.
  const pattern = `%${q.replace(/[\\%_]/g, c => `\\${c}`)}%`;

  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_uri, is_public')
    .ilike('username', pattern)
    .neq('id', session.user.id)
    .limit(20);

  if (error || !data) return [];

  // Fetch follows, pending requests, and blocks in parallel
  const [followsRes, requestsRes, blocksRes] = await Promise.all([
    supabase.from('follows').select('following_id').eq('follower_id', session.user.id),
    supabase.from('friend_requests').select('to_user_id, from_user_id, status').or(
      `from_user_id.eq.${session.user.id},to_user_id.eq.${session.user.id}`
    ).eq('status', 'pending'),
    supabase.from('blocks').select('blocked_id').eq('blocker_id', session.user.id),
  ]);

  const followingIds = new Set((followsRes.data ?? []).map(f => f.following_id));
  const sentTo = new Set((requestsRes.data ?? [])
    .filter(r => r.from_user_id === session.user.id).map(r => r.to_user_id));
  const receivedFrom = new Set((requestsRes.data ?? [])
    .filter(r => r.to_user_id === session.user.id).map(r => r.from_user_id));
  const blockedIds = new Set((blocksRes.data ?? []).map(b => b.blocked_id));

  return data
    .filter(u => !blockedIds.has(u.id))
    .map(u => ({
      ...u,
      relation: followingIds.has(u.id)
        ? 'following'
        : sentTo.has(u.id)
          ? 'request_sent'
          : receivedFrom.has(u.id)
            ? 'request_received'
            : 'none',
    })) as UserResult[];
}

// ─── Suggestions ──────────────────────────────────────────────────────────────

/** Why someone is suggested, in words. */
export function suggestionReason(s: { reason: string; via: string | null; via_count: number }): string {
  if (s.reason === 'follows_you') return 'Follows you';
  if (s.reason === 'reacted') return 'Reacted to your cries';
  const others = s.via_count - 1;
  return `Followed by ${s.via ?? 'a friend'}${others > 0 ? ` and ${others} ${others === 1 ? 'other' : 'others'}` : ''}`;
}

/** People with a connection already. Empty when there are none or they could not be fetched. */
export async function suggestFriends(): Promise<UserResult[]> {
  const { data, error } = await supabase.rpc('suggest_friends');
  if (error || !data) return [];
  return (data as any[]).map(u => ({
    id: u.id, username: u.username, display_name: u.display_name ?? u.username,
    avatar_uri: u.avatar_uri, relation: 'none', why: suggestionReason(u),
  })) as UserResult[];
}

// ─── Follows ──────────────────────────────────────────────────────────────────

/** False when it was not saved. Already following them counts as saved. */
export async function followUser(targetId: string): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const { error } = await supabase.from('follows').insert({ follower_id: session.user.id, following_id: targetId });
  if (!error) pushMoment('follow');
  return !error || error.code === '23505';
}

/** False when it was not saved: supabase-js reports errors, it does not throw. */
export async function unfollowUser(targetId: string): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const { error } = await supabase.from('follows')
    .delete()
    .eq('follower_id', session.user.id)
    .eq('following_id', targetId);
  return !error;
}

// ─── Friend requests ──────────────────────────────────────────────────────────

export async function sendFriendRequest(toUserId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  await supabase.from('friend_requests').insert({
    from_user_id: session.user.id,
    to_user_id: toUserId,
  });
}

export async function respondToFriendRequest(
  requestId: string,
  action: 'accepted' | 'rejected'
): Promise<void> {
  // On 'accepted', the trg_friend_request_accept DB trigger (SECURITY DEFINER)
  // creates the mutual follow server-side. The old client-side double upsert
  // could never work: follows INSERT RLS only permits follower_id = auth.uid(),
  // so the requester→accepter direction silently failed.
  await supabase.from('friend_requests')
    .update({ status: action })
    .eq('id', requestId);
}

export async function getPendingRequests(): Promise<FriendRequest[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];

  const { data } = await supabase
    .from('friend_requests')
    .select('*, from_profile:profiles!friend_requests_from_user_id_fkey(username, display_name, avatar_uri)')
    .eq('to_user_id', session.user.id)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  return (data ?? []) as FriendRequest[];
}

// ─── Shared helper: enrich raw cry rows with like/comment counts ──────────────

async function enrichCries(
  cries: any[],
  userId: string
): Promise<SocialCry[]> {
  if (cries.length === 0) return [];
  const cryIds = cries.map(c => c.id);
  // Counts come from the cry_engagement view (computed in the DB — the old
  // raw-row counting silently capped at PostgREST's 1000-row limit). The
  // caller's own likes/hugs are fetched separately and stay bounded at one
  // row per cry.
  const [engagementRes, myLikesRes, myHugsRes] = await Promise.all([
    supabase.from('cry_engagement')
      .select('cry_id, like_count, hug_count, comment_count')
      .in('cry_id', cryIds),
    userId
      ? supabase.from('likes').select('cry_id').in('cry_id', cryIds).eq('user_id', userId)
      : Promise.resolve({ data: [] as { cry_id: string }[] }),
    userId
      ? supabase.from('cry_hugs').select('cry_id').in('cry_id', cryIds).eq('user_id', userId)
      : Promise.resolve({ data: [] as { cry_id: string }[] }),
  ]);
  const engagement: Record<string, { like_count: number; hug_count: number; comment_count: number }> = {};
  for (const e of engagementRes.data ?? []) engagement[e.cry_id] = e;
  const myLikedSet = new Set((myLikesRes.data ?? []).map(l => l.cry_id));
  const myHuggedSet = new Set((myHugsRes.data ?? []).map(h => h.cry_id));
  return cries.map(c => ({
    ...c,
    like_count: engagement[c.id]?.like_count ?? 0,
    comment_count: engagement[c.id]?.comment_count ?? 0,
    liked_by_me: myLikedSet.has(c.id),
    hug_count: engagement[c.id]?.hug_count ?? 0,
    hugged_by_me: myHuggedSet.has(c.id),
    profile: c.profile || { username: 'unknown', display_name: 'Unknown', avatar_uri: null },
  })) as SocialCry[];
}

const CRY_SELECT = `
  id, user_id, created_at, latitude, longitude, emotion,
  intensity, note, photo_uri, audio_uri, country, country_code, place_name, visibility, tags,
  profile:profiles!cries_user_id_fkey(username, display_name, avatar_uri, is_public, selected_tears, allow_comments)
`;

/** Feeds throw when they cannot be read, so a lost connection never looks like an empty feed. */
function must<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error || !data) throw new Error(error?.message ?? 'No answer');
  return data;
}

// ─── Following feed ───────────────────────────────────────────────────────────

export const FEED_PAGE_SIZE = 30;

/**
 * @param before — cursor for infinite scroll: only cries older than this
 *                 created_at are returned. Omit for the first page.
 */
export async function getSocialFeed(before?: string): Promise<SocialCry[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];

  const [followData, blocksData] = await Promise.all([
    supabase.from('follows').select('following_id').eq('follower_id', session.user.id),
    supabase.from('blocks').select('blocked_id').eq('blocker_id', session.user.id),
  ]);

  const followingIds = must(followData).map(f => f.following_id);
  const blockedIds = new Set(must(blocksData).map(b => b.blocked_id));
  // Only followed users — own cries shown separately in "Mine" tab
  const allIds = followingIds.filter(id => !blockedIds.has(id));
  if (allIds.length === 0) return [];

  let query = supabase
    .from('cries').select(CRY_SELECT)
    .in('user_id', allIds)
    .order('created_at', { ascending: false })
    .limit(FEED_PAGE_SIZE);
  if (before) query = query.lt('created_at', before);

  const cries = must(await query);
  // RLS already enforces visibility + block rules — no client-side is_public filter needed
  return enrichCries(cries, session.user.id);
}

/** Own cries for the feed's "Mine" tab, paginated like the following feed. */
export async function getMineFeed(before?: string): Promise<SocialCry[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];

  let query = supabase
    .from('cries').select(CRY_SELECT)
    .eq('user_id', session.user.id)
    .order('created_at', { ascending: false })
    .limit(FEED_PAGE_SIZE);
  if (before) query = query.lt('created_at', before);

  return enrichCries(must(await query), session.user.id);
}

// ─── Global feed (public profiles) ───────────────────────────────────────────

export async function getGlobalFeed(): Promise<SocialCry[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];

  const blockedIds = new Set(must(await supabase
    .from('blocks').select('blocked_id').eq('blocker_id', session.user.id)).map(b => b.blocked_id));

  const cries = must(await supabase
    .from('cries').select(CRY_SELECT)
    .order('created_at', { ascending: false })
    .limit(60));
  // Only public profiles; never show blocked users; own cries always visible
  const visible = cries.filter(c =>
    !blockedIds.has(c.user_id) &&
    ((c.profile as any)?.is_public !== false || c.user_id === session.user.id)
  );
  return enrichCries(visible, session.user.id);
}

// ─── Map cries by filter ──────────────────────────────────────────────────────

export type MapFilter = 'mine' | 'following' | 'global';

export async function getMapCries(filter: MapFilter): Promise<SocialCry[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];

  if (filter === 'mine') {
    const cries = must(await supabase
      .from('cries').select(CRY_SELECT)
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false })
      .limit(500)); // cap the map payload — heavy criers were downloading everything
    return enrichCries(cries, session.user.id);
  }

  if (filter === 'following') {
    const [followData, blocksData] = await Promise.all([
      supabase.from('follows').select('following_id').eq('follower_id', session.user.id),
      supabase.from('blocks').select('blocked_id').eq('blocker_id', session.user.id),
    ]);
    const blockedIds = new Set(must(blocksData).map(b => b.blocked_id));
    const followingIds = must(followData).map(f => f.following_id).filter(id => !blockedIds.has(id));
    // Exclude own cries — use 'mine' filter for those
    if (followingIds.length === 0) return [];
    const cries = must(await supabase
      .from('cries').select(CRY_SELECT).in('user_id', followingIds)
      .order('created_at', { ascending: false })
      .limit(500)); // cap the map payload
    // RLS already enforces visibility + block rules
    return enrichCries(cries, session.user.id);
  }

  // global
  return getGlobalFeed();
}

// ─── Single cry + user's public cries ────────────────────────────────────────

/** Null when it is gone or hidden from you. Throws when it could not be fetched. */
export async function getCry(cryId: string): Promise<SocialCry | null> {
  const { data: { session } } = await supabase.auth.getSession();
  const { data, error } = await supabase
    .from('cries').select(CRY_SELECT).eq('id', cryId).single();
  if (error && error.code !== 'PGRST116') throw new Error(error.message);   // that code is "no such row"
  if (!data) return null;
  const enriched = await enrichCries([data], session?.user.id ?? '');
  return enriched[0] ?? null;
}

/**
 * Every cry of theirs you are allowed to see, newest first, with just what the
 * profile draws. Throws when they could not be fetched.
 */
export async function getProfileCries(userId: string): Promise<ProfileCry[]> {
  const PAGE = 1000;   // the most the server answers with at once
  const all: ProfileCry[] = [];
  for (;;) {
    const page = must(await supabase
      .from('cries')
      .select('id, created_at, emotion, intensity, note, latitude, longitude, country, country_code, place_name')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(all.length, all.length + PAGE - 1));
    all.push(...page);
    if (page.length < PAGE) return all;
  }
}

// ─── Block / unblock ──────────────────────────────────────────────────────────

/** False when the block was not saved, so nobody is told they are safe when they are not. */
export async function blockUser(targetId: string): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const [block] = await Promise.all([
    supabase.from('blocks').upsert(
      { blocker_id: session.user.id, blocked_id: targetId },
      { onConflict: 'blocker_id,blocked_id', ignoreDuplicates: true }
    ),
    // Also unfollow them so their cries disappear immediately
    supabase.from('follows')
      .delete()
      .eq('follower_id', session.user.id)
      .eq('following_id', targetId),
  ]);
  return !block.error;
}

export async function unblockUser(targetId: string): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const { error } = await supabase.from('blocks')
    .delete()
    .eq('blocker_id', session.user.id)
    .eq('blocked_id', targetId);
  return !error;
}

// ─── Who reacted ──────────────────────────────────────────────────────────────

export interface Reactor {
  id: string;
  username: string;
  display_name: string;
  avatar_uri: string | null;
  /** A person can both like and hug the same cry, so these aren't exclusive. */
  liked: boolean;
  hugged: boolean;
}

/**
 * The people behind the like and hug counts on a cry.
 *
 * Returns null when the owner has switched `show_reactions` off, which the
 * caller should treat as "don't offer the list at all" rather than "the list
 * is empty". Own cries always come back, since the setting is about other
 * people looking.
 *
 * The counts stay visible either way. This is only ever about the names.
 *
 * RLS on `likes` and `cry_hugs` already restricts rows to cries the viewer is
 * allowed to see, so this preference sits on top of a boundary that holds
 * rather than being the boundary itself.
 */
export async function getCryReactors(cryId: string): Promise<Reactor[] | null> {
  const { data: { session } } = await supabase.auth.getSession();

  const { data: cry } = await supabase
    .from('cries')
    .select('user_id, profile:profiles!cries_user_id_fkey(show_reactions)')
    .eq('id', cryId)
    .single();
  if (!cry) return null;

  const isOwner = !!session && cry.user_id === session.user.id;
  if (!isOwner && (cry.profile as any)?.show_reactions === false) return null;

  const [likesRes, hugsRes] = await Promise.all([
    supabase.from('likes')
      .select('profile:profiles!likes_user_id_fkey(id, username, display_name, avatar_uri)')
      .eq('cry_id', cryId),
    supabase.from('cry_hugs')
      .select('profile:profiles!cry_hugs_user_id_fkey(id, username, display_name, avatar_uri)')
      .eq('cry_id', cryId),
  ]);

  const byId = new Map<string, Reactor>();
  const add = (row: any, kind: 'liked' | 'hugged') => {
    const p = row?.profile;
    if (!p?.id) return;
    const existing = byId.get(p.id);
    if (existing) { existing[kind] = true; return; }
    byId.set(p.id, {
      id: p.id, username: p.username, display_name: p.display_name,
      avatar_uri: p.avatar_uri, liked: kind === 'liked', hugged: kind === 'hugged',
    });
  };

  (likesRes.data ?? []).forEach(r => add(r, 'liked'));
  (hugsRes.data ?? []).forEach(r => add(r, 'hugged'));

  return [...byId.values()];
}

// ─── Reports ──────────────────────────────────────────────────────────────────

/**
 * What can be reported. Comments were missing: someone could write something
 * vile in a comment and the only options were reporting the whole cry it sat
 * under, or the whole person.
 */
export type ReportTarget = 'cry' | 'user' | 'comment';

/**
 * Report a cry, comment or user profile.
 * Returns 'ok' on success, 'duplicate' if already reported, 'error' otherwise.
 */
export async function reportContent(
  type: ReportTarget,
  reportedId: string,
  reason: string,
): Promise<'ok' | 'duplicate' | 'error'> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return 'error';

  // Bound the free-text reason regardless of what the caller passes in.
  const safeReason = reason.trim().slice(0, 1000);
  if (!safeReason) return 'error';

  const { error } = await supabase.from('reports').insert({
    reporter_id: session.user.id,
    reported_type: type,
    reported_id: reportedId,
    reason: safeReason,
  });

  if (error?.code === '23505') return 'duplicate'; // unique constraint violation
  if (error) {
    console.warn('[reportContent] error:', error.message);
    return 'error';
  }
  return 'ok';
}

export async function isUserBlocked(targetId: string): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const { data } = await supabase
    .from('blocks').select('id')
    .eq('blocker_id', session.user.id)
    .eq('blocked_id', targetId)
    .maybeSingle();
  return !!data;
}

// ─── Likes ────────────────────────────────────────────────────────────────────

/**
 * Records that this person has seen a cry. Fire-and-forget.
 *
 * One row per person per cry ever, so re-opening the same cry costs nothing and
 * the number can never be inflated by refreshing. A failure here must never be
 * visible: nobody's evening should be interrupted to tell them a view counter
 * did not save.
 */
export async function recordView(cryId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { error } = await supabase.from('cry_views')
    .insert({ cry_id: cryId, viewer_id: session.user.id });
  // 23505 = already seen. That is the normal case, not a problem.
  if (error && error.code !== '23505') console.warn('[recordView]', error.message);
}

/**
 * How many distinct people have seen a cry.
 *
 * Readable only by the cry's author — RLS returns zero rows to anyone else, so
 * there is no way for this to leak a number to the wrong person even if it were
 * called from the wrong screen.
 */
export async function getViewCount(cryId: string): Promise<number> {
  const { count, error } = await supabase.from('cry_views')
    .select('cry_id', { count: 'exact', head: true })
    .eq('cry_id', cryId);
  if (error) { console.warn('[getViewCount]', error.message); return 0; }
  return count ?? 0;
}

export async function likeCry(cryId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { error } = await supabase.from('likes').insert({ user_id: session.user.id, cry_id: cryId });
  // 23505 = unique_violation — user already liked this cry (idempotent, not an error)
  if (error && error.code !== '23505') {
    console.warn('[likeCry] error:', error.message);
    // Throw so optimistic UI can roll the heart back (e.g. offline)
    throw new Error(error.message);
  }
}

export async function unlikeCry(cryId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { error } = await supabase.from('likes').delete()
    .eq('user_id', session.user.id)
    .eq('cry_id', cryId);
  if (error) {
    console.warn('[unlikeCry] error:', error.message);
    throw new Error(error.message);
  }
}

// ─── Hugs ─────────────────────────────────────────────────────────────────────

export async function hugCry(cryId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { error } = await supabase.from('cry_hugs').insert({ user_id: session.user.id, cry_id: cryId });
  // 23505 = unique_violation — user already hugged this cry (idempotent, not an error)
  if (error && error.code !== '23505') {
    console.warn('[hugCry] error:', error.message);
    // Throw so optimistic UI can roll back (e.g. offline)
    throw new Error(error.message);
  }
}

export async function unhugCry(cryId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { error } = await supabase.from('cry_hugs').delete()
    .eq('user_id', session.user.id)
    .eq('cry_id', cryId);
  if (error) {
    console.warn('[unhugCry] error:', error.message);
    throw new Error(error.message);
  }
}

// ─── Comments ─────────────────────────────────────────────────────────────────

/** Throws when they could not be fetched, which is not the same as having none. */
export async function getComments(cryId: string): Promise<Comment[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const { data, error } = await supabase
    .from('comments')
    .select('*, profile:profiles!comments_user_id_fkey(username, display_name, avatar_uri)')
    .eq('cry_id', cryId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  const comments = data ?? [];
  if (comments.length === 0) return [];

  // Attach like counts + whether the current user liked each comment
  const { data: likeRows } = await supabase
    .from('comment_likes')
    .select('comment_id, user_id')
    .in('comment_id', comments.map(c => c.id));
  const likeMap: Record<string, number> = {};
  const mine = new Set<string>();
  for (const l of likeRows ?? []) {
    likeMap[l.comment_id] = (likeMap[l.comment_id] ?? 0) + 1;
    if (l.user_id === session?.user.id) mine.add(l.comment_id);
  }
  return comments.map(c => ({
    ...c,
    like_count: likeMap[c.id] ?? 0,
    liked_by_me: mine.has(c.id),
  })) as Comment[];
}

export const MAX_COMMENT_LEN = 500;

export async function addComment(
  cryId: string,
  content: string,
  parentCommentId?: string,
): Promise<Comment | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;

  // Defense-in-depth: don't rely on the UI's maxLength — trim and bound here too.
  const safe = content.trim().slice(0, MAX_COMMENT_LEN);
  if (!safe) return null;

  // Check if the cry owner has comments enabled before inserting
  const { data: cryRow } = await supabase
    .from('cries')
    .select('user_id, profile:profiles!cries_user_id_fkey(allow_comments)')
    .eq('id', cryId)
    .single();

  const isOwner = cryRow?.user_id === session.user.id;
  const ownerAllowsComments = (cryRow?.profile as any)?.allow_comments;

  if (!isOwner && ownerAllowsComments === false) {
    const err = new Error('Comments are turned off for this cry.') as any;
    err.code = 'COMMENTS_DISABLED';
    throw err;
  }

  const { data, error } = await supabase
    .from('comments')
    .insert({
      user_id: session.user.id,
      cry_id: cryId,
      content: safe,
      parent_comment_id: parentCommentId ?? null,
    })
    .select('*, profile:profiles!comments_user_id_fkey(username, display_name, avatar_uri)')
    .single();
  // Throw, so the screen keeps what was written instead of losing it.
  if (error || !data) throw new Error(error?.message ?? 'Comment was not saved');
  return { ...data, like_count: 0, liked_by_me: false } as Comment;
}

// ─── Comment likes ────────────────────────────────────────────────────────────

export async function likeComment(commentId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { error } = await supabase
    .from('comment_likes')
    .insert({ user_id: session.user.id, comment_id: commentId });
  // 23505 = already liked (idempotent, not an error)
  if (error && error.code !== '23505') throw new Error(error.message);
}

export async function unlikeComment(commentId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { error } = await supabase
    .from('comment_likes')
    .delete()
    .eq('user_id', session.user.id)
    .eq('comment_id', commentId);
  if (error) throw new Error(error.message);
}

export async function deleteComment(commentId: string): Promise<boolean> {
  const { error } = await supabase.from('comments').delete().eq('id', commentId);
  return !error;
}

// ─── Notifications ────────────────────────────────────────────────────────────

/** Null when they could not be fetched, which is not the same as having none. */
export async function getNotifications(): Promise<Notification[] | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];

  const [{ data: rows }, { data: blocks }] = await Promise.all([
    supabase
      .from('notifications')
      .select(`
        *,
        actor:profiles!notifications_actor_id_fkey(username, display_name, avatar_uri),
        cry:cries(emotion, intensity)
      `)
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase.from('blocks').select('blocked_id').eq('blocker_id', session.user.id),
  ]);

  if (!rows) return null;
  // Blocking someone takes their old notifications away too. Reports stay: the
  // moderator has to see them no matter who sent them.
  const blocked = new Set((blocks ?? []).map(b => b.blocked_id));
  const data = rows.filter(n => n.type === 'report' || !blocked.has(n.actor_id));

  // Fetch comment content for comment-type notifications
  const commentNotifIds = data
    .filter(n => (n.type === 'comment' || n.type === 'reply') && n.reference_id)
    .map(n => n.reference_id as string);

  let commentMap: Record<string, string> = {};
  if (commentNotifIds.length > 0) {
    const { data: comments } = await supabase
      .from('comments')
      .select('id, content')
      .in('id', commentNotifIds);
    commentMap = Object.fromEntries((comments ?? []).map(c => [c.id, c.content]));
  }

  return data.map(n => ({
    ...n,
    comment_content: (n.type === 'comment' || n.type === 'reply') && n.reference_id
      ? (commentMap[n.reference_id] ?? null)
      : null,
  })) as Notification[];
}

// The tab-bar bell polls getUnreadCount() on a slow interval, so on its own it
// keeps showing a stale count for up to a full tick after the notifications
// screen has already marked everything read. Anything that changes the count
// publishes here so the badge updates straight away instead.
type UnreadListener = (count: number) => void;
const unreadListeners = new Set<UnreadListener>();

/** Subscribe to unread-count changes. Returns an unsubscribe function. */
export function subscribeUnreadCount(listener: UnreadListener): () => void {
  unreadListeners.add(listener);
  return () => { unreadListeners.delete(listener); };
}

export async function markNotificationsRead(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await supabase.from('notifications').update({ read: true }).in('id', ids);
  // Re-read rather than assuming zero: the caller only marks what it loaded.
  try {
    const count = await getUnreadCount();
    unreadListeners.forEach(listener => listener(count));
  } catch {
    // Badge will self-correct on its next poll
  }
}

// ─── Profile settings ─────────────────────────────────────────────────────────

/**
 * Where the newest choice starts: off for someone who turned all the others
 * off. The same rule as month_push_ready() in the database.
 */
export function wantsAny(saved: Record<string, boolean> | null | undefined): boolean {
  return ['new_likes', 'new_comments', 'new_followers', 'friend_requests', 'friend_cries']
    .some(k => saved?.[k] !== false);
}

export async function getProfileSettings(): Promise<ProfileSettings | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const [{ data, error }, mine] = await Promise.all([
    supabase
      .from('profiles')
      .select('profile_visibility, allow_comments, show_reactions, show_follow_lists')
      .eq('id', session.user.id)
      .single(),
    getMyPrivateProfile(),
  ]);
  if (error || !data || !mine) return null;
  return {
    profile_visibility: (data.profile_visibility as ProfileSettings['profile_visibility']) ?? 'everyone',
    allow_comments: data.allow_comments ?? true,
    show_reactions: data.show_reactions ?? true,
    show_follow_lists: data.show_follow_lists ?? true,
    notification_preferences: {
      new_likes: true,
      new_comments: true,
      new_followers: true,
      friend_requests: true,
      friend_cries: true,
      month_in_tears: wantsAny(mine.notification_preferences),
      ...(mine.notification_preferences ?? {}),
    },
  };
}

/**
 * The user's default visibility for NEW cries, derived from their profile
 * setting. close_friends doesn't exist at profile level, so the mapping is
 * everyone/followers/only_me, where 'everyone' starts at Friends. Shared by the
 * full log screen and the quick-log sheet.
 *
 * When the setting cannot be read the last one seen counts, and with none
 * remembered the cry is private: sharing must never happen by accident.
 */
export async function getDefaultCryVisibility(): Promise<'everyone' | 'followers' | 'only_me'> {
  const s = await getProfileSettings();
  if (!s) return rememberedCryVisibility();
  const v = s.profile_visibility === 'only_me' ? 'only_me' : 'followers';
  await AsyncStorage.setItem(VISIBILITY_KEY, v).catch(() => {});
  return v;
}

const VISIBILITY_KEY = 'teardrop_default_visibility';

/** The last known default, at once and without the network. */
export async function rememberedCryVisibility(): Promise<'followers' | 'only_me'> {
  const v = await AsyncStorage.getItem(VISIBILITY_KEY).catch(() => null);
  return v === 'followers' ? 'followers' : 'only_me';
}

/** On sign-out: the next account must not inherit this one's setting. */
export function forgetCryVisibility(): Promise<void> {
  return AsyncStorage.removeItem(VISIBILITY_KEY).catch(() => {});
}

/** False when it was not saved. A privacy choice must never only look saved. */
export async function updateProfileSettings(settings: Partial<ProfileSettings>): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const update: Record<string, any> = {};
  if (settings.profile_visibility !== undefined) update.profile_visibility = settings.profile_visibility;
  if (settings.allow_comments !== undefined) update.allow_comments = settings.allow_comments;
  if (settings.show_reactions !== undefined) update.show_reactions = settings.show_reactions;
  if (settings.show_follow_lists !== undefined) update.show_follow_lists = settings.show_follow_lists;
  if (settings.notification_preferences !== undefined) update.notification_preferences = settings.notification_preferences;
  const { error } = await supabase.from('profiles').update(update).eq('id', session.user.id);
  if (error) return false;
  if (settings.profile_visibility !== undefined) {
    // New cries start from this, also when the next one is logged offline.
    const v = settings.profile_visibility === 'only_me' ? 'only_me' : 'followers';
    await AsyncStorage.setItem(VISIBILITY_KEY, v).catch(() => {});
  }
  return true;
}

// ─── Blocked users ────────────────────────────────────────────────────────────

/**
 * Throws when the list could not be fetched, which is not the same as having
 * blocked nobody. The profiles are fetched on their own: blocks point at the
 * login, not the profile, so the two cannot be joined in one request. Trying
 * to always failed, and the list was empty for everyone.
 */
export async function getBlockedUsers(): Promise<BlockedUser[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];
  const { data: blocks, error } = await supabase
    .from('blocks')
    .select('blocked_id, created_at')
    .eq('blocker_id', session.user.id)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  if (!blocks.length) return [];
  const { data: profiles, error: profileError } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_uri')
    .in('id', blocks.map(b => b.blocked_id));
  if (profileError) throw new Error(profileError.message);
  const byId = new Map(profiles.map(p => [p.id, p]));
  return blocks.map(b => {
    const p = byId.get(b.blocked_id);
    return {
      id: b.blocked_id,
      username: p?.username ?? '',
      display_name: p?.display_name ?? '',
      avatar_uri: p?.avatar_uri ?? null,
      blocked_at: b.created_at,
    };
  });
}

// ─── Close friends ────────────────────────────────────────────────────────────

/** Throws when the list could not be fetched. */
export async function getCloseFriends(): Promise<CloseFriend[]> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];
  const data = must(await supabase
    .from('close_friends')
    .select('id, friend_id, profile:profiles!close_friends_friend_id_fkey(username, display_name, avatar_uri)')
    .eq('user_id', session.user.id)
    .order('created_at', { ascending: false }));
  return data.map((r: any) => ({
    id: r.id,
    friend_id: r.friend_id,
    username: r.profile?.username ?? '',
    display_name: r.profile?.display_name ?? '',
    avatar_uri: r.profile?.avatar_uri ?? null,
  }));
}

export async function addCloseFriend(friendId: string): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const { error } = await supabase.from('close_friends').upsert(
    { user_id: session.user.id, friend_id: friendId },
    { onConflict: 'user_id,friend_id', ignoreDuplicates: true }
  );
  return !error;
}

/** False when they were not removed, and so can still see Close friends cries. */
export async function removeCloseFriend(friendId: string): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const { error } = await supabase.from('close_friends')
    .delete()
    .eq('user_id', session.user.id)
    .eq('friend_id', friendId);
  return !error;
}

export async function getUnreadCount(): Promise<number> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return 0;
  const { count } = await supabase
    .from('notifications')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', session.user.id)
    .eq('read', false);
  return count ?? 0;
}

// ─── Profile stats ────────────────────────────────────────────────────────────

export async function getProfileStats(userId: string): Promise<{
  cry_count: number;
  follower_count: number;
  following_count: number;
  /** Null as well when their profile is not open to you. */
  bio: string | null;
} | null> {
  // The database decides what of this you may have. Counting rows here would
  // only count the ones you are allowed to see.
  const [criesRes, cardRes] = await Promise.all([
    supabase.from('cries').select('*', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.rpc('get_profile_card', { p_id: userId }).maybeSingle<{
      bio: string | null; follower_count: number; following_count: number;
    }>(),
  ]);
  // Null, not zeros: no answer does not mean no friends.
  if (criesRes.error || cardRes.error || !cardRes.data) return null;
  return {
    cry_count: criesRes.count ?? 0,
    follower_count: cardRes.data.follower_count,
    following_count: cardRes.data.following_count,
    bio: cardRes.data.bio,
  };
}

export async function getFollowList(userId: string, type: 'followers' | 'following'): Promise<UserResult[]> {
  const { data: { session } } = await supabase.auth.getSession();

  let query;
  if (type === 'followers') {
    query = supabase
      .from('follows')
      .select('profile:profiles!follows_follower_id_fkey(id, username, display_name, avatar_uri, is_public)')
      .eq('following_id', userId);
  } else {
    query = supabase
      .from('follows')
      .select('profile:profiles!follows_following_id_fkey(id, username, display_name, avatar_uri, is_public)')
      .eq('follower_id', userId);
  }

  const { data } = await query;
  if (!data) return [];

  const profiles = data.map((r: any) => r.profile).filter(Boolean);

  if (!session) return profiles.map(p => ({ ...p, relation: 'none' as const }));

  const { data: myFollows } = await supabase
    .from('follows').select('following_id').eq('follower_id', session.user.id);
  const followingIds = new Set((myFollows ?? []).map(f => f.following_id));

  return profiles.map((p: any) => ({
    ...p,
    relation: p.id === session.user.id
      ? 'self'
      : followingIds.has(p.id) ? 'following' : 'none',
  })) as UserResult[];
}


// ─── Muting one person's cry notifications ────────────────────────────────────

/**
 * "Tell me when they cry" is on for everyone you follow, because a setting
 * nobody finds is a feature nobody has. The escape hatch is per person: a bell
 * on their profile writes a row here, and the trigger skips them.
 */
export async function isCryNotifyMuted(userId: string): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const { data, error } = await supabase
    .from('cry_notify_mutes')
    .select('muted_user_id')
    .eq('user_id', session.user.id)
    .eq('muted_user_id', userId)
    .maybeSingle();
  if (error) return false;
  return !!data;
}

export async function setCryNotifyMuted(userId: string, muted: boolean): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const { error } = muted
    ? await supabase
        .from('cry_notify_mutes')
        .upsert({ user_id: session.user.id, muted_user_id: userId })
    : await supabase
        .from('cry_notify_mutes')
        .delete()
        .eq('user_id', session.user.id)
        .eq('muted_user_id', userId);
  return !error;
}
