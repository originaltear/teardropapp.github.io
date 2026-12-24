/**
 * Month in Tears: /month, or /month?m=2026-12 for a certain one.
 *
 * One quiet page about a month that is over: the calendar in drops, the
 * feelings, how it compares with the month before, and who was there. The
 * newest month is free, the ones before it are Teardrop Pro. The cries
 * themselves, My Cries, the calendar and Year in Tears never are.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, ScrollView, Text, TouchableOpacity, useWindowDimensions, View, type LayoutChangeEvent,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionSheet } from '../components/ActionSheet';
import { FeelingDrop, MonthGrid } from '../components/MonthParts';
import { MonthShareSheet } from '../components/MonthShareSheet';
import { UiIcon } from '../components/UiIcon';
import { Drop } from '../components/WrappedParts';
import { useAuth } from '../lib/auth';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { featuresKnown, isFeatureOn, useFeature } from '../lib/flags';
import { inviteAFriend } from '../lib/invite';
import {
  computeMonth, feelingColor, fitRow, monthName, monthTitle, needsPro, NO_FEELING, parseMonth, pastMonths,
  reactionsInWords, unbroken, type MonthData, type MonthKey,
} from '../lib/month';
import { getMonthFriends, inviteUsed, offerInvite, type MonthFriends } from '../lib/month-friends';
import { usePro } from '../lib/purchases';
import { getProfileStats } from '../lib/social';
import { loadCries, withEarly, type Cry } from '../lib/storage';
import { themedStyles, useTheme } from '../lib/themes';

const tears = (n: number) => `${n} ${n === 1 ? 'tear' : 'tears'}`;

export default function MonthScreen() {
  const s = useS();
  const router = useRouter();
  const { theme: { accent } } = useTheme();
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const { m } = useLocalSearchParams<{ m?: string }>();
  const on = useFeature('month_in_tears');
  const pro = usePro();

  const [cries, setCries] = useState<Cry[]>([]);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<MonthKey | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [sharing, setSharing] = useState(false);

  // Opened from a notification there can be nothing to go back to.
  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/');
  }, [router]);

  useEffect(() => {
    featuresKnown.then(() => { if (!isFeatureOn('month_in_tears')) close(); });
  }, [close]);

  useFocusEffect(useCallback(() => {
    let here = true;
    loadCries(early => { if (here) { setCries(p => withEarly(p, early)); setLoading(false); } })
      .then(c => { if (here) setCries(c); })
      .catch(e => console.warn('[month] load failed:', e))
      .finally(() => { if (here) setLoading(false); });
    return () => { here = false; };
  }, [session?.user.id]));

  const months = useMemo(() => pastMonths(cries), [cries]);
  const newest = months[0]?.key ?? null;
  const key = picked ?? parseMonth(m) ?? newest;
  const month = useMemo(() => (key ? computeMonth(cries, key) : null), [cries, key]);
  const locked = !!key && !!month?.total && needsPro(key, months);

  const show = (k: MonthKey) => { setPicked(k); setSharing(false); };

  function body() {
    if (!on || loading || (locked && pro === null)) return <ActivityIndicator size="large" color={accent} style={{ flex: 1 }} />;
    if (!month?.total) {
      return (
        <Message
          title={key ? `Nothing from ${monthName(key)}` : 'No months yet'}
          text="A month you logged something in gets a page here once it is over."
          other={newest && newest !== key ? { label: `Open ${monthTitle(newest)}`, onPress: () => show(newest) } : undefined}
        />
      );
    }
    if (locked && !pro) {
      return (
        <Message
          icon="lock"
          title={monthTitle(month.key)}
          text="Looking back at earlier months is part of Teardrop Pro. The cries themselves are always there, in My Cries and in your calendar."
          main={{ label: 'See Teardrop Pro', onPress: () => router.push('/paywall') }}
          other={newest ? { label: `Back to ${monthName(newest)}`, onPress: () => show(newest) } : undefined}
        />
      );
    }
    return <Month month={month} userId={session?.user.id ?? null} newest={month.key === newest} onShare={() => setSharing(true)} />;
  }

  const title = key ? monthTitle(key) : 'Month in Tears';
  const heading = <Text style={s.eyebrow} maxFontSizeMultiplier={1.4}>{title.toUpperCase()}</Text>;
  return (
    <View style={[s.screen, { paddingTop: insets.top + 8 }]}>
      <View style={s.header}>
        {months.length > 1 ? (
          <TouchableOpacity
            style={s.monthBtn} onPress={() => setChoosing(true)} hitSlop={8} activeOpacity={0.7}
            accessibilityRole="button" accessibilityLabel={`${title}. Choose another month`}
          >
            {heading}
            <UiIcon name="chevronDown" size={17} color={TEXT_SECONDARY} />
          </TouchableOpacity>
        ) : heading}
        <TouchableOpacity style={s.close} onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
          <UiIcon name="x" size={22} color={TEXT_SECONDARY} />
        </TouchableOpacity>
      </View>

      {body()}

      {month && month.total > 0 && <MonthShareSheet month={month} visible={sharing} onClose={() => setSharing(false)} />}
      <ActionSheet
        visible={choosing}
        onClose={() => setChoosing(false)}
        title="Your months"
        actions={months.map(p => {
          const closed = !pro && needsPro(p.key, months);
          return {
            icon: p.key === key ? 'check' : closed ? 'lock' : 'calendar',
            label: monthTitle(p.key),
            hint: closed ? 'Teardrop Pro' : tears(p.total),
            onPress: () => show(p.key),
          };
        })}
      />
    </View>
  );
}

// ─── The page ─────────────────────────────────────────────────────────────────

function Month({ month, userId, newest, onShare }: {
  month: MonthData; userId: string | null; newest: boolean; onShare: () => void;
}) {
  const s = useS();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const low = window.height < 720;
  const width = Math.min(window.width, 560) - 48;
  const row = Math.min(low ? 34 : 44, width / 7);
  const single = month.total === 1;

  const friends = useFriends(month.key, userId);
  const received = friends && reactionsInWords(friends.received);
  const given = friends && reactionsInWords(friends.given);
  const invite = useInvite(month.key, newest && !!friends && !received && !given ? userId : null);

  return (
    <>
      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false} alwaysBounceVertical={false}>
        <Text style={[s.title, low && s.titleLow]} accessibilityRole="header">{month.title}</Text>
        <Text style={s.line}>{month.line}</Text>

        {single && (
          <View style={s.single}>
            <FeelingDrop emotion={month.drops[0]} size={low ? 56 : 72} />
            {month.feelings[0] && <Text style={[s.singleTxt, { color: month.feelings[0].color }]}>{month.feelings[0].label}</Text>}
          </View>
        )}

        <View style={{ marginTop: low ? 14 : 26 }}>
          <MonthGrid month={month} width={width} rowHeight={row} drop={row * 0.76} label={12} dot={5} />
        </View>

        {single ? <Text style={s.enough}>One day is enough to count.</Text> : <Feelings month={month} low={low} />}

        {month.comparison && (
          <View style={[s.section, low && s.sectionLow]}>
            <Text style={s.sentence}>{month.comparison.sentence}</Text>
            <Row name={month.comparison.before.name} drops={month.comparison.before.drops} />
            <Row name={month.name} drops={month.drops} />
          </View>
        )}

        {(received || given) && (
          <View style={[s.section, low && s.sectionLow]}>
            {received && <Text style={s.friends}>Others were there for you: {received}.</Text>}
            {given && <Text style={s.friends}>You were there for others: {given}.</Text>}
          </View>
        )}

        {invite && (
          <>
            <View style={{ flex: 1 }} />
            <TouchableOpacity
              style={s.invite} activeOpacity={0.7} accessibilityRole="button"
              onPress={() => { inviteUsed(userId!); inviteAFriend(); }}
            >
              <Text style={s.inviteTxt}>Know someone who'd get it? <Text style={s.inviteLink}>Invite a friend ›</Text></Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
      <View style={[s.footer, { paddingBottom: insets.bottom + 14 }]}>
        <TouchableOpacity style={s.share} onPress={onShare} activeOpacity={0.7} accessibilityRole="button">
          <Text style={s.shareTxt}>Share my month</Text>
        </TouchableOpacity>
      </View>
    </>
  );
}

/** A thin bar split by feeling, and the same in words. */
function Feelings({ month, low }: { month: MonthData; low: boolean }) {
  const s = useS();
  if (month.feelings.length === 0) return null;
  const parts = month.feelings.map(f => ({ id: f.id, color: f.color, count: f.count, text: unbroken(`${f.count} ${f.label}`) }));
  const none = month.withoutFeeling;
  return (
    <View style={{ marginTop: low ? 14 : 22 }}>
      <View style={s.bar} importantForAccessibility="no" accessibilityElementsHidden>
        {parts.map(p => <View key={p.id} style={{ flex: p.count, backgroundColor: p.color }} />)}
        {none > 0 && <View style={{ flex: none, backgroundColor: NO_FEELING }} />}
      </View>
      <Text style={s.legend}>
        {parts.map((p, i) => <Text key={p.id}>{i > 0 ? ' · ' : ''}<Text style={{ color: p.color }}>{p.text}</Text></Text>)}
        {none > 0 ? ` · ${unbroken(`${none} without a feeling`)}` : ''}
      </Text>
    </View>
  );
}

