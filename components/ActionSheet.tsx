/**
 * A menu that slides up from the bottom, in place of Alert.alert for choices.
 *
 * Android shows at most three buttons in an alert and drops the rest without a
 * word. That is how "Only me" and "Cancel" went missing from the visibility
 * menu. Use an alert for yes or no, and this for picking something.
 *
 * It can always be left: Cancel, a tap outside, or the back button.
 */
import { useEffect, useRef } from 'react';
import { View, Text, Modal, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { selection } from '../lib/haptics';
import { type } from '../lib/type';
import { UiIcon } from './UiIcon';

export interface SheetAction {
  icon: string;
  label: string;
  /** One short line under the label. */
  hint?: string;
  destructive?: boolean;
  onPress: () => void;
}

export function ActionSheet({ visible, onClose, title, subtitle, actions }: {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  actions: SheetAction[];
}) {
  const insets = useSafeAreaInsets();
  const picked = useRef<(() => void) | null>(null);

  function run() {
    const action = picked.current;
    picked.current = null;
    action?.();
  }

  // iOS cannot open the camera or an alert while this sheet is still closing,
  // so the choice waits for onDismiss. The timer is there in case it never comes.
  useEffect(() => {
    if (visible || !picked.current) return;
    const t = setTimeout(run, Platform.OS === 'ios' ? 700 : 0);
    return () => clearTimeout(t);
  }, [visible]);

  function choose(action: SheetAction) {
    if (picked.current) return;   // a second tap while closing
    selection();
    picked.current = action.onPress;
    onClose();
  }

  return (
    <Modal
      visible={visible} transparent animationType="slide"
      statusBarTranslucent navigationBarTranslucent
      onRequestClose={onClose} onDismiss={run}
    >
      <TouchableOpacity
        style={s.outside} activeOpacity={1} onPress={onClose}
        accessibilityRole="button" accessibilityLabel="Close menu"
      />
      <View style={[s.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={s.handle} />
        <Text style={s.title}>{title}</Text>
        {subtitle ? <Text style={s.subtitle}>{subtitle}</Text> : null}
        <View style={s.actions}>
          {actions.map(a => {
            const color = a.destructive ? '#ef4444' : '#e2e8f0';
            return (
              <TouchableOpacity
                key={a.label} style={s.row} onPress={() => choose(a)} activeOpacity={0.7}
                accessibilityRole="button" accessibilityLabel={a.hint ? `${a.label}, ${a.hint}` : a.label}
              >
                <UiIcon name={a.icon} size={21} color={a.destructive ? color : '#6fe0e6'} />
                <View style={s.rowText}>
                  <Text style={[s.label, { color }]}>{a.label}</Text>
                  {a.hint ? <Text style={s.hint}>{a.hint}</Text> : null}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
        <TouchableOpacity
          style={s.cancel} onPress={onClose} activeOpacity={0.7}
          accessibilityRole="button" accessibilityLabel="Cancel"
        >
          <Text style={s.cancelTxt}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  outside: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: {
    marginTop: 'auto',
    backgroundColor: '#111827',
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    borderTopWidth: 1, borderColor: '#1f2937',
    paddingHorizontal: 16, paddingTop: 10,
  },
  handle: {
    width: 36, height: 4, borderRadius: 2, backgroundColor: '#374151',
    alignSelf: 'center', marginBottom: 14,
  },
  title: { color: '#e2e8f0', fontSize: type.subhead, fontWeight: '700', paddingHorizontal: 6 },
  subtitle: { color: '#94a3b8', fontSize: type.caption, marginTop: 3, paddingHorizontal: 6 },
  actions: {
    marginTop: 14, borderRadius: 14, borderWidth: 1, borderColor: '#1f2937',
    backgroundColor: '#0d1117', overflow: 'hidden',
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    minHeight: 54, paddingHorizontal: 16, paddingVertical: 10,
  },
  rowText: { flex: 1 },
  label: { fontSize: type.body, fontWeight: '600' },
  hint: { color: '#94a3b8', fontSize: type.caption, marginTop: 2 },
  cancel: { alignItems: 'center', justifyContent: 'center', minHeight: 50, marginTop: 6 },
  cancelTxt: { color: '#94a3b8', fontSize: type.body, fontWeight: '600' },
});
