/**
 * Full-screen following / followers list.
 * Route: /follow-list?userId=UUID&type=following|followers
 */
import { useCallback, useState } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, Image, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { getFollowList, followUser, unfollowUser, UserResult } from '../lib/social';
import { useTheme, themedStyles } from '../lib/themes';
import { ListSkeleton } from '../components/Skeleton';
import { useAuth } from '../lib/auth';
import { UiIcon } from '../components/UiIcon';
import { Avatar } from '../components/Avatar';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { confirm, notice } from '../lib/dialogs';


export default function FollowListScreen() {
  const s = useS();
  const { userId, type } = useLocalSearchParams<{ userId: string; type: 'followers' | 'following' }>();
  const router = useRouter();
  const { theme: { accent } } = useTheme();
  const { session } = useAuth();
  const [users, setUsers] = useState<UserResult[]>([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(useCallback(() => {
    if (!userId || !type) { setLoading(false); return; }
    getFollowList(userId, type as 'followers' | 'following')
      .then(u => setUsers(u))
      .catch(e => console.warn('[follow-list] load failed:', e))
      .finally(() => setLoading(false));
  }, [userId, type]));

  async function handleToggle(u: UserResult) {
    if (!session) { notice('Log in first', 'You need an account to follow people.', { icon: 'user' }); return; }
    if (u.relation === 'following') {
      const yes = await confirm({
        title: `Unfollow @${u.username}?`, message: 'You can follow them again anytime.',
        action: 'Unfollow', icon: 'userMinus',
      });
      if (!yes) return;
      if (!(await unfollowUser(u.id))) {
        notice('Could not unfollow', 'Check your connection and try again.');
        return;
      }
      setUsers(prev => prev.map(x => x.id === u.id ? { ...x, relation: 'none' as const } : x));
    } else if (u.relation === 'none') {
      if (!(await followUser(u.id))) {
        notice('Could not follow', 'Check your connection and try again.');
        return;
      }
      setUsers(prev => prev.map(x => x.id === u.id ? { ...x, relation: 'following' as const } : x));
    }
  }

  const title = type === 'followers' ? 'Followers' : 'Following';

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={s.backBtn}>
          <Text style={s.backTxt}>←</Text>
        </TouchableOpacity>
        <Text style={s.title}>{title}</Text>
        <Text style={s.count}>{loading ? '' : users.length}</Text>
      </View>

      {loading ? (
        <ListSkeleton rows={6} />
      ) : (
        <FlatList
          data={users}
          keyExtractor={u => u.id}
          renderItem={({ item: u }) => (
            <TouchableOpacity
              style={s.row}
              activeOpacity={0.75}
              onPress={() => router.push(`/user-profile?id=${u.id}`)}
            >
              <Avatar uri={u.avatar_uri} />
              <View style={s.info}>
                <Text style={s.name}>{u.display_name}</Text>
                <Text style={s.handle}>@{u.username}</Text>
              </View>
              {u.relation !== 'self' && (
                <TouchableOpacity
                  style={u.relation === 'following' ? s.btnFollowing : s.btnFollow}
                  onPress={() => handleToggle(u)}
                  activeOpacity={0.8}
                >
                  <Text style={u.relation === 'following' ? s.btnFollowingTxt : s.btnFollowTxt}>
                    {u.relation === 'following' ? 'Unfollow' : 'Follow'}
                  </Text>
                </TouchableOpacity>
              )}
            </TouchableOpacity>
          )}
          ItemSeparatorComponent={() => <View style={s.sep} />}
          contentContainerStyle={users.length === 0 ? s.emptyWrap : undefined}
          ListEmptyComponent={
            <View style={s.empty}>
              <View style={{ opacity: 0.4 }}>
                <UiIcon name="users" size={40} color="#4a5568" strokeWidth={1.5} />
              </View>
              <Text style={s.emptyTxt}>
                {type === 'followers' ? 'No followers yet' : 'Not following anyone'}
              </Text>
            </View>
          }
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
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  avatarFallback: { backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1 },
  name: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  handle: { color: TEXT_TERTIARY, fontSize: 13 },
  btnFollow: { backgroundColor: accent, paddingHorizontal: 16, paddingVertical: 7, borderRadius: 20 },
  btnFollowTxt: { color: '#0d1117', fontSize: 13, fontWeight: '700' },
  btnFollowing: { backgroundColor: '#ef444422', borderWidth: 1, borderColor: '#ef4444', paddingHorizontal: 16, paddingVertical: 7, borderRadius: 20 },
  btnFollowingTxt: { color: '#ef4444', fontSize: 13, fontWeight: '700' },
  sep: { height: 1, backgroundColor: '#1f2937', marginLeft: 74 },
  emptyWrap: { flexGrow: 1, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: 10, padding: 40 },
  emptyTxt: { color: TEXT_SECONDARY, fontSize: 17 },
}));
