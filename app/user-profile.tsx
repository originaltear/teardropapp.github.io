/**
 * Public user profile screen.
 * Opened from friends list, notifications, feed etc.
 * Route: /user-profile?id=UUID
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, SectionList, TouchableOpacity,
  StyleSheet, ActivityIndicator, useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/themes';
import { emotionById } from '../lib/emotions';
import { placeLabel } from '../lib/city';
import { DATE_LOCALE } from '../lib/format';
import { groupByMonth, lastThirtyDays, type CryMonth, type ProfileCry } from '../lib/profile-cries';
import {
  getProfileStats, getProfileCries, followUser, unfollowUser,
  unblockUser, isUserBlocked, isCryNotifyMuted, setCryNotifyMuted,
} from '../lib/social';
import { confirm, done, notice } from '../lib/dialogs';
import { askToBlock } from '../lib/block';
import { shareProfile } from '../lib/invite';
import { selection, tapLight } from '../lib/haptics';
import { TEXT_PRIMARY, TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { ActionSheet } from '../components/ActionSheet';
import { Avatar } from '../components/Avatar';
import { CryMap } from '../components/CryMap';
import { Drops } from '../components/Drops';
import { EmotionIcon, Tear } from '../components/EmotionIcon';
import { ReportSheet } from '../components/ReportSheet';
import { ThirtyDays } from '../components/ThirtyDays';
import { UiIcon } from '../components/UiIcon';

/** A month shows this many until it is opened. */
const PER_MONTH = 5;

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(DATE_LOCALE, { day: 'numeric', month: 'short' });

interface PublicProfile {
  id: string;
  username: string;
  display_name: string;
  avatar_uri: string | null;
  is_public: boolean;
  /**
   * The real setting. `is_public` is a derived boolean and only true for
   * 'everyone', so on its own it cannot tell 'followers' apart from 'only_me'
   * and this screen locked out the mutual follows who were meant to get in.
   */
  profile_visibility: 'everyone' | 'followers' | 'only_me' | null;
  /** Separate from profile visibility: a visible profile can still keep its
   *  connections private, the way Facebook and Instagram both allow. */
  show_follow_lists: boolean | null;
}

