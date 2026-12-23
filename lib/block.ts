import { confirm, done, notice } from './dialogs';
import { blockUser } from './social';

/** Asks, blocks and says how it went. True only when the block was saved. */
export async function askToBlock(userId: string, username: string): Promise<boolean> {
  const yes = await confirm({
    title: `Block @${username}?`,
    message: "You won't see each other anymore. You can undo this in Settings.",
    action: 'Block', icon: 'ban',
  });
  if (!yes) return false;
  if (!(await blockUser(userId))) {
    notice('Not blocked', "We couldn't reach Teardrop. Try again when you're online.", { icon: 'wifiOff' });
    return false;
  }
  done(`@${username} is blocked`);
  return true;
}
