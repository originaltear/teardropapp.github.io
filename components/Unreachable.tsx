/** In place of a page whose contents could not be fetched, so nothing on it is a guess. */
import { ActivityIndicator, Text, TouchableOpacity, View, StyleSheet } from 'react-native';
import { TEXT_SECONDARY } from '../lib/colors';
import { useTheme } from '../lib/themes';
import { UiIcon } from './UiIcon';

export function Unreachable({ loading, onRetry }: { loading: boolean; onRetry: () => void }) {
  const { theme: { accent } } = useTheme();
  if (loading) return <View style={s.box}><ActivityIndicator color={accent} /></View>;
  return (
    <View style={s.box}>
      <View style={s.icon}><UiIcon name="wifiOff" size={44} color="#4a5568" strokeWidth={1.5} /></View>
      <Text style={s.title}>Can't reach Teardrop</Text>
      <Text style={s.sub}>Check your connection and try again.</Text>
      <TouchableOpacity
        style={[s.btn, { backgroundColor: accent }]} onPress={onRetry} activeOpacity={0.85} accessibilityRole="button"
      >
        <Text style={s.btnTxt}>Try again</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  box: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 40 },
  icon: { opacity: 0.6 },
  title: { color: TEXT_SECONDARY, fontSize: 17, fontWeight: '600' },
  sub: { color: TEXT_SECONDARY, fontSize: 13, textAlign: 'center' },
  btn: { marginTop: 10, borderRadius: 14, paddingVertical: 11, paddingHorizontal: 24 },
  btnTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700' },
});
