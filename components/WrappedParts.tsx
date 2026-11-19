/**
 * Larger pieces of artwork for "Your Year in Tears": the hour dial, the year
 * in drops and the closing rain. Each one restarts when its card becomes
 * active and holds still when the system asks for less motion.
 */
import { useEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, Animated, Easing, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Path, G } from 'react-native-svg';
import { EmotionIcon, ICON_RATIO } from './EmotionIcon';
import { TEAR_SILHOUETTE } from '../lib/emotion-icons';
import { useResetAfterLeave } from '../lib/reduce-motion';

const MUTED = '#8fa3b0';

/** 0 → 1 once per arrival; instantly 1 under reduced motion. */
function useArrival(active: boolean, reduceMotion: boolean, duration = 900, delay = 300) {
  const t = useRef(new Animated.Value(0)).current;
  useResetAfterLeave(active, () => t.setValue(0));
  useEffect(() => {
    if (!active) return;
    if (reduceMotion) { t.setValue(1); return; }
    const anim = Animated.timing(t, {
      toValue: 1, duration, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [active, reduceMotion, t, duration, delay]);
  return t;
}

// ─── Hour dial ────────────────────────────────────────────────────────────────

/**
 * Twenty-four spokes, one per hour, long where the crying happened. Midnight
 * at the top like a clock face. Replaces a plain drop that stood in for the
 * time of day because the emotion artwork has nothing for "late night".
 */
export function HourDial({ hourly, peakHour, color, active, reduceMotion, size = 250 }: {
  hourly: number[]; peakHour: number | null; color: string;
  active: boolean; reduceMotion: boolean; size?: number;
}) {
  const t = useArrival(active, reduceMotion, 1000);
  const max = Math.max(...hourly, 1);
  const c = size / 2;
  const r0 = size * 0.2;
  const rMax = size * 0.46;

  const spokes = hourly.map((v, h) => {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
    const len = v > 0 ? 0.18 + 0.82 * (v / max) : 0.06;
    const r1 = r0 + (rMax - r0) * len;
    return {
      h, x0: c + Math.cos(a) * r0, y0: c + Math.sin(a) * r0,
      x1: c + Math.cos(a) * r1, y1: c + Math.sin(a) * r1, has: v > 0,
    };
  });

  const scale = t.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });
  const rotate = t.interpolate({ inputRange: [0, 1], outputRange: ['-90deg', '0deg'] });

  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={{ opacity: t, transform: [{ scale }, { rotate }] }}>
        <Svg width={size} height={size}>
          <Circle cx={c} cy={c} r={rMax + 6} stroke="#ffffff14" strokeWidth={1} fill="none" />
          <Circle cx={c} cy={c} r={r0 - 6} stroke="#ffffff14" strokeWidth={1} fill="none" />
          {spokes.map(sp => (
            <Line
              key={sp.h}
              x1={sp.x0} y1={sp.y0} x2={sp.x1} y2={sp.y1}
              stroke={sp.h === peakHour ? '#ffffff' : sp.has ? color : '#ffffff22'}
              strokeWidth={sp.h === peakHour ? 7 : 5}
              strokeLinecap="round"
            />
          ))}
        </Svg>
      </Animated.View>
      {/* Clock marks stay put while the dial turns in, so the reading is stable */}
      {[['00', 0.5, 0.005], ['06', 0.965, 0.5], ['12', 0.5, 0.955], ['18', 0.035, 0.5]].map(([label, x, y]) => (
        <Text
          key={label as string}
          style={[styles.dialMark, { left: (x as number) * size - 12, top: (y as number) * size - 8 }]}
        >
          {label as string}
        </Text>
      ))}
    </View>
  );
}

// ─── Year in drops ────────────────────────────────────────────────────────────

const MONTH_INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

/**
 * The whole year as a grid, one row per month and one cell per day. A day
 * with tears shows a drop in the colour of what was felt; the rest are faint
 * dots. Months fill in one after another.
 *
 * Shows when, never where, so it is safe to put on the share card too.
 */
