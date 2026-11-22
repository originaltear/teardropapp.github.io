/**
 * Larger pieces of artwork for "Your Year in Tears": the hour dial, the year
 * in drops, the closing rain, the crowd of drops and the people who saw you.
 * Each one plays when its card becomes active, resets only once the card has
 * left the screen, and holds still when the system asks for less motion.
 */
import { useEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, Animated, Easing, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Path, Defs, LinearGradient, Stop, Rect } from 'react-native-svg';
import { EmotionIcon, ICON_RATIO } from './EmotionIcon';
import { TEAR_SILHOUETTE, ICON_VIEWBOX } from '../lib/emotion-icons';
import { useResetAfterLeave } from '../lib/reduce-motion';

const MUTED = '#8fa3b0';

/** Fast out, long soft landing. Used for every entrance in the recap. */
export const SETTLE = Easing.bezier(0.16, 1, 0.3, 1);

/** 0 → 1 once per arrival; instantly 1 under reduced motion. */
function useArrival(active: boolean, reduceMotion: boolean, duration = 700, delay = 200) {
  const t = useRef(new Animated.Value(0)).current;
  useResetAfterLeave(active, () => t.setValue(0));
  useEffect(() => {
    if (!active) return;
    if (reduceMotion) { t.setValue(1); return; }
    const anim = Animated.timing(t, { toValue: 1, duration, delay, easing: SETTLE, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [active, reduceMotion, t, duration, delay]);
  return t;
}

/** A teardrop drawn with the app's own silhouette. */
export function Drop({ size, color, outline = false, strokeWidth = 40 }: {
  size: number; color: string; outline?: boolean; strokeWidth?: number;
}) {
  return (
    <Svg width={size * ICON_RATIO} height={size} viewBox={ICON_VIEWBOX}>
      <Path
        d={TEAR_SILHOUETTE}
        fill={outline ? 'none' : color}
        stroke={outline ? color : 'none'}
        strokeWidth={outline ? strokeWidth : 0}
      />
    </Svg>
  );
}

// ─── Several feelings at once ────────────────────────────────────────────────

/**
 * Up to five of the year's feelings fanned out around the strongest one, for
 * "The Full Spectrum": a type about range should not be drawn as one drop.
 */
export function EmotionCluster({ emotions, size }: { emotions: string[]; size: number }) {
  const list = emotions.slice(0, 5);
  // Strongest in the middle, the rest alternating outwards and a little lower.
  const order = [0, 1, 2, 3, 4].filter(i => i < list.length);
  const slots = [
    { x: 0, y: 0, s: 1, r: 0 }, { x: -0.62, y: 0.16, s: 0.72, r: -12 }, { x: 0.62, y: 0.16, s: 0.72, r: 12 },
    { x: -1.08, y: 0.34, s: 0.52, r: -20 }, { x: 1.08, y: 0.34, s: 0.52, r: 20 },
  ];
  const w = size * ICON_RATIO;
  return (
    <View style={{ width: w * 2.6, height: size * 1.15, alignItems: 'center' }}>
      {[...order].reverse().map(i => {
        const sl = slots[i];
        const sz = size * sl.s;
        return (
          <View
            key={list[i]}
            style={{
              position: 'absolute', top: sl.y * size, left: w * 1.3 + sl.x * w - (sz * ICON_RATIO) / 2,
              transform: [{ rotate: `${sl.r}deg` }],
            }}
          >
            <EmotionIcon emotion={list[i]} size={sz} />
          </View>
        );
      })}
    </View>
  );
}

// ─── Hour dial ────────────────────────────────────────────────────────────────

/**
 * Twenty-four spokes, one per hour, long where the crying happened, midnight
 * at the top like a clock face. A single hand sweeps from midnight to the
 * hour that mattered most, then that spoke lights up. The whole dial used to
 * spin in, which moved every hour away from the fixed marks and meant nothing.
 */
export function HourDial({ hourly, peakHour, color, active, reduceMotion, size = 250 }: {
  hourly: number[]; peakHour: number | null; color: string;
  active: boolean; reduceMotion: boolean; size?: number;
}) {
  const appear = useArrival(active, reduceMotion, 600, 100);
  const hand = useArrival(active, reduceMotion, 1400, 500);
  const max = Math.max(...hourly, 1);
  const c = size / 2;
  const r0 = size * 0.18;
  const rMax = size * 0.42;
  const peak = peakHour ?? 0;

  const spokes = hourly.map((v, h) => {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
    const len = v > 0 ? 0.2 + 0.8 * (v / max) : 0.05;
    const r1 = r0 + (rMax - r0) * len;
    return { h, x0: c + Math.cos(a) * r0, y0: c + Math.sin(a) * r0, x1: c + Math.cos(a) * r1, y1: c + Math.sin(a) * r1, has: v > 0 };
  });
  const peakSpoke = spokes[peak];

  const scale = appear.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] });
  // Midnight is a full turn, not no turn: the hand should still travel.
  const sweep = peak === 0 ? 360 : (peak / 24) * 360;
  const rotate = hand.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${sweep}deg`] });
  // The peak spoke brightens only once the hand has reached it.
  const peakGlow = hand.interpolate({ inputRange: [0, 0.85, 1], outputRange: [0, 0, 1] });
  const handLen = rMax - 6;

  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={{ position: 'absolute', opacity: appear, transform: [{ scale }] }}>
        <Svg width={size} height={size}>
          <Circle cx={c} cy={c} r={rMax + 8} stroke="#ffffff26" strokeWidth={1} fill="none" />
          {spokes.map(sp => (
            <Line
              key={sp.h} x1={sp.x0} y1={sp.y0} x2={sp.x1} y2={sp.y1}
              stroke={sp.has ? color : '#ffffff22'} strokeWidth={5} strokeLinecap="round"
            />
          ))}
        </Svg>
      </Animated.View>
      {peakHour !== null && (
        <Animated.View style={{ position: 'absolute', opacity: peakGlow }} pointerEvents="none">
          <Svg width={size} height={size}>
            <Line
              x1={peakSpoke.x0} y1={peakSpoke.y0} x2={peakSpoke.x1} y2={peakSpoke.y1}
              stroke="#ffffff" strokeWidth={8} strokeLinecap="round"
            />
          </Svg>
        </Animated.View>
      )}
      {peakHour !== null && !reduceMotion && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute', left: c - 1.5, top: c - handLen, width: 3, height: handLen,
            borderRadius: 2, backgroundColor: '#ffffffcc',
            opacity: appear, transformOrigin: 'bottom', transform: [{ rotate }],
          }}
        />
      )}
      {/* Clock marks sit outside the ring so no spoke runs into them */}
      {([['00', 0.5, -0.04], ['06', 1.03, 0.5], ['12', 0.5, 1.03], ['18', -0.03, 0.5]] as const).map(([label, x, y]) => (
        <Text key={label} style={[styles.dialMark, { left: x * size - 12, top: y * size - 8 }]}>{label}</Text>
      ))}
    </View>
  );
}

// ─── Year in drops ────────────────────────────────────────────────────────────

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** One day with tears, landing in its place with a ripple. */
function GridDrop({ x, y, size, color, delay, active, reduceMotion, emotion }: {
  x: number; y: number; size: number; color: string; delay: number; active: boolean; reduceMotion: boolean;
  /** The day's feeling: drawn as its own icon instead of a plain drop. */
  emotion?: string;
}) {
  const t = useArrival(active, reduceMotion, 520, delay);
  const ring = useArrival(active, reduceMotion, 700, delay + 220);
  const w = size * ICON_RATIO;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: x - size / 2, top: y - size / 2, width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {!reduceMotion && (
        <Animated.View
          style={{
            position: 'absolute', width: size, height: size, borderRadius: size / 2,
            borderWidth: 1.5, borderColor: color,
            opacity: ring.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.55, 0] }),
            transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1.7] }) }],
          }}
        />
      )}
      <Animated.View
        style={{
          width: w, height: size, opacity: t,
          transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : -22, 0] }) }],
        }}
      >
        {emotion ? <EmotionIcon emotion={emotion} size={size} /> : <Drop size={size} color={color} />}
      </Animated.View>
    </View>
  );
}

/** A day's drop drawn at once: for full years, Reduce Motion, and the share card. */
function StaticDrop({ x, y, size, emotion }: { x: number; y: number; size: number; emotion: string }) {
  const w = size * ICON_RATIO;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: x - w / 2, top: y - size / 2, width: w, height: size }}>
      <EmotionIcon emotion={emotion} size={size} />
    </View>
  );
}

/**
 * How many cries a day held, in a small round badge by the drop's narrow tip,
 * so the feeling's own icon stays visible. Drops on days in a row overlap a
 * little, so the badges are drawn in a layer above every drop (a later day's
 * drop would otherwise cover the badge), and by the tip, where the next day's
 * drop is narrow too. Centred by its box, so the digit sits in the middle.
 *
 * `x`/`y` is the drop's centre; it fades in with its drop.
 */
function CountBadge({ x, y, label, size, delay, active, reduceMotion }: {
  x: number; y: number; label: string; size: number; delay: number; active: boolean; reduceMotion: boolean;
}) {
  const t = useArrival(active, reduceMotion, 520, delay + 200);
  const d = Math.round(size * 0.58);
  const w = size * ICON_RATIO;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute', left: x + w * 0.36 - d / 2, top: y - size * 0.22 - d / 2, opacity: t,
        width: d, height: d, borderRadius: d / 2, backgroundColor: '#ffffff',
        borderWidth: 1.5, borderColor: '#0f1a22', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <Text
        allowFontScaling={false}
        style={{
          fontSize: d * (label.length > 1 ? 0.46 : 0.6), fontWeight: '800', color: '#0b1620',
          includeFontPadding: false, textAlignVertical: 'center', textAlign: 'center',
        }}
      >{label}</Text>
    </Animated.View>
  );
}

/** "2" to "9", then "9+": anything longer does not fit in the badge. */
function countLabel(n: number | undefined) {
  if (!n || n < 2) return undefined;
  return n > 9 ? '9+' : String(n);
}

/**
 * The whole year as a grid, one row per month and one cell per day. Empty
 * days are faint dots, drawn at once; days with tears land one by one in the
 * order they happened, each in the colour of what was felt.
 *
 * Shows when, never where, so it is also used on the share card (compact).
 */
export function YearGrid({ year, days, counts, emotions, active, reduceMotion, width, compact = false, showMonths = true }: {
  year: number;
  /** YYYY-MM-DD → colour of that day's feeling. */
  days: Map<string, string>;
  /** YYYY-MM-DD → cries that day. Days with two or more show the number in their drop (not when compact: too small). */
  counts?: Map<string, number>;
  /** YYYY-MM-DD → that day's feeling, drawn as its icon (not when compact: too small to read). */
  emotions?: Map<string, string>;
  active: boolean; reduceMotion: boolean; width: number;
  /** Shorter rows and no animation, for the share card. */
  compact?: boolean;
  showMonths?: boolean;
}) {
  const labelW = showMonths ? 26 : 0;
  const cell = (width - labelW) / 31;
  const rowH = cell * (compact ? 1.45 : 2.0);
  const gap = cell * (compact ? 0.15 : 0.3);
  const dot = Math.max(1.6, cell * 0.17);
  const drop = cell * (compact ? 1.35 : 1.9);
  const height = 12 * rowH + 11 * gap;

  const tears = useMemo(() => {
    const out: { key: string; x: number; y: number; color: string; count?: string; emotion?: string }[] = [];
    for (let mi = 0; mi < 12; mi++) {
      const inMonth = new Date(year, mi + 1, 0).getDate();
      for (let di = 0; di < inMonth; di++) {
        const key = `${year}-${String(mi + 1).padStart(2, '0')}-${String(di + 1).padStart(2, '0')}`;
        const color = days.get(key);
        if (color) out.push({
          key, x: labelW + di * cell + cell / 2, y: mi * (rowH + gap) + rowH / 2, color,
          count: compact ? undefined : countLabel(counts?.get(key)),
          emotion: compact ? undefined : emotions?.get(key),
        });
      }
    }
    return out; // already in date order
  }, [year, days, counts, emotions, compact, labelW, cell, rowH, gap]);

  // Spread the landings over about 1.6 s however many days there are.
  const step = Math.min(160, 1600 / Math.max(tears.length, 1));
  // Each landing drop is its own view with two animations. Fine for a few
  // dozen days; for the share card (never animated) and for very full years
  // the drops are drawn straight into the one Svg instead.
  const animate = !compact && !reduceMotion && tears.length <= 90;
  const sc = drop / 1198.9;
  const dw = drop * ICON_RATIO;

  return (
    <View style={{ width, height }}>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        {Array.from({ length: 12 }, (_, mi) => {
          const inMonth = new Date(year, mi + 1, 0).getDate();
          const cy = mi * (rowH + gap) + rowH / 2;
          return Array.from({ length: inMonth }, (_, di) => {
            const key = `${year}-${String(mi + 1).padStart(2, '0')}-${String(di + 1).padStart(2, '0')}`;
            if (days.has(key)) return null;
            return <Circle key={key} cx={labelW + di * cell + cell / 2} cy={cy} r={dot} fill="#ffffff26" />;
          });
        })}
        {!animate && tears.map(d => !d.emotion && (
          <Path
            key={d.key} d={TEAR_SILHOUETTE} fill={d.color}
            transform={`translate(${d.x - dw / 2 - 92.7 * sc}, ${d.y - drop / 2 - 100.9 * sc}) scale(${sc})`}
          />
        ))}
      </Svg>
      {showMonths && MONTH_SHORT.map((m, mi) => (
        <Text key={mi} style={[styles.gridMonth, { position: 'absolute', left: 0, top: mi * (rowH + gap) + rowH / 2 - 7 }]}>{m}</Text>
      ))}
      {!animate && tears.map(d => d.emotion && (
        <StaticDrop key={`s${d.key}`} x={d.x} y={d.y} size={drop} emotion={d.emotion} />
      ))}
      {animate && tears.map((d, i) => (
        <GridDrop
          key={d.key} x={d.x} y={d.y} size={drop} color={d.color} emotion={d.emotion}
          delay={250 + i * step} active={active} reduceMotion={reduceMotion}
        />
      ))}
      {/* Last, so no drop (a later day's especially) can cover a count. */}
      {tears.map((d, i) => d.count && (
        <CountBadge key={`n${d.key}`} x={d.x} y={d.y} label={d.count} size={drop}
          delay={animate ? 250 + i * step : 0} active={active} reduceMotion={reduceMotion || !animate} />
      ))}
    </View>
  );
}

/** How long the year grid takes to fill, so the caption can wait for it. */
export function yearGridDuration(dayCount: number) {
  if (dayCount > 90) return 400;
  return 250 + Math.min(160, 1600 / Math.max(dayCount, 1)) * dayCount + 520;
}

// ─── The crowd (rank) ────────────────────────────────────────────────────────

/**
 * A hundred drops, `filled` of them in colour: a percentile drawn as a crowd
 * you are part of, rather than a trophy.
 */
export function Flock({ filled, color, active, reduceMotion, size = 230 }: {
  filled: number; color: string; active: boolean; reduceMotion: boolean; size?: number;
}) {
  const t = useArrival(active, reduceMotion, 800, 300);
  const cell = size / 10;
  const d = cell * 0.78;
  return (
    <Animated.View style={{ width: size, height: size, opacity: t, transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }] }}>
      {Array.from({ length: 100 }, (_, i) => (
        <View key={i} style={{ position: 'absolute', left: (i % 10) * cell + (cell - d * ICON_RATIO) / 2, top: Math.floor(i / 10) * cell + (cell - d) / 2 }}>
          <Drop size={d} color={i < filled ? color : '#ffffff1f'} />
        </View>
      ))}
    </Animated.View>
  );
}

// ─── People who saw you ──────────────────────────────────────────────────────

/** One outline drop per person who saw a cry (up to 12), appearing one by one. */
export function ViewerDrops({ count, color, active, reduceMotion }: {
  count: number; color: string; active: boolean; reduceMotion: boolean;
}) {
  const shown = Math.min(count, 12);
  return (
    <View style={styles.viewers}>
      {Array.from({ length: shown }, (_, i) => (
        <ViewerDrop key={i} delay={300 + i * 120} color={color} active={active} reduceMotion={reduceMotion} />
      ))}
    </View>
  );
}

function ViewerDrop({ delay, color, active, reduceMotion }: { delay: number; color: string; active: boolean; reduceMotion: boolean }) {
  const t = useArrival(active, reduceMotion, 500, delay);
  return (
    <Animated.View style={{ opacity: t, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : 10, 0] }) }] }}>
      <Drop size={30} color={color} outline strokeWidth={60} />
    </Animated.View>
  );
}

// ─── Closing rain ─────────────────────────────────────────────────────────────

interface DropSpec {
  key: string; emotion: string; size: number; x: number; sway: number; tilt: number;
  delay: number; duration: number; opacity: number; passes: number;
}

function RainDrop({ spec, height, run }: { spec: DropSpec; height: number; run: boolean }) {
  const t = useRef(new Animated.Value(0)).current;
  useResetAfterLeave(run, () => { t.stopAnimation(); t.setValue(0); });
  useEffect(() => {
    if (!run) return;
    t.setValue(0);
    const fall = Animated.sequence([
      Animated.timing(t, { toValue: 1, duration: spec.duration, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.timing(t, { toValue: 0, duration: 0, useNativeDriver: true }),
    ]);
    const anim = Animated.sequence([
      Animated.delay(spec.delay),
      Animated.loop(fall, { iterations: spec.passes }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [run, t, spec.delay, spec.duration, spec.passes]);

  const translateY = t.interpolate({ inputRange: [0, 1], outputRange: [-spec.size * 1.6, height + spec.size] });
  const translateX = t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, spec.sway, 0] });
  const opacity = t.interpolate({ inputRange: [0, 0.06, 0.85, 1], outputRange: [0, spec.opacity, spec.opacity, 0] });

  return (
    <Animated.View
      style={{ position: 'absolute', top: 0, left: spec.x, opacity, transform: [{ translateY }, { translateX }, { rotate: `${spec.tilt}deg` }] }}
    >
      <EmotionIcon emotion={spec.emotion} size={spec.size} />
    </Animated.View>
  );
}

/**
 * The person's own feelings falling over the last card, in three depths
 * (small, slow and faint at the back; large, quicker and bright in front),
 * tip up the way they are drawn everywhere else. It falls for a few passes and
 * then stops, with a soft pool of their colour gathered at the bottom: an end,
 * rather than a loop that never lets the screen rest.
 */
export function FinaleRain({ emotions, color, run, reduceMotion }: {
  emotions: string[]; color: string; run: boolean; reduceMotion: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const specs = useMemo<DropSpec[]>(() => {
    const pool = emotions.length > 0 ? emotions : ['mixed'];
    const layers = [
      { size: 16, opacity: 0.35, speed: 1.4 },
      { size: 26, opacity: 0.6, speed: 1.15 },
      { size: 42, opacity: 0.9, speed: 1 },
    ];
    // Seeded by index, not Math.random, so a re-render never reshuffles the rain.
    return Array.from({ length: 36 }, (_, i) => {
      const r = (n: number) => ((Math.sin((i + 1) * 12.9898 * n) * 43758.5453) % 1 + 1) % 1;
      const layer = layers[i % 3];
      return {
        key: `d${i}`,
        emotion: pool[i % pool.length],
        size: layer.size * (0.85 + r(1) * 0.3),
        x: r(2) * (width - 30),
        sway: (r(3) - 0.5) * 40,
        tilt: (r(4) - 0.5) * 14,
        delay: r(5) * 1800,
        duration: (2600 + r(6) * 1200) * layer.speed,
        opacity: layer.opacity,
        passes: 2,
      };
    });
  }, [emotions.join('|'), width]);

  const poolT = useArrival(run, reduceMotion, 6000, 600);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {!reduceMotion && specs.map(sp => <RainDrop key={sp.key} spec={sp} height={height} run={run} />)}
      <Animated.View
        style={{
          position: 'absolute', left: 0, right: 0, bottom: 0, height: height * 0.22,
          opacity: poolT,
          transform: [{ translateY: poolT.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : 40, 0] }) }],
        }}
      >
        <Svg width={width} height={height * 0.22}>
          <Defs>
            <LinearGradient id="pool" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity="0" />
              <Stop offset="1" stopColor={color} stopOpacity="0.35" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width={width} height={height * 0.22} fill="url(#pool)" />
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  dialMark: { position: 'absolute', width: 24, textAlign: 'center', color: MUTED, fontSize: 11, fontWeight: '600' },
  gridMonth: { color: MUTED, fontSize: 10, fontFamily: 'monospace', width: 24 },
  viewers: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, maxWidth: 300 },
});
