/**
 * Statistics screen — /stats
 * Free: summary cards, cries per month, #1 emotion
 * Teardrop Pro: emotion breakdown, day of week, countries, top likers, active hour, emotion trends
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { loadCries, Cry } from '../lib/storage';
import { EMOTIONS, emotionById, isQuickEmotion, QUICK_EMOTION } from '../lib/emotions';
import { useAuth } from '../lib/auth';
import { usePro } from '../lib/purchases';
import { StatsSkeleton } from '../components/Skeleton';
import { Photo } from '../components/Photo';
import { countriesOf } from '../lib/countries';
import { computePlaces, namePlaces, Place } from '../lib/places';
import { supabase } from '../lib/supabase';
import { useTheme, themedStyles } from '../lib/themes';
import { EmotionIcon } from '../components/EmotionIcon';
import { Tear } from '../components/EmotionIcon';
import { UiIcon } from '../components/UiIcon';

import { localDayKey } from '../lib/format';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
// ─── Types ────────────────────────────────────────────────────────────────────

interface TopLiker {
  actor_id: string;
  count: number;
  username: string;
  display_name: string;
  avatar_uri: string | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
// Mon-first weekday order (JS getDay: 0=Sun)
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DAY_LABELS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

function getMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function hour12(h: number) {
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

function shortMonthLabel(ym: string) {
  const [y, m] = ym.split('-');
  const d = new Date(Number(y), Number(m) - 1);
  return `${MONTHS[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function StatCard({ value, label }: { value: string | number; label: string }) {
  const s = useS();
  return (
    <View style={s.statCard}>
      <Text style={s.statVal}>{value}</Text>
      <Text style={s.statLbl}>{label}</Text>
    </View>
  );
}

function SectionHeader({ title, pro }: { title: string; pro?: boolean }) {
  const s = useS();
  const { theme: { accent } } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 }}>
      <Text style={s.sectionTitle}>{title}</Text>
      {pro && <UiIcon name="gem" size={13} color={accent} />}
    </View>
  );
}

/** Horizontal bar row */
function HBar({ label, value, max, color, labelWidth = 80, emotion }: {
  label: string; value: number; max: number; color?: string; labelWidth?: number;
  /** Draws the emotion's own teardrop in front of the label. */
  emotion?: string;
}) {
  const { theme: { accent } } = useTheme();
  const fillColor = color ?? accent;
  return (
    <View style={hb.row}>
      <View style={[hb.labelCell, { width: labelWidth }]}>
        {emotion ? <EmotionIcon emotion={emotion} size={16} /> : null}
        <Text style={hb.label} numberOfLines={1}>{label}</Text>
      </View>
      <View style={hb.bg}>
        <View style={[hb.fill, { width: `${Math.max((value / Math.max(max, 1)) * 100, value > 0 ? 2 : 0)}%`, backgroundColor: fillColor }]} />
      </View>
      <Text style={hb.val}>{value}</Text>
    </View>
  );
}
const hb = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  labelCell: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 5 },
  label: { color: TEXT_SECONDARY, fontSize: 13, flexShrink: 1 },
  bg: { flex: 1, height: 20, backgroundColor: '#1f2937', borderRadius: 5, overflow: 'hidden' },
  fill: { height: 20, borderRadius: 5 },
  val: { color: TEXT_TERTIARY, fontSize: 11, fontVariant: ['tabular-nums'], width: 26, textAlign: 'right' },
});

