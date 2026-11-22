/**
 * WrappedCard — the shell every "Your Year in Tears" slide sits in.
 *
 *  1. Living background. Two soft colour blobs drift slowly behind the content
 *     on the card that is on screen. The card's colour blooms in when it
 *     arrives, like ink in water, instead of cutting from one colour to the next.
 *  2. Layout variants. `default` is the left-aligned reading layout, `center`
 *     stacks the hero in the middle, `flood` washes the screen in the card's
 *     colour, and `poster` pins the label to the top and the line to the bottom
 *     so a single big figure owns the middle of the screen.
 *  3. Entrance. Label, hero and line rise in on a soft landing curve. The line
 *     can wait (captionDelay) until whatever it explains has finished arriving,
 *     so "10 days you let it out" never sits under an empty grid.
 *  4. A small name and address at the bottom, because people screenshot single
 *     cards and the screenshot should still say where it came from.
 *
 * Motion uses the built-in Animated API, opacity and transform only, native
 * driver throughout.
 */
import { useEffect, useId, useRef } from 'react';
import { View, StyleSheet, Animated, useWindowDimensions } from 'react-native';
import Svg, { Defs, RadialGradient, Stop, Circle, Rect } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResetAfterLeave } from '../lib/reduce-motion';
import { SETTLE } from './WrappedParts';

const BG = '#070a14';

export type WrappedVariant = 'default' | 'center' | 'flood' | 'poster';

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
 * Plays the entrance each time the card becomes active. The reset waits until
 * the card has left the screen (useResetAfterLeave): resetting the instant a
 * tap landed emptied the card while it was still sliding away.
 */
function useEntrance(active: boolean, delays: number[], reduceMotion: boolean, bloomMs: number) {
  const values = useRef(delays.map(() => new Animated.Value(0))).current;
  const bloom = useRef(new Animated.Value(0)).current;
  const delayKey = delays.join(',');

  useResetAfterLeave(active, () => { values.forEach(v => v.setValue(0)); bloom.setValue(0); });

  useEffect(() => {
    if (!active) return;
    const ds = delayKey.split(',').map(Number);
    const anim = Animated.parallel([
      Animated.timing(bloom, {
        toValue: 1, duration: reduceMotion ? 0 : bloomMs, easing: SETTLE, useNativeDriver: true,
      }),
      ...values.map((v, i) =>
        Animated.timing(v, {
          toValue: 1,
          duration: reduceMotion ? 260 : 420,
          delay: reduceMotion ? i * 80 : ds[i],
          easing: SETTLE,
          useNativeDriver: true,
        }),
      ),
    ]);
    anim.start();
  }, [active, values, bloom, reduceMotion, bloomMs, delayKey]);

  return { values, bloom };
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
  /** Milliseconds before the line under the hero appears. Set it to when the
   *  hero has finished arriving (a count, a grid, a dial). */
  captionDelay?: number;
  /** The small "Teardrop · teardropapp.com" at the bottom. */
  watermark?: boolean;
}

export function WrappedCard({
  active, accent, eyebrow, children, caption, variant = 'default',
  reduceMotion = false, backdrop, captionDelay = 220, watermark = true,
}: WrappedCardProps) {
  const { width, height } = useWindowDimensions();
  // With three-button navigation the bar is about 48 high, and the fixed 34
  // put the address half under it. Gesture bars are short and keep the 34.
  const insets = useSafeAreaInsets();
  const lift = Math.max(0, insets.bottom + 10 - 34);
  const flood = variant === 'flood';
  const poster = variant === 'poster';
  const centered = variant === 'center' || flood || poster;
  const { values: [aEyebrow, aHero, aCaption], bloom } =
    useEntrance(active, [0, 110, captionDelay], reduceMotion, flood ? 900 : 500);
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

  return (
    <View style={[styles.page, { width }]}>
      {/* The card's colour blooms in over the shared dark base */}
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: bloom }]} pointerEvents="none">
        <Svg width={width} height={height}>
          <Defs>
            <RadialGradient id={gid} cx="50%" cy={flood ? '48%' : '30%'} r={flood ? '90%' : '80%'}>
              <Stop offset="0" stopColor={accent} stopOpacity={flood ? '0.6' : '0.24'} />
              <Stop offset="0.6" stopColor={accent} stopOpacity={flood ? '0.24' : '0.07'} />
              <Stop offset="1" stopColor={BG} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width={width} height={height} fill={`url(#${gid})`} />
        </Svg>
        <DriftBlob
          color={accent} size={width * 1.1} opacity={flood ? 0.3 : 0.18}
          path={{ x: [-width * 0.25, width * 0.15], y: [height * 0.05, height * 0.22] }}
          duration={14000} delay={0} run={active && !reduceMotion}
        />
        <DriftBlob
          color="#6fe0e6" size={width * 0.9} opacity={0.1}
          path={{ x: [width * 0.45, width * 0.05], y: [height * 0.55, height * 0.34] }}
          duration={18000} delay={1200} run={active && !reduceMotion}
        />
      </Animated.View>

      {backdrop ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">{backdrop}</View>
      ) : null}

      {poster ? (
        <>
          <Animated.Text style={[styles.eyebrow, styles.posterEyebrow, rise(aEyebrow, 12)]}>
            {eyebrow}
          </Animated.Text>
          <View style={styles.posterMiddle}>
            <Animated.View style={[styles.hero, styles.heroCentered, rise(aHero)]}>
              {children}
            </Animated.View>
          </View>
          {caption ? (
            <Animated.Text style={[styles.caption, styles.textCentered, styles.posterCaption, { bottom: 108 + lift }, rise(aCaption, 16)]}>
              {caption}
            </Animated.Text>
          ) : null}
        </>
      ) : (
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
              style={[styles.caption, centered && styles.textCentered, rise(aCaption, 16)]}
            >
              {caption}
            </Animated.Text>
          ) : null}
        </View>
      )}

      {watermark ? (
        <Animated.Text
          style={[styles.watermark, { bottom: 34 + lift, opacity: Animated.multiply(aEyebrow, 0.45) }]}
          pointerEvents="none"
        >
          Teardrop · teardropapp.com
        </Animated.Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: BG },
  blob: { position: 'absolute', top: 0, left: 0 },

  /**
   * Padding is deliberately symmetric, so the block sits on the true centre
   * line. The progress bar and close button are absolutely positioned and take
   * no layout space.
   */
  content: {
    flex: 1, justifyContent: 'center', paddingHorizontal: 30,
    paddingTop: 60, paddingBottom: 60, gap: 20,
  },
  contentCentered: { alignItems: 'center', paddingHorizontal: 36 },

  /** System sans: the monospace label read like terminal output. */
  eyebrow: {
    color: '#ffffffb3', fontSize: 12, fontWeight: '700', letterSpacing: 2.2,
    textTransform: 'uppercase',
  },
  posterEyebrow: { position: 'absolute', top: 104, left: 30, right: 30, textAlign: 'center' },
  posterMiddle: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 30 },
  posterCaption: { position: 'absolute', left: 36, right: 36, bottom: 108 },

  hero: { gap: 10 },
  heroCentered: { alignItems: 'center' },
  caption: { color: '#d3dfe7', fontSize: 17, lineHeight: 25 },
  textCentered: { textAlign: 'center' },

  watermark: {
    position: 'absolute', left: 0, right: 0, bottom: 34, textAlign: 'center',
    color: '#ffffff', fontSize: 11, fontWeight: '600', letterSpacing: 0.4,
  },
});
