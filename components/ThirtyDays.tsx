/** One drop for each of the last 30 days, in the colour of that day's strongest cry. */
import { View, Text, StyleSheet } from 'react-native';
import type { CryDay } from '../lib/profile-cries';
import { emotionById } from '../lib/emotions';
import { TEXT_TERTIARY } from '../lib/colors';
import { Tear } from './EmotionIcon';

export function ThirtyDays({ days }: { days: CryDay[] }) {
  const total = days.reduce((sum, d) => sum + d.count, 0);
  const withCry = days.filter(d => d.count > 0).length;
  // A row of thirty empty dots says nothing worth saying.
  if (!total) return null;

  return (
    <View
      style={s.box}
      accessible
      accessibilityLabel={`${total} ${total === 1 ? 'cry' : 'cries'} on ${withCry} of the last 30 days`}
    >
      <View style={s.head}>
        <Text style={s.title}>Last 30 days</Text>
        <Text style={s.total}>{total} {total === 1 ? 'cry' : 'cries'}</Text>
      </View>
      {[days.slice(0, 15), days.slice(15)].map((row, i) => (
        <View key={i} style={s.row}>
          {row.map(d => (
            <View key={d.key} style={s.day}>
              {d.emotion ? (
                <>
                  <Tear size={22} filled color={emotionById(d.emotion)?.color ?? '#6fe0e6'} />
                  {d.count > 1 ? <Text style={s.count} allowFontScaling={false}>{d.count}</Text> : null}
                </>
              ) : <View style={s.none} />}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  box: {
    marginHorizontal: 20, marginTop: 20, padding: 16, gap: 8,
    backgroundColor: '#111827', borderRadius: 16, borderWidth: 1, borderColor: '#1f2937',
  },
  head: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  title: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  total: { color: TEXT_TERTIARY, fontSize: 13 },
  row: { flexDirection: 'row' },
  day: { flex: 1, height: 24, alignItems: 'center', justifyContent: 'center' },
  none: { width: 5, height: 5, borderRadius: 3, backgroundColor: '#374151' },
  count: { position: 'absolute', bottom: 3, color: '#0d1117', fontSize: 11, fontWeight: '800' },
});
