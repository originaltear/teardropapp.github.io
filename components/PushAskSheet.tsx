/**
 * The explainer shown before the system notification dialog.
 *
 * It says what a notification from Teardrop would be about, so the system
 * dialog that follows a yes is answered knowing that. A "Not now" here leaves
 * the system dialog unused for a later ask (see lib/push-ask.ts).
 */
import {
  View, Text, Modal, ScrollView, TouchableOpacity, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PushAskContent } from './PushAskContent';
import { themedStyles } from '../lib/themes';

export function PushAskSheet({ visible, onAllow, onLater }: {
  visible: boolean;
  onAllow: () => void;
  onLater: () => void;
}) {
  const s = useS();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  if (!visible) return null;

  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={onLater}>
      <View style={s.backdrop}>
        <View style={[s.card, { width: Math.min(width - 48, 420), maxHeight: height - insets.top - insets.bottom - 32 }]}>
          {/* Scrolls with large text on a small phone; the buttons stay in sight. */}
          <ScrollView style={s.content} alwaysBounceVertical={false} showsVerticalScrollIndicator={false}>
            <PushAskContent />
          </ScrollView>
          <TouchableOpacity
            style={s.btn}
            onPress={onAllow}
            activeOpacity={0.85}
            accessibilityRole="button"
          >
            <Text style={s.btnTxt}>Turn on notifications</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onLater} hitSlop={10} accessibilityRole="button">
            <Text style={s.later}>Not now</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const useS = themedStyles(accent => ({
  backdrop: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center', justifyContent: 'center',
  },
  card: {
    backgroundColor: '#111827',
    borderRadius: 24, borderWidth: 1, borderColor: '#1f2937',
    alignItems: 'center', padding: 26, gap: 10,
  },
  content: { alignSelf: 'stretch', flexGrow: 0, flexShrink: 1 },
  btn: {
    marginTop: 8, alignSelf: 'stretch', alignItems: 'center',
    backgroundColor: accent, borderRadius: 14, paddingVertical: 13,
  },
  btnTxt: { color: '#0d1117', fontSize: 17, fontWeight: '700' },
  later: { color: '#94a3b8', fontSize: 15, fontWeight: '600', paddingVertical: 6 },
}));
