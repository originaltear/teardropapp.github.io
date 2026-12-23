import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  saveCry, loadCries, syncLocalToSupabase, updateCry, deleteCry, getOwnCry, getWaitingMedia, clearCriesCache, withEarly,
  updateCriesVisibility, sharedWithFewer,
} from '../lib/storage';
import { uploadLocalFile, findLocalFile } from '../lib/upload';
import { supabase } from '../lib/supabase';
import { cryAt } from './helpers';

jest.mock('../lib/upload', () => ({
  uploadLocalFile: jest.fn(async () => null),
  findLocalFile: jest.fn(async (u: string) => u),
}));
jest.mock('../lib/image', () => ({ compressForUpload: jest.fn(async (u: string) => u) }));
jest.mock('../lib/quick-log', () => ({ cancelQuickFollowup: jest.fn() }));

const KEY = 'teardrop_cries';
const queue = async () => JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
const session = supabase.auth.getSession as jest.Mock;
const from = supabase.from as jest.Mock;
const upload = uploadLocalFile as jest.Mock;
const findFile = findLocalFile as jest.Mock;

/** A stand-in for the cries table. `fail` decides which writes are refused. */
function server(fail: (call: number) => boolean = () => false) {
  const rows: any[] = [];
  let calls = 0;
  const refused = { data: null, error: { message: 'offline' } };
  const insert = async (r: any) => {
    if (fail(++calls)) return refused;
    if (rows.some(x => x.id === r.id)) return { error: { message: 'duplicate key' } };
    rows.push(r);
    return { error: null };
  };
  const upsert = async (list: any[]) => {
    if (fail(++calls)) return refused;
    rows.push(...list.filter(r => !rows.some(x => x.id === r.id)));
    return { error: null };
  };
  /** Collects .eq() filters until the query is awaited or asked for its rows. */
  const query = (run: (match: any[]) => any) => {
    const where: [string, any][] = [];
    const ins: [string, any[]][] = [];
    const done = async () => run(rows.filter(r => where.every(([k, v]) => r[k] === v) && ins.every(([k, vs]) => vs.includes(r[k]))));
    const q: any = {
      eq: (k: string, v: any) => { where.push([k, v]); return q; },
      in: (k: string, vs: any[]) => { ins.push([k, vs]); return q; },
      select: () => q,
      order: done,
      maybeSingle: async () => ({ data: (await done()).data[0] ?? null, error: null }),
      then: (ok: any, bad: any) => done().then(ok, bad),
    };
    return q;
  };
  from.mockImplementation((table: string) => table === 'profiles'
    ? { upsert: async () => ({ error: null }) }
    : {
      insert,
      upsert,
      update: (patch: any) => query(match => {
        if (fail(++calls)) return refused;
        match.forEach(r => Object.assign(r, patch));
        return { data: match, error: null };
      }),
      delete: () => query(match => {
        match.forEach(r => rows.splice(rows.indexOf(r), 1));
        return { data: null, error: null };
      }),
      select: () => query(match => ({ data: match.map(r => ({ ...r })), error: null })),
    });
  return rows;
}

const PHOTO = 'file:///p.jpg';
const uploadsWork = () => upload.mockImplementation(async (b: string, path: string) => `https://x/${b}/${path}`);

