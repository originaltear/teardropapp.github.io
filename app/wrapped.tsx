/**
 * "Your Year in Tears" — /wrapped
 *
 * A story-style recap of the user's year. Free for everyone: the shareable
 * card is a growth channel, not a perk.
 *
 * Ships dark: until `app_config.wrapped_enabled` is turned on (see
 * lib/wrapped.ts) the screen is a countdown, so the December launch needs no
 * new build. The App Store event deep-links here weeks before it opens.
 * Development builds always open it, so it can be worked on without opening it
 * for everyone.
 *
 * The order follows a reviewed arc (docs: year-in-tears-design-review): the
 * whole year as drops, the feeling that led it, the range, when, where, then
 * inward (words, the note), then other people, then who you were this year,
 * and finally the poster to share. Small years (one or two cries) and years
 * that were mostly heavy get their own wording and skip the cards that would
 * read wrongly for them.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator,
  useWindowDimensions, Animated, Pressable, Easing,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';

import { loadCries, type Cry } from '../lib/storage';
import { computePlaces, namePlaces, type Place } from '../lib/places';
import { useAuth } from '../lib/auth';
import { DATE_LOCALE } from '../lib/format';
import {
  computeWrapped, getWrappedExtras, getWrappedRank, currentWrappedYear,
  isWrappedEnabled, daysUntilWrapped, MIN_CRIES_FOR_WRAPPED,
  type WrappedData, type WrappedExtras, type WrappedRank,
} from '../lib/wrapped';
import { totalComment, emotionComment, timeComment, closingComment } from '../lib/wrapped-comments';
import { tearTypeFor, timeTitleFor, type TearType } from '../lib/tear-types';
import { WrappedCard } from '../components/WrappedCard';
import { WrappedShareCard } from '../components/WrappedShareCard';
import {
  HourDial, YearGrid, FinaleRain, Flock, ViewerDrops, Drop, EmotionCluster, SETTLE, yearGridDuration,
} from '../components/WrappedParts';
import { emotionById, isQuickEmotion } from '../lib/emotions';
import { countryName } from '../lib/countries';
import { useReduceMotion, useResetAfterLeave } from '../lib/reduce-motion';
import { inviteAFriend } from '../lib/invite';
import { track } from '../lib/track';
import { success, selection } from '../lib/haptics';
import { EmotionIcon } from '../components/EmotionIcon';
import { UiIcon } from '../components/UiIcon';
import { TearProgress } from '../components/TearProgress';
import { notice } from '../lib/dialogs';

const BG = '#070a14';
const INK = '#e8eef7';
const MUTED = '#8fa3b0';
const DEFAULT_ACCENT = '#6fe0e6';

/** Colours that carry meaning, rather than taking the next one in a list. */
const HOUR_COLOURS: Record<string, string> = {
  night: '#7c7ff2', morning: '#f2b46b', afternoon: '#f2cf6b', evening: '#ef8f6f',
};
const PEOPLE_COLOUR = '#ef9bb3';
const WORDS_COLOUR = '#a9c7e6';

/** Feelings that weigh. A year mostly made of these gets no jokes and no rank. */
const HEAVY = new Set(['heartbreak', 'pain', 'overwhelmed', 'anxiety', 'exhausted', 'rage']);

/**
 * How long each kind of card holds before advancing itself. Slower is the
 * safer side: skipping ahead costs one tap, being hurried past your own year
 * cannot be undone. A title needs little; a chart needs time to be read.
 */
const MS = { intro: 5000, number: 6500, card: 7500, chart: 9000 } as const;

/**
 * Below this the writing card is skipped. Set against real numbers rather than
 * taste: the most active person wrote 643 words this year and most wrote under
 * fifty, so a low bar would hand almost everyone a total they would rather not
 * have been handed.
 */
const WORDS_CARD_MIN = 100;

/**
 * A note has to be long enough to be worth reading back. Below this it is a
 * fragment — "sad", "idk" — and quoting it full-screen gives it a weight it
 * was never meant to carry.
 */
const NOTE_CARD_MIN_CHARS = 60;

const dayKey = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ─── Small building blocks ────────────────────────────────────────────────────

/**
 * Counts up to `target` once the card becomes active. Small numbers step one at
 * a time at a readable pace instead of flashing past in a third of a second,
 * and start from 1 rather than opening on "0 cries"; large ones start partway.
 * Driven by plain state because the value is text, which the native driver
 * cannot animate.
 */
