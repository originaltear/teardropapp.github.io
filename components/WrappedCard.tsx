/**
 * WrappedCard — the shell every "Your Year in Tears" slide sits in.
 *
 * Three things make this feel like a story rather than a scrollable report:
 *
 *  1. Living background. Two soft colour blobs drift slowly behind the content,
 *     translated on the native thread so they never stutter.
 *  2. Layout variants. Cards deliberately break formation — `flood` washes the
 *     whole screen in the emotion's colour, `center` stacks big type in the
 *     middle, `default` is the quieter left-aligned reading layout. Uniform
 *     cards are what make a recap feel like a spreadsheet.
 *  3. Staggered entrance, replayed every time the card becomes active.
 *
 * Motion uses the built-in Animated API: opacity/transform only, native driver
 * throughout, no extra dependency.
 */
import { useEffect, useId, useRef } from 'react';
import { View, Text, StyleSheet, Animated, useWindowDimensions } from 'react-native';
import Svg, { Defs, RadialGradient, Stop, Circle, Rect } from 'react-native-svg';
import { useResetAfterLeave } from '../lib/reduce-motion';

const BG = '#070a14';

export type WrappedVariant = 'default' | 'center' | 'flood';

// ─── Living background ────────────────────────────────────────────────────────

function DriftBlob({ color, size, opacity, path, duration, delay, run }: {
  color: string;
  size: number;
  opacity: number;
  path: { x: [number, number]; y: [number, number] };
  duration: number;
  delay: number;
  /** Only the card on screen drifts. Every mounted card used to loop forever,
   *  twenty endless animations for one visible screen, and the view never
   *  settled long enough for the system to call it idle. */
  run: boolean;
}) {
  const t = useRef(new Animated.Value(0)).current;
  const gid = `blob-${useId()}`;

  useEffect(() => {
    if (!run) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 1, duration, delay, useNativeDriver: true }),
        Animated.timing(t, { toValue: 0, duration, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [t, duration, delay, run]);

  const translateX = t.interpolate({ inputRange: [0, 1], outputRange: path.x });
  const translateY = t.interpolate({ inputRange: [0, 1], outputRange: path.y });

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.blob, { transform: [{ translateX }, { translateY }] }]}
    >
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={gid} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={opacity} />
            <Stop offset="0.7" stopColor={color} stopOpacity={opacity * 0.25} />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${gid})`} />
      </Svg>
    </Animated.View>
  );
}

// ─── Entrance ─────────────────────────────────────────────────────────────────

/**
 * Plays the entrance each time the card becomes active.
 *
 * The reset waits until the card has left the screen (useResetAfterLeave).
 * Resetting the instant a tap landed emptied the card while it was still
 * sliding away, so every change of card showed a blank background going past.
 */
function useStagger(active: boolean, steps: number, reduceMotion: boolean) {
  const values = useRef(
    Array.from({ length: steps }, () => new Animated.Value(0)),
  ).current;

  useResetAfterLeave(active, () => values.forEach(v => v.setValue(0)));

  useEffect(() => {
    if (!active) return;
    Animated.parallel(
      values.map((v, i) =>
        Animated.timing(v, {
          toValue: 1,
          duration: reduceMotion ? 260 : 380,
          // Starts as the card lands: a 120 ms wait before anything moved left
          // an empty card on screen for about a quarter of a second.
          delay: i * 110,
          useNativeDriver: true,
        }),
      ),
    ).start();
  }, [active, values, reduceMotion]);

  return values;
}

// ─── Card ─────────────────────────────────────────────────────────────────────

export interface WrappedCardProps {
  active: boolean;
  accent: string;
  eyebrow: string;
  children: React.ReactNode;
  caption?: React.ReactNode;
  variant?: WrappedVariant;
  /** The system "reduce motion" setting: entrances fade without moving and the
   *  background holds still. */
  reduceMotion?: boolean;
  /** Full-screen layer between the background and the content. Children of the
   *  card sit inside the centred block, so anything meant to cover the whole
   *  screen (the closing rain) has to come in here instead. */
  backdrop?: React.ReactNode;
}

export function WrappedCard({
  active, accent, eyebrow, children, caption, variant = 'default',
  reduceMotion = false, backdrop,
}: WrappedCardProps) {
  const { width, height } = useWindowDimensions();
  const [aEyebrow, aHero, aCaption] = useStagger(active, 3, reduceMotion);
  const gid = `wash-${useId()}`;

  const rise = (v: Animated.Value, distance = 20) => ({
    opacity: v,
    transform: [{
      translateY: v.interpolate({
        inputRange: [0, 1],
        outputRange: [reduceMotion ? 0 : distance, 0],
      }),
    }],
  });

  const flood = variant === 'flood';
  const centered = variant === 'center' || flood;

  return (
    <View style={[styles.page, { width }]}>
      {/* Base wash — stronger on flood cards so they read as a different world */}
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <RadialGradient id={gid} cx="50%" cy={flood ? '50%' : '28%'} r={flood ? '85%' : '80%'}>
            <Stop offset="0" stopColor={accent} stopOpacity={flood ? '0.42' : '0.20'} />
            <Stop offset="0.6" stopColor={accent} stopOpacity={flood ? '0.12' : '0.05'} />
            <Stop offset="1" stopColor={BG} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width={width} height={height} fill={BG} />
        <Rect x="0" y="0" width={width} height={height} fill={`url(#${gid})`} />
      </Svg>

      {/* Two slow-drifting blobs give the background a pulse */}
      <DriftBlob
        color={accent} size={width * 1.1} opacity={flood ? 0.3 : 0.18}
        path={{ x: [-width * 0.25, width * 0.15], y: [height * 0.05, height * 0.22] }}
        duration={14000} delay={0} run={active && !reduceMotion}
      />
      <DriftBlob
        color="#6fe0e6" size={width * 0.9} opacity={0.12}
        path={{ x: [width * 0.45, width * 0.05], y: [height * 0.55, height * 0.34] }}
        duration={18000} delay={1200} run={active && !reduceMotion}
      />

      {backdrop ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">{backdrop}</View>
      ) : null}

      <View style={[styles.content, centered && styles.contentCentered]}>
        <Animated.Text
          style={[styles.eyebrow, centered && styles.textCentered, rise(aEyebrow, 12)]}
        >
          {eyebrow}
        </Animated.Text>

        <Animated.View style={[styles.hero, centered && styles.heroCentered, rise(aHero)]}>
          {children}
        </Animated.View>

        {caption ? (
          <Animated.Text
            style={[styles.caption, centered && styles.textCentered, rise(aCaption, 26)]}
          >
            {caption}
          </Animated.Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: BG },
  blob: { position: 'absolute', top: 0, left: 0 },

  /**
   * Padding is deliberately symmetric.
   *
   * It used to be 92 at the bottom and nothing at the top, so centring happened
   * inside a box that was short at one end and the whole card sat 46 above the
   * middle of the screen — enough to read as a page with its feet cut off. The
   * progress bar and the close button are absolutely positioned and take no
   * layout space, so nothing was compensating for them either.
   *
   * Even top and bottom puts the block on the true centre line and leaves both
   * ends real room. The tallest card in the deck is the quoted note at roughly
   * 600, which still fits the 660 this leaves on a phone of this height.
   */
  content: {
    flex: 1, justifyContent: 'center', paddingHorizontal: 30,
    paddingTop: 60, paddingBottom: 60, gap: 20,
  },
  contentCentered: { alignItems: 'center', paddingHorizontal: 36 },

  eyebrow: {
    color: '#8fa3b0', fontSize: 13, letterSpacing: 3,
    fontFamily: 'monospace', textTransform: 'uppercase',
  },
  hero: { gap: 10 },
  heroCentered: { alignItems: 'center' },
  caption: { color: '#d3dfe7', fontSize: 17, lineHeight: 25 },
  textCentered: { textAlign: 'center' },
});
