/**
 * MonthPoster — the 9:16 picture of a month that people can share.
 *
 *   feelings  a drop for each cry, gathered by feeling. No dates.
 *   calendar  the days as well, for those who choose it.
 *
 * Never a note, a place, a name, the number of tears, or anything about other
 * people. It is drawn on a fixed canvas of 1080 × 1920 and scaled to `width`,
 * and ignores the phone's text size, so what is previewed is what is shared.
 * Instagram covers the top 13% and the bottom 18%; nothing is put there.
 */
import { View, Text } from 'react-native';
import { MonthGrid, FeelingDrop } from './MonthParts';
import { Drop } from './WrappedParts';
import { DROP_PITCH_X, DROP_PITCH_Y, fitDrops, unbroken, type MonthData } from '../lib/month';

export type PosterVariant = 'feelings' | 'calendar';

const W = 1080;
const INNER = 900;
const TOP = 260;
const BOTTOM = 360;
/** Room for the drops between the heading and the names of the feelings. */
const DROPS_HEIGHT = 580;
const MOST_NAMES = 5;

const SOFT = '#94a3b8';
const INK = '#e2e8f0';
const TEAL = '#6fe0e6';

export function MonthPoster({ month, variant, width }: { month: MonthData; variant: PosterVariant; width: number }) {
  const u = (n: number) => (n * width) / W;
  const text = (size: number, color: string, extra = {}) => ({ fontSize: u(size), lineHeight: u(size * 1.25), color, ...extra });

  const feelings = month.feelings.length;
  const stats = [
    feelings > 0 && `${feelings} ${feelings === 1 ? 'feeling' : 'feelings'}`,
    `${month.daysLogged} ${month.daysLogged === 1 ? 'day' : 'days'}`,
  ].filter(Boolean).join(' · ');

  // Six weeks need lower rows than four, or the name below is pushed out.
  const row = Math.min(112, 570 / month.weeks.length);
  const drops: (string | null)[] = [
    ...month.feelings.flatMap(f => Array<string>(f.count).fill(f.id)),
    ...Array<null>(month.withoutFeeling).fill(null),
  ];
  // A few drops are drawn larger, so one tear does not look lost.
  const largest = drops.length === 1 ? 380 : drops.length <= 3 ? 280 : 170;
  const size = fitDrops(drops.length, INNER, DROPS_HEIGHT, largest);

  return (
    <View style={{ width, height: u(1920), backgroundColor: '#070a14', overflow: 'hidden' }}>
      <View style={{ position: 'absolute', left: u(90), width: u(INNER), top: u(TOP), bottom: u(BOTTOM) }}>
        <Text allowFontScaling={false} style={text(100, '#ffffff', { fontWeight: '700', letterSpacing: u(-2), lineHeight: u(110) })}>
          {`My ${month.name}\nin tears`}
        </Text>
        <Text allowFontScaling={false} style={text(44, SOFT, { marginTop: u(20) })}>{stats}</Text>

        {variant === 'calendar' ? (
          <View style={{ marginTop: u(56) }}>
            <MonthGrid month={month} width={u(INNER)} rowHeight={u(row)} drop={u(row * 0.82)} label={u(36)} dot={u(12)} />
          </View>
        ) : (
          <View style={{ marginTop: u(80), flexDirection: 'row', flexWrap: 'wrap' }}>
            {drops.map((id, i) => (
              <View key={i} style={{ width: u(size * DROP_PITCH_X), height: u(size * DROP_PITCH_Y) }}>
                <FeelingDrop emotion={id} size={u(size)} />
              </View>
            ))}
          </View>
        )}

        {feelings > 0 && (
          <Text allowFontScaling={false} numberOfLines={2} style={text(40, SOFT, { marginTop: u(28) })}>
            {month.feelings.slice(0, MOST_NAMES).map((f, i) => (
              <Text key={f.id}>{i > 0 ? ' · ' : ''}<Text style={{ color: f.color }}>{unbroken(f.label)}</Text></Text>
            ))}
            {feelings > MOST_NAMES ? ` and ${feelings - MOST_NAMES} more` : ''}
          </Text>
        )}

        <View style={{ flex: 1 }} />
        <Text allowFontScaling={false} style={text(46, '#cbd5e1')}>What did your month feel like?</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: u(22) }}>
          <Drop size={u(54)} color={TEAL} outline strokeWidth={70} />
          <Text allowFontScaling={false} style={text(52, INK, { fontWeight: '700', marginLeft: u(18) })}>Teardrop</Text>
          <Text allowFontScaling={false} style={text(38, TEAL, { marginLeft: 'auto' })}>teardropapp.com</Text>
        </View>
      </View>
    </View>
  );
}
