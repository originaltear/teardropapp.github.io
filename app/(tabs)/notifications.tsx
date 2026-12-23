import { useCallback, useRef, useState } from 'react';
import { View, Text, FlatList,
  TouchableOpacity, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { useRouter } from 'expo-router';
import { useAuth } from '../../lib/auth';
import {
  getNotifications, markNotificationsRead, followUser,
  Notification,
} from '../../lib/social';
import { supabase } from '../../lib/supabase';
import { clearBadge } from '../../lib/notifications';
import { useTheme, themedStyles } from '../../lib/themes';
import { Avatar } from '../../components/Avatar';
import { ListSkeleton } from '../../components/Skeleton';
import { emotionById } from '../../lib/emotions';
import { EmotionIcon } from '../../components/EmotionIcon';
import { Drops } from '../../components/Drops';
import { UiIcon } from '../../components/UiIcon';
import { Tear } from '../../components/EmotionIcon';
import { timeAgo } from '../../lib/format';
import { tapLight } from '../../lib/haptics';
import { notice } from '../../lib/dialogs';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../../lib/colors';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * The small badge on the corner of an actor's avatar, saying what they did.
 *
 * A like is the app's own teardrop rather than a glyph, since that is what the
 * button itself is. Everything else is an interface icon.
 */
function NotifBadge({ type }: { type: Notification['type'] }) {
  const { theme: { accent } } = useTheme();
  if (type === 'like' || type === 'comment_like') {
    return <Tear size={13} filled color={accent} />;
  }
  const name = {
    comment: 'messageCircle',
    reply: 'reply',
    hug: 'heartHandshake',
    friend_request: 'users',
    follow: 'userPlus',
    report: 'flag',
    new_cry: 'mapPin',
  }[type as string] ?? 'bell';
  return <UiIcon name={name} size={13} color="#94a3b8" strokeWidth={2.4} />;
}

/** What they did, to follow their name. */
function notifAction(type: Notification['type']): string {
  switch (type) {
    case 'like':           return 'liked your cry';
    case 'comment':        return 'commented on your cry';
    case 'reply':          return 'replied to your comment';
    case 'comment_like':   return 'liked your comment';
    case 'hug':            return 'sent you a hug';
    case 'friend_request': return 'sent you a friend request';
    case 'follow':         return 'started following you';
    // Only ever sent to the moderator account, never to an ordinary user.
    case 'report':         return 'reported something. Needs review within 24 hours';
    case 'new_cry':        return 'logged a cry';
  }
}

// ─── Notification row ─────────────────────────────────────────────────────────

/**
 * The person opens their profile, the rest of the row opens what happened.
 * Only a row that asks for something gets a button.
 */
function NotifRow({ notif, onPress, onOpenProfile, onFollowBack, followBackDone }: {
  notif: Notification;
  onPress: () => void;
  onOpenProfile: () => void;
  onFollowBack?: () => void;
  followBackDone?: boolean;
}) {
  const styles = useStyles();
  const { theme: { accent } } = useTheme();
  const cryEmotion = notif.cry ? emotionById(notif.cry.emotion) : null;
  const name = notif.actor?.display_name ?? 'Someone';
  const action = notifAction(notif.type);
  const when = timeAgo(notif.created_at);

  return (
    <TouchableOpacity
      style={[styles.row, !notif.read && { backgroundColor: accent + '10' }]}
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={`${name} ${action}, ${when}`}
    >
      <TouchableOpacity
        onPress={onOpenProfile}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={`Open ${name}'s profile`}
      >
        <View style={styles.iconBadge}>
          <Avatar uri={notif.actor?.avatar_uri} size={42} />
          <View style={styles.typeIcon}>
            <NotifBadge type={notif.type} />
          </View>
        </View>
      </TouchableOpacity>

      <View style={styles.rowContent}>
        <Text style={styles.rowText}>
          <Text style={styles.rowName} onPress={onOpenProfile}>{name}</Text>
          {` ${action}`}
          <Text style={styles.rowTime}>{` · ${when}`}</Text>
        </Text>
        {notif.comment_content ? (
          <Text style={styles.rowComment} numberOfLines={2}>"{notif.comment_content}"</Text>
        ) : notif.cry ? (
          <View style={styles.rowEmotion}>
            <EmotionIcon emotion={notif.cry.emotion} size={22} />
            <Text style={[styles.rowSub, cryEmotion && { color: cryEmotion.color }]}>
              {cryEmotion?.label ?? notif.cry.emotion}
            </Text>
            <Drops intensity={notif.cry.intensity} size={11} color={cryEmotion?.color} />
          </View>
        ) : null}
      </View>

      {onFollowBack ? (
        <TouchableOpacity
          style={followBackDone ? styles.btnFollowing : [styles.btnFollowBack, { backgroundColor: accent }]}
          onPress={onFollowBack}
          disabled={followBackDone}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={followBackDone ? `Following ${name}` : `Follow ${name} back`}
        >
          <Text style={followBackDone ? styles.btnFollowingTxt : styles.btnFollowBackTxt}>
            {followBackDone ? 'Following' : 'Follow back'}
          </Text>
        </TouchableOpacity>
      ) : <Text style={styles.chevron}>›</Text>}

      {!notif.read && <View style={[styles.unreadDot, { backgroundColor: accent }]} />}
    </TouchableOpacity>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function NotificationsScreen() {
  const styles = useStyles();
  const { session } = useAuth();
  const router = useRouter();
  const { theme: { accent } } = useTheme();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  // Track which actor IDs have been followed back
  const [followedBack, setFollowedBack] = useState<Set<string>>(new Set());

  // Tracks whether anything is on screen — skeleton only shows before the very
  // first load; returning to the tab refreshes silently instead of flashing.
  const hasItemsRef = useRef(false);

  const load = useCallback(async (isRefresh = false) => {
    if (!session) { setLoading(false); return; }
    if (!isRefresh && !hasItemsRef.current) setLoading(true);
    clearBadge();
    try {
      const data = await getNotifications();
      setFailed(!data);
      if (!data) return;   // keep whatever is already on screen
      setNotifications(data);
      hasItemsRef.current = data.length > 0;

      const actorIds = [...new Set(
        data.filter(n => n.type === 'follow' || n.type === 'friend_request').map(n => n.actor_id)
      )];
      if (actorIds.length > 0) {
        const { data: follows } = await supabase
          .from('follows')
          .select('following_id')
          .eq('follower_id', session.user.id)
          .in('following_id', actorIds);
        setFollowedBack(new Set((follows ?? []).map(f => f.following_id)));
      } else {
        setFollowedBack(new Set());
      }

      const unread = data.filter(n => !n.read).map(n => n.id);
      if (unread.length) {
        markNotificationsRead(unread);
        setNotifications(prev => prev.map(n => ({ ...n, read: true })));
      }
    } catch (e) {
      console.warn('[notifications] load failed:', e);
      setFailed(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [session]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function handleFollowBack(actorId: string) {
    tapLight();
    setFollowedBack(prev => new Set([...prev, actorId]));
    if (await followUser(actorId)) return;
    setFollowedBack(prev => new Set([...prev].filter(id => id !== actorId)));
    notice('Could not follow', 'Check your connection and try again.');
  }

  function openProfile(id: string) {
    router.push(`/user-profile?id=${id}`);
  }

  function handlePress(notif: Notification) {
    if (notif.type === 'friend_request') {
      router.push('/friends');
    } else if (notif.type === 'follow') {
      openProfile(notif.actor_id);
    } else if ((notif.type === 'like' || notif.type === 'comment' || notif.type === 'reply' || notif.type === 'comment_like' || notif.type === 'hug' || notif.type === 'report' || notif.type === 'new_cry') && notif.cry_id) {
      router.push(`/cry-detail?id=${notif.cry_id}`);
    }
  }

  if (!session) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Notifications</Text>
        </View>
        <View style={styles.empty}>
          <View style={styles.emptyEmoji}>
            <UiIcon name="bell" size={48} color="#4a5568" strokeWidth={1.5} />
          </View>
          <Text style={styles.emptyTitle}>Log in to see notifications</Text>
          <Text style={styles.emptySub}>Likes, comments and friend requests will appear here.</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Notifications</Text>
      </View>

      {loading ? (
        <ListSkeleton />
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={n => n.id}
          renderItem={({ item }) => (
            <NotifRow
              notif={item}
              onPress={() => handlePress(item)}
              onOpenProfile={() => openProfile(item.actor_id)}
              onFollowBack={
                (item.type === 'follow' || item.type === 'friend_request')
                  ? () => handleFollowBack(item.actor_id)
                  : undefined
              }
              followBackDone={followedBack.has(item.actor_id)}
            />
          )}
          ItemSeparatorComponent={() => <View style={styles.sep} />}
          contentContainerStyle={notifications.length === 0 ? styles.emptyFlex : undefined}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); load(true); }}
              tintColor={accent}
              colors={[accent]}
            />
          }
          ListEmptyComponent={failed ? (
            <View style={styles.empty}>
              <View style={styles.emptyEmoji}>
                <UiIcon name="wifiOff" size={48} color="#4a5568" strokeWidth={1.5} />
              </View>
              <Text style={styles.emptyTitle}>Can't reach Teardrop</Text>
              <Text style={styles.emptySub}>Check your connection and try again.</Text>
              <TouchableOpacity
                style={[styles.btnFollowBack, { backgroundColor: accent, marginTop: 6 }]}
                onPress={() => load()} hitSlop={8} accessibilityRole="button"
              >
                <Text style={styles.btnFollowBackTxt}>Try again</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.empty}>
              <View style={styles.emptyEmoji}>
                <UiIcon name="bell" size={48} color="#4a5568" strokeWidth={1.5} />
              </View>
              <Text style={styles.emptyTitle}>No notifications yet</Text>
              <Text style={styles.emptySub}>Likes, comments and friend requests will appear here.</Text>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const useStyles = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },
  header: {
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  headerTitle: { color: '#e2e8f0', fontSize: 26, fontWeight: '700', letterSpacing: 0.5 },

  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  iconBadge: { position: 'relative' },
  typeIcon: {
    position: 'absolute', bottom: -2, right: -2,
    backgroundColor: '#1f2937', borderRadius: 10,
    width: 20, height: 20, alignItems: 'center', justifyContent: 'center',
  },
  rowContent: { flex: 1, gap: 4 },
  rowText: { color: '#e2e8f0', fontSize: 15, lineHeight: 20 },
  rowComment: { color: TEXT_SECONDARY, fontSize: 13, fontStyle: 'italic', lineHeight: 18 },
  rowEmotion: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  rowSub: { color: TEXT_TERTIARY, fontSize: 13, fontWeight: '600' },
  rowName: { fontWeight: '700' },
  rowTime: { color: TEXT_TERTIARY, fontSize: 13 },
  chevron: { color: TEXT_TERTIARY, fontSize: 20 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: accent },
  btnFollowBack: {
    paddingHorizontal: 14, paddingVertical: 7,
    borderRadius: 16, backgroundColor: accent,
  },
  btnFollowBackTxt: { color: '#0d1117', fontSize: 13, fontWeight: '700' },
  btnFollowing: {
    paddingHorizontal: 14, paddingVertical: 7,
    borderRadius: 16, borderWidth: 1, borderColor: '#1f2937',
  },
  btnFollowingTxt: { color: TEXT_TERTIARY, fontSize: 13 },

  sep: { height: 1, backgroundColor: '#1f2937', marginLeft: 70 },
  emptyFlex: { flexGrow: 1, justifyContent: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 40 },
  emptyEmoji: { opacity: 0.4 },
  emptyTitle: { color: TEXT_SECONDARY, fontSize: 17, fontWeight: '600' },
  emptySub: { color: TEXT_SECONDARY, fontSize: 13, textAlign: 'center', lineHeight: 20 },
}));
