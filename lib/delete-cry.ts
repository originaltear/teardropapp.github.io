/** Deleting one cry, asked and answered the same way wherever it is done from. */
import { deleteCry } from './storage';
import { confirm, done, notice } from './dialogs';
import { warning } from './haptics';

interface Target { id: string; photoUri?: string | null; audioUri?: string | null }

/** Asks first. True when the cry is gone, false when they kept it or it could not be reached. */
export async function askToDeleteCry(cry: Target, onBusy?: (busy: boolean) => void): Promise<boolean> {
  const extras = [cry.photoUri && 'photo', cry.audioUri && 'voice note'].filter(Boolean).join(' and ');
  const yes = await confirm({
    title: 'Delete this cry?',
    message: `It will be gone for good${extras ? `, with its ${extras}` : ''}.`,
    action: 'Delete', cancel: 'Keep it', icon: 'trash',
  });
  if (!yes) return false;
  warning();
  onBusy?.(true);
  const ok = await deleteCry(cry.id).finally(() => onBusy?.(false));
  if (ok) done('Cry deleted');
  else notice('Not deleted', "We couldn't reach Teardrop, so this cry is still there. Try again when you're online.", { icon: 'wifiOff' });
  return ok;
}
