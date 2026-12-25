/**
 * The few things the app needs from the phone that no package gives it.
 * Missing in test apps built before it existed, and in tests: everything here
 * then quietly does nothing.
 */
import { requireOptionalNativeModule } from 'expo';

interface TeardropPhone {
  takeShortcut(): string | null;
  setHidden(on: boolean): void;
  uncover(): void;
  addListener(event: 'onShortcut', listener: () => void): { remove(): void };
}

const phone = requireOptionalNativeModule<TeardropPhone>('TeardropPhone');

/** What was picked on the app icon. Given out once. */
export const takeShortcut = (): string | null => phone?.takeShortcut() ?? null;

export function onShortcut(listener: () => void): () => void {
  const sub = phone?.addListener('onShortcut', listener);
  return () => sub?.remove();
}

/** Keeps the app's content out of the list of open apps, and covers it on the way back. */
export const setHidden = (on: boolean): void => { phone?.setHidden(on); };

/** The screen is fit to be seen again. */
export const uncover = (): void => { phone?.uncover(); };
