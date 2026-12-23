/** Who can see this cry, as a small button that opens the choice. */
import { useState } from 'react';
import { Text, TouchableOpacity, StyleSheet } from 'react-native';
import { tapLight } from '../lib/haptics';
import { TEXT_PRIMARY, TEXT_SECONDARY } from '../lib/colors';
import { ActionSheet } from './ActionSheet';
import { CRY_VISIBILITY_OPTIONS, visibilityLabel, type CryVisibility } from './BulkActionsBar';
import { UiIcon } from './UiIcon';

export function VisibilityPill({ value, onPick }: {
  value: CryVisibility;
  onPick: (v: CryVisibility) => void;
}) {
  const [open, setOpen] = useState(false);
  const now = CRY_VISIBILITY_OPTIONS.find(o => o.value === value);
  return (
    <>
      <TouchableOpacity
        style={s.pill} onPress={() => { tapLight(); setOpen(true); }} activeOpacity={0.75} hitSlop={6}
        accessibilityRole="button" accessibilityLabel={`Who can see this: ${visibilityLabel(value)}. Tap to change`}
      >
        <UiIcon name={now?.icon ?? 'eyeOff'} size={16} color={TEXT_SECONDARY} />
        <Text style={s.label}>{visibilityLabel(value)}</Text>
        <UiIcon name="chevronDown" size={15} color={TEXT_SECONDARY} />
      </TouchableOpacity>
      <ActionSheet
        visible={open}
        onClose={() => setOpen(false)}
        title="Who can see this cry?"
        actions={CRY_VISIBILITY_OPTIONS.map(o => ({
          icon: o.icon, label: o.label,
          hint: o.value === 'everyone' ? 'Anyone on Teardrop can see it on the map' : o.hint,
          onPress: () => onPick(o.value),
        }))}
      />
    </>
  );
}

const s = StyleSheet.create({
  pill: {
    flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 7,
    minHeight: 36, paddingHorizontal: 14, borderRadius: 18,
    backgroundColor: '#0d1117', borderWidth: 1, borderColor: '#374151',
  },
  label: { color: TEXT_PRIMARY, fontSize: 13, fontWeight: '600' },
});
