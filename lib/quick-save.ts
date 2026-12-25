/** Saving a cry with one tap, the same way from the sheet, the map and the app icon. */
import type { Session } from '@supabase/supabase-js';
import { QUICK_EMOTION } from './emotions';
import { reverseCountry } from './geo';
import { scheduleQuickFollowup } from './quick-log';
import { generateCryId, loadCries, saveCry, type Cry } from './storage';
import { checkAndSaveAchievements } from './achievements';
import { notice } from './dialogs';
import { success, warning } from './haptics';
import { pushMoment } from './push-ask';
import { track } from './track';

/** The saved cry, or null when it could not be kept, which has then been said. */
export async function saveQuick({ coords, emotion, visibility, session, onAchievements }: {
  coords: { latitude: number; longitude: number };
  emotion: string;
  visibility: NonNullable<Cry['visibility']>;
  session: Session | null;
  onAchievements: (ids: NonNullable<Awaited<ReturnType<typeof checkAndSaveAchievements>>>) => void;
}): Promise<Cry | null> {
  const at = new Date();
  const place = await reverseCountry(coords.latitude, coords.longitude);
  const cry: Cry = {
    id: generateCryId(),
    createdAt: at.toISOString(),
    latitude: coords.latitude,
    longitude: coords.longitude,
    emotion,
    intensity: 3,
    country: place.name,
    countryCode: place.code,
    placeName: place.city,
    visibility,
  };
  try {
    await saveCry(cry);
  } catch (e) {
    console.warn('[quick-log] save failed:', e);
    warning();
    notice('Could not save', 'Something went wrong saving your cry. Please try again.');
    return null;
  }

  success();
  track('log_saved', { how: 'quick' });

  // Achievement check in background: the toast provider lives at the app
  // root, so unlock popups appear over whatever screen the user is on.
  if (session) {
    loadCries()
      .then(cries => checkAndSaveAchievements(cries, session))
      .then(newOnes => { if (newOnes?.length) onAchievements(newOnes); })
      .catch(() => { /* best-effort */ })
      .then(() => pushMoment('cry'));
  }
  if (emotion === QUICK_EMOTION) scheduleQuickFollowup(cry.id);
  return cry;
}
