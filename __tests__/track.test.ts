/** What may be counted, for whom, and that nothing private can slip along. */
const { readFileSync } = require('fs');

let user: string | null;
let on: boolean;
let optedOut: boolean;
let down: boolean;
let sent: any[];
let disk: Map<string, string>;

function start(): typeof import('../lib/track') {
  jest.resetModules();
  jest.doMock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.2.0' } } }));
  jest.doMock('expo-location', () => ({ getForegroundPermissionsAsync: async () => ({ status: 'granted' }) }));
  jest.doMock('expo-notifications', () => ({ getPermissionsAsync: async () => ({ status: 'denied' }) }));
  jest.doMock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
      getItem: async (k: string) => disk.get(k) ?? null,
      setItem: async (k: string, v: string) => { disk.set(k, v); },
      removeItem: async (k: string) => { disk.delete(k); },
    },
  }));
  jest.doMock('../lib/flags', () => ({ featuresKnown: Promise.resolve(), isFeatureOn: () => on }));
  const fail = { error: { message: 'offline' }, data: null };
  jest.doMock('../lib/supabase', () => ({
    supabase: {
      auth: { getSession: async () => ({ data: { session: user ? { user: { id: user } } : null } }) },
      from: (table: string) => ({
        insert: async (row: any) => {
          if (down) return fail;
          if (table === 'events') sent.push(row);
          else if (optedOut) return { error: { code: '23505' } };
          else optedOut = true;
          return { error: null };
        },
        delete: () => ({ eq: async () => { if (down) return fail; optedOut = false; return { error: null }; } }),
        select: () => ({ eq: () => ({ maybeSingle: async () => (down ? fail : { data: optedOut ? { user_id: user } : null, error: null }) }) }),
      }),
    },
  }));
  return require('../lib/track');
}
const settle = () => new Promise(r => setTimeout(r, 5));

beforeEach(() => {
  user = 'anna'; on = true; optedOut = false; down = false; sent = []; disk = new Map();
});

test('an event goes out with the version, and the database fills in who and when', async () => {
  start().track('log_saved', { how: 'quick' });
  await settle();
  expect(sent).toEqual([{ name: 'log_saved', props: { how: 'quick' }, platform: 'ios', app_version: '1.2.0' }]);
});

test('guests are not counted, and nobody is while it is switched off', async () => {
  user = null;
  start().track('log_saved', { how: 'full' });
  await settle();
  user = 'anna'; on = false;
  start().track('log_saved', { how: 'full' });
  await settle();
  expect(sent).toEqual([]);
});

test('opening the app counts once a day, and tries again if it did not get through', async () => {
  const t = start();
  down = true;
  await t.trackOpen();
  down = false;
  await Promise.all([t.trackOpen(), t.trackOpen()]);
  await t.trackOpen();
  await start().trackOpen();
  expect(sent.map(e => e.props)).toEqual([{ location: 'granted', notifications: 'denied' }]);
});

test('off means off, also after a restart, and can be turned on again', async () => {
  let t = start();
  expect(await t.setCounted(false)).toBe(true);
  t = start();
  t.track('invite_sent', {});
  await settle();
  expect(sent).toEqual([]);
  expect(await t.isCounted()).toBe(false);
  expect(await t.setCounted(true)).toBe(true);
  t.track('invite_sent', {});
  await settle();
  expect(sent).toHaveLength(1);
});

test('a choice that was not saved says so, and one that cannot be read is not guessed', async () => {
  down = true;
  const t = start();
  expect(await t.setCounted(false)).toBe(false);
  expect(await t.isCounted()).toBeNull();
});

test('turned off from another phone already is not a failure', async () => {
  optedOut = true;
  expect(await start().setCounted(false)).toBe(true);
});

test('the database takes every event the app sends, and nothing private', () => {
  const sql = readFileSync('supabase/migrations/20261224_events.sql', 'utf8');
  const shape = new RegExp(sql.match(/props::text ~ '(.+)'/)![1]);
  // jsonb is written with a space after each colon and comma.
  const asText = (o: object) => JSON.stringify(o).replace(/":/g, '": ').replace(/,"/g, ', "');
  const source = readFileSync('lib/track.ts', 'utf8');
  const names = source.match(/interface Events \{([\s\S]*?)\n\}/)![1].match(/^ {2}(\w+):/gm)!.map((n: string) => n.trim().slice(0, -1));
  expect(names.length).toBeGreaterThan(8);
  for (const n of names) expect(sql).toContain(`'${n}'`);
  for (const ok of [{}, { how: 'quick' }, { type: 'comment_like' }, { location: 'granted', notifications: 'undetermined' }]) {
    expect(asText(ok)).toMatch(shape);
  }
  for (const bad of [{ note: 'I cried today' }, { lat: '55.65' }, { lat: 55.65 }, { a: { b: 'c' } }, { n: 'Søren' }]) {
    expect(asText(bad)).not.toMatch(shape);
  }
});
