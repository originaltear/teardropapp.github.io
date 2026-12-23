import {
  confirm, notice, done, currentDialog, currentDone, closeDialog, clearDone, subscribeDialogs,
} from '../lib/dialogs';

const ask = () => confirm({ title: 'Delete this cry?', action: 'Delete', cancel: 'Keep it', icon: 'trash' });

afterEach(() => {
  for (let d = currentDialog(); d; d = currentDialog()) closeDialog(d.id, false);
});

test('only the action counts as a yes', async () => {
  const yes = ask();
  closeDialog(currentDialog()!.id, true);
  expect(await yes).toBe(true);

  const no = ask();
  closeDialog(currentDialog()!.id, false);
  expect(await no).toBe(false);
});

test('a double tap asks once', async () => {
  const first = ask();
  const second = ask();
  closeDialog(currentDialog()!.id, true);
  expect(currentDialog()).toBeNull();
  expect(await Promise.all([first, second])).toEqual([true, true]);
});

test('a second dialog waits for the first', async () => {
  const seen: (string | undefined)[] = [];
  const stop = subscribeDialogs(() => seen.push(currentDialog()?.title));
  ask();
  const later = notice("You're offline", 'Try again.');
  expect(currentDialog()!.title).toBe('Delete this cry?');
  closeDialog(currentDialog()!.id, false);
  expect(currentDialog()!.title).toBe("You're offline");
  closeDialog(currentDialog()!.id, false);
  await later;
  stop();
  expect(seen[seen.length - 1]).toBeUndefined();
});

test('an old message leaving does not take the new one with it', () => {
  done('One');
  const old = currentDone()!.id;
  done('Two');
  clearDone(old);
  expect(currentDone()!.text).toBe('Two');
  clearDone(currentDone()!.id);
  expect(currentDone()).toBeNull();
});
