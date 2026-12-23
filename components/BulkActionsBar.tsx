/**
 * Bulk-edit action bar + prompts, shared by My Cries and the feed's Mine tab.
 * The screens own the selection state and the post-apply list updates; this
 * module owns the bar UI, the visibility menu and the delete confirmation.
 */
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import type { Cry } from '../lib/storage';
import { UiIcon } from './UiIcon';
import { ActionSheet } from './ActionSheet';
import { confirm } from '../lib/dialogs';
import { themedStyles } from '../lib/themes';

export type CryVisibility = NonNullable<Cry['visibility']>;

export const CRY_VISIBILITY_OPTIONS: { value: CryVisibility; icon: string; label: string; hint: string }[] = [
  { value: 'everyone',      icon: 'globe',  label: 'Everyone',      hint: 'Anyone on Teardrop' },
  { value: 'followers',     icon: 'users',  label: 'Friends',       hint: 'People you follow who follow you back' },
  { value: 'close_friends', icon: 'lock',   label: 'Close friends', hint: 'Only the ones you picked' },
  { value: 'only_me',       icon: 'eyeOff', label: 'Only me',       hint: 'Private, nobody else sees it' },
];

export function visibilityLabel(v: CryVisibility): string {
  return CRY_VISIBILITY_OPTIONS.find(o => o.value === v)?.label ?? v;
}

/** "Who can see these cries?" menu → onPick with the chosen level. */
export function BulkVisibilitySheet({ visible, count, onPick, onClose }: {
  visible: boolean;
  count: number;
  onPick: (v: CryVisibility) => void;
  onClose: () => void;
}) {
  return (
    <ActionSheet
      visible={visible}
      onClose={onClose}
      title={count === 1 ? 'Who can see this cry?' : 'Who can see these cries?'}
      subtitle={`${count} ${count === 1 ? 'cry' : 'cries'} selected`}
      actions={CRY_VISIBILITY_OPTIONS.map(o => ({
        icon: o.icon, label: o.label, hint: o.hint, onPress: () => onPick(o.value),
      }))}
    />
  );
}

/** Destructive confirm for bulk delete. */
export async function promptBulkDelete(count: number, onConfirm: () => void) {
  const yes = await confirm({
    title: count === 1 ? 'Delete this cry?' : `Delete ${count} cries?`,
    message: `${count === 1 ? 'It' : 'They'} will be gone for good, with any photos and voice notes.`,
    action: 'Delete', cancel: count === 1 ? 'Keep it' : 'Keep them', icon: 'trash',
  });
  if (yes) onConfirm();
}

export function BulkActionsBar({ count, applying, onChangeVisibility, onDelete }: {
  count: number;
  applying: boolean;
  onChangeVisibility: () => void;
  onDelete: () => void;
}) {
  const s = useS();
  const disabled = count === 0 || applying;
  return (
    <View style={s.bar}>
      <Text style={s.count} numberOfLines={1}>
        {count} {count === 1 ? 'cry' : 'cries'}
      </Text>
      <TouchableOpacity
        style={[s.deleteBtn, disabled && { opacity: 0.4 }]}
        onPress={onDelete}
        disabled={disabled}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Delete selected cries"
      >
        <View style={s.deleteRow}>
          <UiIcon name="trash" size={15} color="#ef4444" />
          <Text style={s.deleteTxt} numberOfLines={1}>Delete</Text>
        </View>
      </TouchableOpacity>
      <TouchableOpacity
        style={[s.visBtn, disabled && { opacity: 0.4 }]}
        onPress={onChangeVisibility}
        disabled={disabled}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Change visibility of selected cries"
      >
        {applying
          ? <ActivityIndicator size="small" color="#0d1117" />
          : <Text style={s.visTxt} numberOfLines={1}>Change visibility</Text>}
      </TouchableOpacity>
    </View>
  );
}

const useS = themedStyles(accent => ({
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 16, paddingVertical: 12,
    borderTopWidth: 1, borderTopColor: '#1f2937', backgroundColor: '#111827',
  },
  count: { flex: 1, flexShrink: 1, color: '#94a3b8', fontSize: 13, fontVariant: ['tabular-nums'] },
  deleteBtn: {
    borderWidth: 1, borderColor: '#ef4444', borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: 9,
  },
  deleteTxt: { color: '#ef4444', fontSize: 15, fontWeight: '700' },
  deleteRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  visBtn: {
    backgroundColor: accent, borderRadius: 20,
    paddingHorizontal: 16, paddingVertical: 10,
  },
  visTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700' },
}));
