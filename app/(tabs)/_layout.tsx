import { useEffect, useState } from 'react';
import { Tabs } from 'expo-router';
import { View, Text, AppState, type ColorValue } from 'react-native';
import { useAuth } from '../../lib/auth';
import { getUnreadCount, subscribeUnreadCount } from '../../lib/social';
import { useTheme } from '../../lib/themes';
import { selection } from '../../lib/haptics';
import { UiIcon } from '../../components/UiIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TEXT_TERTIARY } from '../../lib/colors';

const TAB_BAR_BG = '#111827';
const INACTIVE = TEXT_TERTIARY;

function TabIcon({ name, color }: { name: string; color: ColorValue }) {
  return <UiIcon name={name} size={22} color={String(color)} />;
}

function NotifIcon({ color }: { color: ColorValue }) {
  const { session } = useAuth();
  const { theme: { accent } } = useTheme();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!session) { setCount(0); return; }
    // Skip ticks while backgrounded (no point burning data/battery), but
    // refresh immediately when the app comes back to the foreground.
    const tick = () => {
      if (AppState.currentState === 'active') getUnreadCount().then(setCount).catch(() => {});
    };
    tick();
    const interval = setInterval(tick, 30000);
    const sub = AppState.addEventListener('change', st => { if (st === 'active') tick(); });
    // Reading the alerts screen updates the count immediately — without this the
    // badge lingers until the next tick, which reads as the app being slow.
    const unsubscribe = subscribeUnreadCount(setCount);
    return () => { clearInterval(interval); sub.remove(); unsubscribe(); };
  }, [session]);

  return (
    <View>
      <UiIcon name="bell" size={22} color={String(color)} />
      {count > 0 && (
        <View style={{
          position: 'absolute', top: -4, right: -6,
          backgroundColor: accent, borderRadius: 8,
          minWidth: 16, height: 16,
          alignItems: 'center', justifyContent: 'center',
          paddingHorizontal: 3,
        }}>
          <Text style={{ color: '#0d1117', fontSize: 11, fontWeight: '800' }}>
            {count > 99 ? '99+' : count}
          </Text>
        </View>
      )}
    </View>
  );
}

export default function TabLayout() {
  const { theme: { accent } } = useTheme();
  // How much of the bottom edge the system already owns. Zero on a phone
  // using gesture navigation, around 48 on one using three buttons, which
  // is why a fixed height put the buttons on top of the tab labels.
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenListeners={{ tabPress: () => selection() }}
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: TAB_BAR_BG,
          borderTopColor: '#1f2937',
          borderTopWidth: 1,
          height: 60 + insets.bottom,
          paddingBottom: 8 + insets.bottom,
        },
        tabBarActiveTintColor: accent,
        tabBarInactiveTintColor: INACTIVE,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Map',
          tabBarIcon: ({ color }) => <TabIcon name="globe" color={color} />,
        }}
      />
      <Tabs.Screen
        name="feed"
        options={{
          title: 'Feed',
          tabBarIcon: ({ color }) => <TabIcon name="list" color={color} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color }) => <TabIcon name="user" color={color} />,
        }}
      />
      <Tabs.Screen
        name="notifications"
        options={{
          title: 'Alerts',
          tabBarIcon: ({ color }) => <NotifIcon color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color }) => <TabIcon name="settings" color={color} />,
        }}
      />
    </Tabs>
  );
}
