import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  changesSince, farApart, forgetDraft, forgetDraftsOf, forgetDraftsOfCries, formOf, GUEST, loadDraft, saveDraft, withEdits,
  type CryForm, type Draft,
} from '../lib/draft';
import { deleteCry, saveCry } from '../lib/storage';
import { findLocalFile } from '../lib/upload';
import { cryAt } from './helpers';

jest.mock('../lib/upload', () => ({
  uploadLocalFile: jest.fn(async () => null),
  findLocalFile: jest.fn(async (u: string) => u),
}));
jest.mock('../lib/image', () => ({ compressForUpload: jest.fn(async (u: string) => u) }));
jest.mock('../lib/quick-log', () => ({ cancelQuickFollowup: jest.fn() }));

const findFile = findLocalFile as jest.Mock;
const draft = (form: Partial<CryForm>, extra: Partial<Draft> = {}): Draft =>
  ({ form, savedAt: '2026-12-24T10:00:00.000Z', ...extra });
const note = async (owner: string, id?: string) => (await loadDraft(owner, id))?.draft.form.note;

beforeEach(async () => {
  await AsyncStorage.clear();
  findFile.mockImplementation(async (u: string) => u);
});

describe('keeping a draft', () => {
  it('comes back as it was written', async () => {
    const d = draft(
      { note: 'half a sent', emotion: 'pain', intensity: 4, tags: ['work'], visibility: 'only_me' },
      { at: { latitude: 55.6, longitude: 12.3 }, audioSecs: 9 },
    );
    await saveDraft('a', d);
    expect((await loadDraft('a'))?.draft).toEqual(d);
  });

  it('is not shown to the next account, nor to a guest', async () => {
    await saveDraft('a', draft({ note: 'mine' }));
    expect(await loadDraft('b')).toBeNull();
    expect(await loadDraft(GUEST)).toBeNull();
    expect(await note('a')).toBe('mine');
  });

  it('keeps a new cry and each edited one apart', async () => {
    await saveDraft('a', draft({ note: 'new' }));
    await saveDraft('a', draft({ note: 'edit' }), 'c1');
    await forgetDraft('a');
    expect(await loadDraft('a')).toBeNull();
    expect(await note('a', 'c1')).toBe('edit');
  });

  it('is not brought back by an older write once it is thrown away', async () => {
    saveDraft('a', draft({ note: 'one' }));
    saveDraft('a', draft({ note: 'two' }));
    forgetDraft('a');
    expect(await loadDraft('a')).toBeNull();
  });

  it('survives a file that is gone, and says so', async () => {
    findFile.mockResolvedValue(null);
    await saveDraft('a', draft({ note: 'still here', photoUri: 'file:///p.jpg', audioUri: 'file:///a.m4a' }));
    const kept = await loadDraft('a');
    expect(kept?.draft.form).toEqual({ note: 'still here' });
    expect(kept?.missing).toEqual(['photo', 'voice note']);
  });

  it('remembers that a photo was taken off', async () => {
    await saveDraft('a', draft({ photoUri: null }), 'c1');
    expect((await loadDraft('a', 'c1'))?.draft.form).toEqual({ photoUri: null });
  });

  it.each(['{', '5', '{"form":null}', '{"form":{}}'])('treats %s as nothing', async raw => {
    await AsyncStorage.setItem('teardrop_draft_a_new', raw);
    expect(await loadDraft('a')).toBeNull();
  });

  it('leaves out a date that is not one', async () => {
    await saveDraft('a', draft({ note: 'x', when: 'nonsense' }));
    expect((await loadDraft('a'))?.draft.form).toEqual({ note: 'x' });
  });

  it('does not stop the screen when the phone cannot write', async () => {
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('full'));
    jest.spyOn(console, 'warn').mockImplementationOnce(() => {});
    await saveDraft('a', draft({ note: 'x' }));
    await saveDraft('a', draft({ note: 'y' }));
    expect(await note('a')).toBe('y');
  });
});

describe('when it goes away', () => {
  it('the cry is on the phone before the draft is let go', async () => {
    const cry = cryAt(2026, 12, 24);
    let queued: string | null = null;
    let kept = 0;
    await saveCry(cry, () => { kept++; AsyncStorage.getItem('teardrop_cries').then(v => { queued = v; }); });
    await new Promise(r => setTimeout(r, 0));
    expect(kept).toBe(1);
    expect(queued).toContain(cry.id);
  });

  it('is kept when the cry could not be stored', async () => {
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('full'));
    const kept = jest.fn();
    await expect(saveCry(cryAt(2026, 12, 24), kept)).rejects.toThrow('full');
    expect(kept).not.toHaveBeenCalled();
  });

  it('goes with the cry it was an edit of, and leaves the others', async () => {
    const cry = cryAt(2026, 12, 24);
    await saveCry(cry);
    await saveDraft(GUEST, draft({ note: 'edit' }), cry.id);
    await saveDraft(GUEST, draft({ note: 'new' }));
    expect(await deleteCry(cry.id)).toBe(true);
    expect(await loadDraft(GUEST, cry.id)).toBeNull();
    expect(await note(GUEST)).toBe('new');
    await forgetDraftsOfCries([]);
    expect(await note(GUEST)).toBe('new');
  });

  it('goes with the account, and only that one', async () => {
    await saveDraft('a', draft({ note: '1' }));
    await saveDraft('a', draft({ note: '2' }), 'c1');
    await saveDraft('b', draft({ note: '3' }));
    await forgetDraftsOf('a');
    expect(await loadDraft('a')).toBeNull();
    expect(await loadDraft('a', 'c1')).toBeNull();
    expect(await note('b')).toBe('3');
  });
});

describe('edits', () => {
  const saved = formOf(cryAt(2026, 12, 24, 12, 0, { note: 'Before', visibility: 'followers', tags: ['work'] }));

  it('sees no change in the same cry, however the time is written', () => {
    expect(changesSince(saved, { ...saved, note: ' Before ', when: saved.when.replace('.000Z', '+00:00') })).toEqual({});
  });

  it('holds only what was changed', () => {
    expect(changesSince(saved, { ...saved, note: 'After', tags: [] })).toEqual({ note: 'After', tags: [] });
  });

  it('puts them back on top of the cry as it is now', () => {
    const now = { ...saved, emotion: 'rage' };
    expect(withEdits(now, draft({ note: 'After' }, { sharedWith: 'followers' }))).toEqual({ ...now, note: 'After' });
  });

  it('puts back who can see it, unless that has been changed since', () => {
    const d = draft({ visibility: 'everyone' }, { sharedWith: 'followers' });
    expect(withEdits(saved, d).visibility).toBe('everyone');
    expect(withEdits({ ...saved, visibility: 'only_me' }, d).visibility).toBe('only_me');
  });
});

it('tells a walk from a trip', () => {
  const home = { latitude: 55.66, longitude: 12.35 };
  expect(farApart(home, { latitude: 55.661, longitude: 12.351 })).toBe(false);
  expect(farApart(home, { latitude: 55.68, longitude: 12.57 })).toBe(true);
  expect(farApart({ latitude: 0, longitude: 179.9999 }, { latitude: 0, longitude: -179.9999 })).toBe(false);
  expect(farApart(home, { latitude: NaN, longitude: NaN })).toBe(false);
});
