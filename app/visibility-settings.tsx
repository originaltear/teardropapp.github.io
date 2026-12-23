/**
 * Visibility settings.
 *
 * Split out of the Settings tab because the number of these kept growing and
 * they were competing for attention with vibration and theme colours. They are
 * the settings people actually care about getting right, so they get a page
 * where each one can say what it does.
 */
import { useCallback, useState } from 'react';
import { View, Text, ScrollView, Modal, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useTheme } from '../lib/themes';
import { useAuth } from '../lib/auth';
import {
  getProfileSettings, updateProfileSettings, getBlockedUsers,
  ProfileSettings, BlockedUser,
} from '../lib/social';
import {
  SubScreen, SectionLabel, SettingsGroup, SettingsRow, ToggleRow,
} from '../components/SettingsRows';
import { UiIcon } from '../components/UiIcon';
import { Unreachable } from '../components/Unreachable';
import { done, notice } from '../lib/dialogs';
import { ActionSheet } from '../components/ActionSheet';
import { loadCries, updateCriesVisibility } from '../lib/storage';
import { TEXT_TERTIARY } from '../lib/colors';

const VISIBILITY_LABELS: Record<ProfileSettings['profile_visibility'], string> = {
  everyone:  'Everyone',
  followers: 'Friends only (mutual follows)',
  only_me:   'Only me',
};

const VISIBILITY_ICONS: Record<ProfileSettings['profile_visibility'], string> = {
  everyone: 'globe', followers: 'users', only_me: 'lock',
};

const VISIBILITY_HINTS: Record<ProfileSettings['profile_visibility'], string> = {
  everyone:  'Anyone can open your profile and see your cries.',
  followers: 'Only people you follow who also follow you back.',
  only_me:   'Nobody else can open your profile.',
};

