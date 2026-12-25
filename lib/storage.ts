import AsyncStorage from '@react-native-async-storage/async-storage';
import { forgetDraftsOfCries } from './draft';
import { supabase } from './supabase';
import { findLocalFile, uploadLocalFile } from './upload';
import { compressForUpload } from './image';
import { cancelQuickFollowup } from './quick-log';

const LOCAL_KEY = 'teardrop_cries';

/** The account's own cries as last seen, so they do not vanish without a connection. */
const CACHE_KEY = 'teardrop_cries_seen';
/** Android refuses to read back a value over about 2 MB. */
const CACHE_MAX = 500;

/**
 * Cry photos / voice notes live in this public-read bucket under
 * `{userId}/{cryId}/...`. Public read mirrors the avatars bucket: the file URL
 * is only ever handed out through the `cries` row, and RLS on that row already
 * enforces visibility/blocks. Authenticated users can only write inside their
 * own `{userId}/` folder.
 */
const MEDIA_BUCKET = 'cry-media';

export interface Cry {
  id: string;
  createdAt: string;
  latitude: number;
  longitude: number;
  emotion: string;
  intensity: number;
  note?: string;
  photoUri?: string;
  audioUri?: string;
  country?: string;
  /**
   * ISO 3166-1 alpha-2, e.g. "DK". The grouping key for anything that counts by
   * country, because `country` above holds whatever the phone's language called
   * it, so one nation arrives under several spellings.
   */
  countryCode?: string;
  /** The city it happened in. See lib/city.ts. */
  placeName?: string;
  visibility?: 'everyone' | 'followers' | 'close_friends' | 'only_me';
  tags?: string[];
}

export function generateCryId(): string {
  // RFC 4122 v4 UUID — required by Supabase uuid column type
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// ─── Local helpers ────────────────────────────────────────────────────────────
//
// Local AsyncStorage holds guest cries plus a pending queue of cries that
// haven't reached Supabase yet (offline saves, failed inserts). Once a cry is
// confirmed on the server it is removed locally, so the queue stays small.
//
// A cry that reached the server without its photo or voice note stays too, with
// `mediaOwner` set: the server row is the real one, and the entry only remembers
// which files on this phone still have to be sent, and for which account.

interface QueuedCry extends Cry {
  mediaOwner?: string;
}

async function localLoad(): Promise<QueuedCry[]> {
  try {
    const raw = await AsyncStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as QueuedCry[]) : [];
  } catch {
    console.warn('[localLoad] corrupt storage — resetting');
    await AsyncStorage.removeItem(LOCAL_KEY);
    return [];
  }
}

let lastChange: Promise<unknown> = Promise.resolve();

/**
 * The only way to write the queue. Changes run one at a time: each reads what
 * the previous one wrote, so two saves at the same moment cannot undo each
 * other. Return the same array to leave the queue untouched.
 */
function localChange(change: (queue: QueuedCry[]) => QueuedCry[]): Promise<void> {
  const run = lastChange.then(async () => {
    const before = await localLoad();
    const after = change(before);
    if (after !== before) await AsyncStorage.setItem(LOCAL_KEY, JSON.stringify(after));
  });
  lastChange = run.catch(() => {});   // a failed write must not block the next one
  return run;
}

async function localRemove(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const idSet = new Set(ids);
  await localChange(q => (q.some(c => idSet.has(c.id)) ? q.filter(c => !idSet.has(c.id)) : q));
}

/** Cries that are not on the server yet, without the entries that only carry files. */
const notSent = (queue: QueuedCry[]): Cry[] => queue.filter(c => !c.mediaOwner);

/** Shows the files still waiting on this phone in place of what the server has. */
function withWaitingMedia(cry: Cry, queue: QueuedCry[], userId: string): Cry {
  const entry = queue.find(c => c.id === cry.id && c.mediaOwner === userId);
  if (!entry) return cry;
  return {
    ...cry,
    photoUri: isLocalUri(entry.photoUri) ? entry.photoUri : cry.photoUri,
    audioUri: isLocalUri(entry.audioUri) ? entry.audioUri : cry.audioUri,
  };
}

/**
 * Call once the server has the row. Drops the cry from the queue, or keeps it
 * as a reminder when a file did not get through.
 */
