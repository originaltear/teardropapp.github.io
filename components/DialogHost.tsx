/**
 * Draws what lib/dialogs.ts asks for. Mounted once, at the root of the app.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  View, Text, Animated, ScrollView, TouchableOpacity, StyleSheet, Platform, AccessibilityInfo,
} from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  subscribeDialogs, currentDialog, currentDone, closeDialog, clearDone, type Dialog, type Done,
} from '../lib/dialogs';
import { useReduceMotion } from '../lib/reduce-motion';
import { useTheme } from '../lib/themes';
import { TEXT_PRIMARY, TEXT_SECONDARY } from '../lib/colors';
import { type } from '../lib/type';
import { Sheet } from './Sheet';
import { UiIcon } from './UiIcon';

const DONE_MS = 3000;

export function DialogHost() {
  const dialog = useSyncExternalStore(subscribeDialogs, currentDialog);
  const done = useSyncExternalStore(subscribeDialogs, currentDone);
  return (
    <>
      {done ? <DoneMessage key={done.id} message={done} /> : null}
      {dialog ? <DialogSheet key={dialog.id} dialog={dialog} /> : null}
    </>
  );
}

function DialogSheet({ dialog }: { dialog: Dialog }) {
  const { theme: { accent } } = useTheme();
  const [open, setOpen] = useState(true);
  // Leaving any other way than the button is a no.
  const answer = useRef(false);

  return (
    <Sheet
      visible={open}
      onClose={() => setOpen(false)}
      onClosed={() => closeDialog(dialog.id, answer.current)}
    >
      <ScrollView style={s.scroll} contentContainerStyle={s.body} bounces={false}>
        <View style={[s.circle, { backgroundColor: accent + '24' }, dialog.destructive && s.circleRed]}>
          <UiIcon name={dialog.icon} size={26} color={dialog.destructive ? '#ef4444' : accent} />
        </View>
        <Text style={s.title} accessibilityRole="header">{dialog.title}</Text>
        {dialog.message ? <Text style={s.message}>{dialog.message}</Text> : null}
      </ScrollView>
      <TouchableOpacity
        style={[s.button, { backgroundColor: accent }, dialog.destructive && s.buttonRed]}
        onPress={() => { answer.current = true; setOpen(false); }}
        disabled={!open} activeOpacity={0.85} accessibilityRole="button"
      >
        <Text style={[s.buttonTxt, dialog.destructive && s.buttonTxtRed]}>{dialog.action}</Text>
      </TouchableOpacity>
      {dialog.cancel ? (
        <TouchableOpacity
          style={s.cancel} onPress={() => setOpen(false)}
          disabled={!open} activeOpacity={0.7} accessibilityRole="button"
        >
          <Text style={s.cancelTxt}>{dialog.cancel}</Text>
        </TouchableOpacity>
      ) : null}
    </Sheet>
  );
}

function DoneMessage({ message }: { message: Done }) {
  const insets = useSafeAreaInsets();
  const { theme: { accent } } = useTheme();
  const reduceMotion = useReduceMotion();
  const shown = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    // Android reads it out through accessibilityLiveRegion.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message.text);
    Animated.timing(shown, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    const t = setTimeout(() => {
      Animated.timing(shown, { toValue: 0, duration: 200, useNativeDriver: true })
        .start(() => clearDone(message.id));
    }, DONE_MS);
    return () => clearTimeout(t);
  }, []);

  const content = (
    <View style={[s.doneArea, { paddingBottom: insets.bottom + 74 }]} pointerEvents="box-none">
      <Animated.View
        style={[s.done, {
          opacity: shown,
          transform: [{
            translateY: reduceMotion ? 0 : shown.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }),
          }],
        }]}
        accessibilityLiveRegion="polite"
        pointerEvents="none"
      >
        <UiIcon name="check" size={20} color={accent} />
        <Text style={s.doneTxt}>{message.text}</Text>
      </Animated.View>
    </View>
  );

  // Above screens that slide up on iOS, without shutting VoiceOver out of them.
  if (Platform.OS !== 'ios') return content;
  return (
    <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>{content}</FullWindowOverlay>
  );
}

const s = StyleSheet.create({
  // Only as tall as its text, and scrolls when large text needs more room.
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { alignItems: 'center', paddingTop: 4, paddingBottom: 18 },
  circle: {
    width: 56, height: 56, borderRadius: 28, marginBottom: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  circleRed: { backgroundColor: 'rgba(239,68,68,0.14)' },
  title: { color: TEXT_PRIMARY, fontSize: type.subhead, fontWeight: '700', textAlign: 'center' },
  message: {
    color: TEXT_SECONDARY, fontSize: type.body, lineHeight: 21, textAlign: 'center', marginTop: 6,
  },
  button: {
    minHeight: 50, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  // A shade darker than the icon, so the white label reads at 4.8:1.
  buttonRed: { backgroundColor: '#dc2626' },
  buttonTxt: { color: '#0d1117', fontSize: type.body, fontWeight: '700' },
  buttonTxtRed: { color: '#ffffff' },
  cancel: { alignItems: 'center', justifyContent: 'center', minHeight: 50, marginTop: 4 },
  cancelTxt: { color: TEXT_SECONDARY, fontSize: type.body, fontWeight: '600' },

  doneArea: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end', paddingHorizontal: 16 },
  done: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    width: '100%', maxWidth: 560, alignSelf: 'center',
    minHeight: 52, borderRadius: 16, paddingHorizontal: 18, paddingVertical: 14,
    backgroundColor: '#16212e', borderWidth: 1, borderColor: '#2b4650',
    elevation: 12, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
  },
  doneTxt: { flex: 1, color: TEXT_PRIMARY, fontSize: type.body, fontWeight: '600' },
});
