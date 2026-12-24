/**
 * See the poster before it is shared, and choose which of the two. The one
 * without dates comes first: which days someone cried says more than how it felt.
 */
import { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { MonthPoster, type PosterVariant } from './MonthPoster';
import { Sheet } from './Sheet';
import { TEXT_SECONDARY } from '../lib/colors';
import { notice } from '../lib/dialogs';
import { selection, success } from '../lib/haptics';
import type { MonthData } from '../lib/month';
import { track } from '../lib/track';
import { type } from '../lib/type';

const CHOICES: { id: PosterVariant; label: string; hint: string }[] = [
  { id: 'feelings', label: 'Feelings', hint: 'No dates or places are shown.' },
  { id: 'calendar', label: 'Calendar', hint: 'Shows which days you cried.' },
];
/** Drawn at half size, which every phone turns into at least 1080 × 1920 pixels. */
const DRAWN = 540;

export function MonthShareSheet({ month, visible, onClose }: {
  month: MonthData; visible: boolean; onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const [variant, setVariant] = useState<PosterVariant>('feelings');
  const [busy, setBusy] = useState(false);
  const refs = { feelings: useRef<View>(null), calendar: useRef<View>(null) };
  const picture = useRef<string | null>(null);

  // What is left of the screen when the words and buttons have their room.
  const others = 200 + 80 * Math.max(1, fontScale);
  const room = height - insets.top - insets.bottom - 24 - others;
  const previewHeight = Math.max(200, Math.min(533, room, ((width - 36) * 16) / 9));

  async function share() {
    if (busy) return;
    setBusy(true);
    track('share_tapped', { what: 'month', variant });
    try {
      picture.current = await captureRef(refs[variant], { format: 'png', quality: 1, width: 1080, height: 1920 });
      onClose();
    } catch (e) {
      console.warn('[month] poster failed:', e);
      onClose();
      notice('Could not share', 'Something went wrong making your poster. Please try again.');
    }
    setBusy(false);
  }

  // The phone's own share menu opens once this one is gone: on iPhone it would
  // otherwise come up behind it.
  async function send() {
    const uri = picture.current;
    picture.current = null;
    if (!uri) return;
    try {
      if (!(await Sharing.isAvailableAsync())) {
        notice('Sharing unavailable', 'This device cannot share files.');
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: `My ${month.name} in tears`, UTI: 'public.png' });
      success();
    } catch (e) {
      console.warn('[month] share failed:', e);
      notice('Could not share', 'Something went wrong. Please try again.');
    }
  }

  const chosen = CHOICES.find(c => c.id === variant)!;
  return (
    <>
      {visible && (
        <View style={s.offscreen} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {CHOICES.map(c => (
            <View key={c.id} ref={refs[c.id]} collapsable={false}>
              <MonthPoster month={month} variant={c.id} width={DRAWN} />
            </View>
          ))}
        </View>
      )}
      <Sheet visible={visible} onClose={onClose} onClosed={send}>
        <Text style={s.title} accessibilityRole="header">Your poster</Text>
        <View style={s.choices}>
          {CHOICES.map(c => (
            <TouchableOpacity
              key={c.id} style={[s.choice, c.id === variant && s.chosen]} activeOpacity={0.8}
              onPress={() => { selection(); setVariant(c.id); }}
              accessibilityRole="button" accessibilityState={{ selected: c.id === variant }}
            >
              <Text style={[s.choiceTxt, c.id === variant && s.chosenTxt]} maxFontSizeMultiplier={1.4}>{c.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={s.hint}>{chosen.hint}</Text>
        <View style={s.preview} accessible accessibilityLabel={`Preview of your poster. ${chosen.hint}`}>
          <MonthPoster month={month} variant={variant} width={(previewHeight * 9) / 16} />
        </View>
        <View style={s.buttons}>
          <TouchableOpacity style={s.button} onPress={onClose} activeOpacity={0.7} accessibilityRole="button">
            <Text style={s.buttonTxt} maxFontSizeMultiplier={1.4}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.button, s.share]} onPress={share} disabled={busy} activeOpacity={0.8}
            accessibilityRole="button" accessibilityLabel="Share" accessibilityState={{ busy }}
          >
            {busy
              ? <ActivityIndicator color="#0d1117" />
              : <Text style={[s.buttonTxt, s.shareTxt]} maxFontSizeMultiplier={1.4}>Share</Text>}
          </TouchableOpacity>
        </View>
      </Sheet>
    </>
  );
}

const s = StyleSheet.create({
  offscreen: { position: 'absolute', left: -10000, top: 0 },
  title: { color: '#e2e8f0', fontSize: type.subhead, fontWeight: '700', textAlign: 'center' },
  choices: {
    flexDirection: 'row', alignSelf: 'center', marginTop: 12,
    padding: 3, borderRadius: 12, backgroundColor: '#0d1117',
  },
  choice: { minWidth: 110, minHeight: 38, paddingHorizontal: 16, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  chosen: { backgroundColor: '#334155' },
  choiceTxt: { color: TEXT_SECONDARY, fontSize: type.body, fontWeight: '600' },
  chosenTxt: { color: '#ffffff' },
  hint: { color: TEXT_SECONDARY, fontSize: type.caption, textAlign: 'center', marginTop: 10 },
  preview: { alignSelf: 'center', marginTop: 12, borderRadius: 12, overflow: 'hidden' },
  buttons: { flexDirection: 'row', gap: 12, marginTop: 16 },
  button: {
    flex: 1, minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: '#64748b',
    alignItems: 'center', justifyContent: 'center',
  },
  buttonTxt: { color: '#e2e8f0', fontSize: type.body, fontWeight: '600' },
  share: { backgroundColor: '#e2e8f0', borderColor: '#e2e8f0' },
  shareTxt: { color: '#0d1117' },
});