async function settle(cry: Cry, userId: string): Promise<void> {
  if (!isLocalUri(cry.photoUri) && !isLocalUri(cry.audioUri)) return localRemove([cry.id]);
  const entry: QueuedCry = { ...cry, mediaOwner: userId };
  await localChange(q => [entry, ...q.filter(c => c.id !== cry.id)]);
}

// ─── Ensure a profiles row exists (belt-and-suspenders for signup trigger) ───

// Cached per user so the extra round-trip only happens once per app session.
let _profileEnsuredFor: string | null = null;

async function ensureProfile(userId: string, email?: string): Promise<void> {
  if (_profileEnsuredFor === userId) return;
  const { error } = await supabase
    .from('profiles')
    .upsert(
      { id: userId, display_name: email?.split('@')[0] ?? 'You' },
      { onConflict: 'id', ignoreDuplicates: true },
    );
  if (!error) _profileEnsuredFor = userId;
}

// ─── Media upload ─────────────────────────────────────────────────────────────

const isLocalUri = (uri?: string): uri is string =>
  !!uri && !/^https?:\/\//i.test(uri);

/**
 * Uploads a cry's photo/voice note to Storage and returns remote URLs.
 * Local `file://` paths only resolve on the device that recorded them — they
 * break for friends' feeds and after reinstall. On upload failure the local
 * URI is kept so the cry still works on this device; sendWaitingMedia retries.
 */
async function uploadCryMedia(
  cry: Cry,
  userId: string,
  nameSuffix = '',
): Promise<{ photoUri?: string; audioUri?: string }> {
  const out: { photoUri?: string; audioUri?: string } = {};

  if (isLocalUri(cry.photoUri)) {
    // Downscale before upload — full-resolution photos waste data on every
    // feed load; the app never renders them larger than a card.
    const compressed = await compressForUpload(cry.photoUri);
    const url = await uploadLocalFile(
      MEDIA_BUCKET, `${userId}/${cry.id}/photo${nameSuffix}.jpg`, compressed, 'image/jpeg',
    );
    if (url) out.photoUri = url;
  }

  if (isLocalUri(cry.audioUri)) {
    // expo-av HIGH_QUALITY records .m4a (AAC in an MP4 container) on Android
    const ext = cry.audioUri.split('.').pop()?.toLowerCase() ?? 'm4a';
    const contentType = ext === 'm4a' || ext === 'mp4' ? 'audio/mp4' : `audio/${ext}`;
    const url = await uploadLocalFile(
      MEDIA_BUCKET, `${userId}/${cry.id}/audio${nameSuffix}.${ext}`, cry.audioUri, contentType,
    );
    if (url) out.audioUri = url;
  }

  return out;
}

const CRY_COLUMNS =
  'id, created_at, latitude, longitude, emotion, intensity, note, photo_uri, audio_uri, country, country_code, place_name, visibility, tags';

function fromRow(r: any): Cry {
  return {
    id:         r.id,
    createdAt:  r.created_at,
    latitude:   r.latitude,
    longitude:  r.longitude,
    emotion:    r.emotion,
    intensity:  r.intensity,
    note:       r.note       ?? undefined,
    photoUri:   r.photo_uri  ?? undefined,
    audioUri:   r.audio_uri  ?? undefined,
    country:     r.country      ?? undefined,
    countryCode: r.country_code ?? undefined,
    placeName:   r.place_name   ?? undefined,
    visibility: (r.visibility as Cry['visibility']) ?? 'everyone',
    tags:       r.tags?.length ? r.tags : undefined,
  };
}