/** Vertical bar chart for 24 hours */
function HourChart({ buckets }: { buckets: { hour: number; count: number }[] }) {
  const s = useS();
  const { theme: { accent } } = useTheme();
  const max = Math.max(...buckets.map(b => b.count), 1);
  const peak = buckets.reduce((best, b) => (b.count > best.count ? b : best), { hour: 0, count: 0 });
  return (
    <View>
      {peak.count > 0 && (
        <Text style={s.peakLabel}>
          Peak: <Text style={{ color: accent, fontWeight: '700' }}>{hour12(peak.hour)}</Text>
          {'  '}({peak.count} {peak.count === 1 ? 'cry' : 'cries'})
        </Text>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 72, gap: 2, marginTop: 8 }}>
        {buckets.map(b => (
          <View key={b.hour} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end' }}>
            <View style={{
              width: '80%',
              height: Math.max(b.count > 0 ? 4 : 2, (b.count / max) * 68),
              backgroundColor: b.hour === peak.hour ? accent : '#1f2937',
              borderRadius: 2,
            }} />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
        {[0, 4, 8, 12, 16, 20, 23].map(h => (
          <Text key={h} style={{ color: TEXT_TERTIARY, fontSize: 11, fontVariant: ['tabular-nums'] }}>
            {hour12(h)}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** What Pro adds here, named without giving any of it away. */
const LOCKED = [
  { icon: 'clock', label: 'The hour you cry most' },
  { icon: 'mapPin', label: 'The place you cry most' },
  { icon: 'calendar', label: 'Your hardest weekday' },
  { icon: 'heartHandshake', label: 'Who likes your cries most' },
];

/**
 * Everything Pro has on this screen, in one card. There used to be one locked
 * panel for each section, eight in a row, which read as an advert.
 *
 * The answers are not drawn at all, not even blurred: dimmed numbers could be
 * read straight through. Every grey bar is the same width, so it says nothing
 * about what it stands for.
 */
function PatternsCard({ onPress }: { onPress: () => void }) {
  const s = useS();
  const { theme: { accent } } = useTheme();
  return (
    <View style={s.section}>
      <Text style={s.lockTitle}>Your patterns</Text>
      <Text style={s.lockSub}>Up to 8 insights from your own cries</Text>
      <View style={s.lockList}>
        {LOCKED.map(l => (
          <View key={l.label} style={s.lockRow}>
            <UiIcon name={l.icon} size={17} color={accent} />
            <Text style={s.lockLabel}>{l.label}</Text>
            <View style={s.lockPill} />
          </View>
        ))}
      </View>
      <TouchableOpacity style={s.lockBtn} onPress={onPress} activeOpacity={0.85} accessibilityRole="button">
        <Text style={s.lockBtnTxt}>See all with Teardrop Pro</Text>
      </TouchableOpacity>
    </View>
  );
}

function ProSection({ title, children }: { title: string; children: React.ReactNode }) {
  const s = useS();
  return (
    <View style={s.section}>
      <SectionHeader title={title} pro />
      {children}
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function StatsScreen() {
  const s = useS();
  const router = useRouter();
  const { session } = useAuth();
  const { theme: { accent } } = useTheme();

  const [cries, setCries] = useState<Cry[]>([]);
  const [loading, setLoading] = useState(true);
  const pro = usePro();
  const [topLikers, setTopLikers] = useState<TopLiker[]>([]);
  // Place names arrive after the numbers: the maths is instant, the geocoder
  // isn't. The section renders with "Place 1" and fills in the real names when
  // they land, rather than holding the whole screen for a lookup.
  const [namedPlaces, setNamedPlaces] = useState<Place[] | null>(null);

  useFocusEffect(useCallback(() => {
    loadAll();
  }, [session]));

  // Only the first load shows the skeleton. It used to flash on every focus,
  // including coming back from a screen opened from here, so the numbers
  // already on screen blinked away and came back the same.
  const loadedOnce = useRef(false);

  async function loadAll() {
    if (!loadedOnce.current) setLoading(true);
    try {
      setCries(await loadCries());
    } catch (e) {
      console.warn('[stats] loadAll failed:', e);
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!pro || !session) return;
    let alive = true;
    (async () => {
      const { data } = await supabase
        .from('notifications')
        .select('actor_id, profile:profiles!notifications_actor_id_fkey(username, display_name, avatar_uri)')
        .eq('user_id', session.user.id)
        .eq('type', 'like');

      if (data) {
        const counts: Record<string, { count: number; username: string; display_name: string; avatar_uri: string | null }> = {};
        for (const row of data) {
          const p = row.profile as any;
          if (!p) continue;
          if (!counts[row.actor_id]) {
            counts[row.actor_id] = { count: 0, username: p.username ?? '', display_name: p.display_name ?? '', avatar_uri: p.avatar_uri ?? null };
          }
          counts[row.actor_id].count++;
        }
        const sorted: TopLiker[] = Object.entries(counts)
          .map(([actor_id, v]) => ({ actor_id, ...v }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5);
        if (alive) setTopLikers(sorted);
      }
    })().catch(e => console.warn('[stats] likes failed:', e));
    return () => { alive = false; };
  }, [pro, session]);

  const goPaywall = () => router.push('/paywall');
  const n = cries.length;

  // Pure maths over coordinates already on each cry — no network, no new
  // permission, works offline.
  const rawPlaces = useMemo(() => computePlaces(cries), [cries]);

  // Naming is the only part that talks to the geocoder, and only for Pro
  // users who can actually see the section. Cached per place, so this is a
  // handful of lookups once, not on every visit.
  useEffect(() => {
    if (!pro || rawPlaces.places.length === 0) { setNamedPlaces(null); return; }
    let alive = true;
    namePlaces(rawPlaces.places).then(p => { if (alive) setNamedPlaces(p); }).catch(() => {});
    return () => { alive = false; };
  }, [pro, rawPlaces]);

  const placeInsight = useMemo(() => {
    if (!namedPlaces) return rawPlaces;
    const home = namedPlaces[0] ?? rawPlaces.home;
    return { ...rawPlaces, places: namedPlaces, home };
  }, [rawPlaces, namedPlaces]);

  // ── Compute all stats (memoized — these are ~15 O(n) passes over `cries`
  //    that would otherwise re-run on every render, e.g. loading/Pro state) ──
  const stats = useMemo(() => {
    const now = new Date();

    // Periods
    const todayStr = now.toLocaleDateString('en-CA');
    const wkStart = (() => {
      const d = new Date(now);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Mon-start
      return d.toLocaleDateString('en-CA');
    })();
    const moKey = getMonthKey(now);
    const yr = now.getFullYear();

    const thisWeek  = cries.filter(c => localDayKey(c.createdAt) >= wkStart).length;
    const thisMonth = cries.filter(c => getMonthKey(new Date(c.createdAt)) === moKey).length;
    const thisYear  = cries.filter(c => new Date(c.createdAt).getFullYear() === yr).length;

    // Days logged replaces the old current/best streak pair. A streak counts
    // unbroken days, which in this app quietly asked people to keep crying to
    // hold on to a number. This just says how many days you wrote something.
    const daysLogged = new Set(
      cries.map(c => new Date(c.createdAt).toLocaleDateString('en-CA'))
    ).size;

    // Basics
    const avgIntensity = n > 0 ? (cries.reduce((s, c) => s + c.intensity, 0) / n).toFixed(1) : '-';
    const withPhoto = cries.filter(c => c.photoUri).length;
    const withNote  = cries.filter(c => c.note && c.note.trim().length > 0).length;

    const countryList = countriesOf(cries);
    const countryCount = countryList.length;

    // Twelve months back, then trimmed at the front.
    //
    // An account that started in June was drawing nine empty bars for the
    // months before it existed, which made the section three times taller than
    // its data and read as a wall of nothing. Those months are not a quiet
    // stretch worth seeing, they are time before this person was here. Empty
    // months *between* cries are kept, because a gap someone actually lived
    // through does say something.
    const allMonths = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
      const key = getMonthKey(d);
      const count = cries.filter(c => getMonthKey(new Date(c.createdAt)) === key).length;
      return { label: MONTHS[d.getMonth()], value: count };
    });
    const firstWithData = allMonths.findIndex(d => d.value > 0);
    const monthData = firstWithData <= 0 ? allMonths : allMonths.slice(firstWithData);
    const maxMonth = Math.max(...monthData.map(d => d.value), 1);

    // Emotion counts
    const emotionCounts: Record<string, number> = {};
    for (const c of cries) emotionCounts[c.emotion] = (emotionCounts[c.emotion] ?? 0) + 1;
    // Share of the cries that have a feeling, so one-tap logs don't shrink it.
    const felt = cries.length - (emotionCounts[QUICK_EMOTION] ?? 0);
    const emotionList = EMOTIONS
      .filter(e => emotionCounts[e.id])
      .sort((a, b) => (emotionCounts[b.id] ?? 0) - (emotionCounts[a.id] ?? 0));
    const topEmotion = emotionList[0] ?? null;

    // Weekday (Mon-first)
    const byDay = Array(7).fill(0);
    for (const c of cries) byDay[new Date(c.createdAt).getDay()]++;
    const weekdayData = DAY_ORDER.map((jsDay, i) => ({ label: DAY_LABELS[i], value: byDay[jsDay] }));
    const maxDay = Math.max(...weekdayData.map(d => d.value), 1);

    // Hourly
    const byHour = Array(24).fill(0);
    for (const c of cries) byHour[new Date(c.createdAt).getHours()]++;
    const hourBuckets = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: byHour[h] }));

    // Emotion trends — last 6 months, top 2 per month
    const sixAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const recentCries = cries.filter(c => new Date(c.createdAt) >= sixAgo);
    const trendMap: Record<string, Record<string, number>> = {};
    for (const c of recentCries) {
      if (isQuickEmotion(c.emotion)) continue;
      const ym = getMonthKey(new Date(c.createdAt));
      if (!trendMap[ym]) trendMap[ym] = {};
      trendMap[ym][c.emotion] = (trendMap[ym][c.emotion] ?? 0) + 1;
    }
    const trendMonths = Object.keys(trendMap).sort();
    const trendData = trendMonths.map(ym => ({
      ym,
      top: Object.entries(trendMap[ym])
        .sort(([, a], [, b]) => b - a)
        .slice(0, 2)
        .map(([id, count]) => ({ emotion: emotionById(id), count })),
    }));

    return {
      thisWeek, thisMonth, thisYear, daysLogged,
      avgIntensity, withPhoto, withNote, countryList, countryCount,
      monthData, maxMonth, emotionCounts, emotionList, topEmotion, felt,
      weekdayData, maxDay, hourBuckets, trendData,
    };
  }, [cries, n]);

  const {
    thisWeek, thisMonth, thisYear, daysLogged,
    avgIntensity, withPhoto, withNote, countryList, countryCount,
    monthData, maxMonth, emotionCounts, emotionList, topEmotion, felt,
    weekdayData, maxDay, hourBuckets, trendData,
  } = stats;

  // ── Render ────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <SafeAreaView style={s.container} edges={['top']}>
        <Header onBack={() => router.back()} />
        <StatsSkeleton />
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <SafeAreaView style={s.container} edges={['top']}>
        <Header onBack={() => router.back()} />
        <View style={s.empty}>
          <UiIcon name="chartColumn" size={52} color="#4a5568" strokeWidth={1.5} />
          <Text style={s.emptyTitle}>Statistics</Text>
          <Text style={s.emptyMsg}>
            Create an account to track your cry history, patterns, and emotions over time.
          </Text>
          <TouchableOpacity
            style={[s.emptyBtn, { backgroundColor: accent }]}
            onPress={() => router.push('/(auth)/login')}
            activeOpacity={0.85}
          >
            <Text style={s.emptyBtnTxt}>Create account</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (n === 0) {
    return (
      <SafeAreaView style={s.container} edges={['top']}>
        <Header onBack={() => router.back()} />
        <View style={s.empty}>
          <View style={{ opacity: 0.25 }}><UiIcon name="chartColumn" size={48} color="#4a5568" strokeWidth={1.5} /></View>
          <Text style={s.emptyTxt}>No cries logged yet</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <Header onBack={() => router.back()} />

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>

        {/* ── Row 1: This week / month / year ── */}
        <View style={s.cardRow}>
          <StatCard value={thisWeek}  label="This week" />
          <StatCard value={thisMonth} label="This month" />
          <StatCard value={thisYear}  label="This year" />
        </View>

        {/* ── Row 2: Total / days logged / avg intensity ── */}
        <View style={s.cardRow}>
          <StatCard value={n}            label="Total cries" />
          <StatCard value={daysLogged}   label="Days logged" />
          <StatCard value={avgIntensity} label="Avg intensity" />
        </View>

        {/* ── Row 3: Countries / with photo / with note ── */}
        <View style={[s.cardRow, { marginBottom: 0 }]}>
          <StatCard value={countryCount} label="Countries" />
          <StatCard value={withPhoto}    label="With photo" />
          <StatCard value={withNote}     label="With note" />
        </View>

        {/* ── CRIES PER MONTH (free) ── */}
        <View style={s.section}>
          <SectionHeader title="CRIES PER MONTH" />
          <View style={{ gap: 0 }}>
            {monthData.map((d, i) => (
              <HBar key={i} label={d.label} value={d.value} max={maxMonth} labelWidth={28} />
            ))}
          </View>
        </View>

        {/* ── #1 EMOTION (free) ── */}
        {topEmotion && (
          <View style={s.section}>
            <SectionHeader title="#1 EMOTION" />
            <View style={[s.emotionTop, { backgroundColor: topEmotion.color + '18', borderColor: topEmotion.color + '44' }]}>
              <EmotionIcon emotion={topEmotion.id} size={46} />
              <View style={{ flex: 1 }}>
                <Text style={[s.emotionTopName, { color: topEmotion.color }]}>{topEmotion.label}</Text>
                <Text style={s.emotionTopCount}>{emotionCounts[topEmotion.id]} {emotionCounts[topEmotion.id] === 1 ? 'cry' : 'cries'}</Text>
              </View>
              <Text style={[s.emotionTopPct, { color: topEmotion.color }]}>
                {Math.round((emotionCounts[topEmotion.id] / felt) * 100)}%
              </Text>
            </View>
          </View>
        )}

        {pro === false && <PatternsCard onPress={goPaywall} />}

        {/* ══════ TEARDROP PRO ══════ */}
        {pro && (<>

        {/* ── EMOTION BREAKDOWN ── */}
        <ProSection title="EMOTION BREAKDOWN">
          <View style={{ gap: 0 }}>
            {emotionList.map(e => (
              <HBar
                key={e.id}
                label={e.label}
                emotion={e.id}
                value={emotionCounts[e.id] ?? 0}
                max={n}
                color={e.color}
                labelWidth={124}
              />
            ))}
          </View>
        </ProSection>

        {/* ── DAY OF WEEK ── */}
        <ProSection title="DAY OF WEEK">
          <View style={{ gap: 0 }}>
            {weekdayData.map((d, i) => (
              <HBar key={i} label={d.label} value={d.value} max={maxDay} labelWidth={32} />
            ))}
          </View>
        </ProSection>

        {/* ── COUNTRIES ── */}
        <ProSection title="COUNTRIES">
          {countryList.length === 0 ? (
            <Text style={s.emptyInner}>No country data yet</Text>
          ) : (
            <View style={{ gap: 0 }}>
              {countryList.map(({ name, count }) => (
                <HBar key={name} label={name} value={count} max={n} labelWidth={160} />
              ))}
            </View>
          )}
        </ProSection>

        {/* ── YOUR PLACES ──
            The one section no other journal can copy. Daylio and Stoic know
            what you felt and when; only this app knows where, and until now it
            used that for nothing but drawing a pin. */}
        <ProSection title="YOUR PLACES">
          {placeInsight.places.length === 0 ? (
            <Text style={s.emptyInner}>No places yet</Text>
          ) : (
            <View style={{ gap: 0 }}>
              {placeInsight.places.slice(0, 5).map((p, i) => {
                const e = emotionById(p.dominant);
                return (
                  <HBar
                    key={`${p.latitude},${p.longitude}`}
                    label={p.name ?? `Place ${i + 1}`}
                    emotion={p.dominant}
                    value={p.count}
                    max={placeInsight.places[0].count}
                    labelWidth={160}
                    color={e?.color}
                  />
                );
              })}
            </View>
          )}
        </ProSection>

        {/* ── HOME AND AWAY ──
            A "why" rather than another "what". Daylio sells correlations
            between mood and activities; this is the same shape of answer built
            on the one column nobody else has. */}
        {placeInsight.awayCount > 0 && (
          <ProSection title="HERE AND ELSEWHERE">
            <Text style={s.placeLede}>
              {placeInsight.home?.name
                ? `Most of your cries happen around ${placeInsight.home.name}.`
                : 'Most of your cries happen in one place.'}
              {' '}
              {placeInsight.awayCount === 1
                ? 'One happened somewhere else.'
                : `${placeInsight.awayCount} happened somewhere else.`}
            </Text>

            <View style={s.awayRow}>
              <View style={s.awayCell}>
                <Text style={s.awayValue}>
                  {placeInsight.homeIntensity != null ? placeInsight.homeIntensity.toFixed(1) : '-'}
                </Text>
                {/*
                  Both labels are kept short and the same shape on purpose. The
                  left one used to read "intensity where you usually are", which
                  wrapped onto a second line while the right one did not, so the
                  two halves of a deliberately symmetric panel sat at different
                  heights. The lede above already names the place, so "here"
                  carries the same meaning in a line that fits.
                */}
                <Text style={s.awayLabel}>intensity here</Text>
                {placeInsight.homeEmotion && (
                  <View style={s.awayEmotionRow}>
                    <Text style={s.awayEmotion}>mostly</Text>
                    <EmotionIcon emotion={placeInsight.homeEmotion} size={15} />
                    <Text style={s.awayEmotion}>
                      {emotionById(placeInsight.homeEmotion)?.label}
                    </Text>
                  </View>
                )}
              </View>
              <View style={s.awayDivider} />
              <View style={s.awayCell}>
                <Text style={s.awayValue}>
                  {placeInsight.awayIntensity != null ? placeInsight.awayIntensity.toFixed(1) : '-'}
                </Text>
                <Text style={s.awayLabel}>intensity elsewhere</Text>
                {placeInsight.awayEmotion && (
                  <View style={s.awayEmotionRow}>
                    <Text style={s.awayEmotion}>mostly</Text>
                    <EmotionIcon emotion={placeInsight.awayEmotion} size={15} />
                    <Text style={s.awayEmotion}>
                      {emotionById(placeInsight.awayEmotion)?.label}
                    </Text>
                  </View>
                )}
              </View>
            </View>
          </ProSection>
        )}

        {/*
          ── WHO LIKED YOUR CRIES THE MOST ──

          Skipped entirely when there is still nothing to show. A whole panel saying "no likes yet" is a section spending real
          height to report its own absence, and on a screen that already has
          eleven of them that is the difference between a page and a scroll.
        */}
        {topLikers.length > 0 && (
        <ProSection title="WHO LIKED YOUR CRIES THE MOST">
          {
            topLikers.map((liker, i) => (
              <View key={liker.actor_id} style={[s.likerRow, i > 0 && { borderTopWidth: 1, borderTopColor: '#1a2233' }]}>
                <Text style={s.likerRank}>#{i + 1}</Text>
                <LikerAvatar uri={liker.avatar_uri} />
                <View style={{ flex: 1 }}>
                  <Text style={s.likerName}>{liker.display_name || liker.username}</Text>
                  <Text style={s.likerHandle}>@{liker.username}</Text>
                </View>
                <View style={s.likerCountRow}>
                  <Text style={[s.likerCount, { color: accent }]}>{liker.count}</Text>
                  <Tear size={14} filled color={accent} />
                </View>
              </View>
            ))
          }
        </ProSection>
        )}

        {/* ── YOUR MOST ACTIVE CRYING HOUR ── */}
        <ProSection title="YOUR MOST ACTIVE CRYING HOUR">
          <HourChart buckets={hourBuckets} />
        </ProSection>

        {/* ── EMOTION TRENDS (LAST 6 MONTHS) ── */}
        {/*
          The heading used to say "LAST 6 MONTHS" while the body showed however
          many months actually had a cry in them, which on this account was
          three. A title that promises more than the section holds makes the
          section look broken rather than young.
        */}
        <ProSection
         
          title={trendData.length > 0
            ? `EMOTION TRENDS (${trendData.length} ${trendData.length === 1 ? 'MONTH' : 'MONTHS'})`
            : 'EMOTION TRENDS'}
         
        >
          {trendData.length === 0 ? (
            <Text style={s.emptyInner}>Not enough data yet</Text>
          ) : (
            trendData.map(({ ym, top }) => (
              <View key={ym} style={s.trendRow}>
                <Text style={s.trendMonth}>{shortMonthLabel(ym)}</Text>
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  {top.map(({ emotion: e, count }) => e ? (
                    <View key={e.id} style={[s.emotionChip, { backgroundColor: e.color + '22' }]}>
                      <EmotionIcon emotion={e.id} size={20} />
                      <Text style={[s.emotionChipLabel, { color: e.color }]}>{e.label}</Text>
                      <Text style={s.emotionChipCount}>{count}</Text>
                    </View>
                  ) : null)}
                </View>
              </View>
            ))
          )}
        </ProSection>

        </>)}

        <View style={{ height: 32 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

// ─── Small sub-components used only in this file ──────────────────────────────

function Header({ onBack }: { onBack: () => void }) {
  const s = useS();
  const { theme: { accent } } = useTheme();
  return (
    <View style={s.header}>
      <TouchableOpacity onPress={onBack} style={s.backBtn} accessibilityRole="button" accessibilityLabel="Go back">
        <Text style={[s.backTxt, { color: accent }]}>←</Text>
      </TouchableOpacity>
      <Text style={s.title}>Statistics</Text>
      <View style={{ width: 36 }} />
    </View>
  );
}

function LikerAvatar({ uri }: { uri: string | null }) {
  const s = useS();
  const { theme: { accent } } = useTheme();
  if (uri) return <Photo uri={uri} style={s.likerAvatar} />;
  return (
    <View style={[s.likerAvatar, { backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center' }]}>
      <Tear size={17} filled color={accent} />
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const useS = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  backTxt: { color: accent, fontSize: 20 },
  title: { color: '#e2e8f0', fontSize: 17, fontWeight: '700' },

  scroll: { padding: 16, gap: 12, paddingBottom: 40 },

  // Stat cards
  cardRow: { flexDirection: 'row', gap: 10 },
  statCard: {
    flex: 1, backgroundColor: '#111827', borderRadius: 14,
    borderWidth: 1, borderColor: '#1f2937',
    paddingVertical: 14, paddingHorizontal: 8, alignItems: 'center', gap: 3,
  },
  statVal: { color: '#e2e8f0', fontSize: 20, fontWeight: '700' },
  statLbl: { color: TEXT_TERTIARY, fontSize: 11, textAlign: 'center' },

  // Sections
  section: {
    backgroundColor: '#111827', borderRadius: 16,
    borderWidth: 1, borderColor: '#1f2937', padding: 16,
  },
  sectionTitle: {
    color: TEXT_TERTIARY, fontSize: 11,
    letterSpacing: 1.2, textTransform: 'uppercase',
  },

  // #1 Emotion
  emotionTop: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    padding: 14, borderRadius: 12, borderWidth: 1,
  },
  emotionTopName: { fontSize: 17, fontWeight: '700' },
  emotionTopCount: { color: TEXT_SECONDARY, fontSize: 13, marginTop: 2 },
  emotionTopPct: { fontSize: 20, fontWeight: '800' },

  // Locked card
  lockTitle: { color: '#e2e8f0', fontSize: 17, fontWeight: '700' },
  lockSub: { color: TEXT_SECONDARY, fontSize: 13, marginTop: 2 },
  lockList: { marginTop: 14, gap: 14 },
  lockRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lockLabel: { flex: 1, color: '#e2e8f0', fontSize: 15 },
  lockPill: { width: 64, height: 14, borderRadius: 7, backgroundColor: '#263244' },
  lockBtn: {
    marginTop: 18, paddingVertical: 14, paddingHorizontal: 16,
    borderRadius: 14, backgroundColor: accent, alignItems: 'center',
  },
  lockBtnTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700', textAlign: 'center' },

  // Peak hour label
  peakLabel: { color: TEXT_SECONDARY, fontSize: 13 },

  // Top likers
  likerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  likerRank: { color: TEXT_TERTIARY, fontSize: 13, fontVariant: ['tabular-nums'], width: 24 },
  likerAvatar: { width: 36, height: 36, borderRadius: 18 },
  likerName: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  likerHandle: { color: TEXT_TERTIARY, fontSize: 13 },
  likerCount: { color: accent, fontSize: 15, fontWeight: '700' },

  // Countries
  emptyInner: { color: TEXT_SECONDARY, fontSize: 13 },
  likerCountRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  placeLede: { color: '#94a3b8', fontSize: 13, lineHeight: 19, marginBottom: 16 },
  awayRow: { flexDirection: 'row', alignItems: 'stretch' },
  awayCell: { flex: 1, alignItems: 'center', gap: 4 },
  awayDivider: { width: 1, backgroundColor: '#1f2937', marginHorizontal: 12 },
  awayValue: { color: '#e2e8f0', fontSize: 24, fontWeight: '800' },
  // Centred and single-line so the two halves stay level with each other even
  // if a translation or a large font setting makes one of them longer.
  awayLabel: { color: TEXT_TERTIARY, fontSize: 11, textAlign: 'center' },
  awayEmotion: { color: '#94a3b8', fontSize: 13, textAlign: 'center' },
  awayEmotionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 2 },

  // Emotion trends
  trendRow: { paddingVertical: 10, gap: 6, borderTopWidth: 1, borderTopColor: '#1a2233' },
  trendMonth: { color: TEXT_SECONDARY, fontSize: 11 },
  emotionChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12,
  },
  emotionChipLabel: { fontSize: 13, fontWeight: '600' },
  emotionChipCount: { color: TEXT_TERTIARY, fontSize: 11 },

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 40 },
  emptyTxt: { color: TEXT_SECONDARY, fontSize: 15 },
  emptyTitle: { color: '#e2e8f0', fontSize: 20, fontWeight: '700', marginTop: 4 },
  emptyMsg: { color: TEXT_TERTIARY, fontSize: 15, textAlign: 'center', lineHeight: 22, marginTop: 4 },
  emptyBtn: {
    marginTop: 16, paddingHorizontal: 28, paddingVertical: 14,
    borderRadius: 14, alignItems: 'center',
  },
  emptyBtnTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700' },
}));
