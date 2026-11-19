/**
 * "Your Year in Tears" — /wrapped
 *
 * A swipeable, Spotify-Wrapped-style recap of the user's year. Free for
 * everyone: the shareable card at the end is a growth channel, not a perk.
 *
 * Ships dark: until `app_config.wrapped_enabled` is turned on (see
 * lib/wrapped.ts) the screen is a countdown, so the December launch needs no
 * new build. The App Store event deep-links here weeks before it opens.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator,
  useWindowDimensions, Alert, Animated, Pressable, Easing,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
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
import {
  totalComment, emotionComment, timeComment,
  geoComment, closingComment,
} from '../lib/wrapped-comments';
import { WrappedCard } from '../components/WrappedCard';
import { WrappedShareCard } from '../components/WrappedShareCard';
import { HourDial, YearGrid, FinaleRain } from '../components/WrappedParts';
import { emotionById } from '../lib/emotions';
import { countryName } from '../lib/countries';
import { useReduceMotion, useResetAfterLeave } from '../lib/reduce-motion';
import { success, selection } from '../lib/haptics';
import { EmotionIcon } from '../components/EmotionIcon';
import { UiIcon } from '../components/UiIcon';
import { TearProgress } from '../components/TearProgress';

const BG = '#070a14';
const INK = '#e8eef7';
const MUTED = '#8fa3b0';
const DEFAULT_ACCENT = '#6fe0e6';

/**
 * How long each card holds before advancing itself.
 *
 * The asymmetry favours going slower: skipping ahead costs one tap, but being
 * hurried past your own year cannot be undone as easily. Seven and a half
 * leaves about six seconds to read once the count-up has settled, which covers
 * a headline and a two-line caption without turning eleven cards into two
 * minutes of sitting still.
 */
const CARD_DURATION_MS = 7500;

/**
 * Below this the writing card is skipped. Set against real numbers rather than
 * taste: this year the most active person wrote 643 words and most wrote under
 * fifty, so a low bar would show almost everyone a total they would rather not
 * have been handed.
 */
const WORDS_CARD_MIN = 100;

/**
 * A note has to be long enough to be worth reading back. Below this it is a
 * fragment — "sad", "idk" — and quoting it in a full-screen card gives it a
 * weight it was never meant to carry.
 */
const NOTE_CARD_MIN_CHARS = 60;

// ─── Small building blocks ────────────────────────────────────────────────────

/**
 * Counts from 0 up to `target` once the card becomes active. Driven by rAF and
 * plain state because the value is *text* — the native driver can't animate
 * glyphs, only transforms/opacity. Cheap: one card is active at a time.
 */