function toRow(cry: Cry, userId: string) {
  return {
    id:         cry.id,
    user_id:    userId,
    created_at: cry.createdAt,
    latitude:   cry.latitude,
    longitude:  cry.longitude,
    emotion:    cry.emotion,
    intensity:  cry.intensity,
    note:       cry.note       ?? null,
    // A path on this phone means nothing to anyone else, so it is never sent.
    photo_uri:  isLocalUri(cry.photoUri) ? null : cry.photoUri ?? null,
    audio_uri:  isLocalUri(cry.audioUri) ? null : cry.audioUri ?? null,
    country:      cry.country     ?? null,
    country_code: cry.countryCode ?? null,
    place_name:   cry.placeName   ?? null,
    visibility: cry.visibility ?? 'only_me',   // unknown is private
    tags:       cry.tags       ?? [],
  };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** `onKept` runs as soon as the cry is safe on this phone, before anything is sent. */
export async function saveCry(cry: Cry, onKept?: () => void): Promise<void> {
  // 1. Always persist locally first (guest-safe / offline-safe). If the server
  //    insert below succeeds the entry is removed again — see localLoad note.
  await localChange(q => [cry, ...q]);
  onKept?.();
  AsyncStorage.setItem(LOGGED_KEY, String(Date.now())).catch(() => {});

  // 2. Try Supabase if logged in
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (sessionErr || !sessionData?.session) return;      // guest or session error → local only
  const { session } = sessionData;

  // Belt-and-suspenders: make sure the profile row exists so the FK doesn't reject the insert
  await ensureProfile(session.user.id, session.user.email);

  // 3. Upload photo/voice note so they work for friends and across reinstalls
  const media = await uploadCryMedia(cry, session.user.id);
  const synced: Cry = { ...cry, ...media };

  const { error } = await supabase.from('cries').insert(toRow(synced, session.user.id));

  if (error) {
    // Stays in the pending queue — retried by syncLocalToSupabase on next launch
    console.error('[saveCry] Supabase insert failed:', error.message, error.code, error.details);
    return;
  }

  // 4. Server owns this cry now. Only a file that failed to upload stays behind.
  await settle(synced, session.user.id);
}

const LOGGED_KEY = 'teardrop_last_logged';
/** When something was last logged on this phone, whatever day it was about. 0 if never. */
export async function lastLoggedAt(): Promise<number> {
  return parseInt((await AsyncStorage.getItem(LOGGED_KEY).catch(() => null)) ?? '0', 10) || 0;
}

export function clearCriesCache(): Promise<void> {
  return AsyncStorage.removeItem(CACHE_KEY).catch(() => {});
}

async function uncache(ids: string[]): Promise<void> {
  const seen = await cachedCries();
  if (!seen) return;
  const gone = new Set(ids);
  await AsyncStorage.setItem(CACHE_KEY, JSON.stringify({
    ...seen, cries: seen.cries.filter(c => !gone.has(c.id)),
  })).catch(() => {});
}

async function cachedCries(): Promise<{ userId: string; cries: Cry[] } | null> {
  try {
    return JSON.parse((await AsyncStorage.getItem(CACHE_KEY)) ?? 'null');
  } catch {
    return null;
  }
}

/** What this phone knows without asking the server: cries seen before, and those still to be sent. */
async function criesOnPhone(owner?: string): Promise<Cry[]> {
  const local = await localLoad();
  const seen = await cachedCries();
  const id = owner ?? seen?.userId;
  const mine = id && seen?.userId === id ? seen.cries : [];
  const ids = new Set(mine.map(c => c.id));
  const waiting = local
    .filter(c => !ids.has(c.id) && (!c.mediaOwner || c.mediaOwner === id))
    .map(({ mediaOwner, ...cry }) => cry);
  return [...waiting, ...(id ? mine.map(c => withWaitingMedia(c, local, id)) : [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * For the `early` list of loadCries: use it when it has something the screen
 * lacks, and otherwise keep what is shown, which may be newer.
 */
export function withEarly(shown: Cry[], early: Cry[]): Cry[] {
  const ids = new Set(shown.map(c => c.id));
  return early.some(c => !ids.has(c.id)) ? early : shown;
}

/**
 * The person's own cries, newest first.
 * @param early gets what is on the phone at once. Without a connection the
 *              server takes several seconds to give up, and a screen that says
 *              0 until then looks as if everything is gone.
 */
export async function loadCries(early?: (cries: Cry[]) => void): Promise<Cry[]> {
  if (early) {
    const known = await criesOnPhone();
    if (known.length > 0) early(known);
  }
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  const session = sessionData?.session;

  if (session) {
    const { data, error } = await supabase
      .from('cries')
      .select(CRY_COLUMNS)
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false });

    if (!error && data) {

      // Merge in local cries the server doesn't have yet (offline saves waiting
      // for sync + legacy device-only entries) so nothing ever disappears.
      const local = await localLoad();
      AsyncStorage.setItem(CACHE_KEY, JSON.stringify({
        userId: session.user.id, cries: data.slice(0, CACHE_MAX).map(fromRow),
      })).catch(() => { /* only a convenience */ });

      const server = data.map(r => withWaitingMedia(fromRow(r), local, session.user.id));
      const serverIds = new Set(server.map(c => c.id));
      const pending = notSent(local).filter(c => !serverIds.has(c.id));
      if (pending.length === 0) return server;
      return [...pending, ...server]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    if (error) {
      console.error('[loadCries] Supabase fetch failed:', error.message);
    }
  }

  // Guest: only what is on this phone. An entry that only carries files belongs
  // to one account, so it is never shown to a guest or to someone else.
  if (!session && !sessionErr) return notSent(await localLoad());

  // Logged in, but the server did not answer. An expired login that could not
  // be renewed counts too: it comes back as an error and no session.
  return criesOnPhone(session?.user.id);
}

// ─── Single-cry fetch (edit screen) ──────────────────────────────────────────

/**
 * Loads one of the user's own cries by id without downloading the whole
 * history. Pending/guest copies in local storage win — they may be newer
 * than the server row (offline edits waiting to sync).
 */
export async function getOwnCry(id: string): Promise<Cry | null> {
  const queue = await localLoad();
  const local = notSent(queue).find(c => c.id === id);
  if (local) return local;

  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session || !isValidUuid(id)) return null;

  const { data, error } = await supabase
    .from('cries')
    .select(CRY_COLUMNS)
    .eq('id', id)
    .eq('user_id', sessionData.session.user.id)
    .maybeSingle();
  if (error || !data) return null;
  return withWaitingMedia(fromRow(data), queue, sessionData.session.user.id);
}

/** The files of one of the user's own cries that still wait on this phone to be sent. */
export async function getWaitingMedia(
  id: string, userId: string,
): Promise<{ photoUri?: string; audioUri?: string }> {
  const entry = (await localLoad()).find(c => c.id === id && c.mediaOwner === userId);
  return {
    photoUri: isLocalUri(entry?.photoUri) ? entry.photoUri : undefined,
    audioUri: isLocalUri(entry?.audioUri) ? entry.audioUri : undefined,
  };
}

// ─── Update (edit) ────────────────────────────────────────────────────────────

/**
 * Persists edits to an existing cry. Coordinates, country and createdAt never
 * change — only emotion/intensity/note/tags/visibility/media do.
 * Throws when a logged-in server update fails so the edit screen can tell the
 * user instead of silently dropping their changes.
 */
export async function updateCry(cry: Cry): Promise<void> {
  // Edited, so the one-tap reminder has done its job (or isn't needed).
  cancelQuickFollowup(cry.id);
  // 1. Update the local copy if this cry is still in the guest/pending queue.
  const isPending = (c: QueuedCry) => c.id === cry.id && !c.mediaOwner;
  await localChange(q => (q.some(isPending) ? q.map(c => (isPending(c) ? cry : c)) : q));

  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) return;          // guest → local only
  if (!isValidUuid(cry.id)) return;           // legacy device-only entry
  const userId = sessionData.session.user.id;

  const { data: was } = await supabase
    .from('cries').select('visibility').eq('id', cry.id).eq('user_id', userId).maybeSingle();

  // 2. Upload any newly picked media under a fresh filename — reusing the old
  //    name would let image caches keep showing the replaced photo.
  const media = await uploadCryMedia(cry, userId, `_${Date.now()}`);
  const synced: Cry = { ...cry, ...media };

  const update: Record<string, any> = {
    emotion:    synced.emotion,
    intensity:  synced.intensity,
    note:       synced.note ?? null,
    visibility: synced.visibility ?? 'only_me',
    tags:       synced.tags ?? [],
    // The edit screen can move a cry back in time, so this is user data, not a
    // server timestamp — the feed and the year recap both order on it.
    created_at: synced.createdAt,
  };
  // Only touch media columns when the value is server-usable: undefined means
  // "removed" (→ null), a remote URL means kept/replaced. A still-local URI
  // means the upload failed — leave the old server file in place.
  if (!isLocalUri(synced.photoUri)) update.photo_uri = synced.photoUri ?? null;
  if (!isLocalUri(synced.audioUri)) update.audio_uri = synced.audioUri ?? null;

  const { data: updated, error } = await supabase
    .from('cries')
    .update(update)
    .eq('id', cry.id)
    .eq('user_id', userId)
    .select('id');

  if (error) {
    console.warn('[updateCry] Supabase update failed:', error.message);
    throw new Error(error.message);
  }

  // No row matched: the cry is still waiting to be sent, and goes with its edits.
  if (!updated?.length) return;

  // 3. The server has the edit. A file that failed to upload is sent later.
  await settle(synced, userId);

  // 4. Best-effort: remove replaced/removed media files from Storage. Skipped
  //    when an upload failed (a local URI would make old files look stale).
  if (!isLocalUri(synced.photoUri) && !isLocalUri(synced.audioUri)) {
    await removeStaleMedia(userId, cry.id, [synced.photoUri, synced.audioUri]);
  }
  if (sharedWithFewer(was?.visibility, synced.visibility ?? 'only_me')) await moveMedia(userId, [cry.id]);
}

/**
 * Deletes a cry's files in Storage except the ones in `keep`. Files named after
 * `before` belong to an edit that is still on its way and are left alone.
 * Never throws.
 */
async function removeStaleMedia(
  userId: string, cryId: string, keep: (string | null | undefined)[], before = Infinity,
): Promise<void> {
  try {
    const folder = `${userId}/${cryId}`;
    const { data: files } = await supabase.storage.from(MEDIA_BUCKET).list(folder);
    const stale = (files ?? []).filter(f =>
      !keep.some(u => u?.endsWith(`${folder}/${f.name}`))
      && Number(f.name.match(/_(\d+)\./)?.[1] ?? 0) < before);
    if (stale.length) {
      await supabase.storage.from(MEDIA_BUCKET).remove(stale.map(f => `${folder}/${f.name}`));
    }
  } catch { /* non-fatal */ }
}

// ─── New addresses for files, when fewer people may see them ─────────────────
//
// A photo or voice note opens for anyone who has its link, and a link that was
// seen once can be kept. So when a cry is shared with fewer people than before,
// its files move to an address nobody has seen, and the old one stops working.

const moveKey = (userId: string) => `teardrop_media_to_move_${userId}`;
const REACH = { only_me: 0, close_friends: 1, followers: 2, everyone: 3 };

/** Whether some who could see the cry before cannot anymore. Unknown counts as yes. */
export function sharedWithFewer(before: string | null | undefined, after: NonNullable<Cry['visibility']>): boolean {
  return (REACH[before as keyof typeof REACH] ?? 4) > REACH[after];
}

async function mediaToMove(userId: string): Promise<string[]> {
  try { return JSON.parse((await AsyncStorage.getItem(moveKey(userId))) ?? '[]'); } catch { return []; }
}

/**
 * Remembered first, so a move cut short by a lost connection is finished at the
 * next start. Never throws.
 */
async function moveMedia(userId: string, ids: string[] = []): Promise<void> {
  const waiting = [...new Set([...await mediaToMove(userId), ...ids])];
  if (!waiting.length) return;
  try {
    await AsyncStorage.setItem(moveKey(userId), JSON.stringify(waiting));
    const { data: rows, error } = await supabase
      .from('cries').select('id, photo_uri, audio_uri').in('id', waiting).eq('user_id', userId);
    if (error || !rows) return;
    const left = new Set(waiting);
    for (const row of rows) {
      if (await moveFiles(userId, row)) left.delete(row.id);
    }
    // Not there anymore: deleted since.
    for (const id of waiting) if (!rows.some(x => x.id === id)) left.delete(id);
    await AsyncStorage.setItem(moveKey(userId), JSON.stringify([...left]));
  } catch (e) {
    console.warn('[moveMedia] will try again:', e);
  }
}

/** Copy, point the cry at the copy, delete the old: the cry never points at nothing. */
async function moveFiles(
  userId: string, row: { id: string; photo_uri: string | null; audio_uri: string | null },
): Promise<boolean> {
  const bucket = supabase.storage.from(MEDIA_BUCKET);
  const folder = `${userId}/${row.id}/`;
  const update: { photo_uri?: string; audio_uri?: string } = {};
  const old: string[] = [];
  for (const [column, name] of [['photo_uri', 'photo'], ['audio_uri', 'audio']] as const) {
    const url = row[column];
    const at = url?.indexOf(folder) ?? -1;
    if (!url || at < 0) continue;
    const from = url.slice(at).split('?')[0];
    const to = `${folder}${name}_${generateCryId()}_${Date.now()}.${from.split('.').pop()}`;
    const { error } = await bucket.copy(from, to);
    if (error) return false;
    update[column] = bucket.getPublicUrl(to).data.publicUrl;
    old.push(from);
  }
  if (!old.length) return true;
  const { error } = await supabase.from('cries').update(update).eq('id', row.id).eq('user_id', userId);
  if (error) return false;
  await uncache([row.id]);
  const { error: notRemoved } = await bucket.remove(old);
  return !notRemoved;
}

// ─── Bulk visibility update ──────────────────────────────────────────────────

/**
 * Sets the visibility on many cries at once (My Cries bulk edit). One server
 * roundtrip regardless of how many are selected. Returns false when the
 * server update fails so the UI can tell the user instead of lying.
 */
export async function updateCriesVisibility(
  ids: string[],
  visibility: NonNullable<Cry['visibility']>,
): Promise<boolean> {
  if (ids.length === 0) return true;
  const idSet = new Set(ids);

  // Local copies first (guest cries + pending offline queue)
  await localChange(q => (q.some(c => idSet.has(c.id))
    ? q.map(c => (idSet.has(c.id) ? { ...c, visibility } : c))
    : q));

  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) return true;           // guest → local only

  const serverIds = ids.filter(isValidUuid);
  if (serverIds.length === 0) return true;          // legacy device-only entries

  const userId = sessionData.session.user.id;
  const { data: before } = await supabase
    .from('cries').select('id, visibility').in('id', serverIds).eq('user_id', userId);

  const { error } = await supabase
    .from('cries')
    .update({ visibility })
    .in('id', serverIds)
    .eq('user_id', userId);

  if (error) {
    console.warn('[updateCriesVisibility] failed:', error.message);
    return false;
  }
  await moveMedia(userId, serverIds.filter(id =>
    sharedWithFewer(before?.find(b => b.id === id)?.visibility, visibility)));
  return true;
}

/**
 * Deletes many cries at once (bulk edit). One server roundtrip for the rows;
 * Storage media cleanup runs best-effort in the background like deleteCry.
 * Returns false when the server delete fails.
 */
export async function deleteCries(ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const forget = async () => { await localRemove(ids); await uncache(ids); await forgetDraftsOfCries(ids); };

  // Cries never sent exist only here, so they can go without a connection. The
  // rest stay untouched until the server has really deleted them.
  const unsent = new Set(notSent(await localLoad()).map(c => c.id));
  const onlyHere = ids.every(id => unsent.has(id));
  if (onlyHere) await forget();

  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (!sessionData?.session) {
    // Guest: everything is on this phone. A login that could not be renewed is not a guest.
    if (sessionErr && !onlyHere) return false;
    await forget();
    return true;
  }
  const userId = sessionData.session.user.id;

  const serverIds = ids.filter(isValidUuid);
  if (serverIds.length === 0) { await forget(); return true; }

  const { error } = await supabase
    .from('cries')
    .delete()
    .in('id', serverIds)
    .eq('user_id', userId);

  if (error) {
    console.warn('[deleteCries] failed:', error.message);
    return onlyHere;
  }
  await forget();

  // Best-effort: remove uploaded media folders — never blocks the UI.
  (async () => {
    try {
      for (const id of serverIds) {
        const folder = `${userId}/${id}`;
        const { data: files } = await supabase.storage.from(MEDIA_BUCKET).list(folder);
        if (files?.length) {
          await supabase.storage.from(MEDIA_BUCKET)
            .remove(files.map(f => `${folder}/${f.name}`));
        }
      }
    } catch { /* non-fatal */ }
  })();

  return true;
}

// ─── UUID validation ──────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isValidUuid(id: string): boolean { return UUID_RE.test(id); }

// ─── Delete ───────────────────────────────────────────────────────────────────

/** Deletes one cry. False when the server could not be reached; the cry is then still there. */
export async function deleteCry(id: string): Promise<boolean> {
  const ok = await deleteCries([id]);
  if (ok) cancelQuickFollowup(id);
  return ok;
}

// ─── Sync local cries to Supabase (login + app start) ────────────────────────

let syncing: { userId: string; done: Promise<void> } | null = null;

/** Startup and sign-in both ask for this, often at once; the second joins the first. */
export function syncLocalToSupabase(userId: string, userEmail?: string): Promise<void> {
  if (syncing?.userId === userId) return syncing.done;
  const done = sendPendingCries(userId, userEmail)
    .then(() => sendWaitingMedia(userId))
    .then(() => moveMedia(userId))
    .finally(() => { if (syncing?.done === done) syncing = null; });
  syncing = { userId, done };
  return done;
}

/** Sends what is only on this phone. False while some of it still is. */
export async function sendEverything(userId: string): Promise<boolean> {
  await syncLocalToSupabase(userId).catch(() => {});
  return !notSent(await localLoad()).some(c => isValidUuid(c.id));
}

async function sendPendingCries(userId: string, userEmail?: string): Promise<void> {
  // Skip cries with legacy non-UUID IDs — they were created before Phase 3
  const syncable = notSent(await localLoad()).filter(c => isValidUuid(c.id));
  if (syncable.length === 0) return;

  await ensureProfile(userId, userEmail);

  // In small batches: the database allows 30 new cries an hour and rejects a
  // whole statement when one row is over, so one big upsert of a long queue
  // (a guest who logged 31+ before signing up) would fail on every launch,
  // forever. Batches that get through are done; the rest wait for next launch.
  const BATCH = 10;
  let synced = 0;
  for (let i = 0; i < syncable.length; i += BATCH) {
    const batch = syncable.slice(i, i + BATCH);
    // Words first. Photos and voice notes follow in sendWaitingMedia, so a slow
    // or failing upload can never hold a cry back.
    const { error } = await supabase
      .from('cries')
      .upsert(batch.map(c => toRow(c, userId)), { onConflict: 'id', ignoreDuplicates: true });
    if (error) {
      console.warn('[syncLocalToSupabase] upsert failed:', error.message);
      break;
    }
    // The server has these now. Keep only the ones with a file left to send.
    const sent = new Set(batch.map(c => c.id));
    await localChange(q => q.flatMap(c => {
      if (!sent.has(c.id) || c.mediaOwner) return [c];
      return isLocalUri(c.photoUri) || isLocalUri(c.audioUri) ? [{ ...c, mediaOwner: userId }] : [];
    }));
    synced += batch.length;
  }
  if (synced > 0) {
    console.log(`[syncLocalToSupabase] synced ${synced} of ${syncable.length} cries`);
  }
}

/** Sends photos and voice notes whose cry is on the server without them. */
async function sendWaitingMedia(userId: string): Promise<void> {
  for (const entry of (await localLoad()).filter(c => c.mediaOwner === userId)) {
    // A file that no longer exists can never be sent, so stop asking for it.
    const photo = isLocalUri(entry.photoUri) ? await findLocalFile(entry.photoUri) : null;
    const audio = isLocalUri(entry.audioUri) ? await findLocalFile(entry.audioUri) : null;

    // A fresh filename, so image caches cannot show a photo this one replaces.
    const stamp = Date.now();
    const media = await uploadCryMedia(
      { ...entry, photoUri: photo ?? undefined, audioUri: audio ?? undefined }, userId, `_${stamp}`,
    );

    // Edited or deleted while the upload ran: that change is newer, so take back
    // what was just uploaded.
    const current = (await localLoad()).find(c => c.id === entry.id);
    if (current?.photoUri !== entry.photoUri || current?.audioUri !== entry.audioUri) {
      const unused = [media.photoUri, media.audioUri].flatMap(u => (u ? [u.split(`/${MEDIA_BUCKET}/`)[1]] : []));
      if (unused.length) {
        supabase.storage.from(MEDIA_BUCKET).remove(unused).catch(() => { /* non-fatal */ });
      }
      continue;
    }

    if (media.photoUri || media.audioUri) {
      const { data, error } = await supabase
        .from('cries')
        .update({
          ...(media.photoUri ? { photo_uri: media.photoUri } : {}),
          ...(media.audioUri ? { audio_uri: media.audioUri } : {}),
        })
        .eq('id', entry.id)
        .eq('user_id', userId)
        .select('photo_uri, audio_uri');
      if (error) {
        console.warn('[sendWaitingMedia] update failed:', error.message);
        continue;
      }
      // No row means the cry was deleted elsewhere, and its files go with it.
      const row = data?.[0];
      removeStaleMedia(userId, entry.id, [row?.photo_uri, row?.audio_uri], row ? stamp : Infinity);
      if (!row) {
        await localRemove([entry.id]);
        continue;
      }
    }

    // Forget what was sent and what is gone; keep what failed for next time.
    const photoLeft = photo && !media.photoUri ? entry.photoUri : undefined;
    const audioLeft = audio && !media.audioUri ? entry.audioUri : undefined;
    await localChange(q => q.flatMap(c => {
      if (c.id !== entry.id || c.photoUri !== entry.photoUri || c.audioUri !== entry.audioUri) return [c];
      return photoLeft || audioLeft ? [{ ...c, photoUri: photoLeft, audioUri: audioLeft }] : [];
    }));
  }
}
