/**
 * A menu that slides up from the bottom, in place of a system alert for choices.
 *
 * Android shows at most three buttons in an alert and drops the rest without a
 * word. That is how "Only me" and "Cancel" went missing from the visibility
 * menu. For yes or no and for messages, see lib/dialogs.ts.
 *
 * It can always be left: Cancel, a tap outside, a swipe down, or the back button.
 */
import { useRef } from 'react';
import { Text, View, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { selection } from '../lib/haptics';
import { useTheme } from '../lib/themes';
import { type } from '../lib/type';
import { Sheet } from './Sheet';
import { UiIcon } from './UiIcon';

export interface SheetAction {
  icon: string;
  label: string;
  /** One short line under the label. */
  hint?: string;
  destructive?: boolean;
  onPress: () => void;
}

export function ActionSheet({ visible, onClose, title, subtitle, actions, cancel = 'Cancel' }: {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  actions: SheetAction[];
  /** The way out, when it needs to say what leaving means. */
  cancel?: string;
}) {
  const { theme: { accent } } = useTheme();
  const picked = useRef<(() => void) | null>(null);

  // The choice waits until the menu is gone, so it can open something itself.
  function run() {
    const action = picked.current;
    picked.current = null;
    action?.();
  }

  function choose(action: SheetAction) {
    if (picked.current) return;   // a second tap while closing
    selection();
    picked.current = action.onPress;
    onClose();
  }

  return (
    <Sheet visible={visible} onClose={onClose} onClosed={run}>
      <Text style={s.title}>{title}</Text>
      {subtitle ? <Text style={s.subtitle}>{subtitle}</Text> : null}
      <ScrollView style={s.actions} bounces={false}>
        {actions.map(a => {
          const color = a.destructive ? '#ef4444' : '#e2e8f0';
          return (
            <TouchableOpacity
              key={a.label} style={s.row} onPress={() => choose(a)} activeOpacity={0.7}
              accessibilityRole="button" accessibilityLabel={a.hint ? `${a.label}, ${a.hint}` : a.label}
            >
              <UiIcon name={a.icon} size={21} color={a.destructive ? color : accent} />
              <View style={s.rowText}>
                <Text style={[s.label, { color }]}>{a.label}</Text>
                {a.hint ? <Text style={s.hint}>{a.hint}</Text> : null}
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
      <TouchableOpacity
        style={s.cancel} onPress={onClose} activeOpacity={0.7}
        accessibilityRole="button" accessibilityLabel={cancel}
      >
        <Text style={s.cancelTxt}>{cancel}</Text>
      </TouchableOpacity>
    </Sheet>
  );
}

const s = StyleSheet.create({
  title: { color: '#e2e8f0', fontSize: type.subhead, fontWeight: '700', paddingHorizontal: 6 },
  subtitle: { color: '#94a3b8', fontSize: type.caption, marginTop: 3, paddingHorizontal: 6 },
  actions: {
    flexGrow: 0, flexShrink: 1,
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