function useCountUp(target: number, active: boolean, delay = 380, duration = 1100, reduceMotion = false) {
  const [value, setValue] = useState(0);
  const shownRef = useRef(0);
  shownRef.current = value;

  // Back to 0 only once the card is off screen, so it never drops mid-slide.
  useResetAfterLeave(active, () => setValue(0));

  useEffect(() => {
    if (!active) return;
    if (reduceMotion) { setValue(target); return; }
    // Came straight back before the reset: the number is already there.
    if (shownRef.current === target) return;
    let raf = 0;
    let start = 0;
    const step = (now: number) => {
      if (!start) start = now;
      const t = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3);   // easeOutCubic — fast, then settles
      setValue(Math.round(target * eased));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    const timer = setTimeout(() => { raf = requestAnimationFrame(step); }, delay);
    return () => { clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [target, active, delay, duration, reduceMotion]);

  return value;
}

/**
 * The deck's big figure: white, with a soft glow in the card's colour. It used
 * to be drawn in the accent itself, which for the greyer feelings (Idk,
 * Exhausted) left the most important thing on the card the dullest.
 */
function BigNumber({ value, color, active, reduceMotion }: {
  value: number; color?: string; active: boolean; reduceMotion?: boolean;
}) {
  const shown = useCountUp(value, active, 380, 1100, reduceMotion);
  return (
    <Text style={[s.bigNumber, color ? { textShadowColor: color + 'aa' } : null]}>{shown}</Text>
  );
}

/** Springs in from nothing — used for the one big emoji on emotion/time cards. */
function PopIn({ children, active, delay = 300, reduceMotion = false }: {
  children: React.ReactNode; active: boolean; delay?: number; reduceMotion?: boolean;
}) {
  const scale = useRef(new Animated.Value(0)).current;

  useResetAfterLeave(active, () => scale.setValue(0));

  useEffect(() => {
    if (!active) return;
    if (reduceMotion) { scale.setValue(1); return; }
    const t = setTimeout(() => {
      Animated.spring(scale, {
        toValue: 1, friction: 5, tension: 90, useNativeDriver: true,
      }).start();
    }, delay);
    return () => clearTimeout(t);
  }, [active, delay, scale, reduceMotion]);

  return <Animated.View style={{ transform: [{ scale }] }}>{children}</Animated.View>;
}

/** Horizontal bar that grows out from its left edge. */
function Bar({ pct, color, label, value, active, index = 0, emotion, reduceMotion = false }: {
  pct: number; color: string; label: string; value: string; active: boolean; index?: number;
  /** Draws the emotion's own teardrop in front of the label. */
  emotion?: string;
  reduceMotion?: boolean;
}) {
  const grow = useRef(new Animated.Value(0)).current;

  useResetAfterLeave(active, () => grow.setValue(0));

  useEffect(() => {
    if (!active) return;
    if (reduceMotion) { grow.setValue(1); return; }
    Animated.timing(grow, {
      toValue: 1,
      duration: 620,
      delay: 380 + index * 90,   // cascade down the list
      useNativeDriver: true,
    }).start();
  }, [active, grow, index, reduceMotion]);

  return (
    <View style={s.barRow}>
      <View style={s.barLabelCell}>
        {emotion ? <EmotionIcon emotion={emotion} size={15} /> : null}
        <Text style={s.barLabel} numberOfLines={1}>{label}</Text>
      </View>
      <View style={s.barTrack}>
        <Animated.View
          style={[
            s.barFill,
            {
              width: `${Math.max(pct, 2)}%`,
              backgroundColor: color,
              transform: [{ scaleX: grow }],
              transformOrigin: 'left',
            },
          ]}
        />
      </View>
      <Text style={s.barValue}>{value}</Text>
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
    Animated.timing(grow, {
      toValue: 1,
      duration: 520,
      delay: 360 + index * 45,
      useNativeDriver: true,
    }).start();
  }, [active, grow, index, reduceMotion]);

  return (
    <Animated.View
      style={[
        s.monthBar,
        {
          height,
          backgroundColor: color,
          transform: [{ scaleY: grow }],
          transformOrigin: 'bottom',
        },
      ]}
    />
  );
}

/** One counting stat in the "you were not alone" row. */
function ReceivedStat({ value, label, color, active, delay, icon, reduceMotion = false }: {
  value: number; label: string; color: string; active: boolean; delay: number;
  /** Glyph from lib/ui-icons, drawn in front of the label. */
  icon?: string;
  reduceMotion?: boolean;
}) {
  const shown = useCountUp(value, active, delay, 900, reduceMotion);
  return (
    <View style={s.receivedItem}>
      <Text style={[s.receivedValue, { textShadowColor: color + 'aa' }]}>{shown}</Text>
      <View style={s.receivedLabelRow}>
        {icon ? <UiIcon name={icon} size={13} color="#64748b" /> : null}
        <Text style={s.receivedLabel}>{label}</Text>
      </View>
    </View>
  );
}

/**
 * One card, re-rendered only when its own `active` changes.
 *
 * The list's row renderer reads the current index, so every change of card
 * re-rendered every card in the deck: with the year grid (hundreds of shapes),
 * the hour dial and the closing rain, a single tap kept the JS thread busy for
 * up to a second and the next taps were swallowed. Going back took two or
 * three presses.
 */
const CardBody = memo(function CardBody({ render, accent, active }: {
  render: (active: boolean, accent: string) => React.ReactNode; accent: string; active: boolean;
}) {
  return <>{render(active, accent)}</>;
});

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function WrappedScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const { width } = useWindowDimensions();

  const [cries, setCries] = useState<Cry[]>([]);
  const [extras, setExtras] = useState<WrappedExtras>({
    hugsReceived: 0, likesReceived: 0, achievementsUnlocked: 0, seenBy: 0,
  });
  const [rank, setRank] = useState<WrappedRank>({
    country: null, globalTopPct: null, countryTopPct: null,
  });
  const [loading, setLoading] = useState(true);
  // Off until the remote flag says otherwise, so a failed lookup shows the
  // countdown rather than the recap.
  const [enabled, setEnabled] = useState(false);
  const [index, setIndex] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [paused, setPaused] = useState(false);
  const [namedPlaces, setNamedPlaces] = useState<Place[] | null>(null);
  const [noteRevealed, setNoteRevealed] = useState(false);
  const reduceMotion = useReduceMotion();
  // The note card's Skip button is built inside the cards memo, before goTo exists.
  const goToRef = useRef<(next: number) => void>(() => {});

  /**
   * True while a scroll we started ourselves is still settling.
   *
   * Two things set the index: a tap through goTo, and onMomentumScrollEnd
   * reading where the list landed. Tapping faster than the scroll settles
   * interrupts the animation, and the momentum handler then fires on an
   * intermediate offset, rounds it to the wrong card and drags the index back
   * there — which also restarts the timer and fires a second haptic. Taps win;
   * the handler only speaks for gestures it did not cause.
   */
  const selfScrolling = useRef(false);

  const shareRef = useRef<View>(null);
  const listRef = useRef<FlatList<any>>(null);
  const year = currentWrappedYear();

  // Fill of the current progress segment. JS-driven (not the native driver) so
  // stopAnimation can hand back the exact value when the user holds to pause.
  const progress = useRef(new Animated.Value(0)).current;
  const pausedAt = useRef(0);

  useFocusEffect(useCallback(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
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
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [year, session?.user.id]));

  const data: WrappedData = useMemo(() => computeWrapped(cries, year), [cries, year]);

  /**
   * This year's cries, and the two things derived from them that must never
   * reach WrappedData.
   *
   * The recap's data type is aggregate-only on purpose — counts, labels and
   * percentages — because the share card is built from it and a shared image
   * must not be able to carry someone's note or their coordinates. Both live
   * here in the screen instead, where they can be shown but never captured.
   */
  const yearCries = useMemo(
    () => cries.filter(c => new Date(c.createdAt).getFullYear() === year),
    [cries, year],
  );

  const rawPlaces = useMemo(() => computePlaces(yearCries), [yearCries]);

  /**
   * The longest note of the year, chosen by length rather than by intensity.
   *
   * Length says someone had a lot to say that day. Intensity would mean the app
   * picks out a person's worst day and hands it back to them without warning,
   * which is not a gift.
   */
  const longestNote = useMemo(() => {
    let best: { text: string; at: string } | null = null;
    for (const c of yearCries) {
      const text = c.note?.trim();
      if (!text) continue;
      if (!best || text.length > best.text.length) best = { text, at: c.createdAt };
    }
    return best;
  }, [yearCries]);

  // Names arrive after the numbers: the clustering is instant, the geocoder is
  // not. Failure is silent — an unnamed place simply means no card.
  useEffect(() => {
    if (rawPlaces.places.length === 0) { setNamedPlaces(null); return; }
    let alive = true;
    namePlaces(rawPlaces.places, 3).then(p => { if (alive) setNamedPlaces(p); }).catch(() => {});
    return () => { alive = false; };
  }, [rawPlaces]);
  // Rebuilt every render before this, which quietly defeated the cards memo
  // below: a fresh object literal is never equal to the previous one, so the
  // whole deck was reconstructed on every state change.
  const seed = useMemo(
    () => ({ userId: session?.user.id ?? 'guest', year }),
    [session?.user.id, year],
  );
  const accent = data.topEmotion?.color ?? DEFAULT_ACCENT;

  // ── Share ──
  async function handleShare() {
    if (sharing) return;
    setSharing(true);
    try {
      const uri = await captureRef(shareRef, { format: 'png', quality: 1 });
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert('Sharing unavailable', 'This device cannot share files.');
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        dialogTitle: `My ${year} in tears`,
        UTI: 'public.png',
      });
      success();
    } catch (e) {
      console.warn('[wrapped] share failed:', e);
      Alert.alert('Could not share', 'Something went wrong creating your card. Please try again.');
    } finally {
      setSharing(false);
    }
  }

  // ── Cards ──

  /**
   * Each card takes its own colour from the feelings of this year, strongest
   * first, with the app's own cyan in the mix. One colour for the whole deck
   * meant a year led by Idk or Exhausted was grey from the first card to the
   * last; across 2026 that was 8 of 37 people.
   */
  const palette = useMemo(() => {
    const cols = data.spectrum.map(e => e.color);
    if (!cols.includes(DEFAULT_ACCENT)) cols.push(DEFAULT_ACCENT);
    return cols;
  }, [data.spectrum]);

  /** Each day of the year that had tears, coloured by what was felt most. */
  const dayColors = useMemo(() => {
    const perDay = new Map<string, Record<string, number>>();
    for (const c of yearCries) {
      const d = new Date(c.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const tally = perDay.get(key) ?? {};
      tally[c.emotion] = (tally[c.emotion] ?? 0) + 1;
      perDay.set(key, tally);
    }
    const out = new Map<string, string>();
    for (const [key, tally] of perDay) {
      const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0];
      out.set(key, emotionById(top)?.color ?? DEFAULT_ACCENT);
    }
    return out;
  }, [yearCries]);

  /** The rank names the country the way the phone's geocoder stored it; show it in English. */
  const rankCountry = useMemo(() => {
    if (!rank.country) return null;
    const match = yearCries.find(c => c.country?.trim() === rank.country && c.countryCode);
    return countryName(match?.countryCode, rank.country);
  }, [rank.country, yearCries]);

  const cards = useMemo(() => {
    if (!data.hasEnough) return [];
    const list: { key: string; accent: string; render: (active: boolean, accent: string) => React.ReactNode }[] = [];
    const add = (key: string, render: (active: boolean, accent: string) => React.ReactNode, fixed?: string) => {
      list.push({ key, accent: fixed ?? palette[list.length % palette.length], render });
    };
    const rm = reduceMotion;

    add('intro', (active, a) => (
      <WrappedCard active={active} accent={a} eyebrow={`${year} · Teardrop`} variant="center" reduceMotion={rm}>
        <PopIn active={active} delay={150} reduceMotion={rm}>
          <EmotionIcon emotion={data.topEmotion?.id ?? 'mixed'} size={120} />
        </PopIn>
        <Text style={s.introTitle}>Your Year{'\n'}in Tears</Text>
        <Text style={s.introSub}>A look back at everything you felt.</Text>
      </WrappedCard>
    ), accent);

    add('total', (active, a) => (
      <WrappedCard
        active={active} accent={a} eyebrow="This year you logged"
        caption={totalComment(data.total, seed)} variant="center" reduceMotion={rm}
      >
        <BigNumber value={data.total} color={a} active={active} reduceMotion={rm} />
        <Text style={s.heroUnit}>{data.total === 1 ? 'cry' : 'cries'}</Text>
      </WrappedCard>
    ));

    if (dayColors.size > 0) {
      add('days', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="Your year in drops"
          caption={`${data.daysLogged} ${data.daysLogged === 1 ? 'day' : 'days'} you let it out.`}
          reduceMotion={rm}
        >
          <YearGrid year={year} days={dayColors} active={active} reduceMotion={rm} width={width - 60} />
        </WrappedCard>
      ));
    }

    if (data.topEmotion) {
      add('emotion', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="Your defining emotion"
          caption={emotionComment(data.topEmotion!.id, seed)} variant="flood" reduceMotion={rm}
        >
          <PopIn active={active} reduceMotion={rm}>
            <EmotionIcon emotion={data.topEmotion!.id} size={200} />
          </PopIn>
          {/* White, glowing in its own colour: in the colour itself it all but
              disappeared into the card, which is washed in that colour too. */}
          <Text style={[s.emotionName, s.glow, { textShadowColor: data.topEmotion!.color }]}>
            {data.topEmotion!.label}
          </Text>
          <Text style={s.heroUnit}>
            {data.topEmotion!.pct}% of your year · {data.topEmotion!.count === 1 ? 'once' : `${data.topEmotion!.count} times`}
          </Text>
        </WrappedCard>
      ), data.topEmotion.color);
    }

    // An hour needs a few cries to be a pattern; with one it is just a time.
    if (data.timeOfDay.dominant && data.total >= 3) {
      const d = data.timeOfDay.dominant;
      add('time', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="Your hour"
          caption={timeComment(d.id, seed)} variant="center" reduceMotion={rm}
        >
          <HourDial
            hourly={data.timeOfDay.hourly} peakHour={data.timeOfDay.peakHour}
            color={a} active={active} reduceMotion={rm}
          />
          <Text style={s.emotionName}>{d.label}</Text>
          <Text style={s.heroUnit}>
            {d.pct}% of your cries
            {data.timeOfDay.peakHour !== null
              ? ` · peak at ${String(data.timeOfDay.peakHour).padStart(2, '0')}:00`
              : ''}
          </Text>
        </WrappedCard>
      ));
    }

    if (data.spectrum.length > 1) {
      const shown = data.spectrum.slice(0, 8);
      add('spectrum', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="Your emotional spectrum"
          caption={
            data.spectrum.length > shown.length
              ? `Your top ${shown.length} of ${data.spectrum.length} feelings this year.`
              : `${data.spectrum.length} different feelings this year.`
          }
          reduceMotion={rm}
        >
          <View style={s.bars}>
            {shown.map((e, i) => (
              <Bar
                key={e.id}
                index={i}
                active={active}
                pct={data.spectrum[0].count > 0 ? (e.count / data.spectrum[0].count) * 100 : 0}
                color={e.color}
                label={e.label}
                emotion={e.id}
                value={String(e.count)}
                reduceMotion={rm}
              />
            ))}
          </View>
        </WrappedCard>
      ));
    }

    if (data.quickLogs > 0) {
      add('quick', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="Dropped in one tap"
          caption="Getting it down is what counts." variant="center" reduceMotion={rm}
        >
          <BigNumber value={data.quickLogs} color={a} active={active} reduceMotion={rm} />
          <Text style={s.heroUnit}>
            of your cries {data.quickLogs === 1 ? 'was a quick log' : 'were quick logs'}
          </Text>
        </WrappedCard>
      ));
    }

    if (data.busiestMonth && data.busiestMonth.count >= 2) {
      const max = Math.max(...data.monthly.map(m => m.value), 1);
      add('month', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="Your heaviest month"
          caption={`${data.busiestMonth!.count} cries in a single month.`}
          reduceMotion={rm}
        >
          <Text style={s.emotionName}>{data.busiestMonth!.label}</Text>
          <View style={s.monthChart}>
            {data.monthly.map((m, i) => (
              <View key={m.label} style={s.monthCol}>
                <MonthBar
                  index={i}
                  active={active}
                  height={Math.max((m.value / max) * 200, 3)}
                  color={m.label === data.busiestMonth!.label ? a : a + '3d'}
                  reduceMotion={rm}
                />
                <Text style={s.monthLabel}>{m.short[0]}</Text>
              </View>
            ))}
          </View>
        </WrappedCard>
      ));
    }

    // One country is not a travel story, it is where you live, and "1 country"
    // is a card that tells the reader nothing they did not already know. The
    // places card below carries this ground far better.
    if (data.countries.length > 1) {
      add('geo', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="Where it happened"
          caption={geoComment(data.countries.length, seed)} variant="center" reduceMotion={rm}
        >
          <BigNumber value={data.countries.length} color={a} active={active} reduceMotion={rm} />
          <Text style={s.heroUnit}>
            {data.countries.length === 1 ? 'country' : 'countries'}
          </Text>
          <View style={s.countryList}>
            {data.countries.slice(0, 4).map(c => (
              <Text key={c.name} style={s.countryItem}>{c.name} · {c.count}</Text>
            ))}
          </View>
        </WrappedCard>
      ));
    }

    /**
     * Where it actually happened.
     *
     * The one thing no other journal can say. A named place is a memory: a
     * street, a park, the flat. Named lazily and cached, so this costs one
     * geocoder call per place, ever.
     */
    // Gated on the clustering, which is synchronous, rather than on the names,
    // which arrive from the geocoder a moment later. Gating on the names meant
    // a card appeared in the middle of the deck after the reader had already
    // started, shifting every card behind it by one. The card's existence is
    // decided up front; only its wording arrives late.
    if (rawPlaces.places.length > 0 && rawPlaces.places[0].count > 1) {
      const top = namedPlaces?.[0] ?? rawPlaces.places[0];
      const rest = (namedPlaces ?? []).slice(1).filter(p => p.name);
      add('places', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="Your places"
          caption={rest.length > 0 ? 'The map remembers where you were.' : 'One place held most of it.'}
          variant="center" reduceMotion={rm}
        >
          <BigNumber value={top.count} color={a} active={active} reduceMotion={rm} />
          <Text style={s.heroUnit}>
            {top.name
              ? `${top.count === 1 ? 'time in' : 'times in'} ${top.name}`
              : 'times in one place'}
          </Text>
          {rest.length > 0 && (
            <View style={s.countryList}>
              {rest.map(p => (
                <Text key={p.name} style={s.countryItem}>{p.name} · {p.count}</Text>
              ))}
            </View>
          )}
        </WrappedCard>
      ));
    }

    // Percentile card — only once enough people share the scope for the number
    // to be meaningful (the RPC returns null below its thresholds), and only
    // when the number says something: "top 100%" is what one cry earns.
    // The figure pops in rather than counting: counting up from 0 opened on an
    // impossible "top 0%" and made the place look worse the longer you watched.
    const primaryPct = rank.countryTopPct ?? rank.globalTopPct;
    if (primaryPct !== null && primaryPct <= 50) {
      const inCountry = rank.countryTopPct !== null;
      add('rank', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="Compared to everyone else"
          variant="center" reduceMotion={rm}
          caption={
            inCountry && rank.globalTopPct !== null
              ? `And top ${rank.globalTopPct}% worldwide.`
              : 'You are not as alone in this as it feels.'
          }
        >
          <Text style={s.rankLead}>You are in the</Text>
          <PopIn active={active} delay={350} reduceMotion={rm}>
            <Text style={[s.rankFigure, { textShadowColor: a + 'aa' }]}>top {primaryPct}%</Text>
          </PopIn>
          <Text style={s.heroUnit}>
            {inCountry ? `of criers in ${rankCountry}` : 'of criers worldwide'}
          </Text>
        </WrappedCard>
      ));
    }

    // Only once there is enough writing for the number to feel like something.
    // Measured against real data: the most active person this year wrote 643
    // words, most wrote under 50. "You wrote 12 words this year" is not a
    // memory, it is an accusation, and it is better left out entirely.
    if (data.wordsWritten >= WORDS_CARD_MIN) {
      add('words', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="You put it into words"
          caption={`Across ${data.notesWritten} ${data.notesWritten === 1 ? 'entry' : 'entries'}, when you could have written nothing at all.`}
          variant="center" reduceMotion={rm}
        >
          <BigNumber value={data.wordsWritten} color={a} active={active} reduceMotion={rm} />
          <Text style={s.heroUnit}>words</Text>
        </WrappedCard>
      ));
    }

    /**
     * And then one of them, read back, but only if they ask for it.
     *
     * Chosen by length, never by intensity, so the app never singles out the
     * worst day on purpose. Length can still land on a hard day, though, and a
     * recap that puts someone's grief on screen without warning is exactly how
     * Facebook's 2014 Year in Review hurt people. So the card asks first, and
     * says nothing more if the answer is no.
     */
    if (longestNote && longestNote.text.length >= NOTE_CARD_MIN_CHARS) {
      const when = new Date(longestNote.at).toLocaleDateString(DATE_LOCALE, {
        day: 'numeric', month: 'long',
      });
      // The longest note in the database this year runs to 499 characters.
      // At a fixed size that gets cut off mid-sentence, and being shown your
      // own words and then trimmed is worse than not being shown them.
      const noteSize = longestNote.text.length > 280 ? 17
        : longestNote.text.length > 120 ? 21
        : 26;
      const noteIndex = list.length;
      add('note', (active, a) => (
        <WrappedCard
          active={active} accent={a} eyebrow="The day you had most to say"
          caption={noteRevealed ? `You wrote this on ${when}.` : undefined}
          variant={noteRevealed ? 'default' : 'center'}
          reduceMotion={rm}
        >
          {noteRevealed ? (
            <Text
              style={[s.noteQuote, { fontSize: noteSize, lineHeight: Math.round(noteSize * 1.45) }]}
              numberOfLines={12}
            >
              {longestNote.text}
            </Text>
          ) : (
            <View style={s.noteAsk}>
              <Text style={s.noteAskTxt}>Want to read back one thing you wrote this year?</Text>
              <View style={s.noteBtns}>
                <TouchableOpacity
                  style={[s.noteBtn, { backgroundColor: a }]}
                  onPress={() => { selection(); setNoteRevealed(true); }}
                  accessibilityRole="button"
                >
                  <Text style={s.noteBtnTxtDark}>Show me</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.noteBtn, s.noteBtnGhost]}
                  onPress={() => goToRef.current(noteIndex + 1)}
                  accessibilityRole="button"
                >
                  <Text style={s.noteBtnTxt}>Skip</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </WrappedCard>
      ));
    }

    if (extras.seenBy + extras.hugsReceived + extras.likesReceived + extras.achievementsUnlocked > 0) {
      // Did another human do anything, as opposed to the app awarding a badge.
      const someoneWasThere = extras.seenBy + extras.hugsReceived + extras.likesReceived > 0;
      add('received', (active, a) => (
        <WrappedCard
          active={active} accent={a}
          // Achievements are not people: the heading follows what the card can show.
          eyebrow={someoneWasThere ? 'You were not alone' : 'What you unlocked'}
          caption={
            extras.seenBy > 0
              // Most people who read something heavy do not press anything
              // afterwards. Saying so is what turns a number into a comfort.
              ? 'Most of them never said anything. They were still there.'
              : someoneWasThere
                ? 'People showed up for you this year.'
                : 'Small things the app noticed along the way.'
          }
          variant="center" reduceMotion={rm}
        >
          {extras.seenBy > 0 && (
            <>
              <BigNumber value={extras.seenBy} color={a} active={active} reduceMotion={rm} />
              <Text style={s.heroUnit}>
                {extras.seenBy === 1 ? 'person saw you' : 'people saw you'}
              </Text>
            </>
          )}
          {/* Zeros are dropped rather than shown: a row reading 0 hugs under
              "you were not alone" argues the opposite of the card. */}
          <View style={s.receivedRow}>
            {[
              { value: extras.hugsReceived, label: 'hugs', icon: 'heartHandshake' },
              { value: extras.likesReceived, label: 'drops', icon: 'droplets' },
              { value: extras.achievementsUnlocked, label: 'unlocked', icon: 'trophy' },
            ]
              .filter(stat => stat.value > 0)
              .map((stat, i) => (
                <ReceivedStat
                  key={stat.label}
                  value={stat.value}
                  label={stat.label}
                  color={a}
                  active={active}
                  delay={380 + i * 120}
                  icon={stat.icon}
                  reduceMotion={rm}
                />
              ))}
          </View>
        </WrappedCard>
      ));
    }

    add('closing', (active, a) => (
      <WrappedCard
        active={active} accent={a} eyebrow="That was your year"
        caption={closingComment(seed)} variant="center" reduceMotion={rm}
        backdrop={
          <FinaleRain
            emotions={data.spectrum.slice(0, 6).map(e => e.id)}
            run={active}
            reduceMotion={rm}
          />
        }
      >
        <Text style={s.finaleYear}>{year}</Text>
        <TouchableOpacity
          style={[s.shareBtn, sharing && { opacity: 0.6 }]}
          onPress={handleShare}
          disabled={sharing}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Share your year"
        >
          {sharing
            ? <ActivityIndicator color="#0d1117" />
            : <Text style={s.shareBtnTxt}>Share your year</Text>}
        </TouchableOpacity>
      </WrappedCard>
    ), accent);

    return list;
  }, [data, extras, rank, accent, sharing, year, seed, namedPlaces, rawPlaces, longestNote,
      palette, dayColors, rankCountry, noteRevealed, reduceMotion, width]);

  // ── Story playback ──
  const lastIndex = cards.length - 1;
  // The timer keys off which card is showing, not the deck itself: the deck is
  // rebuilt when place names arrive or sharing starts, and restarting the timer
  // on every rebuild stretched the card that happened to be on screen.
  const currentKey = cards[index]?.key;

  const goTo = useCallback((next: number) => {
    if (next < 0 || next > lastIndex) return;
    selfScrolling.current = true;
    listRef.current?.scrollToIndex({ index: next, animated: !reduceMotion });
    setIndex(next);
    selection();
  }, [lastIndex, reduceMotion]);
  goToRef.current = goTo;

  // A new card always starts its timer from scratch.
  useEffect(() => {
    progress.setValue(0);
    pausedAt.current = 0;

    // Safety net for the flag above: a programmatic scroll does not always
    // report a momentum end — the list can already be at rest when we ask it to
    // move. Left set, the flag would silently swallow the user's next real
    // swipe, which is a worse bug than the one it exists to prevent.
    const clear = setTimeout(() => { selfScrolling.current = false; }, 600);
    return () => clearTimeout(clear);
  }, [index, progress]);

  // Fill the segment, then advance. Holding pauses and keeps the position, so
  // letting go resumes rather than restarting. The last card never auto-advances
  // — it holds on the share button.
  useEffect(() => {
    if (loading || !enabled || !data.hasEnough) return;

    // The last card holds on the share button rather than advancing, but its
    // segment still has to look finished. Without this it renders at the 0 the
    // reset effect just wrote, so arriving at the end of your year is greeted
    // by an empty final segment.
    if (index >= lastIndex) { progress.setValue(1); return; }

    if (paused) {
      progress.stopAnimation(v => { pausedAt.current = v; });
      return;
    }

    // A note someone chose to read back gets time to be read.
    const onRevealedNote = currentKey === 'note' && noteRevealed;
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: CARD_DURATION_MS * (onRevealedNote ? 2.4 : 1) * (1 - pausedAt.current),
      easing: Easing.linear,
      useNativeDriver: false,
    });
    anim.start(({ finished }) => { if (finished) goTo(index + 1); });
    return () => anim.stop();
  }, [index, paused, loading, enabled, data.hasEnough, lastIndex, goTo, progress, currentKey, noteRevealed]);

  // Leaving the note card puts the question back. A yes covers one reading,
  // not the rest of the visit: coming back to the card asks again. Waits for
  // the card to be off screen so the note does not vanish mid-slide.
  useEffect(() => {
    if (currentKey === 'note' || !noteRevealed) return;
    const t = setTimeout(() => setNoteRevealed(false), 550);
    return () => clearTimeout(t);
  }, [currentKey, noteRevealed]);

  // Revealing the note starts its timer again from the beginning.
  useEffect(() => {
    if (!noteRevealed) return;
    progress.setValue(0);
    pausedAt.current = 0;
  }, [noteRevealed, progress]);

  // ── Render ──

  if (loading) {
    return (
      <View style={s.fill}>
        <ActivityIndicator size="large" color={DEFAULT_ACCENT} />
      </View>
    );
  }

  // Before it opens, and after it opens with nothing logged: the same drop
  // either way, so the countdown and the recap count alike.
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
            {ready
              ? `${logged} ${logged === 1 ? 'cry' : 'cries'} logged this year`
              : 'Nothing logged this year'}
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
          <TouchableOpacity style={s.emptyBtn} onPress={() => router.back()} activeOpacity={0.8}>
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
        showsHorizontalScrollIndicator={false}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        onMomentumScrollEnd={e => {
          if (selfScrolling.current) { selfScrolling.current = false; return; }
          const i = Math.round(e.nativeEvent.contentOffset.x / width);
          if (i !== index) { setIndex(i); selection(); }
        }}
        renderItem={({ item, index: i }) => (
          <View style={{ width }}>
            <CardBody render={item.render} accent={item.accent} active={i === index} />
            {/* Tap left/right to move, hold to pause. Lives inside the row so
                the horizontal scroll can still steal the gesture on a drag —
                an overlay outside the list would kill swiping. Skipped on the
                last card so the share button stays tappable. */}
            {item.key === 'note' && !noteRevealed ? (
              // The question has buttons of its own, and the usual tap zones
              // cover the whole card, so a press on Show me or Skip changed the
              // card instead. Here the zones are narrow strips at the edges.
              <>
                <Pressable
                  style={s.tapEdgeLeft}
                  onPress={() => goTo(i - 1)}
                  accessibilityRole="button"
                  accessibilityLabel="Previous"
                />
                <Pressable
                  style={s.tapEdgeRight}
                  onPress={() => goTo(i + 1)}
                  accessibilityRole="button"
                  accessibilityLabel="Next"
                />
              </>
            ) : i !== lastIndex ? (
              <View style={s.tapRow}>
                <Pressable
                  style={s.tapZoneBack}
                  onPress={() => goTo(i - 1)}
                  onLongPress={() => setPaused(true)}
                  onPressOut={() => setPaused(false)}
                  delayLongPress={300}
                  accessibilityRole="button"
                  accessibilityLabel="Previous"
                />
                <Pressable
                  style={s.tapZoneNext}
                  onPress={() => goTo(i + 1)}
                  onLongPress={() => setPaused(true)}
                  onPressOut={() => setPaused(false)}
                  delayLongPress={300}
                  accessibilityRole="button"
                  accessibilityLabel="Next"
                />
              </View>
            ) : (
              // The last card used to have no tap zones at all, to keep the
              // share button clear. That made a card you were still reading
              // unrecoverable: the only way back was to close the whole recap
              // and watch it again. A narrow strip hard against the left edge
              // gives the way back without going anywhere near the button.
              <Pressable
                style={s.tapZoneBackLast}
                onPress={() => goTo(i - 1)}
                accessibilityRole="button"
                accessibilityLabel="Previous"
              />
            )}
          </View>
        )}
      />

      {/* Progress segments */}
      <SafeAreaView edges={['top']} style={s.progressWrap} pointerEvents="box-none">
        <View style={s.progressRow}>
          {cards.map((c, i) => (
            <View key={c.key} style={s.segment}>
              {/*
                Past segments are a plain View, the current one an Animated.View,
                and they are deliberately different element types.

                Before this they were one Animated.View whose scaleX swapped
                between the shared progress value and a literal 1. Animated does
                not reliably release a value from a view when the prop stops
                being animated, so a segment could keep the last transform it was
                given — which, right after the reset, is 0. The result was a
                filled bar with one dead segment sitting in the middle of it.

                Different element types force React to unmount one and mount the
                other, so nothing stale can survive the handover.
              */}
              {i < index ? (
                <View style={[s.segmentFill, { backgroundColor: c.accent }]} />
              ) : i === index ? (
                <Animated.View
                  style={[
                    s.segmentFill,
                    {
                      backgroundColor: c.accent,
                      transformOrigin: 'left',
                      transform: [{ scaleX: progress }],
                    },
                  ]}
                />
              ) : null}
            </View>
          ))}
        </View>
        <TouchableOpacity
          style={s.closeBtn}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Close your year in tears"
        >
          <UiIcon name="x" size={21} color={MUTED} />
        </TouchableOpacity>
      </SafeAreaView>

      {/* Off-screen share card — laid out (so it can be captured) but never seen */}
      <View style={s.offscreen} pointerEvents="none">
        <WrappedShareCard ref={shareRef} data={data} extras={extras} days={dayColors} width={width} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: BG, alignItems: 'stretch', justifyContent: 'center' },

  introTitle: { color: INK, fontSize: 54, fontWeight: '800', letterSpacing: -1.5, lineHeight: 58, textAlign: 'center' },
  introSub: { color: MUTED, fontSize: 17, marginTop: 10, textAlign: 'center' },

  bigNumber: {
    color: '#ffffff', fontSize: 128, fontWeight: '800', letterSpacing: -5, lineHeight: 134,
    textShadowColor: 'transparent', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 28,
  },
  heroUnit: { color: MUTED, fontSize: 17 },
  noteQuote: { color: INK, fontSize: 22, lineHeight: 32, fontWeight: '500' },

  emotionBig: { fontSize: 62 },
  emotionName: { color: '#ffffff', fontSize: 44, fontWeight: '800', letterSpacing: -1 },
  glow: { textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 22 },

  bars: { gap: 12 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  barLabelCell: { flexDirection: 'row', alignItems: 'center', gap: 5, width: 118 },
  barLabel: { color: INK, fontSize: 13, flexShrink: 1 },
  barTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: '#131c26', overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 5 },
  barValue: { color: MUTED, fontSize: 13, width: 28, textAlign: 'right', fontFamily: 'monospace' },

  monthChart: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 18, height: 230 },
  monthCol: { flex: 1, alignItems: 'center', gap: 6 },
  monthBar: { width: '100%', borderRadius: 3 },
  monthLabel: { color: MUTED, fontSize: 11, fontFamily: 'monospace' },

  countryList: { marginTop: 14, gap: 4 },
  countryItem: { color: MUTED, fontSize: 15 },

  rankLead: { color: MUTED, fontSize: 20, textAlign: 'center' },
  rankRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  rankTop: { fontSize: 34, fontWeight: '800', letterSpacing: -1 },
  rankFigure: {
    color: '#ffffff', fontSize: 84, fontWeight: '800', letterSpacing: -3,
    textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 28,
  },

  finaleYear: {
    color: '#ffffff', fontSize: 96, fontWeight: '800', letterSpacing: -4,
    textShadowColor: '#ffffff55', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 30,
  },

  noteAsk: { gap: 22, alignItems: 'center' },
  noteAskTxt: { color: INK, fontSize: 24, lineHeight: 33, fontWeight: '600', textAlign: 'center' },
  noteBtns: { flexDirection: 'row', gap: 12 },
  noteBtn: { borderRadius: 999, paddingVertical: 13, paddingHorizontal: 26 },
  noteBtnGhost: { borderWidth: 1, borderColor: '#ffffff33' },
  noteBtnTxt: { color: INK, fontSize: 16, fontWeight: '600' },
  noteBtnTxtDark: { color: '#0d1117', fontSize: 16, fontWeight: '700' },

  receivedRow: { flexDirection: 'row', gap: 40, marginTop: 14 },
  receivedItem: { gap: 4, alignItems: 'center' },
  receivedValue: {
    color: '#ffffff', fontSize: 44, fontWeight: '800', letterSpacing: -1,
    textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 18,
  },
  receivedLabel: { color: MUTED, fontSize: 13 },
  receivedLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },

  shareBtn: {
    // Horizontal padding was missing entirely, so the pill ended exactly where
    // the letters did while carrying 16 above and below. On a rounded button
    // the corners eat into the sides, so the horizontal figure has to be the
    // larger of the two to read as evenly spaced.
    marginTop: 26, borderRadius: 999, paddingVertical: 17, paddingHorizontal: 40,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff',
  },
  shareBtnTxt: { color: '#0d1117', fontSize: 17, fontWeight: '700' },

  progressWrap: { position: 'absolute', top: 0, left: 0, right: 0 },
  progressRow: { flexDirection: 'row', gap: 4, paddingHorizontal: 16, paddingTop: 10 },
  segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: '#22303d', overflow: 'hidden' },
  segmentFill: { width: '100%', height: '100%', borderRadius: 2 },

  tapRow: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row' },
  tapZoneBack: { flex: 1 },
  tapZoneNext: { flex: 2 },
  tapZoneBackLast: { position: 'absolute', top: 0, left: 0, bottom: 0, width: '22%' },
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
