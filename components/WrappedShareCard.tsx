/**
 * WrappedShareCard — the 9:16 poster people post to their story.
 *
 * What gets shared from a recap is something that says who you are at a
 * glance, not a receipt of figures. So the card leads with the tear type and
 * the feeling drawn large, keeps the year in drops as its texture, and ends on
 * a question for whoever sees it in a story: what is yours?
 *
 * Rules it follows:
 *   - NOTHING PRIVATE. A type, a feeling, which days had tears, how many
 *     feelings. Never a note, a place, a country, a rank or a username. Not
 *     the total either: in public a total becomes a score to beat.
 *   - INSIDE THE STORY SAFE AREA. Instagram covers roughly the top 14% with
 *     the profile row and progress bar and the bottom 13–20% with the reply
 *     bar. Everything that matters sits between 14% and 80%.
 *   - SAYS WHERE IT IS FROM, with an address someone can type.
 *
 * Captured to PNG at 1080 × 1920 by app/wrapped.tsx and also shown, scaled
 * down, on the last card so people see what they are about to share.
 */
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Defs, RadialGradient, Stop, Rect } from 'react-native-svg';
import type { WrappedData } from '../lib/wrapped';
import { timeTitleFor, type TearType } from '../lib/tear-types';
import { EmotionIcon } from './EmotionIcon';
import { YearGrid, Drop, EmotionCluster } from './WrappedParts';

const BG = '#070a14';
const INK = '#ffffff';
const SOFT = '#c8d3db';

/** Share of the height Instagram keeps for its own chrome: Meta's 250 px top and 340 px bottom of 1920. */
const SAFE_TOP = 0.13;
const SAFE_BOTTOM = 0.18;

export interface ShareCardProps {
  data: WrappedData;
  /** YYYY-MM-DD → colour, for the year in drops. Dates only, never places. */
  days: Map<string, string>;
  tearType: TearType | null;
  width: number;
}

export function WrappedShareCard({ data, days, tearType, width }: ShareCardProps) {
  const height = Math.round((width * 16) / 9);
  const accent = data.topEmotion?.color ?? '#6fe0e6';
  const pad = 32;
  const top = Math.round(height * SAFE_TOP);
  const zone = Math.round(height * (1 - SAFE_TOP - SAFE_BOTTOM));
  const feelings = data.spectrum.length;
  const timeTitle = tearType ? timeTitleFor(data) : null;
  const emotion = tearType?.id === 'onion' ? 'cutting_onions' : data.topEmotion?.id;
  const feelingsPart = feelings > 1 ? `${feelings} different feelings` : feelings === 1 ? '1 feeling' : null;
  const daysPart = `${data.daysLogged} ${data.daysLogged === 1 ? 'day' : 'days'} of tears`;
  const statsLine = feelingsPart ? `${feelingsPart}  ·  ${daysPart}` : daysPart;

  return (
    <View style={[s.card, { width, height }]}>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="42%" r="72%">
            <Stop offset="0" stopColor={accent} stopOpacity="0.55" />
            <Stop offset="0.55" stopColor={accent} stopOpacity="0.14" />
            <Stop offset="1" stopColor={BG} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width={width} height={height} fill={BG} />
        <Rect x="0" y="0" width={width} height={height} fill="url(#glow)" />
      </Svg>

      <View style={[s.zone, { top, height: zone, paddingHorizontal: pad }]}>
        <View style={s.head}>
          <Text style={s.title}>My year in tears</Text>
          <Text style={s.year}>{data.year}</Text>
        </View>

        {emotion ? (
          <View style={s.hero}>
            {tearType?.id === 'spectrum'
              ? <EmotionCluster emotions={data.spectrum.map(e => e.id)} size={width * 0.19} />
              : <EmotionIcon emotion={emotion} size={width * 0.22} />}
            <Text style={[s.typeName, { textShadowColor: accent }]} numberOfLines={1} adjustsFontSizeToFit>
              {tearType?.name ?? data.topEmotion?.label}
            </Text>
            {/* "Mostly X" only under a tear type; when the feeling itself is the
                headline (under three cries) it would just repeat it. A tie has
                no "mostly", so only the time title is left. */}
            {(() => {
              const mostly = tearType && data.topEmotion && !data.topTied ? `Mostly ${data.topEmotion.label}` : null;
              const sub = [timeTitle, mostly].filter(Boolean).join(' · ');
              return sub ? <Text style={s.sub}>{sub}</Text> : null;
            })()}
            {/* The counts describe the year, so they sit with the rest of the
                description instead of crowding the footer. */}
            <Text style={s.stats}>{statsLine}</Text>
          </View>
        ) : (
          // Only one-tap logs: no feeling to show, but the counts still belong here.
          <Text style={s.stats}>{statsLine}</Text>
        )}

        {/* A little narrower than the column, so the grid has room above and below; the month names take the extra width. */}
        <YearGrid year={data.year} days={days} active reduceMotion compact width={Math.round((width - pad * 2) * 0.72)} />

        {/* The invitation: a question for whoever sees the story, then where to find the app. */}
        <View style={s.footer}>
          <Text style={s.hook}>What's your tear type?</Text>
          <View style={s.brand}>
            <Drop size={22} color={accent} />
            <Text style={s.brandName}>Teardrop</Text>
          </View>
          <Text style={s.brandTag}>Free on iPhone and Android</Text>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: BG, overflow: 'hidden' },
  // Even, fixed spacing between the four blocks, centred in the story-safe zone.
  zone: { position: 'absolute', left: 0, right: 0, justifyContent: 'center', alignItems: 'center', gap: 18 },

  head: { alignItems: 'center' },
  title: { color: INK, fontSize: 32, fontWeight: '800', letterSpacing: -0.8 },
  year: { color: SOFT, fontSize: 15, fontWeight: '600', marginTop: 2, letterSpacing: 2 },

  hero: { alignItems: 'center', gap: 6 },
  typeName: {
    color: INK, fontSize: 36, fontWeight: '800', letterSpacing: -0.8, textAlign: 'center',
    textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 20,
  },
  sub: { color: SOFT, fontSize: 16, textAlign: 'center' },
  stats: { color: SOFT, fontSize: 15, fontWeight: '600', letterSpacing: 0.2, textAlign: 'center' },

  footer: { alignItems: 'center', gap: 6 },
  hook: { color: INK, fontSize: 18, fontWeight: '700', marginBottom: 4 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandName: { color: INK, fontSize: 20, fontWeight: '800', letterSpacing: -0.3 },
  brandTag: { color: SOFT, fontSize: 13, fontWeight: '500' },
});
