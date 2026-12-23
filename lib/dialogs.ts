/**
 * The app's own messages, in place of the grey system alerts.
 *
 *   confirm()  are you sure? Resolves to true only when the action is tapped.
 *   notice()   something went wrong, or needs explaining. One button.
 *   done()     it worked. A line near the bottom that leaves by itself.
 *
 * Picking from a list is components/ActionSheet. Any code can call these, on a
 * screen or not: components/DialogHost, at the root of the app, draws them.
 */

import { Linking } from 'react-native';

export interface Dialog {
  id: number;
  kind: 'confirm' | 'notice';
  icon: string;
  title: string;
  message?: string;
  /** The coloured button. */
  action: string;
  /** The quiet way out. A notice has none. */
  cancel?: string;
  destructive: boolean;
  answer: Promise<boolean>;
  settle: (yes: boolean) => void;
}

export interface Done {
  id: number;
  text: string;
}

let nextId = 1;
let queue: Dialog[] = [];
let doneMessage: Done | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(l => l());

export function subscribeDialogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** One at a time, in the order they were asked for. */
export const currentDialog = (): Dialog | null => queue[0] ?? null;
export const currentDone = (): Done | null => doneMessage;

function ask(d: Omit<Dialog, 'id' | 'answer' | 'settle'>): Promise<boolean> {
  // A double tap must not put the same question up twice.
  const same = queue.find(q => q.kind === d.kind && q.title === d.title && q.message === d.message);
  if (same) return same.answer;
  let settle: (yes: boolean) => void = () => {};
  const answer = new Promise<boolean>(resolve => { settle = resolve; });
  queue = [...queue, { ...d, id: nextId++, answer, settle }];
  changed();
  return answer;
}

export function confirm({ title, message, action, cancel = 'Cancel', icon, destructive = true }: {
  title: string;
  message?: string;
  action: string;
  cancel?: string;
  icon: string;
  destructive?: boolean;
}): Promise<boolean> {
  return ask({ kind: 'confirm', title, message, action, cancel, icon, destructive });
}

/** The message should say what the person can do about it. */
export async function notice(
  title: string, message?: string, { icon = 'circleAlert', button = 'OK' } = {},
): Promise<void> {
  await ask({ kind: 'notice', title, message, action: button, icon, destructive: false });
}

/** For something the phone's own settings are blocking: offers the way there. */
export async function openSettingsNotice(title: string, message: string, icon: string): Promise<void> {
  const yes = await confirm({
    title, message, icon, action: 'Open settings', cancel: 'Not now', destructive: false,
  });
  if (yes) Linking.openSettings().catch(() => {});
}

export function done(text: string): void {
  doneMessage = { id: nextId++, text };
  changed();
}

/** Called by the host once the dialog has left the screen. */
export function closeDialog(id: number, yes: boolean): void {
  const d = queue.find(q => q.id === id);
  if (!d) return;
  queue = queue.filter(q => q.id !== id);
  changed();
  d.settle(yes);
}

export function clearDone(id: number): void {
  if (doneMessage?.id !== id) return;   // a newer one has taken its place
  doneMessage = null;
  changed();
}
