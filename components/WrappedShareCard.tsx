/**
 * WrappedShareCard — the 9:16 image people post to their story.
 *
 * Designed as a poster rather than a page of figures: what gets shared from a
 * recap is something that says who you are at a glance (your feeling, drawn
 * large) and looks like nothing else in the feed (your year in drops).
 *
 * Rules it follows:
 *   - NOTHING PRIVATE. Counts, a feeling, which days had tears. Never a note,
 *     a coordinate, a place or a country: this leaves the app and goes public.
 *   - INSIDE THE STORY SAFE AREA. Instagram covers roughly the top 14% with the
 *     profile row and progress bar and the bottom 13–20% with the reply bar.
 *     Everything that matters sits between 14% and 80%. The old card had the
 *     year in the top band and the watermark in the bottom one, so the one
 *     line saying where the image came from was hidden under the reply field.
 *   - SAYS WHERE IT IS FROM. Name and address, because whoever sees it in a
 *     story has no other way to find the app.
 *
 * Rendered off-screen and captured to PNG by app/wrapped.tsx (see captureRef).
 */
import { forwardRef } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Defs, RadialGradient, Stop, Rect } from 'react-native-svg';
import type { WrappedData, WrappedExtras } from '../lib/wrapped';
import { EmotionIcon, Tear } from './EmotionIcon';
import { YearGrid } from './WrappedParts';

const BG = '#070a14';
const INK = '#ffffff';
const MUTED = '#a3b4bf';

/** Share of the height Instagram keeps for its own chrome at the top and bottom. */
const SAFE_TOP = 0.14;
const SAFE_BOTTOM = 0.2;

export interface ShareCardProps {
  data: WrappedData;
  extras: WrappedExtras;
  /** YYYY-MM-DD → colour, for the year in drops. Dates only, never places. */
  days: Map<string, string>;
  /** Shown small under the watermark; omit to keep it fully anonymous. */
  username?: string | null;
  width: number;
}

export const WrappedShareCard = forwardRef<View, ShareCardProps>(
  ({ data, days, username, width }, ref) => {
    const height = Math.round((width * 16) / 9);
    const accent = data.topEmotion?.color ?? '#6fe0e6';
    const pad = 34;
    const top = Math.round(height * SAFE_TOP);
    const zone = Math.round(height * (1 - SAFE_TOP - SAFE_BOTTOM));
    const feelings = data.spectrum.length;

    return (
      <View ref={ref} collapsable={false} style={[s.card, { width, height }]}>
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id="glow" cx="50%" cy="38%" r="70%">
              <Stop offset="0" stopColor={accent} stopOpacity="0.34" />
              <Stop offset="0.55" stopColor={accent} stopOpacity="0.08" />
              <Stop offset="1" stopColor={BG} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width={width} height={height} fill={BG} />
          <Rect x="0" y="0" width={width} height={height} fill="url(#glow)" />
        </Svg>

        <View style={[s.zone, { top, height: zone, paddingHorizontal: pad }]}>
          <View>
            <Text style={s.eyebrow}>MY YEAR IN TEARS</Text>
            <Text style={s.year}>{data.year}</Text>
          </View>

          {data.topEmotion ? (
            <View style={s.heroRow}>
              <EmotionIcon emotion={data.topEmotion.id} size={width * 0.26} />
              <View style={s.heroText}>
                <Text style={[s.feeling, { color: accent }]} numberOfLines={2}>
                  {data.topEmotion.label}
                </Text>
                <Text style={s.feelingSub}>
                  {data.topEmotion.pct}% of my tears
                </Text>
              </View>
            </View>
          ) : null}

          <YearGrid year={data.year} days={days} active reduceMotion compact width={width - pad * 2} />

          <Text style={s.stats}>
            {data.total} {data.total === 1 ? 'cry' : 'cries'}
            {'  ·  '}{data.daysLogged} {data.daysLogged === 1 ? 'day' : 'days'}
            {feelings > 0 ? `  ·  ${feelings} ${feelings === 1 ? 'feeling' : 'feelings'}` : ''}
          </Text>

          <View style={s.brandRow}>
            <Tear size={22} filled color={accent} />
            <View>
              <Text style={s.brandName}>Teardrop</Text>
              <Text style={s.brandTag}>{username ? `@${username} · ` : ''}teardropapp.com</Text>
            </View>
          </View>
        </View>
      </View>
    );
  },
);

WrappedShareCard.displayName = 'WrappedShareCard';

const s = StyleSheet.create({
  card: { backgroundColor: BG, overflow: 'hidden', borderRadius: 0 },
  zone: { position: 'absolute', left: 0, right: 0, justifyContent: 'space-between' },

  eyebrow: { color: MUTED, fontSize: 13, letterSpacing: 3, fontFamily: 'monospace' },
  year: { color: INK, fontSize: 56, fontWeight: '800', letterSpacing: -2, marginTop: 2 },

  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  heroText: { flex: 1, gap: 4 },
  feeling: { fontSize: 38, fontWeight: '800', letterSpacing: -1 },
  feelingSub: { color: MUTED, fontSize: 17 },

  stats: { color: INK, fontSize: 17, fontWeight: '700', letterSpacing: 0.2 },

  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandName: { color: INK, fontSize: 20, fontWeight: '800', letterSpacing: -0.3 },
  brandTag: { color: MUTED, fontSize: 13, fontFamily: 'monospace' },
});
