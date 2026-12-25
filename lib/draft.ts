/**
 * lib/draft.ts — keeps what someone is writing, in case the app closes on them.
 *
 * A draft lives on this phone only and is never sent anywhere. It belongs to
 * the account it was written with, so the next person to log in here does not
 * see it. There is one for a new cry, and one for each cry being edited. It
 * goes away when the cry is saved, or when the person throws it away.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Cry } from './storage';
import { findLocalFile } from './upload';

type Visibility = NonNullable<Cry['visibility']>;

/** Everything on the Log a cry screen that a person fills in. */
export interface CryForm {
  emotion: string | null;
  intensity: number;
  note: string;
  tags: string[];
  when: string;
  visibility: Visibility;
  photoUri: string | null;
  audioUri: string | null;
}

export interface Draft {
  /** Only what the person chose or changed. The rest follows the usual starting point. */
  form: Partial<CryForm>;
  /** Length of the voice note, which the file itself does not tell at once. */
  audioSecs?: number;
  /** Where a new cry was started, which is where its pin belongs. */
  at?: { latitude: number; longitude: number };
  /** Who could see the cry when the edit began. */
  sharedWith?: Visibility;
  savedAt: string;
}

export const GUEST = 'guest';
const PREFIX = 'teardrop_draft_';
const keyFor = (owner: string, cryId?: string) => `${PREFIX}${owner}_${cryId ?? 'new'}`;

// Writes go one at a time, in the order they were asked for: a draft that is
// thrown away must not be brought back by an older write still on its way.
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T | undefined> {
  const run = last.then(work).catch(e => {
    console.warn('[draft]', (e as Error)?.message ?? e);
    return undefined;
  });
  last = run;
  return run;
}

export async function saveDraft(owner: string, draft: Draft, cryId?: string): Promise<void> {
  await inTurn(() => AsyncStorage.setItem(keyFor(owner, cryId), JSON.stringify(draft)));
}

export async function forgetDraft(owner: string, cryId?: string): Promise<void> {
  await inTurn(() => AsyncStorage.removeItem(keyFor(owner, cryId)));
}

async function forgetWhere(match: (key: string) => boolean): Promise<void> {
  await inTurn(async () => {
    const keys = (await AsyncStorage.getAllKeys()).filter(k => k.startsWith(PREFIX) && match(k));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  });
}

/** For cries that have been deleted: an edit of them is of no use to anyone. */
export const forgetDraftsOfCries = (ids: string[]) =>
  forgetWhere(key => ids.some(id => key.endsWith(`_${id}`)));

/** For an account that has been deleted. */
export const forgetDraftsOf = (owner: string) => forgetWhere(key => key.startsWith(`${PREFIX}${owner}_`));

/**
 * The draft, or null. `missing` names files that are no longer on the phone:
 * the photo and the voice note are kept where the camera and the recorder put
 * them, and the phone may clear that when it runs out of room.
 */
export async function loadDraft(
  owner: string, cryId?: string,
): Promise<{ draft: Draft; missing: string[] } | null> {
  try {
    await last;
    const draft = JSON.parse((await AsyncStorage.getItem(keyFor(owner, cryId))) ?? 'null') as Draft | null;
    if (!draft?.form || typeof draft.form !== 'object') return null;

    // A date that is not one would stop the whole screen.
    if (draft.form.when !== undefined && Number.isNaN(Date.parse(draft.form.when))) delete draft.form.when;

    const missing: string[] = [];
    for (const [field, name] of [['photoUri', 'photo'], ['audioUri', 'voice note']] as const) {
      const uri = draft.form[field];
      if (!uri) continue;
      const now = await findLocalFile(uri);
      if (now) { draft.form[field] = now; continue; }
      delete draft.form[field];
      missing.push(name);
    }
    if (!Object.keys(draft.form).length) return null;
    return { draft, missing };
  } catch {
    return null;
  }
}

/** The screen's own starting point for a cry that is being edited. */
export function formOf(cry: Cry): CryForm {
  return {
    emotion: cry.emotion,
    intensity: cry.intensity,
    note: cry.note ?? '',
    tags: cry.tags ?? [],
    when: cry.createdAt,
    visibility: cry.visibility ?? 'everyone',
    photoUri: cry.photoUri ?? null,
    audioUri: cry.audioUri ?? null,
  };
}

/** What has been changed since `from`. Empty when nothing has. */
export function changesSince(from: CryForm, now: CryForm): Partial<CryForm> {
  const same: { [K in keyof CryForm]: boolean } = {
    emotion: from.emotion === now.emotion,
    intensity: from.intensity === now.intensity,
    note: from.note.trim() === now.note.trim(),
    tags: from.tags.join('|') === now.tags.join('|'),
    when: new Date(from.when).getTime() === new Date(now.when).getTime(),
    visibility: from.visibility === now.visibility,
    photoUri: from.photoUri === now.photoUri,
    audioUri: from.audioUri === now.audioUri,
  };
  return Object.fromEntries(
    Object.entries(now).filter(([field]) => !same[field as keyof CryForm]),
  ) as Partial<CryForm>;
}

/**
 * The saved cry with the unsaved edits put back on top. Who can see it is only
 * put back if nobody has changed that since: a cry made private in the meantime
 * must not be shared again by an old draft.
 */
export function withEdits(saved: CryForm, draft: Draft): CryForm {
  const { visibility, ...rest } = draft.form;
  return {
    ...saved, ...rest,
    visibility: visibility && draft.sharedWith === saved.visibility ? visibility : saved.visibility,
  };
}

/** Further apart than a few minutes' walk, so the pin is worth a word. */
export function farApart(
  a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number },
): boolean {
  const north = (a.latitude - b.latitude) * 111;
  const apart = Math.abs(a.longitude - b.longitude);
  const east = Math.min(apart, 360 - apart) * 111 * Math.cos((a.latitude * Math.PI) / 180);
  return Math.hypot(north, east) > 0.3;
}
