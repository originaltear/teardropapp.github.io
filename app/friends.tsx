import { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, TextInput, FlatList, TouchableOpacity, ActivityIndicator, Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useTheme, themedStyles } from '../lib/themes';
import {
  searchUsers, suggestFriends, followUser, unfollowUser,
  respondToFriendRequest, getPendingRequests,
  UserResult, FriendRequest,
} from '../lib/social';
import { useFeature } from '../lib/flags';
import { tapLight } from '../lib/haptics';
import { inviteAFriend } from '../lib/invite';
import { UiIcon } from '../components/UiIcon';
import { Avatar } from '../components/Avatar';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { confirm, notice } from '../lib/dialogs';

// ─── Avatar ───────────────────────────────────────────────────────────────────


// ─── User row ─────────────────────────────────────────────────────────────────

function UserRow({ user, onAction }: { user: UserResult; onAction: (u: UserResult, action: string) => void }) {
  const styles = useStyles();
  const relationLabel: Record<UserResult['relation'], string> = {
    none: 'Follow',
    following: 'Unfollow',
    request_sent: 'Requested',
    request_received: 'Accept',
    self: '',
  };
  const relationStyle: Record<UserResult['relation'], object> = {
    none: styles.btnFollow,
    following: styles.btnFollowing,
    request_sent: styles.btnRequested,
    request_received: styles.btnAccept,
    self: {},
  };

  const router = useRouter();
  return (
    <View style={styles.userRow}>
      {/* The name opens the profile; the button beside it stays its own target. */}
      <TouchableOpacity
        style={styles.userTap}
        onPress={() => router.push(`/user-profile?id=${user.id}`)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={`Open ${user.display_name}'s profile`}
      >
        <Avatar uri={user.avatar_uri} />
        <View style={styles.userInfo}>
          <Text style={styles.userName}>{user.display_name}</Text>
          <Text style={styles.userHandle}>@{user.username}</Text>
          {user.why ? <Text style={styles.why} numberOfLines={1}>{user.why}</Text> : null}
        </View>
      </TouchableOpacity>
      {user.relation !== 'self' && (
        <TouchableOpacity
          style={[styles.relationBtn, relationStyle[user.relation]]}
          onPress={() => onAction(user, user.relation)}
          activeOpacity={0.75}
        >
          <Text style={user.relation === 'following' ? styles.relationTxtUnfollow : styles.relationTxt}>
            {relationLabel[user.relation]}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Request row ──────────────────────────────────────────────────────────────

function RequestRow({ req, onRespond }: {
  req: FriendRequest;
  onRespond: (id: string, action: 'accepted' | 'rejected') => void;
}) {
  const styles = useStyles();
  const p = req.from_profile;
  return (
    <View style={styles.userRow}>
      <Avatar uri={p?.avatar_uri} />
      <View style={styles.userInfo}>
        <Text style={styles.userName}>{p?.display_name ?? 'Unknown'}</Text>
        <Text style={styles.userHandle}>@{p?.username ?? '?'}</Text>
        <Text style={styles.reqLabel}>Sent you a friend request</Text>
      </View>
      <View style={styles.reqActions}>
        <TouchableOpacity style={styles.btnAccept} onPress={() => onRespond(req.id, 'accepted')} activeOpacity={0.8}>
          <Text style={styles.relationTxt}>Accept</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.btnReject} onPress={() => onRespond(req.id, 'rejected')} activeOpacity={0.8}>
          <UiIcon name="x" size={16} color={TEXT_TERTIARY} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function FriendsScreen() {
  const styles = useStyles();
  const router = useRouter();
  const { theme: { accent } } = useTheme();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [suggested, setSuggested] = useState<UserResult[]>([]);
  const canSuggest = useFeature('signup_friends');
  const [pendingRequests, setPendingRequests] = useState<FriendRequest[]>([]);
  const [tab, setTab] = useState<'search' | 'requests'>('search');

  useEffect(() => {
    getPendingRequests().then(setPendingRequests);
  }, []);
  useEffect(() => { if (canSuggest) suggestFriends().then(setSuggested); }, [canSuggest]);

  /** The same person can be in the search and among the suggestions. */
  const setRelation = useCallback((id: string, relation: UserResult['relation']) => {
    const change = (prev: UserResult[]) => prev.map(u => (u.id === id ? { ...u, relation } : u));
    setResults(change);
    setSuggested(change);
  }, []);

  // Monotonic id so a slow response for an old query can never overwrite the
  // results of a newer one.
  const searchSeq = useRef(0);

  useEffect(() => {
    if (!query.trim()) { setResults([]); return; }
    const t = setTimeout(async () => {
      const seq = ++searchSeq.current;
      setSearching(true);
      const r = await searchUsers(query);
      if (seq !== searchSeq.current) return; // stale response — drop it
      setResults(r);
      setSearching(false);
    }, 400);
    return () => clearTimeout(t);
  }, [query]);

  const handleAction = useCallback(async (user: UserResult, relation: string) => {
    if (relation === 'none') {
      tapLight();
      // Optimistic: flip the button immediately, revert if the request fails.
      setRelation(user.id, 'following');
      if (await followUser(user.id)) return;
      setRelation(user.id, 'none');
      notice('Could not follow', 'Check your connection and try again.');
    } else if (relation === 'following') {
      confirm({
        title: `Unfollow @${user.username}?`, message: 'You can follow them again anytime.',
        action: 'Unfollow', icon: 'userMinus',
      }).then(async yes => {
        if (!yes) return;
        tapLight();
        // Optimistic unfollow with revert on failure.
        setRelation(user.id, 'none');
        if (await unfollowUser(user.id)) return;
        setRelation(user.id, 'following');
        notice('Could not unfollow', 'Check your connection and try again.');
      });
    } else if (relation === 'request_received') {
      // Find request id
      const req = pendingRequests.find(r => r.from_user_id === user.id);
      if (req) {
        await respondToFriendRequest(req.id, 'accepted');
        setRelation(user.id, 'following');
        setPendingRequests(prev => prev.filter(r => r.id !== req.id));
      }
    }
  }, [pendingRequests, setRelation]);

  const handleRespond = useCallback(async (id: string, action: 'accepted' | 'rejected') => {
    await respondToFriendRequest(id, action);
    setPendingRequests(prev => prev.filter(r => r.id !== id));
  }, []);

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backTxt}>←</Text>
        </TouchableOpacity>
        <Text style={styles.title}>Find Friends</Text>
        {pendingRequests.length > 0 && (
          <TouchableOpacity onPress={() => setTab(t => t === 'requests' ? 'search' : 'requests')}>
            <View style={styles.badge}>
              <Text style={styles.badgeTxt}>{pendingRequests.length}</Text>
            </View>
          </TouchableOpacity>
        )}
      </View>

      {/* Tabs */}
      <View style={styles.tabs}>
        {(['search', 'requests'] as const).map(t => (
          <TouchableOpacity key={t} style={[styles.tabBtn, tab === t && styles.tabActive]} onPress={() => setTab(t)}>
            <Text style={[styles.tabTxt, tab === t && styles.tabTxtActive]}>
              {t === 'search' ? 'Search' : `Requests${pendingRequests.length ? ` (${pendingRequests.length})` : ''}`}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === 'search' ? (
        <>
          {/* Search input */}
          <View style={styles.searchRow}>
            <Text style={styles.atSign}>@</Text>
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={setQuery}
              placeholder="Search by username…"
              placeholderTextColor={TEXT_TERTIARY}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {searching && <ActivityIndicator size="small" color={accent} />}
          </View>

          {/* Search only reaches people who are already here, so this is the
              only way anyone new arrives. */}
          <TouchableOpacity
            style={[styles.inviteRow, { borderColor: accent + '55' }]}
            onPress={() => { tapLight(); inviteAFriend(); }}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Invite a friend to Teardrop"
          >
            <UiIcon name="mail" size={16} color={accent} />
            <Text style={[styles.inviteTxt, { color: accent }]}>Invite a friend</Text>
          </TouchableOpacity>

          <FlatList
            keyboardShouldPersistTaps="handled"
            data={query.trim() ? results : suggested}
            ListHeaderComponent={!query.trim() && suggested.length > 0
              ? <Text style={styles.listTitle} accessibilityRole="header">You may know</Text> : null}
            keyExtractor={u => u.id}
            renderItem={({ item }) => <UserRow user={item} onAction={handleAction} />}
            ItemSeparatorComponent={() => <View style={styles.sep} />}
            contentContainerStyle={(query.trim() ? results : suggested).length === 0 ? styles.emptyContainer : undefined}
            ListEmptyComponent={
              query.trim() && !searching ? (
                <View style={styles.empty}>
                  <View style={styles.emptyEmoji}>
                    <UiIcon name="search" size={40} color="#4a5568" strokeWidth={1.5} />
                  </View>
                  <Text style={styles.emptyTxt}>No users found for "@{query}"</Text>
                  {/* Someone searching for a friend who isn't here is the whole
                      reason to have an invite at all. */}
                  <TouchableOpacity
                    onPress={() => { tapLight(); inviteAFriend(); }}
                    activeOpacity={0.7}
                    hitSlop={8}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.emptyAction, { color: accent }]}>
                      Not on Teardrop yet? Invite them
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : !query ? (
                <View style={styles.empty}>
                  <View style={styles.emptyEmoji}>
                    <UiIcon name="users" size={40} color="#4a5568" strokeWidth={1.5} />
                  </View>
                  <Text style={styles.emptyTxt}>Search for friends by username</Text>
                </View>
              ) : null
            }
          />
        </>
      ) : (
        <FlatList
          keyboardShouldPersistTaps="handled"
          data={pendingRequests}
          keyExtractor={r => r.id}
          renderItem={({ item }) => <RequestRow req={item} onRespond={handleRespond} />}
          ItemSeparatorComponent={() => <View style={styles.sep} />}
          contentContainerStyle={pendingRequests.length === 0 ? styles.emptyContainer : undefined}
          ListEmptyComponent={
            <View style={styles.empty}>
              <View style={styles.emptyEmoji}>
                <UiIcon name="mail" size={40} color="#4a5568" strokeWidth={1.5} />
              </View>
              <Text style={styles.emptyTxt}>No pending friend requests</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const useStyles = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  backTxt: { color: accent, fontSize: 20 },
  title: { flex: 1, color: '#e2e8f0', fontSize: 20, fontWeight: '700' },
  badge: {
    backgroundColor: accent, borderRadius: 12,
    paddingHorizontal: 8, paddingVertical: 3, minWidth: 24, alignItems: 'center',
  },
  badgeTxt: { color: '#0d1117', fontSize: 13, fontWeight: '700' },

  tabs: { flexDirection: 'row', paddingHorizontal: 16, gap: 8, marginBottom: 8 },
  tabBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: '#1f2937' },
  tabActive: { backgroundColor: accent, borderColor: accent },
  tabTxt: { color: TEXT_TERTIARY, fontSize: 13, fontWeight: '600' },
  tabTxtActive: { color: '#0d1117' },

  searchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    marginHorizontal: 16, marginBottom: 8,
    backgroundColor: '#111827', borderRadius: 12,
    borderWidth: 1, borderColor: '#1f2937',
    paddingHorizontal: 14,
  },
  atSign: { color: accent, fontSize: 17, fontWeight: '700' },
  searchInput: { flex: 1, color: '#e2e8f0', fontSize: 15, paddingVertical: 12 },

  userRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  userTap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatarFallback: { backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center' },
  userInfo: { flex: 1 },
  userName: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  userHandle: { color: TEXT_TERTIARY, fontSize: 13 },
  why: { color: TEXT_SECONDARY, fontSize: 13, marginTop: 2 },
  listTitle: { color: '#94a3b8', fontSize: 13, letterSpacing: 1, textTransform: 'uppercase', paddingHorizontal: 16, paddingTop: 18, paddingBottom: 4 },
  reqLabel: { color: accent, fontSize: 13, marginTop: 2 },

  relationBtn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20 },
  btnFollow: { backgroundColor: accent },
  btnFollowing: { backgroundColor: '#ef444422', borderWidth: 1, borderColor: '#ef4444' },
  btnRequested: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#374151' },
  btnAccept: { backgroundColor: accent, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20 },
  btnReject: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: '#374151', alignItems: 'center', justifyContent: 'center' },
  relationTxt: { color: '#0d1117', fontSize: 13, fontWeight: '700' },
  relationTxtUnfollow: { color: '#ef4444', fontSize: 13, fontWeight: '700' },

  reqActions: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  sep: { height: 1, backgroundColor: '#1f2937', marginLeft: 72 },
  emptyContainer: { flexGrow: 1, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: 10, padding: 40 },
  emptyEmoji: { opacity: 0.5 },
  emptyTxt: { color: TEXT_SECONDARY, fontSize: 15, textAlign: 'center' },
  emptyAction: { fontSize: 15, fontWeight: '600', textAlign: 'center', marginTop: 2 },

  inviteRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    marginHorizontal: 16, marginBottom: 4,
    paddingVertical: 11, borderRadius: 12,
    borderWidth: 1, borderStyle: 'dashed',
  },
  inviteTxt: { fontSize: 15, fontWeight: '600' },
}));