function useCountUp(target: number, active: boolean, delay = 300, reduceMotion = false) {
  const [value, setValue] = useState(0);
  const shownRef = useRef(0);
  shownRef.current = value;

  useResetAfterLeave(active, () => setValue(0));

  useEffect(() => {
    if (!active) return;
    if (reduceMotion || target <= 1) { setValue(target); return; }
    if (shownRef.current === target) return;

    let timer: ReturnType<typeof setTimeout>;
    let raf = 0;
    if (target < 20) {
      let n = 1;
      const tick = () => {
        setValue(n);
        if (n < target) { n += 1; timer = setTimeout(tick, 90); }
      };
      timer = setTimeout(tick, delay);
    } else {
      const from = Math.round(target * 0.6);
      const duration = 900;
      let start = 0;
      const step = (now: number) => {
        if (!start) start = now;
        const t = Math.min((now - start) / duration, 1);
        const eased = 1 - Math.pow(1 - t, 3);
        setValue(Math.round(from + (target - from) * eased));
        if (t < 1) raf = requestAnimationFrame(step);
      };
      timer = setTimeout(() => { raf = requestAnimationFrame(step); }, delay);
    }
    return () => { clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [target, active, delay, reduceMotion]);

  return value;
}

/** When a count started at `delay` has landed, for timing the line below it. */
const countDone = (target: number, delay = 300) =>
  target < 20 ? delay + Math.max(0, target - 1) * 90 + 250 : delay + 900 + 250;

/** The big figure: white, glowing in the card's colour, digits of equal width. */
function BigNumber({ value, color, active, reduceMotion, size = 'big' }: {
  value: number; color: string; active: boolean; reduceMotion: boolean; size?: 'big' | 'huge';
}) {
  const shown = useCountUp(value, active, 300, reduceMotion);
  return (
    <Text style={[size === 'huge' ? s.hugeNumber : s.bigNumber, { textShadowColor: color + 'aa' }]}>{shown}</Text>
  );
}

/** Fades and settles in, with no bounce: overshoot read as a celebration. */
function PopIn({ children, active, delay = 200, reduceMotion = false }: {
  children: React.ReactNode; active: boolean; delay?: number; reduceMotion?: boolean;
}) {
  const t = useRef(new Animated.Value(0)).current;
  useResetAfterLeave(active, () => t.setValue(0));
  useEffect(() => {
    if (!active) return;
    if (reduceMotion) { t.setValue(1); return; }
    const anim = Animated.timing(t, { toValue: 1, duration: 700, delay, easing: SETTLE, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [active, delay, t, reduceMotion]);
  const scale = t.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] });
  return <Animated.View style={{ opacity: t, transform: [{ scale }] }}>{children}</Animated.View>;
}

/** A feeling's bar in the spectrum: label above, a thick bar growing from the left. */
function Bar({ pct, color, label, value, active, index = 0, emotion, reduceMotion = false }: {
  pct: number; color: string; label: string; value: string; active: boolean; index?: number;
  emotion?: string; reduceMotion?: boolean;
}) {
  const grow = useRef(new Animated.Value(0)).current;
  useResetAfterLeave(active, () => grow.setValue(0));
  useEffect(() => {
    if (!active) return;
    if (reduceMotion) { grow.setValue(1); return; }
    const anim = Animated.timing(grow, {
      toValue: 1, duration: 650, delay: 300 + index * 90, easing: SETTLE, useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [active, grow, index, reduceMotion]);

  return (
    <View style={s.barBlock}>
      <View style={s.barHead}>
        {emotion ? <EmotionIcon emotion={emotion} size={22} /> : null}
        <Text style={s.barLabel} numberOfLines={1}>{label}</Text>
        <Text style={s.barValue}>{value}</Text>
      </View>
      <View style={s.barTrack}>
        <Animated.View
          style={[
            s.barFill,
            {
              width: `${Math.max(pct, 4)}%`, backgroundColor: color,
              transform: [{ scaleX: grow }], transformOrigin: 'left',
            },
          ]}
        />
      </View>
    </View>
  );
}

/** Vertical bar for the month chart — grows up from the baseline. */
function MonthBar({ height, color, active, index, reduceMotion = false }: {
  height: number; color: string; active: boolean; index: number; reduceMotion?: boolean;
}) {
  const grow = useRef(new Animated.Value(0)).current;
  useResetAfterLeave(active, () => grow.setValue(0));
  useEffect(() => {
    if (!active) return;
    if (reduceMotion) { grow.setValue(1); return; }
    const anim = Animated.timing(grow, {
      toValue: 1, duration: 560, delay: 300 + index * 45, easing: SETTLE, useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [active, grow, index, reduceMotion]);
  return (
    <Animated.View
      style={[s.monthBar, { height, backgroundColor: color, transform: [{ scaleY: grow }], transformOrigin: 'bottom' }]}
    />
  );
}

/** One counting stat in the "you were not alone" row. */
function ReceivedStat({ value, label, color, active, icon, reduceMotion = false }: {
  value: number; label: string; color: string; active: boolean; icon?: string; reduceMotion?: boolean;
}) {
  const shown = useCountUp(value, active, 500, reduceMotion);
  return (
    <View style={s.receivedItem}>
      <Text style={[s.receivedValue, { textShadowColor: color + 'aa' }]}>{shown}</Text>
      <View style={s.receivedLabelRow}>
        {icon ? <UiIcon name={icon} size={13} color="#94a3b8" /> : null}
        <Text style={s.receivedLabel}>{label}</Text>
      </View>
    </View>
  );
}

/** The app's primary pill: white, dark text, the same everywhere in the recap. */
function PrimaryButton({ label, onPress, busy = false }: { label: string; onPress: () => void; busy?: boolean }) {
  return (
    <TouchableOpacity
      style={[s.primaryBtn, busy && { opacity: 0.6 }]} onPress={onPress} disabled={busy}
      activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={label}
    >
      {busy ? <ActivityIndicator color="#0d1117" /> : <Text style={s.primaryBtnTxt}>{label}</Text>}
    </TouchableOpacity>
  );
}

function GhostButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={s.ghostBtn} onPress={onPress} activeOpacity={0.8} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={s.ghostBtnTxt}>{label}</Text>
    </TouchableOpacity>
  );
}

/** Share with a busy state of its own, so pressing it re-renders this card only. */
function useShareAction(share: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try { await share(); } finally { setBusy(false); }
  }, [busy, share]);
  return [busy, run] as const;
}

// ─── Cards with state of their own ───────────────────────────────────────────
// Kept as components so their state changes re-render only themselves. When
// the note's reveal, the share spinner and the place names lived in the screen,
// each of them rebuilt the whole deck.

/**
 * The longest note of the year, read back only if they ask for it.
 *
 * Chosen by length, never by intensity, so the app never singles out the worst
 * day on purpose. Length can still land on a hard day, and a recap that puts
 * someone's grief on screen without warning is how Facebook's 2014 Year in
 * Review hurt people. So it asks first, and a yes covers one reading: leaving
 * the card puts the question back.
 */
function NoteCard({ active, accent, note, reduceMotion, onSkip, onReveal }: {
  active: boolean; accent: string; note: { text: string; at: string }; reduceMotion: boolean;
  onSkip: () => void; onReveal: (revealed: boolean) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  useResetAfterLeave(active, () => { setRevealed(false); onReveal(false); });
  const when = new Date(note.at).toLocaleDateString(DATE_LOCALE, { day: 'numeric', month: 'long' });
  // The longest note this year runs to 499 characters; long ones shrink to stay whole.
  const size = note.text.length > 280 ? 17 : note.text.length > 120 ? 21 : 26;

  return (
    <WrappedCard
      active={active} accent={accent} eyebrow="The day you had most to say"
      caption={revealed ? `You wrote this on ${when}.` : undefined}
      variant={revealed ? 'default' : 'center'} reduceMotion={reduceMotion}
    >
      {revealed ? (
        // Marked as a quotation, so it reads at once as the person's own words
        // and not as something the app is saying to them.
        <View style={s.quoteWrap}>
          <Text style={[s.quoteMark, { color: accent }]}>{'“'}</Text>
          <Text style={[s.noteQuote, { fontSize: size, lineHeight: Math.round(size * 1.45) }]} numberOfLines={12}>
            {'“'}{note.text}{'”'}
          </Text>
        </View>
      ) : (
        <View style={s.noteAsk}>
          <Text style={s.noteAskTxt}>Want to read back one thing you wrote this year?</Text>
          <View style={s.noteBtns}>
            <PrimaryButton label="Show me" onPress={() => { selection(); setRevealed(true); onReveal(true); }} />
            <GhostButton label="Skip" onPress={onSkip} />
          </View>
        </View>
      )}
    </WrappedCard>
  );
}

/** Where it happened. The place is the hero; names arrive from the geocoder a moment later. */
function PlacesCard({ active, accent, places, countries, small, reduceMotion }: {
  active: boolean; accent: string; places: Place[]; countries: { name: string; count: number }[];
  small: boolean; reduceMotion: boolean;
}) {
  const [named, setNamed] = useState<Place[] | null>(null);
  const [naming, setNaming] = useState(true);
  useEffect(() => {
    let alive = true;
    namePlaces(places, 3)
      .then(p => { if (alive) setNamed(p); })
      .catch(() => {})
      .finally(() => { if (alive) setNaming(false); });
    return () => { alive = false; };
  }, [places]);

  const top = named?.[0] ?? places[0];
  const rest = (named ?? []).slice(1).filter(p => p.name);
  const countryLine = countries.length > 1
    ? countries.slice(0, 4).map(c => `${c.name} · ${c.count}`).join('   ')
    : null;

  return (
    <WrappedCard
      active={active} accent={accent} eyebrow={small ? 'Where it happened' : 'Your places'}
      caption={small ? 'The map remembers it.' : 'The map remembers where you were.'}
      variant="center" reduceMotion={reduceMotion} captionDelay={900}
    >
      {/* Blank while the name is on its way, so a placeholder never flips to
          the real name under the reader; the fallback only if naming failed. */}
      <Text style={s.placeName} numberOfLines={2}>{top.name ?? (naming ? ' ' : 'One place')}</Text>
      <Text style={s.heroUnit}>
        {top.count === 1 ? 'once' : `${top.count} times`}
      </Text>
      {rest.length > 0 && (
        <View style={s.countryList}>
          {rest.map(p => <Text key={p.name} style={s.countryItem}>{p.name} · {p.count}</Text>)}
        </View>
      )}
      {countryLine ? <Text style={s.countryLine}>{countryLine}</Text> : null}
    </WrappedCard>
  );
}

/** Who you were this year, with a share of its own: the card people want to post. */
function TearTypeCard({ active, accent, type, timeTitle, emotion, spectrum, reduceMotion, onShare }: {
  active: boolean; accent: string; type: TearType; timeTitle: string | null; emotion: string; spectrum: string[];
  reduceMotion: boolean; onShare: () => Promise<void>;
}) {
  const [busy, share] = useShareAction(onShare);
  return (
    <WrappedCard
      active={active} accent={accent} eyebrow="Your tear type" variant="flood"
      reduceMotion={reduceMotion} captionDelay={1000} caption={type.line}
    >
      <PopIn active={active} delay={200} reduceMotion={reduceMotion}>
        {type.id === 'spectrum'
          ? <EmotionCluster emotions={spectrum} size={150} />
          : <EmotionIcon emotion={emotion} size={170} />}
      </PopIn>
      <Text style={[s.typeName, { textShadowColor: accent }]}>{type.name}</Text>
      {timeTitle && <Text style={s.typeTime}>{timeTitle}</Text>}
      <View style={{ marginTop: 6 }}>
        <PrimaryButton label="Share" onPress={share} busy={busy} />
      </View>
    </WrappedCard>
  );
}

/**
 * The end: the year, one true line, and the poster itself shown before it is
 * shared (people share what they can see), then the person's own feelings
 * falling and settling.
 */
function FinaleCard({ active, accent, year, caption, poster, posterW, posterH, emotions, reduceMotion, onShare }: {
  active: boolean; accent: string; year: number; caption: string; poster: React.ReactNode;
  posterW: number; posterH: number; emotions: string[]; reduceMotion: boolean; onShare: () => Promise<void>;
}) {
  const [busy, share] = useShareAction(onShare);
  return (
    <WrappedCard
      active={active} accent={accent} eyebrow={`That was your ${year}`} variant="flood"
      reduceMotion={reduceMotion} watermark={false}
      backdrop={<FinaleRain emotions={emotions} color={accent} run={active} reduceMotion={reduceMotion} />}
    >
      <Text style={s.finaleLine}>{caption}</Text>
      <PopIn active={active} delay={500} reduceMotion={reduceMotion}>
        <View style={[s.posterFrame, { width: posterW, height: posterH }]}>{poster}</View>
      </PopIn>
      <View style={s.finaleBtns}>
        <PrimaryButton label="Share your year" onPress={share} busy={busy} />
        <GhostButton label="Send to a friend" onPress={() => { inviteAFriend(); }} />
      </View>
    </WrappedCard>
  );
}

/**
 * One card, re-rendered only when its own `active` changes. The list's row
 * renderer reads the current index, so without this every change of card
 * re-rendered the whole deck and taps were swallowed while it did.
 */
const CardBody = memo(function CardBody({ render, accent, active }: {
  render: (active: boolean, accent: string) => React.ReactNode; accent: string; active: boolean;
}) {
  return <>{render(active, accent)}</>;
});

interface CardSpec {
  key: string;
  accent: string;
  /** How long it holds before advancing. */
  ms: number;
  /** Has buttons of its own, so tap zones shrink to the edges. */
  edgeTaps?: boolean;
  render: (active: boolean, accent: string) => React.ReactNode;
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function WrappedScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const { width, height } = useWindowDimensions();
  // The progress bar and close button float over the deck. A SafeAreaView did
  // not get the status bar's height inside this full-screen modal on iPhone, so
  // both sat in the status bar; the inset is read directly instead.
  const insets = useSafeAreaInsets();
  // Opened from a notification on a cold start there can be nothing to go back
  // to, and on iPhone there is no back button: always leave for the map then.
  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/');
  }, [router]);

  const [cries, setCries] = useState<Cry[]>([]);
  const [extras, setExtras] = useState<WrappedExtras>({
    hugsReceived: 0, likesReceived: 0, achievementsUnlocked: 0, seenBy: 0,
  });
  const [rank, setRank] = useState<WrappedRank>({ country: null, globalTopPct: null, countryTopPct: null });
  const [loading, setLoading] = useState(true);
  // Off until the remote flag says otherwise, so a failed lookup shows the countdown.
  const [enabled, setEnabled] = useState(false);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  // Only the timer and the tap zones need to know; the deck does not rebuild for it.
  const [noteRevealed, setNoteRevealed] = useState(false);
  const reduceMotionSetting = useReduceMotion();
  const reduceMotion = reduceMotionSetting === true;
  const goToRef = useRef<(next: number, byUser?: boolean) => void>(() => {});

  /**
   * True while a scroll we started ourselves is still settling. Taps win; the
   * momentum handler only speaks for gestures it did not cause.
   */
  const selfScrolling = useRef(false);

  const shareRef = useRef<View>(null);
  const listRef = useRef<FlatList<CardSpec>>(null);
  const year = currentWrappedYear();

  // JS-driven so stopAnimation can hand back the exact value when held to pause.
  const progress = useRef(new Animated.Value(0)).current;
  const pausedAt = useRef(0);

  // Coming back to this screen (say, after a notification pushed something on
  // top) refreshes the data quietly. Showing the spinner again unmounted the
  // list, which came back at the first card while the index still pointed at
  // the card the person had reached, leaving them on a blank screen.
  const loadedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    let cancelled = false;
    (async () => {
      if (!loadedOnce.current) setLoading(true);
      try {
        const [c, e, r, on] = await Promise.all([
          loadCries(), getWrappedExtras(year), getWrappedRank(year), isWrappedEnabled(),
        ]);
        if (cancelled) return;
        setEnabled(on);
        setCries(c);
        setExtras(e);
        setRank(r);
      } catch (err) {
        console.warn('[wrapped] load failed:', err);
      } finally {
        if (!cancelled) { setLoading(false); loadedOnce.current = true; }
      }
    })();
    return () => { cancelled = true; };
  }, [year, session?.user.id]));

  const data: WrappedData = useMemo(() => computeWrapped(cries, year), [cries, year]);

  /**
   * This year's cries, and what is derived from them that must never reach
   * WrappedData: the share card is built from WrappedData, and a shared image
   * must not be able to carry a note or a place.
   */
  const yearCries = useMemo(
    () => cries.filter(c => new Date(c.createdAt).getFullYear() === year),
    [cries, year],
  );
  const feltCries = useMemo(() => yearCries.filter(c => !isQuickEmotion(c.emotion)), [yearCries]);
  const rawPlaces = useMemo(() => computePlaces(yearCries), [yearCries]);

  const longestNote = useMemo(() => {
    let best: { text: string; at: string } | null = null;
    for (const c of yearCries) {
      const text = c.note?.trim();
      if (!text) continue;
      if (!best || text.length > best.text.length) best = { text, at: c.createdAt };
    }
    return best;
  }, [yearCries]);

  /** Each day with tears, coloured by what was felt most that day. */
  const dayEmotions = useMemo(() => {
    const perDay = new Map<string, Record<string, number>>();
    for (const c of yearCries) {
      const key = dayKey(c.createdAt);
      const tally = perDay.get(key) ?? {};
      tally[c.emotion] = (tally[c.emotion] ?? 0) + 1;
      perDay.set(key, tally);
    }
    const out = new Map<string, string>();
    for (const [key, tally] of perDay) out.set(key, Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0]);
    return out;
  }, [yearCries]);
  const dayColors = useMemo(() => {
    const out = new Map<string, string>();
    for (const [key, id] of dayEmotions) out.set(key, emotionById(id)?.color ?? DEFAULT_ACCENT);
    return out;
  }, [dayEmotions]);

  /** Cries per day, so a day with more than one can say how many. */
  const dayCounts = useMemo(() => {
    const out = new Map<string, number>();
    for (const c of yearCries) { const key = dayKey(c.createdAt); out.set(key, (out.get(key) ?? 0) + 1); }
    return out;
  }, [yearCries]);

  /** The feeling that led the busiest month, so the month card can say which. */
  const monthFeeling = useMemo(() => {
    if (!data.busiestMonth) return null;
    const mi = data.monthly.findIndex(m => m.label === data.busiestMonth!.label);
    const tally: Record<string, number> = {};
    for (const c of feltCries) if (new Date(c.createdAt).getMonth() === mi) tally[c.emotion] = (tally[c.emotion] ?? 0) + 1;
    const ranked = Object.entries(tally).sort((a, b) => b[1] - a[1]);
    // A tie has no "mostly"; the card then just counts the month.
    if (!ranked.length || (ranked[1] && ranked[1][1] === ranked[0][1])) return null;
    return emotionById(ranked[0][0]) ?? null;
  }, [data, feltCries]);

  const rankCountry = useMemo(() => {
    if (!rank.country) return null;
    const match = yearCries.find(c => c.country?.trim() === rank.country && c.countryCode);
    return countryName(match?.countryCode, rank.country);
  }, [rank.country, yearCries]);

  const tearType = useMemo(() => tearTypeFor(data, yearCries), [data, yearCries]);
  const seed = useMemo(() => ({ userId: session?.user.id ?? 'guest', year }), [session?.user.id, year]);
  const accent = data.topEmotion?.color ?? DEFAULT_ACCENT;
  const small = data.total <= 2;
  const felt = data.total - data.quickLogs;
  const heavy = useMemo(() => {
    if (felt < 3) return false;
    const heavyCount = data.spectrum.filter(e => HEAVY.has(e.id)).reduce((n, e) => n + e.count, 0);
    return heavyCount / felt >= 0.7;
  }, [data.spectrum, felt]);

  // ── Share ──
  // Exported at 1080 × 1920 whatever the phone's pixel density.
  const handleShare = useCallback(async () => {
    track('share_tapped', { what: 'year' });
    try {
      const uri = await captureRef(shareRef, { format: 'png', quality: 1, width: 1080, height: 1920 });
      if (!(await Sharing.isAvailableAsync())) {
        notice('Sharing unavailable', 'This device cannot share files.');
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: `My ${year} in tears`, UTI: 'public.png' });
      success();
    } catch (e) {
      console.warn('[wrapped] share failed:', e);
      notice('Could not share', 'Something went wrong creating your card. Please try again.');
    }
  }, [year]);

  const shareCard = useMemo(() => (
    <WrappedShareCard data={data} days={dayColors} tearType={tearType} width={width} />
  ), [data, dayColors, tearType, width]);
  const posterScale = 0.52;
  const posterW = width * posterScale;
  const posterH = (width * 16 / 9) * posterScale;

  // ── Cards ──
  const cards = useMemo<CardSpec[]>(() => {
    if (!data.hasEnough) return [];
    const rm = reduceMotion;
    const list: CardSpec[] = [];
    const add = (spec: CardSpec) => list.push(spec);

    add({
      key: 'intro', accent: DEFAULT_ACCENT, ms: MS.intro,
      render: (active, a) => (
        <WrappedCard active={active} accent={a} eyebrow={`${year} · Teardrop`} variant="center" reduceMotion={rm} captionDelay={600}
          caption="Hold to pause. Tap to move on.">
          {/* A neutral outline drop: the feeling is revealed later, not here. */}
          <PopIn active={active} delay={100} reduceMotion={rm}>
            <Drop size={110} color="#ffffff" outline strokeWidth={34} />
          </PopIn>
          <Text style={s.introTitle}>Your Year{'\n'}in Tears</Text>
          <Text style={s.introSub}>A look back at everything you felt.</Text>
        </WrappedCard>
      ),
    });

    if (dayColors.size > 0) {
      const daysCaption = small
        ? `${data.daysLogged === 1 ? 'One day' : `${data.daysLogged} days`} in ${year}, you let it out.`
        : `${data.total} cries across ${data.daysLogged} days.${data.quickLogs === data.total ? ' All of them in one tap.' : data.quickLogs > 0 ? ` ${data.quickLogs} in one tap.` : ''} ${totalComment(data.total, seed)}`;
      add({
        key: 'days', accent: DEFAULT_ACCENT, ms: MS.chart,
        render: (active, a) => (
          <WrappedCard active={active} accent={a} eyebrow="Your year in drops" caption={daysCaption}
            reduceMotion={rm} captionDelay={yearGridDuration(dayColors.size)}>
            <YearGrid year={year} days={dayColors} counts={dayCounts} emotions={dayEmotions} active={active} reduceMotion={rm} width={width - 60} />
          </WrappedCard>
        ),
      });
    }

    // No "defining emotion" when feelings tie for first: it would crown one of
    // them ("A lot of it was fury" for one cry in five). The spectrum card
    // right after says it instead ("It was never just one thing").
    if (data.topEmotion && !data.topTied) {
      const e = data.topEmotion;
      const unit = e.count === felt
        ? (felt === 1 ? 'Your one cry this year' : `All ${felt} of your cries`)
        : `${e.count} of your ${felt} cries`;
      add({
        key: 'emotion', accent: e.color, ms: MS.card,
        render: (active, a) => (
          <WrappedCard active={active} accent={a} eyebrow="Your defining emotion" variant="flood"
            caption={emotionComment(e.id, seed)} reduceMotion={rm} captionDelay={950}>
            <PopIn active={active} reduceMotion={rm}>
              <EmotionIcon emotion={e.id} size={210} />
            </PopIn>
            <Text style={[s.emotionName, s.glow, { textShadowColor: e.color }]}>{e.label}</Text>
            <Text style={s.heroUnit}>{unit}</Text>
          </WrappedCard>
        ),
      });
    }

    if (data.spectrum.length > 1 && !small) {
      // Eight rows fill a tall phone; on a short one (an iPhone SE is 667 high)
      // they pushed the heading into the progress bar, so it shows the top six.
      const shown = data.spectrum.slice(0, height < 720 ? 6 : 8);
      add({
        key: 'spectrum', accent: DEFAULT_ACCENT, ms: MS.chart,
        render: (active, a) => (
          <WrappedCard active={active} accent={a} eyebrow="Your emotional spectrum" reduceMotion={rm}
            captionDelay={300 + shown.length * 90 + 650}
            caption={data.spectrum.length > shown.length
              ? `It was never just one thing. Your top ${shown.length} of ${data.spectrum.length} feelings.`
              : `It was never just one thing. ${data.spectrum.length} different feelings.`}>
            <View style={s.bars}>
              {shown.map((em, i) => (
                <Bar
                  key={em.id} index={i} active={active} color={em.color} label={em.label} emotion={em.id}
                  pct={(em.count / data.spectrum[0].count) * 100} value={String(em.count)} reduceMotion={rm}
                />
              ))}
            </View>
          </WrappedCard>
        ),
      });
    }

    // An hour needs a few cries to be a pattern; with one it is just a time.
    if (data.timeOfDay.dominant && data.total >= 3) {
      const d = data.timeOfDay.dominant;
      const peak = data.timeOfDay.peakHour;
      add({
        key: 'time', accent: HOUR_COLOURS[d.id] ?? DEFAULT_ACCENT, ms: MS.chart,
        render: (active, a) => (
          <WrappedCard active={active} accent={a} eyebrow="Your hour" variant="center"
            caption={timeComment(d.id, seed)} reduceMotion={rm} captionDelay={2000}>
            <HourDial hourly={data.timeOfDay.hourly} peakHour={peak} color={a} active={active} reduceMotion={rm} />
            <Text style={s.emotionName}>{d.label}</Text>
            <Text style={s.heroUnit}>
              {d.pct}% of your cries{peak !== null ? ` · most at ${String(peak).padStart(2, '0')}:00` : ''}
            </Text>
          </WrappedCard>
        ),
      });
    }

    if (data.busiestMonth && data.busiestMonth.count >= 2 && !small) {
      const max = Math.max(...data.monthly.map(m => m.value), 1);
      const m = data.busiestMonth;
      add({
        key: 'month', accent: monthFeeling?.color ?? DEFAULT_ACCENT, ms: MS.card,
        render: (active, a) => (
          <WrappedCard active={active} accent={a} eyebrow="The month that held the most" reduceMotion={rm}
            captionDelay={300 + 11 * 45 + 560 + 150}
            caption={`${m.count} cries in ${m.label}.${monthFeeling ? ` Mostly ${monthFeeling.label}.` : ''}`}>
            <Text style={s.emotionName}>{m.label}</Text>
            <View style={s.monthChart}>
              {data.monthly.map((mm, i) => (
                <View key={mm.label} style={s.monthCol}>
                  <MonthBar index={i} active={active} reduceMotion={rm}
                    height={Math.max((mm.value / max) * 210, 3)}
                    color={mm.label === m.label ? a : a + '3d'} />
                  <Text style={s.monthLabel}>{mm.short[0]}</Text>
                </View>
              ))}
            </View>
          </WrappedCard>
        ),
      });
    }

    // Where it happened. The card's existence is decided from the synchronous
    // clustering; only the names arrive later, inside the card.
    // Also when no place repeats but the cries crossed borders: the countries
    // live on this card now, and would otherwise not appear anywhere.
    if (rawPlaces.places.length > 0 && (rawPlaces.places[0].count > 1 || small || data.countries.length > 1)) {
      add({
        key: 'places', accent: DEFAULT_ACCENT, ms: MS.card,
        render: (active, a) => (
          <PlacesCard active={active} accent={a} places={rawPlaces.places} countries={data.countries}
            small={small} reduceMotion={rm} />
        ),
      });
    }

    if (data.wordsWritten >= WORDS_CARD_MIN) {
      add({
        key: 'words', accent: WORDS_COLOUR, ms: MS.number,
        render: (active, a) => (
          <WrappedCard active={active} accent={a} eyebrow="You put it into words" variant="poster" reduceMotion={rm}
            captionDelay={countDone(data.wordsWritten)}
            caption={`Across ${data.notesWritten} ${data.notesWritten === 1 ? 'entry' : 'entries'}, when you could have written nothing at all.`}>
            <BigNumber value={data.wordsWritten} color={a} active={active} reduceMotion={rm} size="huge" />
            <Text style={s.heroUnit}>words</Text>
          </WrappedCard>
        ),
      });
    }

    if (longestNote && longestNote.text.length >= NOTE_CARD_MIN_CHARS) {
      const noteIndex = list.length;
      add({
        key: 'note', accent: WORDS_COLOUR, ms: MS.card, edgeTaps: true,
        render: (active, a) => (
          <NoteCard active={active} accent={a} note={longestNote} reduceMotion={rm}
            onSkip={() => goToRef.current(noteIndex + 1, true)} onReveal={setNoteRevealed} />
        ),
      });
    }

    // Belonging, not a ranking: shown as a crowd you are part of. Never for a
    // year that was mostly heavy, never on the share card, and only when the
    // number means something ("top 100%" is what one cry earns).
    const pct = rank.countryTopPct ?? rank.globalTopPct;
    if (pct !== null && pct <= 50 && !heavy && !small) {
      const inCountry = rank.countryTopPct !== null;
      // The caption counts the lit drops, so both say the same number.
      const filled = Math.min(100, Math.max(1, Math.round(pct)));
      add({
        key: 'rank', accent: DEFAULT_ACCENT, ms: MS.card,
        render: (active, a) => (
          <WrappedCard active={active} accent={a} eyebrow="You are not the only one" variant="center" reduceMotion={rm}
            captionDelay={1200}
            caption={`${filled} of every 100 people on Teardrop${inCountry && rankCountry ? ` in ${rankCountry}` : ''} cried as often as you, or more.`}>
            <Flock filled={filled} color={a} active={active} reduceMotion={rm} />
          </WrappedCard>
        ),
      });
    }

    if (extras.seenBy + extras.hugsReceived + extras.likesReceived + extras.achievementsUnlocked > 0) {
      const someoneWasThere = extras.seenBy + extras.hugsReceived + extras.likesReceived > 0;
      add({
        key: 'received', accent: PEOPLE_COLOUR, ms: MS.card,
        render: (active, a) => (
          <WrappedCard active={active} accent={a} variant="center" reduceMotion={rm}
            // Achievements are not people: the heading follows what the card can show.
            eyebrow={someoneWasThere ? 'You were not alone' : 'What you unlocked'}
            captionDelay={1400}
            caption={extras.seenBy > 0
              // Most people who read something heavy do not press anything
              // afterwards. Saying so is what turns a number into a comfort.
              ? 'Most of them never said anything. They were still there.'
              : someoneWasThere ? 'People showed up for you this year.' : 'Small things the app noticed along the way.'}>
            {extras.seenBy > 0 && (
              <>
                <ViewerDrops count={extras.seenBy} color={a} active={active} reduceMotion={rm} />
                <BigNumber value={extras.seenBy} color={a} active={active} reduceMotion={rm} />
                <Text style={s.heroUnit}>{extras.seenBy === 1 ? 'person saw you' : 'people saw you'}</Text>
              </>
            )}
            {/* Zeros are dropped: "0 hugs" under "you were not alone" argues the opposite. */}
            <View style={s.receivedRow}>
              {[
                { value: extras.hugsReceived, label: 'hugs', icon: 'heartHandshake' },
                { value: extras.likesReceived, label: extras.likesReceived === 1 ? 'like' : 'likes', icon: 'droplets' },
                { value: extras.achievementsUnlocked, label: extras.achievementsUnlocked === 1 ? 'achievement' : 'achievements', icon: 'trophy' },
              ].filter(st => st.value > 0).map(st => (
                <ReceivedStat key={st.label} value={st.value} label={st.label} color={a}
                  active={active} icon={st.icon} reduceMotion={rm} />
              ))}
            </View>
          </WrappedCard>
        ),
      });
    }

    if (tearType && data.topEmotion) {
      const typeEmotion = tearType.id === 'onion' ? 'cutting_onions' : data.topEmotion.id;
      add({
        key: 'type', accent, ms: MS.card, edgeTaps: true,
        render: (active, a) => (
          <TearTypeCard active={active} accent={a} type={tearType} timeTitle={timeTitleFor(data)} emotion={typeEmotion}
            spectrum={data.spectrum.map(e => e.id)} reduceMotion={rm} onShare={handleShare} />
        ),
      });
    }

    add({
      key: 'closing', accent, ms: 0,
      render: (active, a) => (
        <FinaleCard active={active} accent={a} year={year}
          caption={closingComment(seed, { total: data.total, days: data.daysLogged, heavy })}
          poster={(
            <View style={{ transform: [{ scale: posterScale }], transformOrigin: 'top left', width, height: width * 16 / 9 }}>
              {shareCard}
            </View>
          )}
          posterW={posterW} posterH={posterH}
          emotions={data.spectrum.slice(0, 6).map(e => e.id)}
          reduceMotion={rm} onShare={handleShare} />
      ),
    });

    return list;
  }, [data, extras, rank, accent, year, seed, rawPlaces, longestNote, dayColors, dayCounts, dayEmotions, monthFeeling,
      rankCountry, tearType, small, felt, heavy, reduceMotion, width, height, handleShare, shareCard, posterW, posterH]);

  // ── Story playback ──
  const lastIndex = cards.length - 1;
  const current = cards[index];
  const currentKey = current?.key;
  // The timer keys off which card is showing and how long it holds, not the
  // deck object: the deck can be rebuilt while a card is on screen, and
  // restarting the timer then stretched that card.
  const currentMs = current?.ms ?? 0;

  /** Haptics only for what the person did; the timer moving on is not a tap. */
  const goTo = useCallback((next: number, byUser = true) => {
    if (next < 0 || next > lastIndex) return;
    selfScrolling.current = true;
    listRef.current?.scrollToIndex({ index: next, animated: !reduceMotion });
    setIndex(next);
    if (byUser) selection();
  }, [lastIndex, reduceMotion]);
  goToRef.current = goTo;

  // A new card always starts its timer from scratch.
  useEffect(() => {
    progress.setValue(0);
    pausedAt.current = 0;
    // A programmatic scroll does not always report a momentum end; left set,
    // the flag would swallow the next real swipe.
    const clear = setTimeout(() => { selfScrolling.current = false; }, 600);
    return () => clearTimeout(clear);
  }, [index, progress]);

  // Fill the segment, then advance. Holding pauses and keeps the position. The
  // last card never advances; it holds on the share button.
  const revealSeen = useRef(false);
  useEffect(() => {
    if (loading || !enabled || !data.hasEnough || !currentKey) return;
    if (index >= lastIndex) { progress.setValue(1); return; }

    // Revealing the note restarts its timer from the beginning, here rather
    // than in an effect of its own: setValue stops a running animation, and a
    // separate reset after this one started left the bar stuck at 0.
    const onRevealedNote = currentKey === 'note' && noteRevealed;
    if (onRevealedNote && !revealSeen.current) { progress.setValue(0); pausedAt.current = 0; }
    revealSeen.current = onRevealedNote;

    if (paused) {
      progress.stopAnimation(v => { pausedAt.current = v; });
      return;
    }

    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: currentMs * (onRevealedNote ? 2.4 : 1) * (1 - pausedAt.current),
      easing: Easing.linear,
      useNativeDriver: false,
    });
    anim.start(({ finished }) => { if (finished) goTo(index + 1, false); });
    return () => anim.stop();
  }, [index, paused, loading, enabled, data.hasEnough, lastIndex, goTo, progress, currentKey, currentMs, noteRevealed]);

  // ── Render ──

  if (loading || reduceMotionSetting === null) {
    return (
      <View style={s.fill}>
        <ActivityIndicator size="large" color={DEFAULT_ACCENT} />
      </View>
    );
  }

  // Before it opens, and after it opens with nothing logged.
  if (!enabled || !data.hasEnough) {
    const logged = yearCries.length;
    const ready = logged >= MIN_CRIES_FOR_WRAPPED;
    const days = daysUntilWrapped();
    const when = days === 0 ? 'Opens soon' : days === 1 ? 'Opens tomorrow' : `Opens in ${days} days`;
    return (
      <SafeAreaView style={s.fill} edges={['top', 'bottom']}>
        <View style={s.emptyWrap}>
          <Text style={s.emptyEyebrow}>{year} · Teardrop</Text>
          <Text style={s.emptyTitle}>Your Year in Tears</Text>
          {!enabled && <Text style={[s.emptyWhen, { color: accent }]}>{when}</Text>}
          <View style={s.emptyDrops}>
            <TearProgress count={logged} color={accent} size={40} />
          </View>
          <Text style={s.emptyCount}>
            {ready ? `${logged} ${logged === 1 ? 'cry' : 'cries'} logged this year` : 'Nothing logged this year'}
          </Text>
          {/* Never a count towards a goal: a recap that asks for more cries is
              asking someone to cry more. */}
          <Text style={s.emptySub}>
            {!enabled
              ? ready
                ? "You're all set. See you December 1."
                : 'Your recap is built from the cries you log this year.'
              : 'Your recap is built from the cries you log this year. Nothing here yet, and that is fine too.'}
          </Text>
          <TouchableOpacity style={s.emptyBtn} onPress={close} activeOpacity={0.8}>
            <Text style={s.emptyBtnTxt}>Close</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={s.fill}>
      <FlatList
        ref={listRef}
        data={cards}
        keyExtractor={c => c.key}
        horizontal
        pagingEnabled
        initialNumToRender={2}
        windowSize={5}
        showsHorizontalScrollIndicator={false}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        onMomentumScrollEnd={e => {
          if (selfScrolling.current) { selfScrolling.current = false; return; }
          const i = Math.round(e.nativeEvent.contentOffset.x / width);
          if (i !== index) { setIndex(i); selection(); }
        }}
        renderItem={({ item, index: i }) => (
          <View style={{ width }}>
            {item.edgeTaps ? (
              // Buttons inside take their own presses; a long press anywhere
              // else on the card still pauses, as the intro promises.
              <Pressable style={s.fill} onLongPress={() => setPaused(true)} onPressOut={() => setPaused(false)}
                delayLongPress={300} accessible={false}>
                <CardBody render={item.render} accent={item.accent} active={i === index} />
              </Pressable>
            ) : (
              <CardBody render={item.render} accent={item.accent} active={i === index} />
            )}
            {/* Tap left/right to move, hold to pause. Inside the row so a drag
                can still be taken by the horizontal scroll. Cards with buttons
                of their own get narrow strips at the edges; the last card only
                a strip on the left, to go back. */}
            {i === lastIndex ? (
              <Pressable style={s.tapZoneBackLast} onPress={() => goTo(i - 1)}
                accessibilityRole="button" accessibilityLabel="Previous" />
            ) : item.edgeTaps && !(item.key === 'note' && noteRevealed) ? (
              <>
                <Pressable style={s.tapEdgeLeft} onPress={() => goTo(i - 1)}
                  accessibilityRole="button" accessibilityLabel="Previous" />
                <Pressable style={s.tapEdgeRight} onPress={() => goTo(i + 1)}
                  accessibilityRole="button" accessibilityLabel="Next" />
              </>
            ) : (
              <View style={s.tapRow}>
                <Pressable style={s.tapZoneBack} onPress={() => goTo(i - 1)}
                  onLongPress={() => setPaused(true)} onPressOut={() => setPaused(false)} delayLongPress={300}
                  accessibilityRole="button" accessibilityLabel="Previous" />
                <Pressable style={s.tapZoneNext} onPress={() => goTo(i + 1)}
                  onLongPress={() => setPaused(true)} onPressOut={() => setPaused(false)} delayLongPress={300}
                  accessibilityRole="button" accessibilityLabel="Next" />
              </View>
            )}
          </View>
        )}
      />

      {/* Progress segments, each in its own card's colour; dimmed while held */}
      <View style={[s.progressWrap, { paddingTop: insets.top }]} pointerEvents="box-none">
        <View style={[s.progressRow, paused && { opacity: 0.4 }]}>
          {cards.map((c, i) => (
            <View key={c.key} style={s.segment}>
              {/* Past segments are a plain View and the current one an
                  Animated.View on purpose: different element types force a
                  remount, so no stale transform survives the handover. */}
              {i < index ? (
                <View style={[s.segmentFill, { backgroundColor: c.accent }]} />
              ) : i === index ? (
                <Animated.View
                  style={[s.segmentFill, { backgroundColor: c.accent, transformOrigin: 'left', transform: [{ scaleX: progress }] }]}
                />
              ) : null}
            </View>
          ))}
        </View>
        <TouchableOpacity style={s.closeBtn} onPress={close} hitSlop={12}
          accessibilityRole="button" accessibilityLabel="Close your year in tears">
          <UiIcon name="x" size={21} color={MUTED} />
        </TouchableOpacity>
      </View>

      {/* Off-screen share card — laid out (so it can be captured) but never seen */}
      <View style={s.offscreen} pointerEvents="none">
        <View ref={shareRef} collapsable={false} style={{ width, height: Math.round(width * 16 / 9) }}>
          {shareCard}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: BG, alignItems: 'stretch', justifyContent: 'center' },

  introTitle: { color: INK, fontSize: 54, fontWeight: '800', letterSpacing: -1.5, lineHeight: 58, textAlign: 'center' },
  introSub: { color: MUTED, fontSize: 17, marginTop: 10, textAlign: 'center' },

  bigNumber: {
    color: '#ffffff', fontSize: 140, fontWeight: '800', letterSpacing: -6, lineHeight: 146,
    fontVariant: ['tabular-nums'], textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 30,
  },
  hugeNumber: {
    color: '#ffffff', fontSize: 120, fontWeight: '800', letterSpacing: -5, lineHeight: 126,
    fontVariant: ['tabular-nums'], textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 30,
  },
  heroUnit: { color: '#b8c6d0', fontSize: 17, textAlign: 'center' },
  noteQuote: { color: INK, fontSize: 22, lineHeight: 32, fontWeight: '500', fontStyle: 'italic' },
  quoteWrap: { gap: 0 },
  quoteMark: { fontSize: 96, lineHeight: 96, fontWeight: '800', marginBottom: -30, opacity: 0.9 },

  emotionName: { color: '#ffffff', fontSize: 46, fontWeight: '800', letterSpacing: -1 },
  glow: { textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 22 },

  bars: { gap: 14, width: '100%' },
  barBlock: { gap: 6 },
  barHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barLabel: { color: INK, fontSize: 15, fontWeight: '600', flex: 1 },
  barValue: { color: '#b8c6d0', fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  barTrack: { height: 22, borderRadius: 11, backgroundColor: '#ffffff12', overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 11 },

  monthChart: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 18, height: 240 },
  monthCol: { flex: 1, alignItems: 'center', gap: 6 },
  monthBar: { width: '100%', borderRadius: 3 },
  monthLabel: { color: MUTED, fontSize: 11, fontWeight: '600' },

  placeName: { color: '#ffffff', fontSize: 50, fontWeight: '800', letterSpacing: -1.5, textAlign: 'center', lineHeight: 56 },
  countryList: { marginTop: 10, gap: 4, alignItems: 'center' },
  countryItem: { color: '#b8c6d0', fontSize: 15 },
  countryLine: { color: '#b8c6d0', fontSize: 14, marginTop: 8, textAlign: 'center' },


  receivedRow: { flexDirection: 'row', gap: 40, marginTop: 14 },
  receivedItem: { gap: 4, alignItems: 'center' },
  receivedValue: {
    color: '#ffffff', fontSize: 44, fontWeight: '800', letterSpacing: -1, fontVariant: ['tabular-nums'],
    textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 18,
  },
  receivedLabel: { color: '#b8c6d0', fontSize: 13 },
  receivedLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },

  typeName: {
    color: '#ffffff', fontSize: 40, fontWeight: '800', letterSpacing: -1, textAlign: 'center',
    textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 22,
  },

  typeTime: { color: '#b8c6d0', fontSize: 18, fontWeight: '700', letterSpacing: 0.3, textAlign: 'center', marginTop: -4 },

  finaleLine: { color: '#ffffff', fontSize: 20, fontWeight: '700', textAlign: 'center', lineHeight: 27 },
  posterFrame: {
    borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: '#ffffff26',
    shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 20, shadowOffset: { width: 0, height: 10 }, elevation: 12,
  },
  finaleBtns: { gap: 10, alignItems: 'center', marginTop: 4 },

  primaryBtn: {
    borderRadius: 999, paddingVertical: 15, paddingHorizontal: 34,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff', minWidth: 150,
  },
  primaryBtnTxt: { color: '#0d1117', fontSize: 16, fontWeight: '700' },
  ghostBtn: { borderRadius: 999, paddingVertical: 12, paddingHorizontal: 24, borderWidth: 1, borderColor: '#ffffff40' },
  ghostBtnTxt: { color: INK, fontSize: 15, fontWeight: '600' },

  noteAsk: { gap: 22, alignItems: 'center' },
  noteAskTxt: { color: INK, fontSize: 24, lineHeight: 33, fontWeight: '600', textAlign: 'center' },
  noteBtns: { flexDirection: 'row', gap: 12, alignItems: 'center' },

  progressWrap: { position: 'absolute', top: 0, left: 0, right: 0 },
  progressRow: { flexDirection: 'row', gap: 4, paddingHorizontal: 16, paddingTop: 10 },
  segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: '#22303d', overflow: 'hidden' },
  segmentFill: { width: '100%', height: '100%', borderRadius: 2 },

  tapRow: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row' },
  tapZoneBack: { flex: 1 },
  tapZoneNext: { flex: 2 },
  tapZoneBackLast: { position: 'absolute', top: 0, left: 0, bottom: 0, width: '12%' },
  tapEdgeLeft: { position: 'absolute', top: 0, left: 0, bottom: 0, width: '12%' },
  tapEdgeRight: { position: 'absolute', top: 0, right: 0, bottom: 0, width: '12%' },
  closeBtn: { alignSelf: 'flex-end', padding: 14 },

  emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40, gap: 12 },
  emptyEyebrow: { color: MUTED, fontSize: 13, fontWeight: '600', letterSpacing: 1, textTransform: 'uppercase' },
  emptyTitle: { color: INK, fontSize: 28, fontWeight: '800', textAlign: 'center' },
  emptyWhen: { fontSize: 17, fontWeight: '700' },
  emptyDrops: { marginVertical: 18 },
  emptyCount: { color: INK, fontSize: 15, fontWeight: '600' },
  emptySub: { color: MUTED, fontSize: 15, textAlign: 'center', lineHeight: 22 },
  emptyBtn: { marginTop: 14, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 999, backgroundColor: '#1c2733' },
  emptyBtnTxt: { color: INK, fontSize: 15, fontWeight: '600' },

  // Rendered far off-screen: still laid out (captureRef needs a real view),
  // never visible, never interactive.
  offscreen: { position: 'absolute', left: -10000, top: 0, opacity: 0 },
});
