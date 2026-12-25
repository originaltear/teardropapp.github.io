import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity,
  TextInput, Platform, Modal, Switch,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { loadCries, withEarly, Cry } from '../../lib/storage';
import { countCountries } from '../../lib/countries';
import { loadProfile, saveProfile, seenProfile, rememberProfile, uploadAvatar, Profile, DEFAULT_PROFILE } from '../../lib/profile';
import { useRouter } from 'expo-router';
import { useAuth } from '../../lib/auth';
import { getProfileStats } from '../../lib/social';
import {
  checkAndSaveAchievements, getUnlockedAchievements,
  getEarnedTears, setSelectedTears, ACHIEVEMENTS, getTearInfo, CRYSTAL_TEAR, MAX_SHOWN_TEARS,
} from '../../lib/achievements';
import { TearsBadge } from '../../components/TearsBadge';
import { Photo } from '../../components/Photo';
import { useAchievementToast } from '../../components/AchievementToastProvider';
import {
  isWrappedEnabled, wasWrappedEnabled, currentWrappedYear, criesInYear, MIN_CRIES_FOR_WRAPPED,
} from '../../lib/wrapped';
import { monthName, pastMonths } from '../../lib/month';
import { useFeature } from '../../lib/flags';
import { TearProgress } from '../../components/TearProgress';
import { supabase } from '../../lib/supabase';
import { UiIcon } from '../../components/UiIcon';
import { notice, openSettingsNotice } from '../../lib/dialogs';
import { ActionSheet } from '../../components/ActionSheet';
import { Tear } from '../../components/EmotionIcon';
import { AchievementIcon } from '../../components/AchievementIcon';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../../lib/colors';
import { themedStyles, useTheme } from '../../lib/themes';
import { lockAvailable, outside, useLock } from '../../lib/lock';

const LOCK_CARD_KEY = 'teardrop_lock_card';

// ─── Avatar ───────────────────────────────────────────────────────────────────

function Avatar({ uri, size = 88 }: { uri?: string; size?: number }) {
  const { theme: { accent } } = useTheme();
  if (uri) {
    return (
      <Photo
        uri={uri}
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#1f2937' }}
      />
    );
  }
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2,
      backgroundColor: accent, alignItems: 'center', justifyContent: 'center',
    }}>
      <Tear size={size * 0.5} filled color="#0d1117" />
    </View>
  );
}

// ─── Edit modal ───────────────────────────────────────────────────────────────

