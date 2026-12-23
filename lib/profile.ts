import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { uploadLocalFile } from './upload';
import { compressForUpload } from './image';

export interface Profile {
  displayName: string;
  bio: string;
  avatarUri?: string;   // local URI or Supabase Storage public URL
  // Kept for backward compat with old stored data — not editable in UI
  avatarColor: string;
  avatarEmoji: string;
  /** Set when the server could not be asked. Never save over the real profile then. */
  unknown?: boolean;
}

const LOCAL_KEY = 'teardrop_profile';

export const DEFAULT_PROFILE: Profile = {
  displayName: 'You',
  bio: '',
  avatarColor: '#6fe0e6',
  avatarEmoji: '💧',
};

// ─── Last seen ────────────────────────────────────────────────────────────────
//
// The person's own name, bio and photo, so the profile is theirs without a
// connection too. Shown only, never saved back (see `unknown`).

const SEEN_KEY = 'teardrop_profile_seen';

interface Seen {
  userId: string;
  profile?: Profile;
  username?: string;
  stats?: { cry_count: number; follower_count: number; following_count: number };
  selectedTears?: string[];
  earnedTears?: string[];
  achievements?: { id: string; unlocked_at: string }[];
}

async function seen(userId: string): Promise<Seen> {
  try {
    const s = JSON.parse((await AsyncStorage.getItem(SEEN_KEY)) ?? 'null') as Seen | null;
    if (s?.userId === userId) return s;
  } catch { /* unreadable: nothing seen */ }
  return { userId };
}

let lastWrite: Promise<unknown> = Promise.resolve();
export function rememberProfile(userId: string, what: Omit<Partial<Seen>, 'userId'>): void {
  lastWrite = lastWrite.then(async () => {
    await AsyncStorage.setItem(SEEN_KEY, JSON.stringify({ ...(await seen(userId)), ...what }));
  }).catch(() => { /* only a convenience */ });
}

/** What was last seen of this person, at once and without the network. */
export const seenProfile = (userId: string): Promise<Seen> => seen(userId);
export function forgetProfile(): Promise<void> {
  return AsyncStorage.removeItem(SEEN_KEY).catch(() => {});
}

/**
 * What only you may read about yourself. It cannot be asked for in the profiles
 * table, where everyone else would be able to ask for it too. Null when it could
 * not be fetched.
 */
export async function getMyPrivateProfile(): Promise<{
  bio: string | null;
  notification_preferences: Record<string, boolean> | null;
} | null> {
  const { data, error } = await supabase.rpc('get_my_private_profile').maybeSingle<{
    bio: string | null; notification_preferences: Record<string, boolean> | null;
  }>();
  return error ? null : data;
}

// ─── Load ─────────────────────────────────────────────────────────────────────

export async function loadProfile(): Promise<Profile> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    const [{ data, error }, mine] = await Promise.all([
      supabase.from('profiles').select('display_name, avatar_uri').eq('id', session.user.id).single(),
      getMyPrivateProfile(),
    ]);
    if (!error && data && mine) {
      const profile = {
        ...DEFAULT_PROFILE,
        displayName: data.display_name ?? 'You',
        bio: mine.bio ?? '',
        avatarUri: data.avatar_uri ?? undefined,
      };
      rememberProfile(session.user.id, { profile });
      return profile;
    }
    return { ...DEFAULT_PROFILE, ...(await seen(session.user.id)).profile, unknown: true };
  }

  // Guest
  const raw = await AsyncStorage.getItem(LOCAL_KEY);
  return raw ? { ...DEFAULT_PROFILE, ...JSON.parse(raw) } : { ...DEFAULT_PROFILE };
}

// ─── Save ─────────────────────────────────────────────────────────────────────

export async function saveProfile(profile: Profile): Promise<void> {
  // Always persist locally
  await AsyncStorage.setItem(LOCAL_KEY, JSON.stringify(profile));

  // Sync to Supabase
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const { error } = await supabase
    .from('profiles')
    .update({
      display_name: profile.displayName,
      bio: profile.bio || null,
      avatar_uri: profile.avatarUri ?? null,
    })
    .eq('id', session.user.id);

  if (error) {
    console.warn('[saveProfile] Supabase update failed:', error.message);
  }
}

// ─── Avatar upload ────────────────────────────────────────────────────────────

/**
 * Uploads a local image URI to Supabase Storage (avatars bucket) and returns the
 * public URL.
 *
 * - If `localUri` is already a remote URL, it is returned unchanged.
 * - On failure, returns `null` — it must NEVER persist a local `file://` path to
 *   the database. A local path works on the current install but points at the
 *   app's private cache, which is wiped on reinstall, leaving a broken image
 *   (the "grey circle after reinstall" bug).
 */
export async function uploadAvatar(localUri: string): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null; // Not logged in — can't upload

  // Already a remote URL — nothing to do
  if (localUri.startsWith('http://') || localUri.startsWith('https://')) return localUri;

  const fileName = `${session.user.id}/avatar-${Date.now()}.jpg`;
  // Avatars render at ≤88px in the UI — 512px is plenty
  const compressed = await compressForUpload(localUri, 512, 0.7);
  const publicUrl = await uploadLocalFile('avatars', fileName, compressed, 'image/jpeg');
  if (!publicUrl) return null;

  // Add cache-buster so React Native Image doesn't serve the old cached version
  return `${publicUrl}?t=${Date.now()}`;
}
