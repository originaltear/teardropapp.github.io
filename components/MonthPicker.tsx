/**
 * All the months someone has logged in, a year at a time. Months without tears
 * are left out, so there are no gaps to look at. The ones that need Pro carry
 * its mark in the corner.
 *
 * Used by Month in Tears, where the older ones can be locked, and by the
 * calendar, where every month is open to everyone.
 */
import { useRef } from 'react';
import { ScrollView, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { selection } from '../lib/haptics';
import { byYear, monthName, monthTitle, type MonthKey, type MonthTile } from '../lib/month';
import { themedStyles, useTheme } from '../lib/themes';
import { type } from '../lib/type';
import { FeelingDrop } from './MonthParts';
import { Sheet } from './Sheet';
import { UiIcon } from './UiIcon';
import { Drop } from './WrappedParts';

const COLUMNS = 4;
const GAP = 8;
const EDGE = 18;   // the sheet's own padding

export function MonthPicker({ visible, onClose, months, current, onPick, isLocked, onPro }: {
  visible: boolean;
  onClose: () => void;
  months: MonthTile[];
  current: MonthKey | null;
  onPick: (key: MonthKey) => void;
  isLocked?: (key: MonthKey) => boolean;
  onPro?: () => void;
}) {
  const s = useS();
  const { theme: { accent } } = useTheme();
  const { width } = useWindowDimensions();
  const tile = Math.floor((Math.min(width, 560) - 2 * EDGE - (COLUMNS - 1) * GAP) / COLUMNS);
  const toPro = useRef(false);
  const anyLocked = !!isLocked && months.some(m => isLocked(m.key));

  // Pro opens once this is gone: on iPhone it would otherwise come up behind it.
  function closed() {
    if (!toPro.current) return;
    toPro.current = false;
    onPro?.();
  }

  return (
    <Sheet visible={visible} onClose={onClose} onClosed={closed}>
      <Text style={s.title} accessibilityRole="header">Your months</Text>
      <ScrollView style={s.list} alwaysBounceVertical={false} showsVerticalScrollIndicator={false}>
        {byYear(months).map(({ year, months: list }) => (
          <View key={year}>
            <Text style={s.year}>{year}</Text>
            <View style={s.grid}>
              {list.map(m => {
                const locked = !!isLocked?.(m.key);
                return (
                  <TouchableOpacity
                    key={m.key} activeOpacity={0.7}
                    style={[s.tile, { width: tile }, m.key === current && s.current]}
                    onPress={() => { selection(); onPick(m.key); onClose(); }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: m.key === current }}
                    accessibilityLabel={`${monthTitle(m.key)}, ${locked ? 'with Teardrop Pro' : `${m.total} ${m.total === 1 ? 'tear' : 'tears'}`}`}
                  >
                    {locked
                      ? <Drop size={26} color="#475569" outline strokeWidth={70} />
                      : m.total > 0 ? <FeelingDrop emotion={m.emotion} size={26} /> : <View style={s.none} />}
                    <Text style={[s.name, locked && s.nameLocked]} maxFontSizeMultiplier={1.4}>
                      {monthName(m.key).slice(0, 3)}
                    </Text>
                    {/* An empty outline alone looked like a month without tears. */}
                    {locked && <View style={s.badge}><UiIcon name="gem" size={12} color={accent} /></View>}
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
      {anyLocked && (
        <TouchableOpacity
          style={s.pro} activeOpacity={0.8} accessibilityRole="button"
          onPress={() => { toPro.current = true; onClose(); }}
        >
          <UiIcon name="gem" size={18} color={accent} />
          <Text style={s.proTxt}>Earlier months are part of Teardrop Pro</Text>
          <Text style={s.arrow}>›</Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity style={s.cancel} onPress={onClose} activeOpacity={0.7} accessibilityRole="button">
        <Text style={s.cancelTxt}>Cancel</Text>
      </TouchableOpacity>
    </Sheet>
  );
}

const useS = themedStyles(accent => ({
  title: { color: '#e2e8f0', fontSize: type.subhead, fontWeight: '700' },
  list: { flexGrow: 0, flexShrink: 1, marginTop: 8 },
  year: { color: TEXT_SECONDARY, fontSize: type.caption, fontWeight: '600', marginTop: 8, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  tile: {
    minHeight: 68, paddingVertical: 9, gap: 5, borderRadius: 12, borderWidth: 1, borderColor: '#1f2937',
    backgroundColor: '#0d1117', alignItems: 'center', justifyContent: 'center',
  },
  current: { borderColor: accent },
  badge: { position: 'absolute', top: 6, right: 6 },
  none: { width: 6, height: 6, borderRadius: 3, marginVertical: 10, backgroundColor: '#334155' },
  name: { color: '#e2e8f0', fontSize: type.caption, fontWeight: '600' },
  nameLocked: { color: TEXT_TERTIARY },
  pro: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, marginTop: 14,
    paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: '#1f2937',
    backgroundColor: '#0d1117',
  },
  proTxt: { flex: 1, color: '#e2e8f0', fontSize: type.caption, lineHeight: 18 },
  arrow: { color: accent, fontSize: type.title },
  cancel: { alignItems: 'center', justifyContent: 'center', minHeight: 50, marginTop: 4 },
  cancelTxt: { color: TEXT_SECONDARY, fontSize: type.body, fontWeight: '600' },
}));
