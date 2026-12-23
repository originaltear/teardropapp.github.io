/**
 * Blocked users.
 *
 * Was a modal inside the Settings tab. Moved to its own route so the Visibility
 * page can link to it like everything else there, and so unblocking someone
 * isn't buried two sheets deep.
 */
import { useCallback, useState } from 'react';
import {
  View, Text, FlatList, Image, TouchableOpacity, StyleSheet, ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '../lib/auth';
import { getBlockedUsers, unblockUser, BlockedUser } from '../lib/social';
import { SubScreen } from '../components/SettingsRows';
import { Avatar } from '../components/Avatar';
import { UiIcon } from '../components/UiIcon';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { confirm, done, notice } from '../lib/dialogs';
import { useTheme } from '../lib/themes';


export default function BlockedUsersScreen() {
  const { theme: { accent } } = useTheme();
  const { session } = useAuth();
  const [users, setUsers] = useState<BlockedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useFocusEffect(useCallback(() => {
    if (!session) { setLoading(false); return; }
    getBlockedUsers()
      .then(list => { setUsers(list); setFailed(false); })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, [session]));

  async function confirmUnblock(u: BlockedUser) {
    const yes = await confirm({
      title: `Unblock @${u.username}?`, message: "They'll be able to see and reach you again.",
      action: 'Unblock', icon: 'ban', destructive: false,
    });
    if (!yes) return;
    if (!(await unblockUser(u.id))) {
      notice('Not unblocked', "We couldn't reach Teardrop. Try again when you're online.", { icon: 'wifiOff' });
      return;
    }
    setUsers(prev => prev.filter(x => x.id !== u.id));
    done(`@${u.username} is unblocked`);
  }

  return (
    <SubScreen title="Blocked users">
      {loading ? (
        <View style={s.center}><ActivityIndicator color={accent} /></View>
      ) : users.length === 0 ? (
        <View style={s.center}>
          <View style={s.emptyEmoji}>
            <UiIcon name={failed ? 'wifiOff' : 'ban'} size={36} color="#4a5568" strokeWidth={1.5} />
          </View>
          <Text style={s.emptyTxt}>{failed ? "Can't reach Teardrop" : "You haven't blocked anyone"}</Text>
          <Text style={s.emptySub}>
            {failed
              ? 'Check your connection, then open this page again.'
              : 'You can block someone from their profile, or straight after reporting them.'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={users}
          keyExtractor={u => u.id}
          contentContainerStyle={{ paddingTop: 8 }}
          renderItem={({ item }) => (
            <View style={s.row}>
              <Avatar uri={item.avatar_uri} />
              <View style={{ flex: 1 }}>
                <Text style={s.name} numberOfLines={1}>{item.display_name}</Text>
                <Text style={s.handle} numberOfLines={1}>@{item.username}</Text>
              </View>
              <TouchableOpacity style={s.btn} onPress={() => confirmUnblock(item)} activeOpacity={0.8}>
                <Text style={s.btnTxt}>Unblock</Text>
              </TouchableOpacity>
            </View>
          )}
        />
      )}
    </SubScreen>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 40 },
  emptyEmoji: { opacity: 0.35 },
  emptyTxt: { color: '#94a3b8', fontSize: 15 },
  emptySub: { color: TEXT_SECONDARY, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 20, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  avatarFallback: { backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center' },
  name: { color: '#e2e8f0', fontSize: 15 },
  handle: { color: TEXT_TERTIARY, fontSize: 13, marginTop: 2 },
  btn: {
    paddingHorizontal: 14, paddingVertical: 8,
    borderRadius: 14, borderWidth: 1, borderColor: '#1f2937',
  },
  btnTxt: { color: '#94a3b8', fontSize: 13, fontWeight: '600' },
});