const SMALL = 15;
const PITCH = 20;

/** "October  ● ● ●  6 tears". Never "October 6", which reads as a date. */
function Row({ name, drops }: { name: string; drops: (string | null)[] }) {
  const s = useS();
  const { fontScale } = useWindowDimensions();
  const [room, setRoom] = useState(0);
  const { shown, more } = fitRow(drops.length, Math.floor(room / PITCH));
  const measure = (e: LayoutChangeEvent) => setRoom(e.nativeEvent.layout.width);
  return (
    <View style={s.row} accessible accessibilityLabel={`${name}, ${tears(drops.length)}`}>
      {/* As wide as the longest name, so the drops of both rows start in line. */}
      <Text style={[s.rowName, { minWidth: 84 * Math.max(1, fontScale) }]}>{name}</Text>
      <View style={s.rowDrops} onLayout={measure}>
        {room > 0 && drops.slice(0, shown).map((id, i) => (
          <View key={i} style={{ width: PITCH }}><Drop size={SMALL} color={feelingColor(id)} /></View>
        ))}
        {room > 0 && more > 0 && <Text style={s.rowMore} allowFontScaling={false}>+{more}</Text>}
      </View>
      <Text style={s.rowCount}>{tears(drops.length)}</Text>
    </View>
  );
}

