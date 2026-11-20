import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Runs `reset` once a story card has finished leaving the screen.
 *
 * Resetting the moment a card stops being active empties it while it is still
 * sliding away; resetting when it becomes active again shows its old content,
 * then nothing, then the entrance. Waiting until the slide is over avoids
 * both: the card leaves looking finished and comes back ready to play.
 */
export function useResetAfterLeave(active: boolean, reset: () => void, delay = 550) {
  const fn = useRef(reset);
  fn.current = reset;
  useEffect(() => {
    if (active) return;
    const t = setTimeout(() => fn.current(), delay);
    return () => clearTimeout(t);
  }, [active, delay]);
}

/**
 * The system setting for less motion: "Reduce Motion" on iOS, "Remove
 * animations" on Android. Follows changes made while the app is open.
 */
export function useReduceMotion(): boolean | null {
  // null until the setting is known, so nothing animates before we can tell
  // whether it should.
  const [reduce, setReduce] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(v => { if (alive) setReduce(v); })
      .catch(() => { if (alive) setReduce(false); });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => { alive = false; sub.remove(); };
  }, []);

  return reduce;
}