function EditModal({ profile, earnedTears, selectedTears: initTears, onSave, onClose }: {
  profile: Profile;
  earnedTears: string[];
  selectedTears: string[];
  onSave: (p: Profile, tears: string[]) => void;
  onClose: () => void;
}) {
  const ls = useLs();
  const { theme: { accent } } = useTheme();
  const [name, setName] = useState(profile.displayName);
  const [bio, setBio] = useState(profile.bio);
  const [avatarUri, setAvatarUri] = useState(profile.avatarUri);
  const [chosenTears, setChosenTears] = useState<string[]>(initTears);
  const hasCrystal = earnedTears.includes(CRYSTAL_TEAR);
  const showsCrystal = chosenTears.includes(CRYSTAL_TEAR);
  const earned = earnedTears.filter(t => t !== CRYSTAL_TEAR);
  const chosenEarned = chosenTears.filter(t => t !== CRYSTAL_TEAR);
  const [saving, setSaving] = useState(false);
  const [photoMenu, setPhotoMenu] = useState(false);

  async function pickFromSource(source: 'camera' | 'library') {
    if (source === 'camera') {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') { openSettingsNotice('Camera is off', "Allow the camera in your phone's settings to take a photo.", 'camera'); return; }
      const res = await outside(() => ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.8, allowsEditing: true, aspect: [1, 1] }));
      if (!res.canceled) setAvatarUri(res.assets[0].uri);
    } else {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') { openSettingsNotice('Photos are off', "Allow photos in your phone's settings to choose one.", 'image'); return; }
      const res = await outside(() => ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.8, allowsEditing: true, aspect: [1, 1] }));
      if (!res.canceled) setAvatarUri(res.assets[0].uri);
    }
  }

  return (
    // In a Modal, like every other sheet in the app. Rendered inline it filled
    // only the tab screen, which stops above the tab bar, and automaticOffset
    // then lifted the sheet by that bar's height and left a dead band under it
    // with the last line of content clipped. Measured on a device: the screen
    // area ended at 2144 of 2340 pixels and the sheet stopped at 1942.
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={ls.overlay}>
      <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
      <KeyboardAvoidingView behavior="padding" automaticOffset style={ls.sheetLimit}>
        <SafeAreaView edges={['bottom']} style={ls.sheet}>
          <View style={ls.handle} />
          <View style={ls.sheetHeader}>
            <TouchableOpacity onPress={onClose}><Text style={ls.cancel}>Cancel</Text></TouchableOpacity>
            <Text style={ls.sheetTitle}>Edit Profile</Text>
            <TouchableOpacity
              disabled={saving}
              onPress={async () => {
                setSaving(true);
                let finalUri: string | undefined = undefined;
                if (avatarUri) {
                  const uploaded = await uploadAvatar(avatarUri);
                  if (!uploaded) {
                    // Don't persist a local file:// path — it breaks on reinstall.
                    setSaving(false);
                    notice('Photo not uploaded', 'Check your connection and try again.');
                    return;
                  }
                  finalUri = uploaded;
                }
                await onSave(
                  { ...profile, displayName: name.trim() || 'You', bio: bio.trim(), avatarUri: finalUri },
                  chosenTears
                );
                setSaving(false);
              }}
            >
              <Text style={[ls.saveBtn, saving && { opacity: 0.5 }]}>{saving ? 'Saving…' : 'Save'}</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ padding: 20, gap: 8, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
            {/* Avatar */}
            <View style={{ alignItems: 'center', gap: 12, marginBottom: 8 }}>
              <Avatar uri={avatarUri} size={88} />
              <TouchableOpacity style={ls.changePhotoBtn} onPress={() => setPhotoMenu(true)} activeOpacity={0.8}>
                <Text style={ls.changePhotoTxt}>Change Photo</Text>
              </TouchableOpacity>
            </View>

            <Text style={ls.label}>Display name</Text>
            <TextInput
              style={ls.input} value={name} onChangeText={setName}
              placeholder="Your name" placeholderTextColor={TEXT_TERTIARY} maxLength={40}
            />
            <Text style={ls.label}>Bio <Text style={{ color: TEXT_TERTIARY }}>(optional)</Text></Text>
            <TextInput
              style={[ls.input, { height: 80 }]} value={bio} onChangeText={setBio}
              placeholder="A few words about you…" placeholderTextColor={TEXT_TERTIARY}
              multiline maxLength={150} textAlignVertical="top"
            />

            {/* Tears selector */}
            {earned.length > 0 && (
              <>
                <Text style={ls.label}>My Tears <Text style={{ color: TEXT_TERTIARY }}>(choose up to {MAX_SHOWN_TEARS} to display)</Text></Text>
                <View style={ls.tearsGrid}>
                  {earned.map(tear => {
                    const chosen = chosenTears.includes(tear);
                    const info = getTearInfo(tear);
                    return (
                      <TouchableOpacity
                        key={tear}
                        style={[ls.tearChip, chosen && ls.tearChipActive]}
                        onPress={() =>
                          setChosenTears(prev =>
                            chosen ? prev.filter(t => t !== tear) : chosenEarned.length < MAX_SHOWN_TEARS ? [...prev, tear] : prev
                          )
                        }
                        onLongPress={() => {
                          if (info) notice(info.name, info.howObtained, { icon: info.icon });
                        }}
                        delayLongPress={400}
                      >
                        <UiIcon
                          name={info?.icon ?? 'droplets'}
                          size={24}
                          color={info?.color ?? '#6fe0e6'}
                          strokeWidth={2}
                        />
                        {chosen && (
                          <View style={ls.tearCheck}>
                            <UiIcon name="check" size={11} color="#f2cf6b" strokeWidth={3} />
                          </View>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={ls.tearsHint}>Tap to select · Hold to see how you earned it</Text>
              </>
            )}

            {/* Pro's own mark, beside the earned ones and never instead of one */}
            {hasCrystal && (
              <View style={ls.crystalRow}>
                <UiIcon name="gem" size={22} color={getTearInfo(CRYSTAL_TEAR)!.color} />
                <View style={{ flex: 1 }}>
                  <Text style={ls.crystalTitle}>Crystal Tear</Text>
                  <Text style={ls.crystalSub}>From Teardrop Pro. It has its own place.</Text>
                </View>
                <Switch
                  value={showsCrystal}
                  onValueChange={on => setChosenTears(prev => (on ? [...prev, CRYSTAL_TEAR] : prev.filter(t => t !== CRYSTAL_TEAR)))}
                  trackColor={{ false: '#1f2937', true: accent }}
                  thumbColor="#e2e8f0"
                  accessibilityLabel="Show the Crystal Tear next to your name"
                />
              </View>
            )}
            {chosenTears.length > 0 && (
              <View style={ls.previewRow}>
                <Text style={ls.tearsPreview}>Next to your name:</Text>
                <TearsBadge tears={chosenTears} />
              </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
      </View>
      <ActionSheet
        visible={photoMenu}
        onClose={() => setPhotoMenu(false)}
        title="Profile photo"
        actions={[
          { icon: 'camera', label: 'Take a photo', onPress: () => pickFromSource('camera') },
          { icon: 'image', label: 'Choose from library', onPress: () => pickFromSource('library') },
          ...(avatarUri ? [{ icon: 'trash', label: 'Remove photo', destructive: true, onPress: () => setAvatarUri(undefined) }] : []),
        ]}
      />
    </Modal>
  );
}

// ─── Profile screen ────────────────────────────────────────────────────────────

export default function ProfileScreen() {
  const styles = useStyles();
  const { theme: { accent } } = useTheme();
  const { session } = useAuth();
  const router = useRouter();
  const [profile, setProfile] = useState<Profile>(DEFAULT_PROFILE);
  const [username, setUsername] = useState<string | null>(null);
  const [cries, setCries] = useState<Cry[]>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [stats, setStats] = useState({ cry_count: 0, follower_count: 0, following_count: 0 });
  const [recentAchievements, setRecentAchievements] = useState<{ id: string; unlocked_at: string }[]>([]);
  const [earnedTears, setEarnedTears] = useState<string[]>([]);
  // "Your Year in Tears" ships dark — this stays false until the remote flag
  // (app_config.wrapped_enabled) is turned on, so nothing links to it early.
  const [wrappedOn, setWrappedOn] = useState(false);
  const [selectedTears, setSelectedTearsState] = useState<string[]>([]);
  const { queueAchievements } = useAchievementToast();

  useFocusEffect(useCallback(() => {
    const criesP = loadCries(early => setCries(p => withEarly(p, early))).then(c => { setCries(c); return c; });

    if (!session) {
      // Show a blank guest state — don't leak the previous user's profile
      setProfile(DEFAULT_PROFILE);
      setStats({ cry_count: 0, follower_count: 0, following_count: 0 });
      setUsername(null);
      setEarnedTears([]);
      setSelectedTearsState([]);
      setRecentAchievements([]);
      return;
    }

    // Theirs at once, instead of "You" until the server has answered. Marked
    // unknown so it cannot be edited and saved before that.
    const userId = session.user.id;
    seenProfile(userId).then(s => {
      const { profile: p, username: u, stats: st } = s;
      if (p) setProfile(prev => (prev === DEFAULT_PROFILE ? { ...p, unknown: true } : prev));
      if (u) setUsername(prev => prev ?? u);
      if (st) setStats(prev => (prev.cry_count || prev.follower_count || prev.following_count ? prev : st));
      if (s.selectedTears) setSelectedTearsState(prev => (prev.length ? prev : s.selectedTears!));
      if (s.earnedTears) setEarnedTears(prev => (prev.length ? prev : s.earnedTears!));
      if (s.achievements) setRecentAchievements(prev => (prev.length ? prev : s.achievements!.slice(0, 4)));
    });
    wasWrappedEnabled().then(on => { if (on) setWrappedOn(true); });
    // Keep what is on screen when it cannot be fetched again.
    loadProfile().then(p => setProfile(prev => (p.unknown && prev !== DEFAULT_PROFILE ? { ...prev, unknown: true } : p)));
    isWrappedEnabled().then(setWrappedOn).catch(() => {});

    if (session) {
      // Each keeps what is on screen when it gets no answer.
      getProfileStats(userId).then(s => {
        if (!s) return;
        setStats(s);
        rememberProfile(userId, { stats: s });
      });

      supabase.from('profiles').select('username, selected_tears').eq('id', session.user.id).single()
        .then(({ data, error }) => {
          if (error) {
            setProfile(p => ({ ...p, unknown: true }));
            return;
          }
          rememberProfile(userId, {
            username: data?.username ?? undefined, selectedTears: data?.selected_tears ?? [],
          });
          setUsername(data?.username ?? null);
          setSelectedTearsState(data?.selected_tears ?? []);
        });

      getEarnedTears(userId).then(tears => {
        if (!tears) return;
        setEarnedTears(tears);
        rememberProfile(userId, { earnedTears: tears });
      });

      getUnlockedAchievements(session.user.id).then(list => {
        if (!list) return;
        setRecentAchievements(list.slice(0, 4));
        rememberProfile(userId, { achievements: list });
      });

      criesP.then(c =>
        checkAndSaveAchievements(c, session).then(newOnes => {
          if (newOnes.length > 0) {
            setRecentAchievements(prev => [
              ...newOnes.map(a => ({ id: a.id, unlocked_at: new Date().toISOString() })),
              ...prev,
            ].slice(0, 4));
            queueAchievements(newOnes);
          }
        })
      );
    }
  }, [session]));

  // Editing starts from what is on screen, so without the real profile a save
  // would replace the person's name, bio and photo with blanks.
  function openEdit() {
    if (profile.unknown) {
      notice("You're offline", 'Connect to the internet to edit your profile.', { icon: 'wifiOff' });
      return;
    }
    setEditOpen(true);
  }

  async function handleSave(updated: Profile, newTears: string[]) {
    await saveProfile(updated);
    setProfile(updated);
    if (session) {
      if (await setSelectedTears(session.user.id, newTears)) setSelectedTearsState(newTears);
      else notice('Tears not saved', 'Check your connection and try again.');
    }
    setEditOpen(false);
  }

  // The road to the recap runs through the autumn. Earlier in the year a
  // countdown measured in hundreds of days means nothing; in January the recap
  // is over and the new year has barely started.
  const month = new Date().getMonth();
  const showRoad = !!session && !wrappedOn && month >= 8;
  const yearCount = criesInYear(cries);
  const roadReady = yearCount >= MIN_CRIES_FOR_WRAPPED;

  const countryCount = countCountries(cries);

  const monthOn = useFeature('month_in_tears');
  const lastMonth = monthOn ? pastMonths(cries)[0] : undefined;

  // The lock is offered once there is something to keep, and never again once
  // the card is closed. It is always in Settings.
  const lockOn = useFeature('app_lock');
  const { status: lockStatus } = useLock();
  const [lockCard, setLockCard] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(LOCK_CARD_KEY).then(v => setLockCard(v === null)).catch(() => {});
  }, []);
  const offerLock = lockOn && lockCard && lockStatus === 'off' && cries.length > 0 && lockAvailable();
  const closeLockCard = () => { setLockCard(false); AsyncStorage.setItem(LOCK_CARD_KEY, 'closed').catch(() => {}); };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Profile</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TouchableOpacity onPress={() => router.push('/stats')} style={styles.editBtn} accessibilityRole="button" accessibilityLabel="Statistics">
            <UiIcon name="chartColumn" size={19} color={accent} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => router.push('/calendar')} style={styles.editBtn} accessibilityRole="button" accessibilityLabel="Calendar">
            <UiIcon name="calendar" size={19} color={accent} />
          </TouchableOpacity>
          <TouchableOpacity onPress={openEdit} style={styles.editBtn}>
            <Text style={styles.editTxt}>Edit</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Avatar + name */}
        <View style={styles.avatarSection}>
          <TouchableOpacity onPress={openEdit}>
            <Avatar uri={profile.avatarUri} size={88} />
          </TouchableOpacity>
          <Text style={styles.displayName}>{profile.displayName}</Text>
          {username && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.usernameLabel}>@{username}</Text>
              {selectedTears.length > 0 && <TearsBadge tears={selectedTears} />}
            </View>
          )}
          {profile.bio
            ? <Text style={styles.bio}>{profile.bio}</Text>
            : <TouchableOpacity onPress={openEdit}>
                <Text style={styles.bioPlaceholder}>Add a bio…</Text>
              </TouchableOpacity>
          }
        </View>

        {/* Stats row — Cries · Countries · Following · Followers */}
        <View style={styles.statsRow}>
          <TouchableOpacity style={styles.statCell} onPress={() => router.push('/my-cries')}>
            <Text style={styles.statValue}>{(!profile.unknown && stats.cry_count) || cries.length}</Text>
            <Text style={[styles.statLabel, styles.statTappable]}>Cries</Text>
          </TouchableOpacity>
          <View style={styles.statDivider} />
          <TouchableOpacity style={styles.statCell} onPress={() => router.push('/countries')}>
            <Text style={styles.statValue}>{countryCount}</Text>
            <Text style={[styles.statLabel, styles.statTappable]}>Countries</Text>
          </TouchableOpacity>
          <View style={styles.statDivider} />
          <TouchableOpacity
            style={styles.statCell}
            onPress={() => session && router.push(`/follow-list?userId=${session.user.id}&type=following`)}
          >
            <Text style={styles.statValue}>{stats.following_count}</Text>
            <Text style={[styles.statLabel, session ? styles.statTappable : undefined]}>Following</Text>
          </TouchableOpacity>
          <View style={styles.statDivider} />
          <TouchableOpacity
            style={styles.statCell}
            onPress={() => session && router.push(`/follow-list?userId=${session.user.id}&type=followers`)}
          >
            <Text style={styles.statValue}>{stats.follower_count}</Text>
            <Text style={[styles.statLabel, session ? styles.statTappable : undefined]}>Followers</Text>
          </TouchableOpacity>
        </View>

        {/* "Your Year in Tears" — only rendered once the remote flag is on */}
        {wrappedOn && (
          <TouchableOpacity
            style={styles.wrappedBanner}
            onPress={() => router.push('/wrapped')}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={`Open your ${currentWrappedYear()} year in tears`}
          >
            <UiIcon name="gift" size={26} color={accent} />
            <View style={{ flex: 1 }}>
              <Text style={styles.wrappedTitle}>Your {currentWrappedYear()} in Tears</Text>
              <Text style={styles.wrappedSub}>Your year, wrapped up. Tap to open.</Text>
            </View>
            <Text style={styles.wrappedChevron}>›</Text>
          </TouchableOpacity>
        )}

        {/* Before it opens: how far along this year's recap is. Never shown
            right after a log, and it counts toward the recap, not the crying. */}
        {showRoad && (
          <TouchableOpacity
            style={styles.wrappedBanner}
            onPress={() => router.push('/wrapped')}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={roadReady
              ? `Road to your year in tears, ready, ${yearCount} logged this year`
              : 'Road to your year in tears, opens December 1'}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.wrappedTitle}>Road to Your Year in Tears</Text>
              <Text style={styles.wrappedSub}>
                {roadReady
                  ? "You're all set. See you December 1."
                  : 'Opens December 1'}
              </Text>
            </View>
            <TearProgress count={yearCount} color={accent} size={20} />
          </TouchableOpacity>
        )}

        {/* The newest month that is over. Older ones are chosen on its page. */}
        {lastMonth && (
          <TouchableOpacity
            style={styles.monthBanner}
            onPress={() => router.push('/month')}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={`Open ${monthName(lastMonth.key)} in Tears`}
          >
            <UiIcon name="calendar" size={24} color={accent} />
            <View style={{ flex: 1 }}>
              <Text style={styles.wrappedTitle}>{monthName(lastMonth.key)} in Tears</Text>
              <Text style={styles.wrappedSub}>A look back at your month</Text>
            </View>
            <Text style={styles.wrappedChevron}>›</Text>
          </TouchableOpacity>
        )}

        {/* Two buttons side by side: one inside the other, a screen reader only
            finds the outer one, and the card could not be closed. */}
        {offerLock && (
          <View style={styles.monthBanner}>
            <TouchableOpacity
              style={styles.lockOffer} onPress={() => router.push('/app-lock')}
              activeOpacity={0.85} accessibilityRole="button"
            >
              <UiIcon name="lock" size={24} color={accent} />
              <View style={{ flex: 1 }}>
                <Text style={styles.wrappedTitle}>Keep Teardrop to yourself</Text>
                <Text style={styles.wrappedSub}>Put a code on the app</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={closeLockCard} hitSlop={14}
              accessibilityRole="button" accessibilityLabel="Don't show this again"
            >
              <UiIcon name="x" size={18} color={TEXT_TERTIARY} />
            </TouchableOpacity>
          </View>
        )}

        {/* Recent Achievements */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Achievements</Text>
            <TouchableOpacity onPress={() => router.push('/achievements')}>
              <Text style={styles.sectionAction}>View all →</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.badgeList}>
            {recentAchievements.length === 0 ? (
              <View style={styles.emptyAch}>
                <Text style={styles.emptyAchTxt}>
                  {session
                    ? (cries.length > 0 ? 'Your achievements show up here' : 'Log your first cry to start earning achievements')
                    : 'Sign in to start earning achievements'}
                </Text>
              </View>
            ) : recentAchievements.map(a => {
              const def = ACHIEVEMENTS.find(x => x.id === a.id);
              if (!def) return null;
              return (
                <TouchableOpacity
                  key={a.id}
                  style={styles.badgeRow}
                  onPress={() => router.push('/achievements')}
                  activeOpacity={0.7}
                >
                  <View style={styles.badgeEmoji}><AchievementIcon id={def.id} size={26} emoji={def.emoji} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.badgeName}>{def.title}</Text>
                    <Text style={styles.badgeDesc} numberOfLines={1}>"{def.unlockMessage}"</Text>
                  </View>
                  {def.isTear && def.tearEmoji && (() => {
                    const t = getTearInfo(def.tearEmoji);
                    return <UiIcon name={t?.icon ?? 'droplets'} size={16} color={t?.color ?? '#6fe0e6'} strokeWidth={2.2} />;
                  })()}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

      </ScrollView>

      {editOpen && (
        <EditModal
          profile={profile}
          earnedTears={earnedTears}
          selectedTears={selectedTears}
          onSave={handleSave}
          onClose={() => setEditOpen(false)}
        />
      )}
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const useStyles = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  headerTitle: { color: '#e2e8f0', fontSize: 26, fontWeight: '700' },
  editBtn: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: '#1f2937' },
  editTxt: { color: accent, fontSize: 15, fontWeight: '600' },
  content: { paddingBottom: 48 },
  avatarSection: { alignItems: 'center', paddingVertical: 28, gap: 8 },
  displayName: { color: '#e2e8f0', fontSize: 20, fontWeight: '700' },
  usernameLabel: { color: TEXT_TERTIARY, fontSize: 15 },
  bio: { color: TEXT_SECONDARY, fontSize: 15, textAlign: 'center', paddingHorizontal: 40, lineHeight: 20 },
  bioPlaceholder: { color: TEXT_TERTIARY, fontSize: 15, fontStyle: 'italic' },
  statsRow: {
    flexDirection: 'row', alignItems: 'center',
    marginHorizontal: 20, marginBottom: 24,
    backgroundColor: '#111827', borderRadius: 16, borderWidth: 1, borderColor: '#1f2937',
    paddingVertical: 16,
  },
  statCell: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { color: '#e2e8f0', fontSize: 20, fontWeight: '700' },
  statLabel: { color: TEXT_TERTIARY, fontSize: 11 },
  statTappable: { color: accent },
  statDivider: { width: 1, height: 30, backgroundColor: '#1f2937' },
  wrappedBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    marginHorizontal: 20, marginBottom: 18,
    paddingHorizontal: 16, paddingVertical: 14,
    borderRadius: 16, borderWidth: 1,
    borderColor: accent + '55', backgroundColor: accent + '14',
  },
  monthBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    marginHorizontal: 20, marginBottom: 18,
    paddingHorizontal: 16, paddingVertical: 14,
    borderRadius: 16, borderWidth: 1, borderColor: '#1f2937', backgroundColor: '#111827',
  },
  lockOffer: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  wrappedTitle: { color: '#e2e8f0', fontSize: 17, fontWeight: '700' },
  wrappedSub: { color: '#94a3b8', fontSize: 13, marginTop: 2 },
  wrappedChevron: { color: accent, fontSize: 20, fontWeight: '600' },

  section: { marginHorizontal: 20 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  sectionTitle: { color: '#94a3b8', fontSize: 13, letterSpacing: 1, textTransform: 'uppercase' },
  sectionAction: { color: accent, fontSize: 13, fontWeight: '600' },
  emptyAch: { padding: 20, alignItems: 'center' },
  emptyAchTxt: { color: TEXT_TERTIARY, fontSize: 13, textAlign: 'center' },
  badgeList: { backgroundColor: '#111827', borderRadius: 16, borderWidth: 1, borderColor: '#1f2937', overflow: 'hidden' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#1f2937' },
  badgeEmoji: { width: 36, alignItems: 'center' },
  badgeName: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  badgeDesc: { color: TEXT_TERTIARY, fontSize: 13, marginTop: 1, fontStyle: 'italic' },
}));

