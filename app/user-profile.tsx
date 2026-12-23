/**
 * Public user profile screen.
 * Opened from friends list, notifications, feed etc.
 * Route: /user-profile?id=UUID
 */
import { useCallback, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity,
  StyleSheet, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/themes';
import { emotionById } from '../lib/emotions';
import { Avatar } from '../components/Avatar';
import { timeAgo } from '../lib/format';
import {
  getProfileStats, followUser, unfollowUser,
  getUserCries, USER_CRIES_PAGE, blockUser, unblockUser, isUserBlocked, SocialCry,
  isCryNotifyMuted, setCryNotifyMuted,
} from '../lib/social';
import { ReportSheet } from '../components/ReportSheet';
import { tapLight } from '../lib/haptics';
import { EmotionIcon } from '../components/EmotionIcon';
import { UiIcon } from '../components/UiIcon';
import { Tear } from '../components/EmotionIcon';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { confirm, done, notice } from '../lib/dialogs';

interface PublicProfile {
  id: string;
  username: string;
  display_name: string;
  avatar_uri: string | null;
  bio: string | null;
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

  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [stats, setStats] = useState({ cry_count: 0, follower_count: 0, following_count: 0 });
  const [isFollowing, setIsFollowing] = useState(false);
  const [followsMe, setFollowsMe] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  // Whether this person's cries are allowed to notify us. On for everyone you
  // follow; this is the way out for the one friend who cries every day.
  const [criesMuted, setCriesMuted] = useState(false);
  const [cries, setCries] = useState<SocialCry[]>([]);
  // The list loads a page at a time; it used to stop at 30 with no way on.
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);

  async function loadMoreCries() {
    if (!id || loadingMore || !hasMore || cries.length === 0) return;
    setLoadingMore(true);
    try {
      const last = cries[cries.length - 1];
      const next = await getUserCries(id, { created_at: last.created_at, id: last.id });
      setCries(prev => {
        const seen = new Set(prev.map(c => c.id));
        return [...prev, ...next.filter(c => !seen.has(c.id))];
      });
      setHasMore(next.length === USER_CRIES_PAGE);
    } finally {
      setLoadingMore(false);
    }
  }

  useFocusEffect(useCallback(() => {
    if (!id) return;
    (async () => {
      try {
        const [profileRes, statsRes, criesRes] = await Promise.all([
          supabase.from('profiles')
            .select('id, username, display_name, avatar_uri, bio, is_public, profile_visibility, show_follow_lists')
            .eq('id', id).single(),
          getProfileStats(id),
          getUserCries(id),
        ]);
        setProfile(profileRes.data as PublicProfile);
        if (statsRes) setStats(statsRes);
        // Coming back from a cry refreshes the first page; keep any older pages
        // already loaded so the list doesn't shrink under the reader.
        setCries(prev => {
          if (prev.length <= criesRes.length) {
            setHasMore(criesRes.length === USER_CRIES_PAGE);
            return criesRes;
          }
          // Keep the older pages: everything already loaded that is not in the
          // fresh first page (a cry deleted meanwhile simply stays until the
          // next full load, which is harmless).
          const seen = new Set(criesRes.map(c => c.id));
          return [...criesRes, ...prev.filter(c => !seen.has(c.id))];
        });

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
      } finally {
        setLoading(false);
      }
    })();
  }, [id, session]));

  async function handleMuteToggle() {
    const next = !criesMuted;
    setCriesMuted(next);
    const ok = await setCryNotifyMuted(id!, next);
    // Put the switch back rather than lie about what the server holds.
    if (!ok) setCriesMuted(!next);
  }

  async function handleFollowToggle() {
    if (!session) { notice('Log in first', 'You need an account to follow people.', { icon: 'user' }); return; }
    // Following someone is the moment worth marking; unfollowing isn't.
    if (!isFollowing) tapLight();
    if (isFollowing) {
      if (!(await unfollowUser(id!))) {
        notice('Could not unfollow', 'Check your connection and try again.');
        return;
      }
      setIsFollowing(false);
      setStats(s => ({ ...s, follower_count: s.follower_count - 1 }));
    } else {
      if (!(await followUser(id!))) {
        notice('Could not follow', 'Check your connection and try again.');
        return;
      }
      setIsFollowing(true);
      setStats(s => ({ ...s, follower_count: s.follower_count + 1 }));
    }
  }

  function handleReport() {
    if (!profile) return;
    setReportOpen(true);
  }

  async function handleBlock() {
    const name = `@${profile?.username}`;
    const yes = await confirm({
      title: isBlocked ? `Unblock ${name}?` : `Block ${name}?`,
      message: isBlocked
        ? 'They will be able to follow you again.'
        : "You won't see each other anymore. You can undo this in Settings.",
      action: isBlocked ? 'Unblock' : 'Block', icon: 'ban', destructive: !isBlocked,
    });
    if (!yes) return;
    const ok = await (isBlocked ? unblockUser(id!) : blockUser(id!));
    if (!ok) {
      notice(isBlocked ? 'Not unblocked' : 'Not blocked', "We couldn't reach Teardrop. Try again when you're online.", { icon: 'wifiOff' });
      return;
    }
    if (isBlocked) {
      setIsBlocked(false);
      done(`${name} is unblocked`);
    } else {
      setIsBlocked(true);
      setIsFollowing(false);
      router.back();
      done(`${name} is blocked`);
    }
  }

  const isOwnProfile = session?.user.id === id;

  if (loading) {
    return (
      <SafeAreaView style={s.container} edges={['top']}>
        <ActivityIndicator size="large" color={accent} style={{ flex: 1 }} />
      </SafeAreaView>
    );
  }

  if (!profile) {
    return (
      <SafeAreaView style={s.container} edges={['top']}>
        <View style={s.header}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/'))} style={s.backBtn}>
            <Text style={[s.backTxt, { color: accent }]}>←</Text>
          </TouchableOpacity>
        </View>
        <View style={s.empty}>
          <View style={s.emptyEmoji}>
            <Tear size={48} filled={false} color="#4a5568" />
          </View>
          <Text style={s.emptyTxt}>User not found</Text>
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

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/'))} style={s.backBtn}>
          <Text style={s.backTxt}>←</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle}>@{profile.username}</Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView contentContainerStyle={s.content}>
        {/* Avatar + name */}
        <View style={s.avatarSection}>
          <Avatar uri={profile.avatar_uri} size={88} fallbackColor={accent} />
          <Text style={s.displayName}>{profile.display_name}</Text>
          <Text style={s.handle}>@{profile.username}</Text>
          {profile.bio ? <Text style={s.bio}>{profile.bio}</Text> : null}
        </View>

        {/* Stats */}
        <View style={s.statsRow}>
          <View style={s.statCell}>
            <Text style={s.statValue}>{stats.cry_count}</Text>
            <Text style={s.statLabel}>Cries</Text>
          </View>
          <View style={s.statDivider} />
          {/* Follow lists open only on accounts that are public (or your own) —
              the same gate the cries below use. */}
          <TouchableOpacity
            style={s.statCell}
            disabled={!canSeeFollowLists}
            onPress={() => router.push(`/follow-list?userId=${id}&type=following`)}
          >
            <Text style={s.statValue}>{stats.following_count}</Text>
            <Text style={[s.statLabel, canSeeFollowLists && { color: accent }]}>Following</Text>
          </TouchableOpacity>
          <View style={s.statDivider} />
          <TouchableOpacity
            style={s.statCell}
            disabled={!canSeeFollowLists}
            onPress={() => router.push(`/follow-list?userId=${id}&type=followers`)}
          >
            <Text style={s.statValue}>{stats.follower_count}</Text>
            <Text style={[s.statLabel, canSeeFollowLists && { color: accent }]}>Followers</Text>
          </TouchableOpacity>
        </View>

        {/* Follow + Block buttons */}
        {!isOwnProfile && session && (
          <View style={s.actionRow}>
            <TouchableOpacity
              style={[isFollowing ? s.btnFollowing : [s.btnFollow, { backgroundColor: accent }], { flex: 1 }]}
              onPress={handleFollowToggle}
              activeOpacity={0.85}
            >
              <Text style={isFollowing ? s.btnFollowingTxt : s.btnFollowTxt}>
                {isFollowing ? 'Unfollow' : 'Follow'}
              </Text>
            </TouchableOpacity>
            {/* Only while you follow them: there is nothing to mute otherwise. */}
            {isFollowing && (
              <TouchableOpacity
                style={s.btnSecondary}
                onPress={handleMuteToggle}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityState={{ selected: criesMuted }}
                accessibilityLabel={criesMuted
                  ? 'Get notified when they log a cry'
                  : 'Stop being notified when they log a cry'}
              >
                {/* Shape says on or off, colour says how serious it is: red is
                    kept for Report, so muting a friend is not painted as an
                    alarm. */}
                <UiIcon
                  name={criesMuted ? 'bellOff' : 'bell'}
                  size={17}
                  color={criesMuted ? TEXT_TERTIARY : accent}
                />
              </TouchableOpacity>
            )}
            {/* Both written out. Two bare glyphs sat here before, and a report
                button that isn't labelled as one is the exact thing Apple
                calls out under Guideline 1.2. */}
            <TouchableOpacity
              style={s.btnSecondary}
              onPress={handleBlock}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={isBlocked ? 'Unblock this account' : 'Block this account'}
            >
              <Text style={s.btnSecondaryTxt}>{isBlocked ? 'Unblock' : 'Block'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={s.btnSecondary}
              onPress={handleReport}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Report this account"
            >
              <Text style={[s.btnSecondaryTxt, { color: '#ef4444' }]}>Report</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Cries list */}
        {canSeeProfile && cries.length > 0 && (
          <>
            <View style={s.criesHeader}>
              <Text style={s.criesTitle}>CRIES</Text>
              <Text style={s.criesCount}>{stats.cry_count}</Text>
            </View>
            {cries.map(cry => {
              const emotion = emotionById(cry.emotion);
              const color = emotion?.color ?? '#6fe0e6';
              return (
                <TouchableOpacity
                  key={cry.id}
                  style={s.cryRow}
                  activeOpacity={0.75}
                  onPress={() => router.push(`/cry-detail?id=${cry.id}`)}
                >
                  <View style={[s.cryDot, { backgroundColor: color + '22' }]}>
                    <EmotionIcon emotion={cry.emotion} size={26} label={emotion?.label ?? cry.emotion} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[s.cryEmotion, { color }]}>{emotion?.label ?? cry.emotion}</Text>
                    {cry.note
                      ? <Text style={s.cryNote} numberOfLines={1}>{cry.note}</Text>
                      : null}
                  </View>
                  <Text style={s.cryTime}>{timeAgo(cry.created_at)}</Text>
                </TouchableOpacity>
              );
            })}
            {hasMore && (
              <TouchableOpacity
                style={s.moreBtn}
                onPress={loadMoreCries}
                disabled={loadingMore}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Show more cries"
              >
                {loadingMore
                  ? <ActivityIndicator size="small" color={accent} />
                  : <Text style={[s.moreTxt, { color: accent }]}>Show more</Text>}
              </TouchableOpacity>
            )}
          </>
        )}

        <ReportSheet
          visible={reportOpen}
          onClose={() => setReportOpen(false)}
          target="user"
          targetId={id!}
          authorId={id}
          authorUsername={profile.username}
        />

        {/* Locked message. Says which door is shut, since "friends only" is a
            different situation from "nobody" and is one the viewer can act on. */}
        {!canSeeProfile && (
          <View style={s.privateBox}>
            <View style={s.privateEmoji}>
              <UiIcon name="lock" size={36} color="#4a5568" strokeWidth={1.5} />
            </View>
            <Text style={s.privateTxt}>
              {visibility === 'followers'
                ? 'Only mutual follows can see this account'
                : 'This account is private'}
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0d1117' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  backTxt: { color: '#6fe0e6', fontSize: 20 },
  headerTitle: { color: '#e2e8f0', fontSize: 17, fontWeight: '600' },
  content: { paddingBottom: 48 },
  avatarSection: { alignItems: 'center', paddingVertical: 28, gap: 6 },
  displayName: { color: '#e2e8f0', fontSize: 20, fontWeight: '700' },
  handle: { color: TEXT_TERTIARY, fontSize: 15 },
  bio: { color: TEXT_SECONDARY, fontSize: 15, textAlign: 'center', paddingHorizontal: 40, lineHeight: 20, marginTop: 4 },
  statsRow: {
    flexDirection: 'row', alignItems: 'center',
    marginHorizontal: 20, marginBottom: 20,
    backgroundColor: '#111827', borderRadius: 16,
    borderWidth: 1, borderColor: '#1f2937', paddingVertical: 16,
  },
  statCell: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { color: '#e2e8f0', fontSize: 20, fontWeight: '700' },
  statLabel: { color: TEXT_TERTIARY, fontSize: 11 },
  statDivider: { width: 1, height: 30, backgroundColor: '#1f2937' },
  actionRow: {
    flexDirection: 'row', gap: 10, marginHorizontal: 20, marginBottom: 8,
  },
  btnFollow: {
    backgroundColor: '#6fe0e6', borderRadius: 14,
    paddingVertical: 14, alignItems: 'center',
  },
  btnFollowTxt: { color: '#0d1117', fontSize: 17, fontWeight: '700' },
  btnFollowing: {
    borderRadius: 14, borderWidth: 1, borderColor: '#ef4444',
    backgroundColor: '#ef444422',
    paddingVertical: 14, alignItems: 'center',
  },
  btnFollowingTxt: { color: '#ef4444', fontSize: 17, fontWeight: '700' },
  btnSecondary: {
    paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: '#1f2937',
    alignItems: 'center', justifyContent: 'center',
  },
  btnSecondaryTxt: { color: '#94a3b8', fontSize: 15, fontWeight: '600' },

  criesHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginHorizontal: 20, marginTop: 16, marginBottom: 8,
  },
  criesTitle: {
    color: TEXT_TERTIARY, fontSize: 11,
    letterSpacing: 1, textTransform: 'uppercase',
  },
  criesCount: { color: TEXT_TERTIARY, fontSize: 13, fontVariant: ['tabular-nums'] },
  cryRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    marginHorizontal: 20, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  cryDot: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  cryEmotion: { fontSize: 15, fontWeight: '600' },
  cryNote: { color: TEXT_SECONDARY, fontSize: 13 },
  cryTime: { color: TEXT_TERTIARY, fontSize: 11, fontVariant: ['tabular-nums'] },
  moreBtn: { alignItems: 'center', paddingVertical: 16, marginTop: 4 },
  moreTxt: { fontSize: 15, fontWeight: '600' },

  privateBox: { alignItems: 'center', paddingVertical: 32, gap: 8, marginHorizontal: 20 },
  privateEmoji: { opacity: 0.4 },
  privateTxt: { color: TEXT_TERTIARY, fontSize: 15 },

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  emptyEmoji: { opacity: 0.4 },
  emptyTxt: { color: TEXT_SECONDARY, fontSize: 17 },
});
