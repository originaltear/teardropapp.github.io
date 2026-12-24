/** Why notifications are worth having, said before the phone's own dialog asks. */
import { Text, View } from 'react-native';
import { TEXT_SECONDARY } from '../lib/colors';
import { useFeature } from '../lib/flags';
import { themedStyles, useTheme } from '../lib/themes';
import { Tear } from './EmotionIcon';
import { UiIcon } from './UiIcon';

export function PushAskContent() {
  const s = useS();
  const { theme: { accent } } = useTheme();
  const monthOn = useFeature('month_in_tears');
  return (
    <>
      <View style={s.circle}><UiIcon name="bell" size={30} color={accent} /></View>
      <Text style={s.title} accessibilityRole="header">Know when someone's there for you</Text>
      <View style={s.list}>
        <View style={s.row}>
          <UiIcon name="heartHandshake" size={21} color={accent} />
          <Text style={s.item}>A friend sends you a hug or a like</Text>
        </View>
        <View style={s.row}>
          <View style={s.drop}><Tear size={21} filled color={accent} /></View>
          <Text style={s.item}>A friend shares a cry</Text>
        </View>
        <View style={s.row}>
          <UiIcon name="messageCircle" size={21} color={accent} />
          <Text style={s.item}>Someone comments on yours</Text>
        </View>
        {monthOn && (
          <View style={s.row}>
            <UiIcon name="calendar" size={21} color={accent} />
            <Text style={s.item}>Your month in tears is ready</Text>
          </View>
        )}
      </View>
      <Text style={s.note}>No ads, no spam. You choose which ones in Settings.</Text>
    </>
  );
}

const useS = themedStyles(accent => ({
  circle: {
    width: 64, height: 64, borderRadius: 32, alignSelf: 'center',
    alignItems: 'center', justifyContent: 'center', backgroundColor: accent + '1f',
  },
  title: {
    color: '#e2e8f0', fontSize: 20, fontWeight: '700',
    textAlign: 'center', lineHeight: 26, marginTop: 14,
  },
  list: { alignSelf: 'stretch', gap: 16, marginTop: 22, marginBottom: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  // A drop is narrower than the other icons; the lines should still start in line.
  drop: { width: 21, alignItems: 'center' },
  item: { flex: 1, color: '#e2e8f0', fontSize: 15, lineHeight: 21 },
  note: { color: TEXT_SECONDARY, fontSize: 13, textAlign: 'center', lineHeight: 19 },
}));