/** Nothing to show, or not without Pro. */
function Message({ icon, title, text, main, other }: {
  icon?: string; title: string; text: string;
  main?: { label: string; onPress: () => void };
  other?: { label: string; onPress: () => void };
}) {
  const s = useS();
  const { theme: { accent } } = useTheme();
  return (
    <ScrollView contentContainerStyle={s.message} alwaysBounceVertical={false}>
      {icon ? <UiIcon name={icon} size={36} color={accent} strokeWidth={1.7} /> : <Drop size={44} color={accent} outline strokeWidth={50} />}
      <Text style={s.messageTitle} accessibilityRole="header">{title}</Text>
      <Text style={s.messageTxt}>{text}</Text>
      {main && (
        <TouchableOpacity style={s.main} onPress={main.onPress} activeOpacity={0.85} accessibilityRole="button">
          <Text style={s.mainTxt}>{main.label}</Text>
        </TouchableOpacity>
      )}
      {other && (
        <TouchableOpacity style={s.other} onPress={other.onPress} activeOpacity={0.7} accessibilityRole="button">
          <Text style={s.otherTxt}>{other.label}</Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
}

// ─── Others ───────────────────────────────────────────────────────────────────

function useFriends(key: MonthKey, userId: string | null): MonthFriends | null {
  const [found, setFound] = useState<{ key: MonthKey; friends: MonthFriends | null } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let here = true;
    getMonthFriends(key).then(friends => { if (here) setFound({ key, friends }); });
    return () => { here = false; };
  }, [key, userId]);
  return found?.key === key ? found.friends : null;
}

/** `userId` only when the page has nothing about others: then for those who follow nobody. */
function useInvite(key: MonthKey, userId: string | null): boolean {
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    setOffered(false);
    if (!userId) return;
    let here = true;
    getProfileStats(userId)
      .then(async stats => (stats?.following_count === 0 ? offerInvite(userId, key) : false))
      .then(yes => { if (here) setOffered(yes); })
      .catch(() => {});
    return () => { here = false; };
  }, [key, userId]);
  return offered;
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const useS = themedStyles(accent => ({
  screen: { flex: 1, backgroundColor: '#0d1117' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    minHeight: 44, paddingHorizontal: 24, width: '100%', maxWidth: 560, alignSelf: 'center',
  },
  monthBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minHeight: 44 },
  eyebrow: { color: TEXT_TERTIARY, fontSize: 13, fontWeight: '600', letterSpacing: 2, flexShrink: 1 },
  close: { width: 32, height: 44, alignItems: 'flex-end', justifyContent: 'center' },

  content: { flexGrow: 1, paddingHorizontal: 24, paddingBottom: 20, width: '100%', maxWidth: 560, alignSelf: 'center' },
  title: { color: '#f1f5f9', fontSize: 30, fontWeight: '700', letterSpacing: -0.5, marginTop: 6 },
  titleLow: { fontSize: 25, marginTop: 0 },
  line: { color: '#cbd5e1', fontSize: 16, lineHeight: 22, marginTop: 4 },

  single: { alignItems: 'center', marginTop: 22, gap: 8 },
  singleTxt: { fontSize: 15, fontWeight: '600' },
  enough: { color: TEXT_SECONDARY, fontSize: 15, textAlign: 'center', marginTop: 24 },

  bar: { flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', gap: 2 },
  legend: { color: TEXT_SECONDARY, fontSize: 15, lineHeight: 22, marginTop: 8 },

  section: { borderTopWidth: 1, borderTopColor: '#1f2937', marginTop: 20, paddingTop: 18, gap: 9 },
  sectionLow: { marginTop: 14, paddingTop: 13, gap: 7 },
  sentence: { color: '#f1f5f9', fontSize: 16, lineHeight: 23, marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowName: { color: TEXT_SECONDARY, fontSize: 15 },
  rowDrops: { flex: 1, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  rowMore: { color: TEXT_SECONDARY, fontSize: 13, fontWeight: '600' },
  rowCount: { color: TEXT_SECONDARY, fontSize: 15 },
  friends: { color: '#cbd5e1', fontSize: 15, lineHeight: 22 },

  invite: { minHeight: 44, justifyContent: 'center', marginTop: 16 },
  inviteTxt: { color: '#cbd5e1', fontSize: 15, lineHeight: 21 },
  inviteLink: { color: accent, fontWeight: '600' },

  footer: { paddingHorizontal: 24, paddingTop: 10, width: '100%', maxWidth: 560, alignSelf: 'center' },
  share: {
    minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: '#64748b',
    alignItems: 'center', justifyContent: 'center',
  },
  shareTxt: { color: '#e2e8f0', fontSize: 16, fontWeight: '600' },

  message: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36, paddingBottom: 80, gap: 12 },
  messageTitle: { color: '#f1f5f9', fontSize: 22, fontWeight: '700', textAlign: 'center', marginTop: 8 },
  messageTxt: { color: TEXT_SECONDARY, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  main: {
    alignSelf: 'stretch', minHeight: 50, borderRadius: 14, backgroundColor: accent,
    alignItems: 'center', justifyContent: 'center', marginTop: 12,
  },
  mainTxt: { color: '#0d1117', fontSize: 16, fontWeight: '700' },
  other: { minHeight: 44, justifyContent: 'center' },
  otherTxt: { color: accent, fontSize: 15, fontWeight: '600' },
}));
