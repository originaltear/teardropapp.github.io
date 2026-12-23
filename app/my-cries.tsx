/**
 * Full-screen list of the current user's cries.
 * Navigated to from the Profile tab when tapping "Cries".
 */
import { useState, useCallback, useMemo } from 'react';
import {
  View, Text, FlatList, TouchableOpacity,
  Modal, ScrollView, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { loadCries, withEarly, deleteCry, deleteCries, updateCriesVisibility, Cry } from '../lib/storage';
import { isQuickLog } from '../lib/quick-log';
import { TagPills } from '../components/TagPills';
import {
  BulkActionsBar, BulkVisibilitySheet, promptBulkDelete,
  visibilityLabel, CRY_VISIBILITY_OPTIONS, type CryVisibility,
} from '../components/BulkActionsBar';
import { emotionById } from '../lib/emotions';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Drops } from '../components/Drops';
import { EmotionIcon, Tear } from '../components/EmotionIcon';
import { UiIcon } from '../components/UiIcon';
import { AudioPlayer } from '../components/AudioPlayer';
import { CryPhoto } from '../components/CryPhoto';
import { confirm, notice, done } from '../lib/dialogs';
import { timeAgo, fullDateTime } from '../lib/format';
import { placeLabel } from '../lib/city';
import { warning, success, selection } from '../lib/haptics';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { themedStyles, useTheme } from '../lib/themes';

// ─── Detail sheet ─────────────────────────────────────────────────────────────