export default function UserProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { session } = useAuth();
  const { theme: { accent } } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [stats, setStats] = useState<Awaited<ReturnType<typeof getProfileStats>>>(null);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followsMe, setFollowsMe] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  // Whether this person's cries are allowed to notify us. On for everyone you
  // follow; this is the way out for the one friend who cries every day.
  const [criesMuted, setCriesMuted] = useState(false);
  const [cries, setCries] = useState<ProfileCry[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const [view, setView] = useState<'list' | 'map'>('list');
  const [openMonths, setOpenMonths] = useState<Set<string>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const [followMenuOpen, setFollowMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  // Several cries on one spot of the map. Kept while the menu slides away.
  const [spot, setSpot] = useState<ProfileCry[]>([]);
  const [spotOpen, setSpotOpen] = useState(false);

  // A drag on the map moves the map, not the page, so a map that is half below
  // the screen could never be brought up. Choosing it scrolls it into place,
  // where it fills what is left under the switch.
  const listRef = useRef<SectionList<ProfileCry, CryMonth>>(null);
  const switchY = useRef(0);
  const mapHeight = Math.max(300, height - insets.top - insets.bottom - 150);
  useEffect(() => {
    if (view !== 'map') return;
    const t = setTimeout(() => {
      listRef.current?.getScrollResponder()?.scrollTo({ y: switchY.current - 6, animated: true });
    }, 60);
    return () => clearTimeout(t);
  }, [view]);

  const load = useCallback(() => {
    if (!id) return;
    setFailed(false);
    (async () => {
      try {
        const [profileRes, statsRes, criesRes] = await Promise.all([
          supabase.from('profiles')
            .select('id, username, display_name, avatar_uri, is_public, profile_visibility, show_follow_lists')
            .eq('id', id).maybeSingle(),
          getProfileStats(id),
          getProfileCries(id),
        ]);
        // No answer is not the same as nobody there.
        if (profileRes.error) throw new Error(profileRes.error.message);
        setProfile(profileRes.data as PublicProfile | null);
        setStats(statsRes);
        setCries(criesRes);

        if (session) {
          // Both directions: 'followers' means mutual follows, so knowing that
          // you follow them is only half the answer.
          const [followRes, followsMeRes, blockRes, mutedRes] = await Promise.all([
            supabase.from('follows')
              .select('id').eq('follower_id', session.user.id).eq('following_id', id).maybeSingle(),
            supabase.from('follows')
              .select('id').eq('follower_id', id).eq('following_id', session.user.id).maybeSingle(),
            isUserBlocked(id),
            isCryNotifyMuted(id),
          ]);
          setIsFollowing(!!followRes.data);
          setFollowsMe(!!followsMeRes.data);
          setIsBlocked(blockRes);
          setCriesMuted(mutedRes);
        }
      } catch (e) {
        console.warn('[user-profile] load failed:', e);
        setFailed(true);
      } finally {
        setLoading(false);
      }
    })();
  }, [id, session]);
  useFocusEffect(load);

  const months = useMemo(() => groupByMonth(cries), [cries]);
  const days = useMemo(() => lastThirtyDays(cries), [cries]);

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/'));
  const openCry = useCallback((cry: ProfileCry) => router.push(`/cry-detail?id=${cry.id}`), [router]);

  async function toggleMute() {
    const next = !criesMuted;
    if (!(await setCryNotifyMuted(id!, next))) {
      notice('Not changed', 'Check your connection and try again.');
      return;
    }
    setCriesMuted(next);
    done(next ? `@${profile?.username}'s cries are muted` : `You'll hear about @${profile?.username}'s cries again`);
  }

  async function follow() {
    if (!session) { notice('Log in first', 'You need an account to follow people.', { icon: 'user' }); return; }
    tapLight();
    setIsFollowing(true);
    if (!(await followUser(id!))) {
      setIsFollowing(false);
      notice('Could not follow', 'Check your connection and try again.');
      return;
    }
    // Following can open a friends-only profile, so ask again for what is on it.
    load();
  }

  async function unfollow() {
    if (!(await unfollowUser(id!))) {
      notice('Could not unfollow', 'Check your connection and try again.');
      return;
    }
    setIsFollowing(false);
    load();
  }

  async function block() {
    if (profile && await askToBlock(id!, profile.username)) goBack();
  }

  async function unblock() {
    if (!profile) return;
    const yes = await confirm({
      title: `Unblock @${profile.username}?`, message: 'They will be able to follow you again.',
      action: 'Unblock', icon: 'ban', destructive: false,
    });
    if (!yes) return;
    if (!(await unblockUser(id!))) {
      notice('Not unblocked', "We couldn't reach Teardrop. Try again when you're online.", { icon: 'wifiOff' });
      return;
    }
    done(`@${profile.username} is unblocked`);
    load();
  }

  function toggleMonth(key: string) {
    selection();
    setOpenMonths(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  const isOwnProfile = session?.user.id === id;

  const topBar = (menu: boolean) => (
    <View style={s.header}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={goBack} style={s.headerBtn}>
        <Text style={[s.backTxt, { color: accent }]}>←</Text>
      </TouchableOpacity>
      {menu ? (
        <TouchableOpacity
          accessibilityRole="button" accessibilityLabel="Options: mute, share, block or report"
          onPress={() => setMenuOpen(true)} style={s.headerBtn}
        >
          <UiIcon name="ellipsis" size={22} color={TEXT_SECONDARY} />
        </TouchableOpacity>
      ) : null}
    </View>
  );

  if (loading) {
    return (
      <SafeAreaView style={s.container} edges={['top']}>
        {topBar(false)}
        <ActivityIndicator size="large" color={accent} style={{ flex: 1 }} />
      </SafeAreaView>
    );
  }

  if (!profile) {
    return (
      <SafeAreaView style={s.container} edges={['top']}>
        {topBar(false)}
        <View style={s.empty}>
          <View style={s.emptyIcon}>
            {failed
              ? <UiIcon name="wifiOff" size={44} color="#4a5568" strokeWidth={1.5} />
              : <Tear size={48} filled={false} color="#4a5568" />}
          </View>
          <Text style={s.emptyTxt}>{failed ? "Can't reach Teardrop" : 'User not found'}</Text>
          {failed ? (
            <TouchableOpacity
              style={[s.retry, { backgroundColor: accent }]} activeOpacity={0.85} accessibilityRole="button"
              onPress={() => { setLoading(true); load(); }}
            >
              <Text style={s.retryTxt}>Try again</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </SafeAreaView>
    );
  }

  // The owner's actual choice, not the flattened boolean. 'followers' means
  // mutual follows, so both directions have to hold. Anything unrecognised
  // falls back to closed rather than open.
  const visibility = profile.profile_visibility ?? (profile.is_public ? 'everyone' : 'only_me');
  const canSeeProfile =
    isOwnProfile ||
    visibility === 'everyone' ||
    (visibility === 'followers' && isFollowing && followsMe);

  // Two gates, not one: you have to be allowed to see the profile at all, and
  // they have to be willing to show who they are connected to.
  const canSeeFollowLists =
    canSeeProfile && (isOwnProfile || profile.show_follow_lists !== false);

  const showCries = canSeeProfile && !isBlocked && cries.length > 0;
  const hasMap = cries.some(c => c.latitude && c.longitude);
  const onMap = view === 'map' && hasMap;
  const sections = showCries && !onMap
    ? months.map(m => ({ ...m, data: openMonths.has(m.key) ? m.cries : m.cries.slice(0, PER_MONTH) }))
    : [];

  const stat = (value: number, label: string, onPress?: () => void) => (
    <TouchableOpacity
      style={s.statCell} disabled={!onPress} onPress={onPress}
      accessibilityRole={onPress ? 'button' : 'text'} accessibilityLabel={`${value} ${label}`}
    >
      <Text style={s.statValue}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </TouchableOpacity>
  );
  const followList = (type: 'following' | 'followers') =>
    (canSeeFollowLists ? () => router.push(`/follow-list?userId=${id}&type=${type}`) : undefined);

  const header = (
    <>
      <View style={s.person}>
        <Avatar uri={profile.avatar_uri} size={88} fallbackColor={accent} />
        <Text style={s.displayName}>{profile.display_name}</Text>
        <Text style={s.about}>
          @{profile.username}{stats?.bio ? ` · ${stats.bio}` : ''}
        </Text>
      </View>

      {/* Nothing rather than zeros when there is no answer, or it is not for you. */}
      {stats ? (
        <View style={s.stats}>
          {stat(stats.cry_count, 'Cries')}
          {stat(stats.following_count, 'Following', followList('following'))}
          {stat(stats.follower_count, 'Followers', followList('followers'))}
        </View>
      ) : null}

      {!isOwnProfile && session ? (
        isBlocked ? (
          <TouchableOpacity style={[s.btn, s.btnQuiet]} onPress={unblock} activeOpacity={0.85} accessibilityRole="button">
            <Text style={s.btnQuietTxt}>Unblock</Text>
          </TouchableOpacity>
        ) : isFollowing ? (
          <TouchableOpacity
            style={[s.btn, s.btnQuiet]} onPress={() => setFollowMenuOpen(true)} activeOpacity={0.85}
            accessibilityRole="button" accessibilityLabel={`Following @${profile.username}. Opens a menu to unfollow`}
          >
            <Text style={s.btnQuietTxt}>Following</Text>
            <UiIcon name="chevronDown" size={16} color={TEXT_SECONDARY} />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[s.btn, { backgroundColor: accent }]} onPress={follow} activeOpacity={0.85} accessibilityRole="button"
          >
            <Text style={s.btnFollowTxt}>{followsMe ? 'Follow back' : 'Follow'}</Text>
          </TouchableOpacity>
        )
      ) : null}

      {showCries ? (
        <>
          <ThirtyDays days={days} />
          {hasMap ? (
            <View style={s.switch} onLayout={e => { switchY.current = e.nativeEvent.layout.y; }}>
              {(['list', 'map'] as const).map(v => (
                <TouchableOpacity
                  key={v} style={[s.switchBtn, view === v && s.switchOn]}
                  onPress={() => { selection(); setView(v); }} activeOpacity={0.8}
                  accessibilityRole="button" accessibilityState={{ selected: view === v }}
                >
                  <UiIcon name={v === 'list' ? 'list' : 'mapPin'} size={16} color={view === v ? accent : TEXT_TERTIARY} />
                  <Text style={[s.switchTxt, view === v && { color: TEXT_PRIMARY }]}>{v === 'list' ? 'List' : 'Map'}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
          {onMap ? (
            <CryMap cries={cries} height={mapHeight} onOpen={openCry} onOpenMany={many => { setSpot(many); setSpotOpen(true); }} />
          ) : null}
        </>
      ) : isBlocked ? (
        <View style={s.shut}>
          <View style={s.emptyIcon}><UiIcon name="ban" size={36} color="#4a5568" strokeWidth={1.5} /></View>
          <Text style={s.shutTxt}>You blocked this account</Text>
        </View>
      ) : !canSeeProfile ? (
        // Says which door is shut, since "friends only" is a different situation
        // from "nobody" and is one the viewer can act on.
        <View style={s.shut}>
          <View style={s.emptyIcon}><UiIcon name="lock" size={36} color="#4a5568" strokeWidth={1.5} /></View>
          <Text style={s.shutTxt}>
            {visibility === 'followers' ? 'Only mutual follows can see this account' : 'This account is private'}
          </Text>
        </View>
      ) : (
        <View style={s.shut}>
          <View style={s.emptyIcon}><Tear size={36} filled={false} color="#4a5568" /></View>
          <Text style={s.shutTxt}>No cries to show</Text>
        </View>
      )}
    </>
  );

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      {topBar(!isOwnProfile && !!session)}

      <SectionList<ProfileCry, CryMonth>
        ref={listRef}
        sections={sections}
        keyExtractor={c => c.id}
        ListHeaderComponent={header}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
        renderSectionHeader={({ section }) => (
          <View style={s.month}>
            <Text style={s.monthTitle}>{section.title}</Text>
            <Text style={s.monthCount}>{section.cries.length} {section.cries.length === 1 ? 'cry' : 'cries'}</Text>
          </View>
        )}
        renderItem={({ item }) => <CryRow cry={item} onPress={() => openCry(item)} />}
        renderSectionFooter={({ section }) => (section.cries.length > PER_MONTH ? (
          <TouchableOpacity
            style={s.more} onPress={() => toggleMonth(section.key)} activeOpacity={0.75} accessibilityRole="button"
          >
            <Text style={[s.moreTxt, { color: accent }]}>
              {openMonths.has(section.key) ? 'Show fewer' : `Show all ${section.cries.length} in ${section.name}`}
            </Text>
          </TouchableOpacity>
        ) : null)}
      />

      <ActionSheet
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={`@${profile.username}`}
        actions={[
          // Only while you follow them: there is nothing to mute otherwise.
          ...(isFollowing ? [criesMuted
            ? { icon: 'bell', label: 'Unmute', hint: 'Hear when they log a cry again', onPress: toggleMute }
            : { icon: 'bellOff', label: 'Mute', hint: 'No notifications when they log a cry', onPress: toggleMute }] : []),
          { icon: 'share', label: 'Share profile', hint: 'Send their name to a friend', onPress: () => shareProfile(profile.username) },
          { icon: 'flag', label: 'Report', hint: 'Tell us what is wrong', onPress: () => setReportOpen(true) },
          isBlocked
            ? { icon: 'ban', label: 'Unblock', hint: 'Let them reach you again', onPress: unblock }
            : { icon: 'ban', label: 'Block', hint: "You won't see each other", destructive: true, onPress: block },
        ]}
      />
      <ActionSheet
        visible={followMenuOpen}
        onClose={() => setFollowMenuOpen(false)}
        title={`You follow @${profile.username}`}
        subtitle={followsMe ? 'They follow you too, so you see each other\'s Friends cries' : undefined}
        actions={[{
          icon: 'userMinus', label: 'Unfollow', hint: 'You can follow them again anytime', destructive: true, onPress: unfollow,
        }]}
      />
      <ActionSheet
        visible={spotOpen}
        onClose={() => setSpotOpen(false)}
        title={`${spot.length} cries here`}
        actions={spot.map(c => ({
          icon: 'mapPin', label: emotionById(c.emotion)?.label ?? c.emotion, hint: shortDate(c.created_at), onPress: () => openCry(c),
        }))}
      />
      <ReportSheet
        visible={reportOpen}
        onClose={() => setReportOpen(false)}
        target="user"
        targetId={id!}
        authorId={id}
        authorUsername={profile.username}
      />
    </SafeAreaView>
  );
}

function CryRow({ cry, onPress }: { cry: ProfileCry; onPress: () => void }) {
  const emotion = emotionById(cry.emotion);
  const label = emotion?.label ?? cry.emotion;
  const color = emotion?.color ?? '#6fe0e6';
  const where = placeLabel(cry.place_name, cry.country_code, cry.country);
  const when = shortDate(cry.created_at) + (where ? ` · ${where}` : '');
  return (
    <TouchableOpacity
      style={s.row} activeOpacity={0.75} onPress={onPress}
      accessibilityRole="button" accessibilityLabel={`${label}, intensity ${cry.intensity} of 5, ${when}`}
    >
      <EmotionIcon emotion={cry.emotion} size={40} />
      <View style={s.rowBody}>
        <View style={s.rowTop}>
          <Text style={[s.rowLabel, { color }]}>{label}</Text>
          <Drops intensity={cry.intensity} size={11} color={color} />
        </View>
        <Text style={s.rowWhen}>{when}</Text>
        {cry.note ? <Text style={s.rowNote} numberOfLines={1}>{cry.note}</Text> : null}
      </View>
      <Text style={s.chevron}>›</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0d1117' },
  header: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 6 },
  headerBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  backTxt: { fontSize: 22 },

  person: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 4 },
  displayName: { color: TEXT_PRIMARY, fontSize: 24, fontWeight: '700', textAlign: 'center', marginTop: 14 },
  about: { color: TEXT_SECONDARY, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 4 },
  stats: { flexDirection: 'row', marginHorizontal: 20, marginTop: 20 },
  statCell: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { color: TEXT_PRIMARY, fontSize: 20, fontWeight: '700' },
  statLabel: { color: TEXT_SECONDARY, fontSize: 13 },

  btn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: 46, borderRadius: 14, marginHorizontal: 20, marginTop: 20,
  },
  btnFollowTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700' },
  btnQuiet: { backgroundColor: '#111827', borderWidth: 1, borderColor: '#1f2937' },
  btnQuietTxt: { color: TEXT_PRIMARY, fontSize: 15, fontWeight: '600' },

  switch: {
    flexDirection: 'row', marginHorizontal: 20, marginTop: 20, padding: 3,
    backgroundColor: '#111827', borderRadius: 12, borderWidth: 1, borderColor: '#1f2937',
  },
  switchBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    minHeight: 38, borderRadius: 9,
  },
  switchOn: { backgroundColor: '#1f2937' },
  switchTxt: { color: TEXT_SECONDARY, fontSize: 15, fontWeight: '600' },

  month: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline',
    marginHorizontal: 20, marginTop: 24, marginBottom: 2,
  },
  monthTitle: { color: TEXT_PRIMARY, fontSize: 17, fontWeight: '700' },
  monthCount: { color: TEXT_TERTIARY, fontSize: 13 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    marginHorizontal: 20, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  rowBody: { flex: 1, gap: 3 },
  rowTop: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 10 },
  rowLabel: { fontSize: 15, fontWeight: '600' },
  rowWhen: { color: TEXT_TERTIARY, fontSize: 13 },
  rowNote: { color: TEXT_SECONDARY, fontSize: 13 },
  chevron: { color: TEXT_TERTIARY, fontSize: 20 },
  more: { minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  moreTxt: { fontSize: 15, fontWeight: '600' },

  shut: { alignItems: 'center', paddingVertical: 44, paddingHorizontal: 32, gap: 10 },
  shutTxt: { color: TEXT_SECONDARY, fontSize: 15, textAlign: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  emptyIcon: { opacity: 0.5 },
  emptyTxt: { color: TEXT_SECONDARY, fontSize: 17 },
  retry: { marginTop: 10, borderRadius: 14, paddingVertical: 11, paddingHorizontal: 24 },
  retryTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700' },
});