const useLs = themedStyles(accent => ({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' },
  // The cap belongs here and not on the sheet. On the sheet it was measured
  // against this wrapper's height, so the ten per cent it gave back stayed
  // empty underneath and the tab bar showed through it. Here the wrapper
  // itself shrinks, the backdrop takes the slack, and the sheet ends flush
  // with the bottom of the screen on any phone.
  sheetLimit: { maxHeight: '90%' },
  sheet: {
    backgroundColor: '#111827',
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    borderTopWidth: 1, borderColor: '#1f2937',
  },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: '#374151', alignSelf: 'center', marginTop: 12 },
  sheetHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 16,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  sheetTitle: { color: '#e2e8f0', fontSize: 17, fontWeight: '700' },
  cancel: { color: TEXT_TERTIARY, fontSize: 15 },
  saveBtn: { color: accent, fontSize: 15, fontWeight: '700' },
  label: { color: '#94a3b8', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', marginTop: 8 },
  input: { backgroundColor: '#0d1117', borderWidth: 1, borderColor: '#1f2937', borderRadius: 12, padding: 12, color: '#e2e8f0', fontSize: 15, marginTop: 6 },
  changePhotoBtn: { paddingHorizontal: 18, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: accent },
  changePhotoTxt: { color: accent, fontSize: 15, fontWeight: '600' },
  tearsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 },
  tearChip: { width: 52, height: 52, borderRadius: 14, borderWidth: 1, borderColor: '#1f2937', backgroundColor: '#0d1117', alignItems: 'center', justifyContent: 'center' },
  tearChipActive: { borderColor: '#f2cf6b', backgroundColor: '#f2cf6b15' },
  tearEmoji: { fontSize: 24 },
  tearCheck: { position: 'absolute', bottom: 2, right: 4 },
  tearsHint: { color: TEXT_TERTIARY, fontSize: 11, marginTop: 6 },
  tearsPreview: { color: TEXT_TERTIARY, fontSize: 13 },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  crystalRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12,
    paddingHorizontal: 14, paddingVertical: 12,
    borderRadius: 14, borderWidth: 1, borderColor: '#1f2937', backgroundColor: '#0d1117',
  },
  crystalTitle: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  crystalSub: { color: TEXT_TERTIARY, fontSize: 13, marginTop: 1 },
}));