function DetailModal({ cry, onClose, onDelete, onEdit }: {
  cry: Cry;
  onClose: () => void;
  onDelete: (id: string) => void;
  onEdit: () => void;
}) {
  const s = useS();
  const emotion = emotionById(cry.emotion);
  const [deleting, setDeleting] = useState(false);

  async function confirmDelete() {
    const extras = [cry.photoUri && 'photo', cry.audioUri && 'voice note'].filter(Boolean).join(' and ');
    const yes = await confirm({
      title: 'Delete this cry?',
      message: `It will be gone for good${extras ? `, with its ${extras}` : ''}.`,
      action: 'Delete', cancel: 'Keep it', icon: 'trash',
    });
    if (!yes) return;
    warning();
    setDeleting(true);
    const ok = await deleteCry(cry.id);
    setDeleting(false);
    if (!ok) {
      notice('Not deleted', "We couldn't reach Teardrop, so this cry is still there. Try again when you're online.", { icon: 'wifiOff' });
      return;
    }
    onDelete(cry.id);
    onClose();
  }

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={onClose} />
      <SafeAreaView edges={['bottom']} style={s.sheet}>
        <View style={s.handle} />
        <View style={s.sheetTop}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <TouchableOpacity onPress={onEdit} style={s.editBtn} accessibilityRole="button" accessibilityLabel="Edit this cry">
              <View style={s.iconRow}>
                <UiIcon name="pencil" size={15} color="#94a3b8" />
                <Text style={s.editTxt}>Edit</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity onPress={confirmDelete} disabled={deleting} style={s.deleteBtn}>
              {deleting
                ? <ActivityIndicator size="small" color="#ef4444" />
                : <View style={s.iconRow}>
                    <UiIcon name="trash" size={15} color="#ef4444" />
                    <Text style={s.deleteTxt}>Delete</Text>
                  </View>}
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close">
            <UiIcon name="x" size={18} color={TEXT_TERTIARY} />
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }} showsVerticalScrollIndicator={false}>
          <View style={s.emotionHead}>
            <EmotionIcon emotion={cry.emotion} size={64} label={emotion?.label ?? cry.emotion} />
            <Text style={[s.emotionLabel, { color: emotion?.color ?? '#6fe0e6' }]}>{emotion?.label ?? cry.emotion}</Text>
          </View>
          <Text style={s.dateLabel}>
            {[fullDateTime(cry.createdAt), placeLabel(cry.placeName, cry.countryCode, cry.country)].filter(Boolean).join('\n')}
          </Text>
          <Drops intensity={cry.intensity} color={emotion?.color} />
          <TagPills tags={cry.tags} />
          {cry.photoUri ? <CryPhoto uri={cry.photoUri} style={s.photo} /> : null}
          {cry.note
            ? <View style={s.noteBox}><Text style={s.noteText}>{cry.note}</Text></View>
            : <Text style={s.noNote}>No note</Text>}
          {cry.audioUri ? <AudioPlayer uri={cry.audioUri} /> : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────

type CryFilter = 'all' | 'quick' | 'shared';

const isShared = (c: Cry) => !!c.visibility && c.visibility !== 'only_me';

export default function MyCriesScreen() {
  const s = useS();
  const { theme: { accent } } = useTheme();
  const router = useRouter();
  // Opened from Visibility to go through what others can see: only those cries,
  // ready to be picked, each saying who it is shared with.
  const reviewing = useLocalSearchParams<{ shared?: string }>().shared === '1';
  const [cries, setCries] = useState<Cry[]>([]);
  const [selected, setSelected] = useState<Cry | null>(null);
  const [filter, setFilter] = useState<CryFilter>(reviewing ? 'shared' : 'all');
  const [oldestFirst, setOldestFirst] = useState(false);
  // Bulk-select mode: tap rows to mark them, then change visibility for all
  const [selectMode, setSelectMode] = useState(reviewing);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [visibilityMenu, setVisibilityMenu] = useState(false);

  // False until the first answer, so an unread list is not called empty.
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(() => {
    loadCries(early => { setCries(p => withEarly(p, early)); setLoaded(true); }).then(c => { setCries(c); setLoaded(true); });
  }, []);
  useFocusEffect(reload);

  const sharedCount = useMemo(() => cries.filter(isShared).length, [cries]);
  const quickCount = useMemo(() => cries.filter(isQuickLog).length, [cries]);

  const displayCries = useMemo(() => {
    const list = filter === 'quick' ? cries.filter(isQuickLog) : filter === 'shared' ? cries.filter(isShared) : cries;
    // loadCries returns newest first — flip a copy when sorting oldest first
    return oldestFirst ? [...list].reverse() : list;
  }, [cries, filter, oldestFirst]);

  function handleDelete(id: string) {
    setCries(prev => prev.filter(c => c.id !== id));
    setSelected(null);
  }

  // ── Bulk-select helpers ────────────────────────────────────────────────────

  function enterSelectMode(initialId?: string) {
    selection();
    setSelectMode(true);
    setSelectedIds(initialId ? new Set([initialId]) : new Set());
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  function toggleSelectId(id: string) {
    selection();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function applyBulkVisibility(visibility: CryVisibility) {
    const ids = [...selectedIds];
    setApplying(true);
    const ok = await updateCriesVisibility(ids, visibility);
    setApplying(false);
    if (!ok) {
      warning();
      notice('Could not update', 'Who can see it has not changed. Check your connection and try again.');
      return;
    }
    success();
    const idSet = new Set(ids);
    setCries(prev => prev.map(c => (idSet.has(c.id) ? { ...c, visibility } : c)));
    if (reviewing) setSelectedIds(new Set());   // there may be more to go through
    else exitSelectMode();
    reload();   // their photos may have a new address
    done(`${ids.length === 1 ? 'Now' : `${ids.length} cries now`} visible to: ${visibilityLabel(visibility)}`);
  }

  async function applyBulkDelete() {
    const ids = [...selectedIds];
    setApplying(true);
    const ok = await deleteCries(ids);
    setApplying(false);
    if (!ok) {
      warning();
      notice('Could not delete', 'Nothing was deleted. Check your connection and try again.');
      return;
    }
    success();
    const idSet = new Set(ids);
    setCries(prev => prev.filter(c => !idSet.has(c.id)));
    exitSelectMode();
  }

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} style={s.backBtn} accessibilityRole="button" accessibilityLabel="Go back">
          <Text style={s.backTxt}>←</Text>
        </TouchableOpacity>
        <Text style={s.title}>My Cries</Text>
        {selectMode ? (
          <TouchableOpacity onPress={exitSelectMode} hitSlop={8}>
            <Text style={s.selectBtnTxt}>Cancel</Text>
          </TouchableOpacity>
        ) : (
          <>
            {cries.length > 0 && (
              <TouchableOpacity onPress={() => enterSelectMode()} hitSlop={8}>
                <Text style={s.selectBtnTxt}>Select</Text>
              </TouchableOpacity>
            )}
            <Text style={s.count}>{displayCries.length}</Text>
          </>
        )}
      </View>

      {/* Filter + sort — quick logs are bare cries waiting for details */}
      <View style={s.filterRow}>
        <TouchableOpacity
          style={[s.filterChip, filter === 'all' && s.filterChipActive]}
          onPress={() => setFilter('all')}
        >
          <Text style={[s.filterChipTxt, filter === 'all' && s.filterChipTxtActive]}>All</Text>
        </TouchableOpacity>
        {reviewing ? (
          <TouchableOpacity
            style={[s.filterChip, filter === 'shared' && s.filterChipActive]}
            onPress={() => setFilter('shared')}
          >
            <Text style={[s.filterChipTxt, filter === 'shared' && s.filterChipTxtActive]}>Shared ({sharedCount})</Text>
          </TouchableOpacity>
        ) : <TouchableOpacity
          style={[s.filterChip, filter === 'quick' && s.filterChipActive]}
          onPress={() => setFilter('quick')}
        >
          <View style={s.iconRow}>
            <UiIcon name="zap" size={14} color={filter === 'quick' ? '#0d1117' : '#94a3b8'} />
            <Text style={[s.filterChipTxt, filter === 'quick' && s.filterChipTxtActive]}>
              Quick logs{quickCount > 0 ? ` (${quickCount})` : ''}
            </Text>
          </View>
        </TouchableOpacity>}
        <View style={{ flex: 1 }} />
        <TouchableOpacity
          style={s.sortBtn}
          onPress={() => setOldestFirst(v => !v)}
          accessibilityRole="button"
          accessibilityLabel={oldestFirst ? 'Sorted oldest first' : 'Sorted newest first'}
        >
          <Text style={s.sortTxt}>{oldestFirst ? '↑ Oldest' : '↓ Newest'}</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={displayCries}
        keyExtractor={c => c.id}
        renderItem={({ item: cry }) => {
          const emotion = emotionById(cry.emotion);
          const color = emotion?.color ?? '#6fe0e6';
          const checked = selectedIds.has(cry.id);
          return (
            <TouchableOpacity
              style={[s.row, selectMode && checked && s.rowSelected]}
              onPress={() => (selectMode ? toggleSelectId(cry.id) : setSelected(cry))}
              onLongPress={() => { if (!selectMode) enterSelectMode(cry.id); }}
              delayLongPress={350}
              activeOpacity={0.75}
            >
              {selectMode && (
                <View style={[s.checkCircle, checked && s.checkCircleOn]}>
                  {checked && <UiIcon name="check" size={14} color="#0d1117" strokeWidth={3} />}
                </View>
              )}
              <EmotionIcon emotion={cry.emotion} size={46} label={emotion?.label ?? cry.emotion} />
              <View style={{ flex: 1, gap: 4 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={[s.emotionName, { color }]}>{emotion?.label ?? cry.emotion}</Text>
                  <Text style={s.time}>{timeAgo(cry.createdAt)}</Text>
                </View>
                <View style={s.dropsRow}>
                  <Drops intensity={cry.intensity} color={emotion?.color} />
                  {selectMode && cry.visibility ? (
                    <View style={s.iconRow}>
                      <UiIcon name={CRY_VISIBILITY_OPTIONS.find(o => o.value === cry.visibility)?.icon ?? 'lock'} size={13} color={TEXT_SECONDARY} />
                      <Text style={s.sharedWith}>{visibilityLabel(cry.visibility)}</Text>
                    </View>
                  ) : null}
                </View>
                {cry.note ? <Text style={s.noteSnippet} numberOfLines={1}>{cry.note}</Text> : null}
                {(cry.photoUri || cry.audioUri) ? (
                  <View style={{ flexDirection: 'row', gap: 4 }}>
                    {cry.photoUri ? <UiIcon name="camera" size={12} color={TEXT_TERTIARY} /> : null}
                    {cry.audioUri ? <UiIcon name="mic" size={12} color={TEXT_TERTIARY} /> : null}
                  </View>
                ) : null}
                {isQuickLog(cry) && (
                  <View style={s.quickBadgeRow}>
                    <UiIcon name="pencil" size={11} color="#eab308" />
                    <Text style={s.quickBadge}>no details yet · tap to add</Text>
                  </View>
                )}
              </View>
            </TouchableOpacity>
          );
        }}
        ItemSeparatorComponent={() => <View style={s.sep} />}
        contentContainerStyle={cries.length === 0 ? s.emptyWrap : undefined}
        ListEmptyComponent={!loaded ? (
          // Not "No cries yet": we do not know that before the answer is in.
          <View style={s.empty}><ActivityIndicator color={accent} /></View>
        ) : (
          <View style={s.empty}>
            <View style={{ opacity: 0.3 }}>
              {filter === 'quick'
                ? <UiIcon name="zap" size={48} color="#94a3b8" strokeWidth={1.6} />
                : <Tear size={48} filled={false} color="#94a3b8" />}
            </View>
            <Text style={s.emptyTxt}>{filter === 'quick' ? 'No quick logs' : filter === 'shared' ? 'Nothing is shared' : 'No cries yet'}</Text>
            <Text style={s.emptySub}>
              {filter === 'quick'
                ? 'Every cry has details. Nice! Quick logs from the map land here.'
                : filter === 'shared' ? 'Only you can see your cries.'
                : 'Go to the Map tab and tap + to log your first cry.'}
            </Text>
          </View>
        )}
      />

      {/* Bulk action bar — visibility + delete for everything selected */}
      {selectMode && (
        <BulkActionsBar
          count={selectedIds.size}
          applying={applying}
          onChangeVisibility={() => setVisibilityMenu(true)}
          onDelete={() => promptBulkDelete(selectedIds.size, applyBulkDelete)}
        />
      )}
      <BulkVisibilitySheet
        visible={visibilityMenu}
        count={selectedIds.size}
        onPick={applyBulkVisibility}
        onClose={() => setVisibilityMenu(false)}
      />

      {selected && (
        <DetailModal
          cry={selected}
          onClose={() => setSelected(null)}
          onDelete={handleDelete}
          onEdit={() => {
            const id = selected.id;
            setSelected(null);
            router.push(`/log-cry?editId=${id}`);
          }}
        />
      )}
    </SafeAreaView>
  );
}

const useS = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  backTxt: { color: accent, fontSize: 20 },
  title: { flex: 1, color: '#e2e8f0', fontSize: 20, fontWeight: '700' },
  count: { color: TEXT_TERTIARY, fontSize: 15, fontVariant: ['tabular-nums'] },

  dropsRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sharedWith: { color: TEXT_SECONDARY, fontSize: 13 },
  filterRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  filterChip: {
    paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16,
    borderWidth: 1, borderColor: '#1f2937', backgroundColor: '#111827',
  },
  filterChipActive: { borderColor: accent, backgroundColor: accent + '10' },
  filterChipTxt: { color: TEXT_TERTIARY, fontSize: 13, fontWeight: '600' },
  filterChipTxtActive: { color: accent },
  sortBtn: { paddingHorizontal: 10, paddingVertical: 6 },
  sortTxt: { color: TEXT_TERTIARY, fontSize: 13 },

  quickBadge: { color: '#eab308', fontSize: 11 },
  quickBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },

  // Bulk select
  selectBtnTxt: { color: accent, fontSize: 15, fontWeight: '600' },
  rowSelected: { backgroundColor: accent + '10' },
  checkCircle: {
    width: 22, height: 22, borderRadius: 11, alignSelf: 'center',
    borderWidth: 2, borderColor: '#374151',
    alignItems: 'center', justifyContent: 'center',
  },
  checkCircleOn: { borderColor: accent, backgroundColor: accent },

  row: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  emotionName: { fontSize: 15, fontWeight: '600' },
  iconRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  time: { color: TEXT_TERTIARY, fontSize: 11, fontVariant: ['tabular-nums'] },
  noteSnippet: { color: TEXT_SECONDARY, fontSize: 13 },
  sep: { height: 1, backgroundColor: '#1f2937', marginLeft: 72 },

  emptyWrap: { flexGrow: 1, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: 10, paddingHorizontal: 40 },
  emptyTxt: { color: TEXT_SECONDARY, fontSize: 17, fontWeight: '600' },
  emptySub: { color: TEXT_SECONDARY, fontSize: 13, textAlign: 'center', lineHeight: 20 },

  backdrop: { flex: 1 },
  sheet: {
    backgroundColor: '#111827', maxHeight: '90%',
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    borderTopWidth: 1, borderColor: '#1f2937',
  },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: '#374151', alignSelf: 'center', marginTop: 12 },
  sheetTop: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  deleteBtn: { paddingVertical: 4, paddingHorizontal: 8 },
  deleteTxt: { color: '#ef4444', fontSize: 15, fontWeight: '600' },
  editBtn: { paddingVertical: 4, paddingHorizontal: 8 },
  editTxt: { color: '#94a3b8', fontSize: 15, fontWeight: '600' },
  emotionHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  emotionLabel: { fontSize: 17, fontWeight: '700' },
  dateLabel: { color: TEXT_TERTIARY, fontSize: 13, fontVariant: ['tabular-nums'] },
  photo: { width: '100%', height: 180, borderRadius: 12, backgroundColor: '#0d1117' },
  noteBox: { backgroundColor: '#0d1117', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#1f2937' },
  noteText: { color: '#94a3b8', fontSize: 15, lineHeight: 20 },
  noNote: { color: TEXT_TERTIARY, fontSize: 13 },
  audioBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#0d1117', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, borderWidth: 1, borderColor: accent },
  audioIcon: { fontSize: 17, color: accent },
  audioTxt: { color: accent, fontSize: 15, fontWeight: '500' },
}));