export function YearGrid({ year, days, active, reduceMotion, width, compact = false }: {
  year: number;
  /** YYYY-MM-DD → colour of that day's feeling. */
  days: Map<string, string>;
  active: boolean; reduceMotion: boolean; width: number;
  /** Shorter rows for the share card, which has a fixed height to fit in. */
  compact?: boolean;
}) {
  const labelW = 16;
  const cell = Math.floor((width - labelW) / 31);
  const dot = Math.max(1.6, cell * 0.17);
  // A day with tears is drawn larger than its cell and allowed to spill over
  // the rows around it; at cell size it was hard to tell from the empty dots.
  const drop = cell * (compact ? 1.3 : 1.9);

  const rows = useRef(MONTH_INITIALS.map(() => new Animated.Value(0))).current;
  useResetAfterLeave(active, () => rows.forEach(r => r.setValue(0)));
  useEffect(() => {
    if (!active) return;
    if (reduceMotion) { rows.forEach(r => r.setValue(1)); return; }
    const anim = Animated.stagger(
      90,
      rows.map(r => Animated.timing(r, { toValue: 1, duration: 320, useNativeDriver: true })),
    );
    const timer = setTimeout(() => anim.start(), 350);
    return () => { clearTimeout(timer); anim.stop(); };
  }, [active, reduceMotion, rows]);

  return (
    <View style={{ width, gap: Math.max(2, cell * (compact ? 0.2 : 0.35)) }}>
      {MONTH_INITIALS.map((m, mi) => {
        const inMonth = new Date(year, mi + 1, 0).getDate();
        return (
          <Animated.View
            key={mi}
            style={{
              flexDirection: 'row', alignItems: 'center', opacity: rows[mi],
              transform: [{ translateX: rows[mi].interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : -8, 0] }) }],
            }}
          >
            <Text style={[styles.gridMonth, { width: labelW }]}>{m}</Text>
            <Svg width={cell * 31} height={drop}>
              {Array.from({ length: inMonth }, (_, di) => {
                const key = `${year}-${String(mi + 1).padStart(2, '0')}-${String(di + 1).padStart(2, '0')}`;
                const col = days.get(key);
                const cx = di * cell + cell / 2;
                if (!col) return <Circle key={di} cx={cx} cy={drop / 2} r={dot} fill="#ffffff26" />;
                const w = drop * ICON_RATIO;
                const sc = drop / 1198.9;
                return (
                  <G key={di} transform={`translate(${cx - w / 2 - 92.7 * sc}, ${-100.9 * sc}) scale(${sc})`}>
                    <Path d={TEAR_SILHOUETTE} fill={col} />
                  </G>
                );
              })}
            </Svg>
          </Animated.View>
        );
      })}
    </View>
  );
}

// ─── Closing rain ─────────────────────────────────────────────────────────────

interface DropSpec { key: string; emotion: string; size: number; x: number; sway: number; tilt: number; delay: number; duration: number }

function RainDrop({ spec, height, run }: { spec: DropSpec; height: number; run: boolean }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!run) { t.stopAnimation(); t.setValue(0); return; }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(spec.delay),
        Animated.timing(t, { toValue: 1, duration: spec.duration, easing: Easing.in(Easing.quad), useNativeDriver: true }),
        Animated.timing(t, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [run, t, spec.delay, spec.duration]);

  const translateY = t.interpolate({ inputRange: [0, 1], outputRange: [-spec.size * 1.6, height + spec.size] });
  const translateX = t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, spec.sway, 0] });
  const opacity = t.interpolate({ inputRange: [0, 0.06, 0.85, 1], outputRange: [0, 0.9, 0.9, 0] });

  return (
    <Animated.View
      style={{
        position: 'absolute', top: 0, left: spec.x, opacity,
        transform: [{ translateY }, { translateX }, { rotate: `${spec.tilt}deg` }],
      }}
    >
      <EmotionIcon emotion={spec.emotion} size={spec.size} />
    </Animated.View>
  );
}

/**
 * The user's own feelings falling over the last card: their drops, tip up the
 * way they are drawn everywhere else in the app, from the very top of the
 * screen. Replaces confetti that started in the middle of the screen (it lived
 * inside the centred block) and was too small to read as tears.
 */
export function FinaleRain({ emotions, run, reduceMotion }: {
  emotions: string[]; run: boolean; reduceMotion: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const specs = useMemo<DropSpec[]>(() => {
    const pool = emotions.length > 0 ? emotions : ['mixed'];
    // Seeded by index, not Math.random, so a re-render never reshuffles the rain.
    return Array.from({ length: 18 }, (_, i) => {
      const r = (n: number) => ((Math.sin((i + 1) * 12.9898 * n) * 43758.5453) % 1 + 1) % 1;
      return {
        key: `d${i}`,
        emotion: pool[i % pool.length],
        size: 26 + r(1) * 26,
        x: r(2) * (width - 40),
        sway: (r(3) - 0.5) * 50,
        tilt: (r(4) - 0.5) * 16,
        delay: r(5) * 4200,
        duration: 3600 + r(6) * 2400,
      };
    });
  }, [emotions.join('|'), width]);

  if (reduceMotion) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {specs.map(sp => <RainDrop key={sp.key} spec={sp} height={height} run={run} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  dialMark: { position: 'absolute', width: 24, textAlign: 'center', color: MUTED, fontSize: 11, fontFamily: 'monospace' },
  gridMonth: { color: MUTED, fontSize: 10, fontFamily: 'monospace' },
});