let quiet: jest.SpyInstance[];
beforeEach(async () => {
  await AsyncStorage.clear();
  upload.mockImplementation(async () => null);
  findFile.mockImplementation(async (u: string) => u);
  session.mockResolvedValue({ data: { session: { user: { id: 'me', email: 'a@b.c' } } }, error: null });
  quiet = (['log', 'warn', 'error'] as const).map(m => jest.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => quiet.forEach(s => s.mockRestore()));

test('a guest cry stays on the phone', async () => {
  session.mockResolvedValue({ data: { session: null }, error: null });
  const cry = cryAt(2026, 5, 1);
  await saveCry(cry);
  expect(await loadCries()).toEqual([cry]);
});

test('a saved cry reaches the server and leaves the queue', async () => {
  const rows = server();
  const cry = cryAt(2026, 5, 1);
  await saveCry(cry);
  expect(rows.map(r => r.id)).toEqual([cry.id]);
  expect(await queue()).toEqual([]);
});

test('a cry the server refuses is kept, shown, and sent later', async () => {
  const rows = server(call => call === 1);
  const cry = cryAt(2026, 5, 1);
  await saveCry(cry);
  expect(rows).toEqual([]);
  expect((await loadCries()).map(c => c.id)).toEqual([cry.id]);
  await syncLocalToSupabase('me');
  expect(rows.map(r => r.id)).toEqual([cry.id]);
  expect(await queue()).toEqual([]);
});

test('a long queue that stops halfway keeps the rest for next time', async () => {
  const cries = Array.from({ length: 25 }, (_, i) => cryAt(2026, 5, i + 1));
  await AsyncStorage.setItem(KEY, JSON.stringify(cries));
  let offline = true;
  const rows = server(call => offline && call === 2);
  await syncLocalToSupabase('me');
  expect(rows).toHaveLength(10);
  expect(await queue()).toHaveLength(15);
  offline = false;
  await syncLocalToSupabase('me');
  expect(new Set(rows.map(r => r.id)).size).toBe(25);
  expect(await queue()).toEqual([]);
});

test('the chosen visibility is what reaches the server', async () => {
  const rows = server();
  for (const visibility of ['only_me', 'close_friends', 'followers', 'everyone'] as const) {
    await saveCry(cryAt(2026, 5, 1, 12, 0, { visibility }));
    expect(rows[rows.length - 1].visibility).toBe(visibility);
  }
});

test('an edit the server refuses is reported, not swallowed', async () => {
  server(() => true);
  await expect(updateCry(cryAt(2026, 5, 1))).rejects.toThrow('offline');
});

test('two cries saved offline at the same moment are both kept', async () => {
  server(() => true);
  await Promise.all([saveCry(cryAt(2026, 5, 1)), saveCry(cryAt(2026, 5, 2))]);
  expect(await queue()).toHaveLength(2);
});

test('a cry saved while older ones are being sent is not lost', async () => {
  await AsyncStorage.setItem(KEY, JSON.stringify([cryAt(2026, 5, 1), cryAt(2026, 5, 2)]));
  const rows = server();
  await Promise.all([syncLocalToSupabase('me'), saveCry(cryAt(2026, 5, 3))]);
  await syncLocalToSupabase('me');
  expect(new Set(rows.map(r => r.id)).size).toBe(3);
  expect(await queue()).toEqual([]);
});

test('one failed write to the phone does not block the next', async () => {
  server(() => true);
  (AsyncStorage.setItem as jest.Mock).mockImplementationOnce(async () => { throw new Error('full'); });
  await expect(saveCry(cryAt(2026, 5, 1))).rejects.toThrow('full');
  await saveCry(cryAt(2026, 5, 2));
  expect(await queue()).toHaveLength(1);
});

describe('a photo that could not be uploaded', () => {
  const cry = () => cryAt(2026, 5, 1, 12, 0, { photoUri: PHOTO });

  test('is sent later, and the cry itself right away', async () => {
    const rows = server();
    const c = cry();
    await saveCry(c);
    expect(rows).toHaveLength(1);
    expect(rows[0].photo_uri).toBeNull();
    expect(await queue()).toHaveLength(1);

    uploadsWork();
    await syncLocalToSupabase('me');
    expect(rows).toHaveLength(1);
    expect(rows[0].photo_uri).toMatch(/^https:/);
    expect(await queue()).toEqual([]);
  });

  test('is still shown on this phone', async () => {
    server();
    const c = cry();
    await saveCry(c);
    expect((await loadCries()).map(x => x.photoUri)).toEqual([PHOTO]);
    expect((await getOwnCry(c.id))?.photoUri).toBe(PHOTO);
    expect((await getWaitingMedia(c.id, 'me')).photoUri).toBe(PHOTO);
  });

  test('stays in the queue while uploads keep failing', async () => {
    const rows = server();
    await saveCry(cry());
    await syncLocalToSupabase('me');
    expect(rows[0].photo_uri).toBeNull();
    expect(await queue()).toHaveLength(1);
  });

  test('is kept when the cry was logged offline and sent by the sync', async () => {
    const rows = server(call => call === 1);
    await saveCry(cry());
    await syncLocalToSupabase('me');
    expect(rows[0].photo_uri).toBeNull();
    uploadsWork();
    await syncLocalToSupabase('me');
    expect(rows[0].photo_uri).toMatch(/^https:/);
    expect(await queue()).toEqual([]);
  });

  test('is given up on when the file is gone', async () => {
    const rows = server();
    await saveCry(cry());
    findFile.mockImplementation(async () => null);
    await syncLocalToSupabase('me');
    expect(rows).toHaveLength(1);
    expect(await queue()).toEqual([]);
  });

  test('does not bring back a cry deleted on another phone', async () => {
    const rows = server();
    await saveCry(cry());
    rows.length = 0;
    expect(await loadCries()).toEqual([]);
    uploadsWork();
    await syncLocalToSupabase('me');
    expect(rows).toEqual([]);
    expect(await queue()).toEqual([]);
  });

  test('is forgotten when the cry is deleted here', async () => {
    const rows = server();
    const c = cry();
    await saveCry(c);
    await deleteCry(c.id);
    expect(rows).toEqual([]);
    expect(await queue()).toEqual([]);
  });

  test('never shows up for a guest or moves to another account', async () => {
    const rows = server();
    await saveCry(cry());
    session.mockResolvedValue({ data: { session: null }, error: null });
    expect(await loadCries()).toEqual([]);
    uploadsWork();
    await syncLocalToSupabase('someone-else');
    expect(rows).toHaveLength(1);
    expect(rows[0].photo_uri).toBeNull();
    expect(await queue()).toHaveLength(1);
  });

  test('is sent later when it was added in an edit, with the other changes saved', async () => {
    const rows = server();
    const c = cryAt(2026, 5, 1);
    await saveCry(c);
    await updateCry({ ...c, note: 'new', photoUri: PHOTO });
    expect(rows[0].note).toBe('new');
    expect((await loadCries())[0].photoUri).toBe(PHOTO);
    uploadsWork();
    await syncLocalToSupabase('me');
    expect(rows[0].photo_uri).toMatch(/^https:/);
    expect(rows[0].note).toBe('new');
    expect(await queue()).toEqual([]);
  });

  test('is not sent when it was removed in an edit', async () => {
    const rows = server();
    const c = cry();
    await saveCry(c);
    await updateCry({ ...c, photoUri: undefined });
    uploadsWork();
    await syncLocalToSupabase('me');
    expect(rows[0].photo_uri).toBeNull();
    expect(await queue()).toEqual([]);
  });
});

test('an edit to a cry still waiting to be sent goes with it', async () => {
  const rows = server(call => call === 1);
  const c = cryAt(2026, 5, 1);
  await saveCry(c);
  await updateCry({ ...c, note: 'new' });
  expect(await queue()).toHaveLength(1);
  await syncLocalToSupabase('me');
  expect(rows[0].note).toBe('new');
});

describe('without a connection', () => {
  const noAnswer = () => from.mockImplementation(() => {
    const q: any = { select: () => q, eq: () => q, order: async () => ({ data: null, error: { message: 'offline' } }) };
    return { ...q, insert: async () => ({ error: { message: 'offline' } }), upsert: async () => ({ error: { message: 'offline' } }) };
  });

  test('cries seen before are still there, together with a new one', async () => {
    server();
    const old = cryAt(2026, 5, 1), fresh = cryAt(2026, 5, 2);
    await saveCry(old);
    await loadCries();
    noAnswer();
    await saveCry(fresh);
    expect((await loadCries()).map(c => c.id)).toEqual([fresh.id, old.id]);
  });

  test('what is on the phone is shown before the server has given up', async () => {
    server();
    const old = cryAt(2026, 5, 1);
    await saveCry(old);
    await loadCries();
    let answer: (v: any) => void = () => {};
    from.mockImplementation(() => {
      const q: any = { select: () => q, eq: () => q, order: () => new Promise(r => { answer = r; }) };
      return q;
    });
    const early = await new Promise<any[]>(shown => { loadCries(shown).catch(() => {}); });
    expect(early.map(c => c.id)).toEqual([old.id]);
    answer({ data: [], error: null });
  });

  test('an early list never replaces something newer on screen', () => {
    const a = cryAt(2026, 5, 1), b = cryAt(2026, 5, 2);
    const edited = { ...a, note: 'new' };
    expect(withEarly([edited], [a])).toEqual([edited]);
    expect(withEarly([edited], [b, a])).toEqual([b, a]);
  });

  test('also when the login has expired and cannot be renewed', async () => {
    server();
    const old = cryAt(2026, 5, 1);
    await saveCry(old);
    await loadCries();
    session.mockResolvedValue({ data: { session: null }, error: { message: 'offline' } });
    expect((await loadCries()).map(c => c.id)).toEqual([old.id]);
  });

  test('another account or a guest never sees them', async () => {
    server();
    await saveCry(cryAt(2026, 5, 1));
    await loadCries();
    noAnswer();
    session.mockResolvedValue({ data: { session: { user: { id: 'someone-else' } } }, error: null });
    expect(await loadCries()).toEqual([]);
    session.mockResolvedValue({ data: { session: null }, error: null });
    expect(await loadCries()).toEqual([]);
  });

  test('deleting fails honestly, and the cry stays', async () => {
    server();
    const old = cryAt(2026, 5, 1);
    await saveCry(old);
    await loadCries();
    server(() => true);
    from.mockImplementation(() => {
      const q: any = { eq: () => q, in: () => q, then: (ok: any) => ok({ error: { message: 'offline' } }) };
      return { delete: () => q, select: () => ({ eq: () => ({ order: async () => ({ data: null, error: {} }) }) }) };
    });
    expect(await deleteCry(old.id)).toBe(false);
    expect((await loadCries()).map(c => c.id)).toEqual([old.id]);
  });

  test('a cry that was never sent can be deleted', async () => {
    noAnswer();
    const c = cryAt(2026, 5, 1);
    await saveCry(c);
    from.mockImplementation(() => {
      const q: any = { eq: () => q, in: () => q, then: (ok: any) => ok({ error: { message: 'offline' } }) };
      return { delete: () => q };
    });
    expect(await deleteCry(c.id)).toBe(true);
    expect(await queue()).toEqual([]);
  });

  test('they are gone after signing out', async () => {
    server();
    await saveCry(cryAt(2026, 5, 1));
    await loadCries();
    await clearCriesCache();
    noAnswer();
    expect(await loadCries()).toEqual([]);
  });
});

test('a cry with no visibility is private', async () => {
  const rows = server();
  await saveCry(cryAt(2026, 5, 1, 12, 0, { visibility: undefined }));
  expect(rows[0].visibility).toBe('only_me');
});

// ─── Files get a new address when fewer people may see them ──────────────────

describe('a cry shared with fewer people', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const OLD = `me/${ID}/photo.jpg`;
  let files: Set<string>;
  let copyWorks: boolean;

  function shared(visibility: string) {
    const rows = server();
    rows.push({ id: ID, user_id: 'me', visibility, photo_uri: `https://x/cry-media/${OLD}`, audio_uri: null });
    session.mockResolvedValue({ data: { session: { user: { id: 'me' } } } });
    return rows;
  }

  beforeEach(async () => {
    await AsyncStorage.clear();
    files = new Set([OLD]);
    copyWorks = true;
    (supabase as any).storage = {
      from: () => ({
        copy: async (a: string, b: string) => {
          if (!copyWorks) return { error: { message: 'offline' } };
          if (files.has(a)) files.add(b);
          return { error: null };
        },
        remove: async (list: string[]) => { list.forEach(f => files.delete(f)); return { error: null }; },
        list: async () => ({ data: [] }),
        getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/cry-media/${p}` } }),
      }),
    };
  });

  test('the old link stops working and the cry points at the new file', async () => {
    const rows = shared('everyone');
    expect(await updateCriesVisibility([ID], 'only_me')).toBe(true);
    expect(files.has(OLD)).toBe(false);
    expect(files.size).toBe(1);
    expect(rows[0].visibility).toBe('only_me');
    expect(rows[0].photo_uri).toBe(`https://x/cry-media/${[...files][0]}`);
  });

  test('nothing moves when more people may see it', async () => {
    const rows = shared('only_me');
    await updateCriesVisibility([ID], 'followers');
    expect([...files]).toEqual([OLD]);
    expect(rows[0].photo_uri).toContain(OLD);
  });

  test('a move that fails keeps the photo, and is finished at the next start', async () => {
    const rows = shared('followers');
    copyWorks = false;
    expect(await updateCriesVisibility([ID], 'only_me')).toBe(true);
    expect(rows[0].photo_uri).toContain(OLD);
    expect(files.has(OLD)).toBe(true);
    copyWorks = true;
    await syncLocalToSupabase('me');
    expect(files.has(OLD)).toBe(false);
    expect(rows[0].photo_uri).not.toContain(OLD);
  });

  test('fewer is fewer, and unknown is treated as fewer', () => {
    expect(sharedWithFewer('everyone', 'followers')).toBe(true);
    expect(sharedWithFewer('close_friends', 'only_me')).toBe(true);
    expect(sharedWithFewer('only_me', 'only_me')).toBe(false);
    expect(sharedWithFewer('followers', 'everyone')).toBe(false);
    expect(sharedWithFewer(undefined, 'everyone')).toBe(true);
  });
});