export default function VisibilitySettingsScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const { theme: { accent } } = useTheme();

  const [visibility, setVisibility] = useState<ProfileSettings['profile_visibility']>('everyone');
  const [allowComments, setAllowComments] = useState(true);
  const [showReactions, setShowReactions] = useState(true);
  const [showFollowLists, setShowFollowLists] = useState(true);
  const [blockedCount, setBlockedCount] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  // Cries others can still see after the profile was closed.
  const [shared, setShared] = useState<string[]>([]);
  const [sharedMenu, setSharedMenu] = useState(false);
  // Until the real choices are here nothing is shown: a guess on this page
  // reads as "this is how you are protected".
  const [state, setState] = useState<'loading' | 'failed' | 'ready'>('loading');

  const load = useCallback(() => {
    if (!session) return;
    (async () => {
      const [settings, blocked] = await Promise.all([
        getProfileSettings(),
        getBlockedUsers().catch(() => null),
      ]);
      if (settings) {
        setVisibility(settings.profile_visibility);
        setAllowComments(settings.allow_comments);
        setShowReactions(settings.show_reactions);
        setShowFollowLists(settings.show_follow_lists);
      }
      setState(prev => (settings || prev === 'ready' ? 'ready' : 'failed'));
      if (blocked) setBlockedCount(blocked.length);
    })();
  }, [session]);
  useFocusEffect(load);

  /** Shows the change at once, and takes it back if it was not saved. */
  async function save(change: Partial<ProfileSettings>, undo: () => void): Promise<boolean> {
    if (await updateProfileSettings(change)) return true;
    undo();
    notice('Not saved', "Your setting has not changed. Check your connection and try again.", { icon: 'wifiOff' });
    return false;
  }

  /**
   * "Only me" closes the profile, not what was shared before it. Those cries
   * stay in the feed and on the map, which is not what most would expect.
   */
  async function offerToHideCries() {
    const ids = (await loadCries()).filter(c => c.visibility && c.visibility !== 'only_me').map(c => c.id);
    setShared(ids);
    setSharedMenu(ids.length > 0);
  }

  async function hideShared() {
    if (await updateCriesVisibility(shared, 'only_me')) {
      done(shared.length === 1 ? 'Only you can see it now' : 'Only you can see them now');
    } else {
      notice('Not hidden', 'Others can still see them. Check your connection and try again.', { icon: 'wifiOff' });
    }
  }

  // Saved as they are touched — a Save button on a screen of switches is a way
  // to lose someone's privacy choice to a forgotten tap.
  async function pick(v: ProfileSettings['profile_visibility']) {
    const before = visibility;
    setVisibility(v);
    setPicking(false);
    if (await save({ profile_visibility: v }, () => setVisibility(before)) && v === 'only_me') offerToHideCries();
  }

  if (state !== 'ready') {
    return (
      <SubScreen title="Visibility">
        <Unreachable loading={state === 'loading'} onRetry={() => { setState('loading'); load(); }} />
      </SubScreen>
    );
  }

  const one = shared.length === 1;

  return (
    <SubScreen title="Visibility">
      <ActionSheet
        visible={sharedMenu}
        onClose={() => setSharedMenu(false)}
        title={one ? 'Hide the cry you shared too?' : `Hide the ${shared.length} cries you shared too?`}
        subtitle={`Your profile is closed, but the people you shared ${one ? 'it' : 'them'} with can still see ${one ? 'it' : 'them'} in the feed and on the map.`}
        actions={[
          { icon: 'lock', label: one ? 'Hide it' : 'Hide them all', hint: `Only you can see ${one ? 'it' : 'them'}`, onPress: hideShared },
          { icon: 'list', label: one ? 'Look at it first' : 'Choose which ones', hint: 'Decide who can see each cry', onPress: () => router.push('/my-cries?shared=1') },
        ]}
        cancel="Keep sharing"
      />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <SectionLabel text="Your profile" />
        <SettingsGroup>
          <SettingsRow
            label="Who can see my profile"
            value={VISIBILITY_LABELS[visibility]}
            onPress={() => setPicking(true)}
          />
          <ToggleRow
            label="Show my followers and following"
            hint="Others can open the lists. Counts stay visible either way."
            value={showFollowLists}
            onChange={v => { setShowFollowLists(v); save({ show_follow_lists: v }, () => setShowFollowLists(!v)); }}
          />
        </SettingsGroup>

        <SectionLabel text="Your cries" />
        <SettingsGroup>
          <ToggleRow
            label="Allow comments"
            hint="Turning this off hides the comment box on all your cries."
            value={allowComments}
            onChange={v => { setAllowComments(v); save({ allow_comments: v }, () => setAllowComments(!v)); }}
          />
          <ToggleRow
            label="Show who reacted"
            hint="Others can see who liked or hugged. Counts stay visible either way."
            value={showReactions}
            onChange={v => { setShowReactions(v); save({ show_reactions: v }, () => setShowReactions(!v)); }}
          />
        </SettingsGroup>

        <SectionLabel text="People" />
        <SettingsGroup>
          <SettingsRow
            label="Close Friends"
            value="Manage list ›"
            onPress={() => router.push('/close-friends')}
          />
          <SettingsRow
            label="Blocked users"
            value={blockedCount === null ? '›' : blockedCount > 0 ? `${blockedCount} blocked` : 'None'}
            onPress={() => router.push('/blocked-users')}
          />
        </SettingsGroup>

        <Text style={s.footnote}>
          Blocking is immediate and needs no reason. A blocked person disappears from your
          feed and the map, and cannot see or reach you.
        </Text>
      </ScrollView>

      <Modal visible={picking} transparent animationType="fade" onRequestClose={() => setPicking(false)}>
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={() => setPicking(false)}>
          <View style={s.picker}>
            <Text style={s.pickerTitle}>Who can see my profile</Text>
            {(Object.keys(VISIBILITY_LABELS) as ProfileSettings['profile_visibility'][]).map(v => (
              <TouchableOpacity key={v} style={s.pickerRow} onPress={() => pick(v)} activeOpacity={0.7}>
                <UiIcon name={VISIBILITY_ICONS[v]} size={18} color={visibility === v ? accent : TEXT_TERTIARY} />
                <View style={{ flex: 1 }}>
                  <Text style={s.pickerLabel}>{VISIBILITY_LABELS[v]}</Text>
                  <Text style={s.pickerHint}>{VISIBILITY_HINTS[v]}</Text>
                </View>
                {visibility === v && <UiIcon name="check" size={18} color={accent} />}
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>
    </SubScreen>
  );
}

const s = StyleSheet.create({
  footnote: {
    color: TEXT_TERTIARY, fontSize: 13, lineHeight: 18,
    paddingHorizontal: 20, paddingTop: 18,
  },
  backdrop: { flex: 1, backgroundColor: '#000000cc', justifyContent: 'center', padding: 24 },
  picker: { backgroundColor: '#111827', borderRadius: 16, paddingVertical: 8 },
  pickerTitle: {
    color: TEXT_TERTIARY, fontSize: 11,
    letterSpacing: 1, textTransform: 'uppercase',
    paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8,
  },
  pickerRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 20, paddingVertical: 12, gap: 12,
  },
  pickerLabel: { color: '#e2e8f0', fontSize: 15 },
  pickerHint: { color: TEXT_TERTIARY, fontSize: 13, marginTop: 3 },
});
