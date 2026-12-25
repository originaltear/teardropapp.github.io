import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, TouchableOpacity, Text,
  ActivityIndicator, Modal, FlatList, ScrollView, Linking,
  useWindowDimensions, Pressable, AppState, type GestureResponderEvent,
} from 'react-native';
import MapView, { Region } from 'react-native-maps';
import Supercluster from 'supercluster';
import * as Location from 'expo-location';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { loadCries, withEarly, Cry } from '../../lib/storage';
import { requestPermission } from '../../lib/permission-queue';
import {
  ageOf, agoInWords, findPosition, isFresh, lastKnown, newest, OLD_MS, type Position,
} from '../../lib/position';
import { emotionById, isQuickEmotion, QUICK_EMOTION } from '../../lib/emotions';
import {
  getDefaultCryVisibility, getMapCries, rememberedCryVisibility, MapFilter, SocialCry,
} from '../../lib/social';
import { isWrappedEnabled, currentWrappedYear } from '../../lib/wrapped';
import { useAuth } from '../../lib/auth';
import { track } from '../../lib/track';
import { maybeAskForReview, notNow } from '../../lib/review';
import { TearsBadge } from '../../components/TearsBadge';
import { DARK_MAP_STYLE } from '../../lib/map-style';
import { EmotionPin, ClusterPin, LocationDot } from '../../components/MapMarkers';
import { useSplashGate } from '../../components/AppSplash';
import { PressableScale } from '../../components/PressableScale';
import { QuickLogSheet } from '../../components/QuickLogSheet';
import { TagPills } from '../../components/TagPills';
import { Avatar } from '../../components/Avatar';
import { Drops } from '../../components/Drops';
import { EmotionIcon } from '../../components/EmotionIcon';
import { UiIcon } from '../../components/UiIcon';
import { ActionSheet } from '../../components/ActionSheet';
import { AudioPlayer } from '../../components/AudioPlayer';
import { CryPhoto } from '../../components/CryPhoto';
import { fullDateTime, timeAgo } from '../../lib/format';
import { tapLight, tapMedium, selection } from '../../lib/haptics';
import { useTheme, themedStyles } from '../../lib/themes';
import { Tear } from '../../components/EmotionIcon';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../../lib/colors';
import { askToDeleteCry } from '../../lib/delete-cry';
import { confirm, done, notice, openSettingsNotice } from '../../lib/dialogs';
import { whenAsked, type Shortcut } from '../../lib/shortcuts';
import { saveQuick } from '../../lib/quick-save';
import { useAchievementToast } from '../../components/AchievementToastProvider';
import { visibilityLabel } from '../../components/BulkActionsBar';

// ─── Normalize Cry | SocialCry → common shape ─────────────────────────────────

interface NormalizedCry {
  id: string;
  userId?: string;
  date: string;
  emotion: string;
  intensity: number;
  note?: string;
  photoUri?: string;
  audioUri?: string;
  tags?: string[];
  latitude: number;
  longitude: number;
  profile?: { display_name: string; username: string; avatar_uri: string | null; selected_tears?: string[] };
}

function normalizeCry(c: Cry | SocialCry): NormalizedCry {
  const sc = c as SocialCry;
  const lc = c as Cry;
  return {
    id:        c.id,
    userId:    sc.user_id,
    date:      sc.created_at ?? lc.createdAt ?? '',
    emotion:   c.emotion,
    intensity: c.intensity,
    note:      sc.note ?? lc.note,
    photoUri:  sc.photo_uri ?? lc.photoUri,
    audioUri:  sc.audio_uri ?? lc.audioUri,
    tags:      (sc.tags ?? lc.tags) ?? undefined,
    latitude:  c.latitude,
    longitude: c.longitude,
    profile:   sc.profile,
  };
}

/** Cries read from the phone or from Mine carry no owner: they are always one's own. */
function isOwn(c: Cry | SocialCry, me?: string): boolean {
  const owner = (c as SocialCry).user_id;
  return !owner || owner === me;
}

const FAB_SIZE = 64;
/** How much of a note the card on the map shows before it hands over. */
const NOTE_PREVIEW = 500;

const FILTERS: MapFilter[] = ['mine', 'following', 'global'];
const FILTER_ICON = { mine: 'user', following: 'users', global: 'globe' } as const;
const FILTER_LABEL: Record<MapFilter, string> = {
  mine: 'Mine', following: 'Following', global: 'Global',
};
const FILTER_A11Y: Record<MapFilter, string> = {
  mine: 'Show my cries', following: 'Show cries from people you follow', global: 'Show public cries from everyone',
};

// ─── Cry detail card ──────────────────────────────────────────────────────────

function CryDetailCard({ cry: rawCry, own, onClose, onDeleted }: {
  cry: Cry | SocialCry;
  /** Theirs to edit and delete. */
  own: boolean;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const styles = useStyles();
  const cry = normalizeCry(rawCry);
  const emotion = emotionById(cry.emotion);
  const hasProfile = !!cry.profile;
  const router = useRouter();
  // Counted in characters as people see them, not UTF-16 units, so the cut can
  // never land in the middle of an emoji and leave a broken glyph.
  const noteChars = cry.note ? Array.from(cry.note) : [];
  const noteIsLong = noteChars.length > NOTE_PREVIEW;
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [menu, setMenu] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function handleDelete() {
    if (deleting || !(await askToDeleteCry(cry, setDeleting))) return;
    onClose();
    onDeleted(cry.id);
  }

  return (
    <>
      <View style={styles.handle} />

      {/* Profile row — tappable to open their profile */}
      {hasProfile && (
        <TouchableOpacity
          style={styles.profileRow}
          activeOpacity={0.75}
          onPress={() => cry.userId && router.push(`/user-profile?id=${cry.userId}`)}
        >
          <Avatar uri={cry.profile!.avatar_uri} size={38} />
          <View style={styles.profileInfo}>
            <Text style={styles.profileName}>{cry.profile!.display_name}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={styles.profileHandle}>@{cry.profile!.username}</Text>
              {cry.profile!.selected_tears && cry.profile!.selected_tears.length > 0 && (
                <TearsBadge tears={cry.profile!.selected_tears} />
              )}
            </View>
          </View>
          <Text style={styles.profileArrow}>›</Text>
        </TouchableOpacity>
      )}

      <View style={styles.cardHeader}>
        <View style={styles.emotionHead}>
          <EmotionIcon emotion={cry.emotion} size={56} label={emotion?.label ?? cry.emotion} />
          <Text style={[styles.badgeLabel, { color: emotion?.color ?? '#6fe0e6' }]}>
            {emotion?.label ?? cry.emotion}
          </Text>
        </View>
        {own && (
          <TouchableOpacity
            onPress={() => setMenu(true)}
            disabled={deleting}
            style={styles.closeBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Options: edit or delete"
          >
            {deleting
              ? <ActivityIndicator size="small" color={TEXT_TERTIARY} />
              : <UiIcon name="ellipsis" size={20} color={TEXT_TERTIARY} />}
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close">
          <UiIcon name="x" size={18} color={TEXT_TERTIARY} />
        </TouchableOpacity>
      </View>

      <Text style={styles.dateText}>{fullDateTime(cry.date)}</Text>
      <Drops intensity={cry.intensity} color={emotion?.color} />

      <TagPills tags={cry.tags} />

      {cry.photoUri ? (
        <CryPhoto uri={cry.photoUri} style={styles.photo} />
      ) : null}

      {cry.note ? (
        <View style={styles.noteBox}>
          {/* The card is a glance at a pin on a map, not a reading view. A note
              can run to 2000 characters, so it is cut here and unfolds in
              place. It unfolds rather than opening the cry's own screen because
              that screen reads from the server, and a guest's cries, or ones
              saved offline and not yet sent, only exist on the phone. */}
          <Text style={styles.noteText}>
            {noteIsLong && !noteExpanded
              ? `${noteChars.slice(0, NOTE_PREVIEW).join('').trimEnd()}…`
              : cry.note}
          </Text>
          {noteIsLong && !noteExpanded && (
            <TouchableOpacity
              onPress={() => setNoteExpanded(true)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Show the whole note"
            >
              <Text style={styles.readMore}>Read the full note</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <Text style={styles.noNote}>No note</Text>
      )}

      {cry.audioUri ? <AudioPlayer uri={cry.audioUri} /> : null}

      {/* Someone else's cry could be read from the map but not responded to.
          On a public profile that is exactly where a stranger might say
          something kind, so the card now leads to the thread. Own cries skip
          it: there is nothing to open that the card isn't already showing. */}
      {hasProfile && (
        <TouchableOpacity
          style={styles.fullCryBtn}
          onPress={() => { onClose(); router.push(`/cry-detail?id=${cry.id}`); }}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Open the full cry, with comments and reactions"
        >
          <Text style={styles.fullCryTxt}>See full cry</Text>
          <Text style={styles.fullCryArrow}>›</Text>
        </TouchableOpacity>
      )}

      {own && (
        <ActionSheet
          visible={menu}
          onClose={() => setMenu(false)}
          title="Your cry"
          actions={[
            { icon: 'pencil', label: 'Edit', onPress: () => { onClose(); router.push(`/log-cry?editId=${cry.id}`); } },
            { icon: 'trash', label: 'Delete', destructive: true, onPress: handleDelete },
          ]}
        />
      )}
    </>
  );
}

// ─── Cluster contents: one row per cry inside a tapped cluster ─────────────────

// Cap the scrollable list so the sheet never covers the whole screen.

function ClusterRow({ cry: rawCry, onPress }: { cry: Cry | SocialCry; onPress: () => void }) {
  const styles = useStyles();
  const cry = normalizeCry(rawCry);
  const emotion = emotionById(cry.emotion);
  const color = emotion?.color ?? '#6fe0e6';
  return (
    <TouchableOpacity style={styles.clRow} onPress={onPress} activeOpacity={0.7}>
      {cry.profile ? <Avatar uri={cry.profile.avatar_uri} size={38} /> : null}
      <View style={{ flex: 1, gap: 4 }}>
        {cry.profile ? (
          <Text style={styles.clUser} numberOfLines={1}>
            {cry.profile.display_name} <Text style={styles.clHandle}>@{cry.profile.username}</Text>
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Text style={[styles.clEmotion, { color, backgroundColor: color + '22' }]}>
            {emotion?.label ?? cry.emotion}
          </Text>
          <Drops intensity={cry.intensity} size={11} color={color} />
          {cry.photoUri ? <UiIcon name="camera" size={12} color={TEXT_TERTIARY} /> : null}
          {cry.audioUri ? <UiIcon name="mic" size={12} color={TEXT_TERTIARY} /> : null}
        </View>
        {cry.note ? <Text style={styles.clNote} numberOfLines={1}>{cry.note}</Text> : null}
        <Text style={styles.clDate}>{timeAgo(cry.date)}</Text>
      </View>
      <Text style={styles.clArrow}>›</Text>
    </TouchableOpacity>
  );
}

// ─── Map screen ───────────────────────────────────────────────────────────────

export default function MapScreen() {
  const styles = useStyles();
  // No bottom inset anywhere below. This screen lives inside the tab navigator,
  // whose bar is already `60 + insets.bottom` tall, so the content area above it
  // ends clear of the system's navigation buttons. Adding the inset again here
  // counted it twice and pushed the whole cluster ~48pt up the screen on
  // three-button navigation. The two Modals further down are the exception:
  // a Modal covers the tab bar, so those do need the inset.
  const router = useRouter();
  const { session } = useAuth();
  const { queueAchievements } = useAchievementToast();
  const { theme: { accent } } = useTheme();
  const { markMapReady } = useSplashGate();
  // Read at render, not at import: a measurement taken once is wrong after a
  // rotation or on a folding phone.
  const { height: winH } = useWindowDimensions();
  const mapRef = useRef<MapView>(null);
  const initialRegionRef = useRef<Region | null>(null);
  const [gpsReady, setGpsReady] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<Position | null>(null);
  const positionRef = useRef<Position | null>(null);
  const [cries, setCries] = useState<(Cry | SocialCry)[]>([]);
  const [selectedCry, setSelectedCry] = useState<Cry | SocialCry | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [mapFilter, setMapFilter] = useState<MapFilter>('mine');
  // Recap entry point — stays hidden until app_config.wrapped_enabled is on.
  const [wrappedOn, setWrappedOn] = useState(false);
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  // Which logging button is waiting on a fresh position, if either.
  const [locating, setLocating] = useState<'add' | 'quick' | null>(null);
  const locatingRef = useRef(false);
  // Current visible region — drives which clusters are computed
  const [region, setRegion] = useState<Region | null>(null);
  // The cluster the user tapped — drives the "cries in this cluster" sheet
  const [clusterView, setClusterView] = useState<{
    cries: (Cry | SocialCry)[]; clusterId: number; lng: number; lat: number;
  } | null>(null);

  /**
   * Whether the map has wandered far enough from the user for a way back to be
   * worth offering. Measured against the visible span rather than a fixed
   * distance, so it behaves the same zoomed into a street or out to a
   * continent. Degrees are crude near the poles and entirely good enough for
   * "am I still looking at roughly where I am".
   */
  const looksAt = (r: Region, p: Position) =>
    Math.abs(r.latitude - p.latitude) <= r.latitudeDelta * 0.75 &&
    Math.abs(r.longitude - p.longitude) <= r.longitudeDelta * 0.75;
  const showRecentre = !!(gpsCoords && region && !looksAt(region, gpsCoords));

  function setPosition(p: Position) {
    // A slow answer must not put back where they were before.
    if (newest(positionRef.current, p) !== p) return;
    positionRef.current = p;
    setGpsCoords(p);
  }

  // Read after a wait, so it has to be what is on the screen by then.
  const viewRef = useRef<{ region: Region | null; busy: boolean }>({ region: null, busy: false });
  viewRef.current = { region, busy: !!selectedCry || !!clusterView };

  /** The map goes along when it was looking at them, and stays when they had looked elsewhere. */
  function followTo(was: Position | null, p: Position) {
    const { region, busy } = viewRef.current;
    if (busy) return;
    if (!was) {
      // At once: Log a cry opens over the map, and stopped it halfway there.
      mapRef.current?.animateToRegion({ latitude: p.latitude, longitude: p.longitude, latitudeDelta: 0.05, longitudeDelta: 0.05 }, 0);
    } else if (region && looksAt(region, was) && !looksAt(region, p)) {
      mapRef.current?.animateToRegion({ ...region, latitude: p.latitude, longitude: p.longitude }, 450);
    }
  }

  // Back after a while, perhaps somewhere else. Looked up at once, so it is
  // there before anyone reaches for the button.
  const refreshRef = useRef<() => void>(() => {});
  refreshRef.current = async () => {
    const was = positionRef.current;
    if (!was || isFresh(was) || locatingRef.current) return;
    const allowed = await Location.getForegroundPermissionsAsync().catch(() => null);
    if (allowed?.status !== 'granted') return;
    const now = await findPosition(12000, Location.Accuracy.Balanced);
    if (!now) return;
    setPosition(now);
    followTo(was, now);
  };
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state === 'active') refreshRef.current(); });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const applyCoords = (p: Position) => {
      if (!initialRegionRef.current) {
        const r: Region = { latitude: p.latitude, longitude: p.longitude, latitudeDelta: 0.05, longitudeDelta: 0.05 };
        initialRegionRef.current = r;
        setRegion(r);
      }
      setPosition(p);
      setGpsReady(true);
    };

    (async () => {
      try {
        // Queued so it can't collide with the tracking or notification prompts
        // (see lib/permission-queue.ts). The map is what the user came for, so
        // this is the one that should reach them first.
        const before = await Location.getForegroundPermissionsAsync().catch(() => null);
        const { status } = await requestPermission(() =>
          Location.requestForegroundPermissionsAsync()
        );
        if (before?.status === 'undetermined') track('permission', { which: 'location', answer: status });
        if (status !== 'granted') { setPermissionDenied(true); return; }

        // 1. Last known position is instant (no GPS round-trip) — get the map
        //    on screen immediately and refine with the live fix below.
        const last = await lastKnown();
        if (last) applyCoords(last);

        // 2. Live fix, bounded so a cold GPS / indoor user is never stuck on
        //    the spinner forever.
        const live = await findPosition(12000, Location.Accuracy.Balanced);
        if (live) {
          applyCoords(live);
        } else if (!last) {
          // No fix at all — show the map zoomed out rather than blocking the
          // whole tab. Logging tries again for a fix when tapped.
          initialRegionRef.current = { latitude: 20, longitude: 0, latitudeDelta: 100, longitudeDelta: 100 };
          setRegion(initialRegionRef.current);
          setGpsReady(true);
        }
      } catch (e) {
        console.warn('[map] location failed:', e);
        if (!initialRegionRef.current) {
          initialRegionRef.current = { latitude: 20, longitude: 0, latitudeDelta: 100, longitudeDelta: 100 };
          setRegion(initialRegionRef.current);
        }
        setGpsReady(true);
      } finally {
        // Tell the splash the map is ready (resolved one way or another) so the
        // loading bar can complete and the splash can fade out.
        markMapReady();
      }
    })();
  }, [markMapReady]);

  // The last list each filter showed. Switching Mine / Following / Global draws
  // that at once and lets the network only refresh it, instead of leaving the
  // old filter's pins up for the length of a round trip. Following is fetched
  // ahead while on Mine, since it is the next tap.
  const criesByFilter = useRef<Partial<Record<MapFilter, (Cry | SocialCry)[]>>>({});
  const mapFilterRef = useRef(mapFilter);
  mapFilterRef.current = mapFilter;
  // Another account must never see the last one's pins, even for a frame.
  const sessionUserId = session?.user?.id;
  useEffect(() => { criesByFilter.current = {}; }, [sessionUserId]);

  const reloadCries = useCallback(() => {
    const onErr = (e: unknown) => console.warn('[map] load cries failed:', e);
    const fetchFor = (f: MapFilter) => (session && f !== 'mine' ? getMapCries(f) : loadCries(early => {
      if (mapFilterRef.current === 'mine') setCries(p => withEarly(p as Cry[], early));
    }));
    const cached = criesByFilter.current[mapFilter];
    if (cached) setCries(cached);
    const filter = mapFilter;
    fetchFor(filter).then(list => {
      criesByFilter.current[filter] = list;
      // A slow answer for a filter the user has already left must not land.
      if (mapFilterRef.current === filter) setCries(list);
    }).catch(onErr);
    if (session && filter === 'mine' && !criesByFilter.current.following) {
      fetchFor('following').then(list => { criesByFilter.current.following = list; }).catch(onErr);
    }
  }, [session, mapFilter]);

  useFocusEffect(useCallback(() => {
    reloadCries();
    isWrappedEnabled().then(setWrappedOn).catch(() => {});
  }, [reloadCries]));

  function forgetCry(id: string) {
    const without = (list: (Cry | SocialCry)[]) => list.filter(c => c.id !== id);
    for (const f of FILTERS) {
      const list = criesByFilter.current[f];
      if (list) criesByFilter.current[f] = without(list);
    }
    setCries(without);
  }

  const segmentRefs = useRef<Partial<Record<MapFilter, View | null>>>({});
  const backdropRef = useRef<View>(null);

  /**
   * An open sheet lies over the whole screen, so a tap on Mine, Following or
   * Global lands on the empty space above it. It used to only close the sheet,
   * and the filter needed a second tap. Now that tap does both.
   */
  function handleBackdropPress(e: GestureResponderEvent) {
    const { locationX, locationY } = e.nativeEvent;
    const close = () => { setSelectedCry(null); setClusterView(null); };
    if (!session || !backdropRef.current) { close(); return; }
    backdropRef.current.measureInWindow((bx, by) => {
      const x = bx + locationX, y = by + locationY;
      for (const f of FILTERS) {
        segmentRefs.current[f]?.measureInWindow((sx, sy, w, h) => {
          if (x >= sx && x < sx + w && y >= sy && y < sy + h) chooseFilter(f);
        });
      }
      close();
    });
  }

  function chooseFilter(f: MapFilter) {
    if (f === mapFilterRef.current) return;
    selection();
    setMapFilter(f);
  }

  // Left alone on the map for a while: the one quiet moment to ask for a
  // rating (lib/review.ts). Going anywhere else first means not this time.
  useFocusEffect(useCallback(() => {
    const t = setTimeout(() => { if (AppState.currentState === 'active') maybeAskForReview(); }, 8000);
    return () => { clearTimeout(t); notNow(); };
  }, []));

  /**
   * Coordinates to log against, fetching a fresh fix when the one from mount
   * never arrived. Before, a missing fix only produced an alert asking the user
   * to try again, and trying again re-read the same empty value, so someone on
   * a cold GPS in a moving car could tap forever without anything being tried.
   */
  async function ensureCoords(which: 'add' | 'quick') {
    const was = positionRef.current;
    if (isFresh(was)) return was;
    if (locatingRef.current) return null;
    locatingRef.current = true;
    setLocating(which);
    try {
      let { status } = await Location.getForegroundPermissionsAsync();
      // "Allow once" on iPhone runs out while the app is away.
      if (status === 'undetermined') {
        ({ status } = await requestPermission(() => Location.requestForegroundPermissionsAsync()));
      }
      const on = await Location.hasServicesEnabledAsync().catch(() => true);
      if (!was && status !== 'granted') {
        openSettingsNotice('Location is off', 'Teardrop needs your location to place a cry on the map.', 'mapPin');
        return null;
      }
      if (!was && !on) {
        notice('Location is off', "Turn on location in your phone's settings, then tap again.", { icon: 'mapPin' });
        return null;
      }

      // High rather than Balanced: Balanced lets the phone answer from wifi and
      // cell towers, which is exactly what is missing on a rural road, and a
      // cold satellite fix needs longer than the 12 seconds the map waits.
      let coords = status === 'granted' && on
        ? await findPosition(was ? 8000 : 20000, Location.Accuracy.High)
        : null;

      if (!coords) {
        coords = newest(was, await lastKnown());
        if (!coords) {
          notice(
            'Still looking for you',
            "Your phone couldn't find its position yet. Being outside or near a window helps. Tap again to keep trying.",
            { icon: 'mapPin' },
          );
          return null;
        }
        // Better a cry a little off than none, but not without them knowing.
        const age = ageOf(coords);
        if (age > OLD_MS && !(await confirm({
          title: "Can't find where you are now",
          message: `Your phone last knew where you were ${agoInWords(age)}. The pin will land there.`,
          action: 'Use that place', cancel: 'Not now', icon: 'mapPin', destructive: false,
        }))) return null;
      }

      setPosition(coords);
      followTo(was, coords);
      return coords;
    } finally {
      locatingRef.current = false;
      setLocating(null);
    }
  }

  async function handleAddCry(from: 'plus' | 'shortcut' = 'plus') {
    notNow();
    const coords = await ensureCoords('add');
    if (!coords) return;
    track('log_opened', { from });
    router.push({
      pathname: '/log-cry',
      params: { lat: String(coords.latitude), lng: String(coords.longitude) },
    });
  }

  /** One pin, no questions. What was saved is said, also who can see it. */
  async function handleDrop() {
    notNow();
    const coords = await ensureCoords('quick');
    if (!coords) return;
    track('log_opened', { from: 'shortcut' });
    const visibility = await Promise.race([
      getDefaultCryVisibility(),
      new Promise<null>(res => { setTimeout(() => res(null), 2500); }),
    ]) ?? await rememberedCryVisibility();
    const saved = await saveQuick({
      coords, emotion: QUICK_EMOTION, visibility, session, onAchievements: queueAchievements,
    });
    if (!saved) return;
    done(`Tear dropped${saved.placeName ? ` in ${saved.placeName}` : ''} · ${visibilityLabel(visibility)}`);
    reloadCries();
  }

  // Picked on the app icon (lib/shortcuts.ts).
  const askedRef = useRef<(s: Shortcut) => void>(() => {});
  askedRef.current = s => {
    if (s === 'drop') handleDrop();
    else if (s === 'quick') handleQuickLog('shortcut');
    else handleAddCry('shortcut');
  };
  useEffect(() => whenAsked(s => askedRef.current(s)), []);

  async function handleQuickLog(from: 'quick' | 'shortcut' = 'quick') {
    notNow();
    if (!(await ensureCoords('quick'))) return;
    track('log_opened', { from });
    setQuickLogOpen(true);
  }

  // ─── Clustering (supercluster — pure JS, no native marker wrapping) ─────────
  type PointProps = { cry: Cry | SocialCry };

  const superIndex = useMemo(() => {
    const index = new Supercluster<PointProps>({
      radius: 48,      // px distance at which points merge
      maxZoom: 18,     // stop clustering past this zoom
      minPoints: 2,    // need ≥2 points to form a cluster
      // Carry a tally of emotions up through the cluster tree so a group can be
      // drawn in the colour of whatever it mostly is. Without this a cluster is
      // just a number in a ring, and the map loses all its colour exactly where
      // the most has happened. Supercluster does the accumulating for us.
      // One-tap logs have no feeling to colour with and stay out of the tally.
      map: (props: any) => ({
        tally: (isQuickEmotion(props.cry.emotion) ? {} : { [props.cry.emotion]: 1 }) as Record<string, number>,
      }),
      reduce: (acc: any, props: any) => {
        for (const [k, v] of Object.entries(props.tally as Record<string, number>)) {
          acc.tally[k] = (acc.tally[k] ?? 0) + v;
        }
      },
    });
    index.load(
      cries
        .filter(c => c.latitude && c.longitude)
        .map(c => ({
          type: 'Feature' as const,
          properties: { cry: c },
          geometry: { type: 'Point' as const, coordinates: [c.longitude, c.latitude] },
        })),
    );
    return index;
  }, [cries]);

  const clusters = useMemo(() => {
    if (!region) return [];
    const bbox: [number, number, number, number] = [
      region.longitude - region.longitudeDelta / 2,
      region.latitude - region.latitudeDelta / 2,
      region.longitude + region.longitudeDelta / 2,
      region.latitude + region.latitudeDelta / 2,
    ];
    const zoom = Math.round(Math.log2(360 / Math.max(region.longitudeDelta, 0.0001)));
    return superIndex.getClusters(bbox, Math.min(Math.max(zoom, 0), 20));
  }, [superIndex, region]);

  /**
   * Opens a cry and makes sure it can still be seen. The sheet covers up to
   * two thirds of the screen from the bottom, so the pin is moved into the
   * band above it, below the filter row. Already there, the map stays put.
   */
  const selectCry = useCallback((cry: Cry | SocialCry) => {
    notNow();
    setSelectedCry(cry);
    if (!region) return;
    const top = region.latitude + region.latitudeDelta / 2;
    const fromTop = (top - cry.latitude) / region.latitudeDelta;   // 0 = top edge
    if (fromTop > 0.2 && fromTop < 0.32) return;
    mapRef.current?.animateToRegion({
      ...region,
      latitude: cry.latitude - (0.5 - 0.27) * region.latitudeDelta,
      longitude: cry.longitude,
    }, 350);
  }, [region]);

  // Tapping a cluster opens a sheet listing every cry inside it (its "leaves").
  const handleClusterPress = useCallback((clusterId: number, lng: number, lat: number) => {
    notNow();
    tapLight();
    try {
      const leaves = superIndex.getLeaves(clusterId, Infinity);
      const list = leaves.map(l => (l.properties as PointProps).cry);
      setClusterView({ cries: list, clusterId, lng, lat });
    } catch { /* ignore */ }
  }, [superIndex]);

  /**
   * Fly back to wherever the phone is. Reads live GPS rather than the region
   * the map opened on, since that may be hours and several countries old.
   * Falls back to the last known fix so a slow lock doesn't leave the button
   * feeling broken.
   */
  const recentreOnMe = useCallback(async () => {
    tapLight();
    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status !== 'granted') {
        openSettingsNotice('Location is off', 'Turn on location for Teardrop to centre the map on where you are.', 'mapPin');
        return;
      }

      const known = positionRef.current;
      const fix = isFresh(known) ? known
        : (await findPosition(5000, Location.Accuracy.Balanced)) ?? newest(known, await lastKnown());
      if (!fix) return;
      setPosition(fix);

      mapRef.current?.animateToRegion(
        {
          latitude: fix.latitude,
          longitude: fix.longitude,
          latitudeDelta: 0.05,
          longitudeDelta: 0.05,
        },
        450,
      );
    } catch {
      // A missing fix is not worth an error dialog; the map simply stays put.
    }
  }, []);

  // "Zoom in" from the sheet — spread the cluster out to where it breaks apart.
  const zoomToCluster = useCallback((clusterId: number, lng: number, lat: number) => {
    setClusterView(null);
    try {
      // Cap zoom so a cluster of points at (nearly) the same spot doesn't shoot
      // the camera to an extreme street-level zoom showing nothing.
      const zoom = Math.min(superIndex.getClusterExpansionZoom(clusterId), 16);
      const delta = 360 / Math.pow(2, zoom);
      mapRef.current?.animateToRegion(
        { latitude: lat, longitude: lng, latitudeDelta: delta, longitudeDelta: delta },
        350,
      );
    } catch { /* ignore */ }
  }, [superIndex]);

  if (permissionDenied) {
    return (
      <View style={styles.center}>
        <UiIcon name="mapPin" size={48} color="#4a5568" strokeWidth={1.5} />
        <Text style={styles.errorTitle}>Location needed</Text>
        <Text style={styles.errorSub}>Enable location in Settings to log where you cried.</Text>
        <TouchableOpacity
          style={[styles.settingsBtn, { backgroundColor: accent }]}
          onPress={() => Linking.openSettings()}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Open app settings"
        >
          <Text style={styles.settingsBtnTxt}>Open Settings</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!gpsReady) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={accent} />
        <Text style={styles.loadingText}>Finding your location…</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={styles.map}
        initialRegion={initialRegionRef.current!}
        customMapStyle={DARK_MAP_STYLE}
        // customMapStyle only reaches Google Maps. iOS draws Apple Maps, which
        // ignores it and came up light, so ask Apple for its own dark look.
        userInterfaceStyle="dark"
        // Google's default location UI (blue dot + large accuracy circle) sits on
        // top of the markers and covers a cluster's count when you're standing at
        // your own cries. Hidden for a clean, branded map — the map still centres
        // on the user via initialRegion and the FAB uses live GPS.
        showsUserLocation={false}
        showsMyLocationButton={false}
        toolbarEnabled={false}
        // Google centres a tapped marker by default, which is exactly where the
        // cry's sheet then covers it. selectCry places it above the sheet.
        moveOnMarkerPress={false}
        onRegionChangeComplete={setRegion}
      >
        {/* Lightweight "you are here" dot (rendered under cry markers) */}
        {gpsCoords && (
          <LocationDot
            latitude={gpsCoords.latitude}
            longitude={gpsCoords.longitude}
            color={accent}
          />
        )}

        {/* Clusters + individual pins. RLS + getGlobalFeed() already filter
            is_public and blocks, so no client-side filtering needed here. */}
        {clusters.map(feature => {
          const [lng, lat] = feature.geometry.coordinates;
          const props = feature.properties as any;
          if (props.cluster) {
            return (
              <ClusterPin
                key={`cluster-${props.cluster_id}`}
                latitude={lat}
                longitude={lng}
                count={props.point_count}
                tally={props.tally}
                onPress={() => handleClusterPress(props.cluster_id, lng, lat)}
                dimmed={!!selectedCry}
              />
            );
          }
          const cry = props.cry as Cry | SocialCry;
          return (
            <EmotionPin
              key={`cry-${cry.id}`}
              latitude={lat}
              longitude={lng}
              emotion={cry.emotion}
              onPress={() => selectCry(cry)}
              dimmed={!!selectedCry && selectedCry.id !== cry.id}
              hidden={selectedCry?.id === cry.id}
            />
          );
        })}

        {/* The open cry, drawn again larger and on top, so it stands out
            from its neighbours and from a cluster it may be part of. */}
        {selectedCry && (
          <EmotionPin
            key={`selected-${selectedCry.id}`}
            latitude={selectedCry.latitude}
            longitude={selectedCry.longitude}
            emotion={selectedCry.emotion}
            scale={1.35}
            zIndex={20}
          />
        )}
      </MapView>

      {/* Top: a solid strip behind the status bar and nothing else. The
          title row that used to sit here only repeated the name on the app
          icon and cost a band of map. The strip stays so place names never
          run in under the clock; its height comes from the phone itself. */}
      <View style={styles.headerOverlay} pointerEvents="box-none">
        <SafeAreaView edges={['top']} style={styles.headerBar} />

        {/* The filter, centred at the top and alone on its row. When the
            labels grow with the system font it widens evenly to both sides
            rather than into a neighbour, and the 1.3x cap keeps it far inside
            even a 320 dp screen. */}
        {session && (
          <View style={styles.filterRow} pointerEvents="box-none">
            <View style={styles.segmented}>
              {FILTERS.map((f, i) => {
                const active = mapFilter === f;
                return (
                  <TouchableOpacity
                    key={f}
                    style={[
                      styles.segment,
                      active && { backgroundColor: accent },
                      i < FILTERS.length - 1 && styles.segmentBorder,
                    ]}
                    ref={r => { segmentRefs.current[f] = r as unknown as View | null; }}
                    onPress={() => chooseFilter(f)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={FILTER_A11Y[f]}
                  >
                    <UiIcon
                      name={FILTER_ICON[f]}
                      size={19}
                      color={active ? '#0d1117' : '#94a3b8'}
                    />
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.3}
                      style={[styles.segmentLabel, active && styles.segmentLabelActive]}
                    >
                      {FILTER_LABEL[f]}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

        {/* Recap entry, once it is switched on. Centred on its own row, so it
            never stands beside anything. */}
        {wrappedOn && (
          <View style={styles.wrappedRow} pointerEvents="box-none">
            <TouchableOpacity
              style={[styles.wrappedPill, { borderColor: accent + '66', backgroundColor: '#111827ee' }]}
              onPress={() => router.push('/wrapped')}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`Open your ${currentWrappedYear()} year in tears`}
            >
              <UiIcon name="gift" size={15} color={accent} />
              <Text style={[styles.wrappedPillTxt, { color: accent }]}>
                Your {currentWrappedYear()}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </View>


      {/* First-cry nudge for new users with an empty map (own cries only —
          the message makes no sense on the Following/All filters) */}
      {gpsReady && cries.length === 0 && mapFilter === 'mine' && (
        <View style={styles.hintContainer} pointerEvents="none">
          <View style={styles.firstCryHint}>
            <View style={styles.brandRow}>
              <Tear size={13} filled color="#e2e8f0" />
              <Text style={styles.firstCryHintTxt}>Tap + to log your first cry</Text>
            </View>
          </View>
        </View>
      )}

      {/* Bottom corners, each a fixed size: the way back to yourself on the
          left, only once you have wandered off, and quick log above the plus
          on the right. The row only pushes them apart, so a wider phone adds
          map between them and nothing stands beside anything it could run
          into. */}
      <View style={styles.bottomBar} pointerEvents="box-none">
        <View style={styles.leftColumn} pointerEvents="box-none">
          {showRecentre && (
            <PressableScale
              style={styles.recentreBtn}
              onPress={recentreOnMe}
              scaleTo={0.88}
              accessibilityRole="button"
              accessibilityLabel="Centre the map on my location"
            >
              <UiIcon name="locateFixed" size={22} color="#94a3b8" />
            </PressableScale>
          )}
        </View>
        <View style={styles.actionColumn} pointerEvents="box-none">
        <PressableScale
          style={[styles.quickFab, { borderColor: accent }]}
          onPress={() => { tapLight(); handleQuickLog(); }}
          scaleTo={0.88}
          accessibilityRole="button"
          accessibilityLabel={locating === 'quick' ? 'Finding your location' : 'Quick log a cry'}
          accessibilityState={{ busy: locating === 'quick' }}
        >
          {locating === 'quick'
            ? <ActivityIndicator color="#f2a86b" />
            : <UiIcon name="zap" size={24} color="#f2a86b" strokeWidth={2.2} />}
        </PressableScale>
        <PressableScale
          style={[styles.fab, { backgroundColor: accent, shadowColor: accent }]}
          onPress={() => { tapMedium(); handleAddCry(); }}
          scaleTo={0.88}
          accessibilityRole="button"
          accessibilityLabel={locating === 'add' ? 'Finding your location' : 'Log a cry'}
          accessibilityState={{ busy: locating === 'add' }}
        >
          {locating === 'add'
            ? <ActivityIndicator color="#0d1117" />
            : <Text style={styles.fabIcon}>+</Text>}
        </PressableScale>
        </View>
      </View>

      <QuickLogSheet
        visible={quickLogOpen}
        coords={gpsCoords}
        onClose={() => setQuickLogOpen(false)}
        onLogged={reloadCries}
      />

      {/* Cluster contents sheet — list of every cry inside the tapped cluster */}
      {clusterView && (
        <Modal transparent animationType="slide" onRequestClose={() => setClusterView(null)}>
          <Pressable
            ref={backdropRef}
            style={styles.backdrop}
            onPress={handleBackdropPress}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
          <SafeAreaView edges={['bottom']} style={styles.clusterCard}>
            <View style={styles.handle} />
            <View style={styles.clusterHeader}>
              <Text style={styles.clusterTitle}>
                {clusterView.cries.length} {clusterView.cries.length === 1 ? 'cry' : 'cries'} here
              </Text>
              <TouchableOpacity
                style={styles.zoomBtn}
                onPress={() => zoomToCluster(clusterView.clusterId, clusterView.lng, clusterView.lat)}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Zoom in"
              >
                <Text style={[styles.zoomTxt, { color: accent }]}>⊕ Zoom in</Text>
              </TouchableOpacity>
            </View>
            <FlatList
              data={clusterView.cries}
              keyExtractor={c => c.id}
              style={{ maxHeight: winH * 0.55 }}
              renderItem={({ item }) => (
                <ClusterRow
                  cry={item}
                  onPress={() => { tapLight(); setClusterView(null); selectCry(item); }}
                />
              )}
              ItemSeparatorComponent={() => <View style={styles.clSep} />}
              showsVerticalScrollIndicator={false}
            />
          </SafeAreaView>
        </Modal>
      )}

      {selectedCry && (
        <Modal transparent animationType="slide" onRequestClose={() => setSelectedCry(null)}>
          <Pressable
            ref={backdropRef}
            style={styles.backdrop}
            onPress={handleBackdropPress}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
          <SafeAreaView edges={['bottom']} style={styles.card}>
            {/* Scrolls, and stops short of the top: notes can now run to 2000
                characters, and a card sized to its contents would push its own
                close button off the screen. */}
            <ScrollView
              style={{ maxHeight: winH * 0.72 }}
              contentContainerStyle={styles.cardContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Keyed so tapping another pin starts folded again. */}
              <CryDetailCard
                key={selectedCry.id}
                cry={selectedCry}
                own={isOwn(selectedCry, session?.user.id)}
                onClose={() => setSelectedCry(null)}
                onDeleted={forgetCry}
              />
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const useStyles = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },
  map: { flex: 1 },

  // Header
  headerOverlay: { position: 'absolute', top: 0, left: 0, right: 0 },

  // A column in each bottom corner, bottoms level with each other. Lifted
  // clear of the Google / Apple logo, which both require unobscured and which
  // is locked to the bottom-left corner.
  bottomBar: {
    position: 'absolute', bottom: 40, left: 24, right: 24,
    flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between',
  },
  // As tall as the plus, so the recentre button sits on the plus's centre line.
  leftColumn: { height: FAB_SIZE, justifyContent: 'center' },
  actionColumn: { alignItems: 'center', gap: 12 },
  wrappedRow: { alignItems: 'center', marginTop: 12 },
  // Well clear of the status bar: the camera sits top centre on most phones,
  // right above the middle segment, and a thumb reaching for "Following" was
  // landing on the lens.
  filterRow: { alignItems: 'center', marginTop: 40 },
  segmented: {
    flexDirection: 'row',
    // Solid: place names showed through the unselected segments.
    backgroundColor: '#0d1117',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#1f2937',
    overflow: 'hidden',
  },
  segment: {
    // Equal at normal sizes; "Following" may push its own segment wider.
    minWidth: 76,
    paddingHorizontal: 12, paddingVertical: 7,
    alignItems: 'center', justifyContent: 'center', gap: 2,
  },
  segmentLabel: {
    color: '#94a3b8', fontSize: 11, fontWeight: '700',
    letterSpacing: 0.5,
  },
  segmentLabelActive: { color: '#0d1117' },
  segmentBorder: { borderRightWidth: 1, borderRightColor: '#1f2937' },
  center: {
    flex: 1, backgroundColor: '#0d1117',
    alignItems: 'center', justifyContent: 'center',
    gap: 12, paddingHorizontal: 40,
  },
  loadingText: { color: TEXT_SECONDARY, fontSize: 15, marginTop: 12 },
  errorTitle: { color: accent, fontSize: 17, fontWeight: '600' },
  errorSub: { color: TEXT_TERTIARY, fontSize: 15, textAlign: 'center' },
  settingsBtn: {
    marginTop: 8, borderRadius: 14,
    paddingVertical: 12, paddingHorizontal: 28,
  },
  settingsBtnTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700' },

  // Solid and the same colour as the tab bar, so the map is framed evenly
  // top and bottom and no place names show through behind the title.
  // A little taller than the status bar itself, so its icons sit inside the
  // strip rather than on its bottom edge.
  headerBar: { backgroundColor: '#111827', paddingBottom: 8 },
  wrappedPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 999, borderWidth: 1,
  },
  wrappedPillTxt: { fontSize: 13, fontWeight: '700' },

  recentreBtn: {
    width: 48, height: 48, borderRadius: 24,
    backgroundColor: '#111827ee', borderWidth: 1, borderColor: '#374151',
    alignItems: 'center', justifyContent: 'center',
  },
  quickFab: {
    width: 48, height: 48, borderRadius: 24,
    backgroundColor: 'rgba(13,17,23,0.92)',
    borderWidth: 1, borderColor: accent,
    alignItems: 'center', justifyContent: 'center',
  },
  quickFabIcon: { fontSize: 20 },
  fab: {
    width: FAB_SIZE, height: FAB_SIZE, borderRadius: FAB_SIZE / 2, backgroundColor: accent,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: accent, shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4, shadowRadius: 12, elevation: 8,
  },
  fabIcon: { fontSize: 32, color: '#0d1117', lineHeight: 36, fontWeight: '300' },

  backdrop: { flex: 1 },
  card: {
    backgroundColor: '#111827',
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 20, paddingTop: 12,
    borderTopWidth: 1, borderColor: '#1f2937',
  },
  cardContent: { gap: 14, paddingBottom: 20 },
  handle: {
    width: 36, height: 4, borderRadius: 2,
    backgroundColor: '#374151', alignSelf: 'center', marginBottom: 4,
  },
  profileRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  profileInfo: { flex: 1 },
  profileName: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  profileHandle: { color: TEXT_TERTIARY, fontSize: 13 },
  profileArrow: { color: TEXT_TERTIARY, fontSize: 20, fontWeight: '300' },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  emotionHead: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  badgeLabel: { fontSize: 17, fontWeight: '700' },
  closeBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  dateText: { color: TEXT_TERTIARY, fontSize: 13, fontVariant: ['tabular-nums'] },
  photo: {
    width: '100%', height: 180, borderRadius: 12,
    backgroundColor: '#0d1117',
  },
  noteBox: {
    backgroundColor: '#0d1117', borderRadius: 10,
    padding: 12, borderWidth: 1, borderColor: '#1f2937',
  },
  noteText: { color: '#94a3b8', fontSize: 15, lineHeight: 20 },
  readMore: { color: accent, fontSize: 14, fontWeight: '600', marginTop: 10 },
  noNote: { color: TEXT_TERTIARY, fontSize: 13 },
  fullCryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    marginTop: 14, paddingVertical: 12,
    borderRadius: 12, borderWidth: 1, borderColor: '#1f2937',
  },
  fullCryTxt: { color: '#94a3b8', fontSize: 15, fontWeight: '600' },
  fullCryArrow: { color: TEXT_TERTIARY, fontSize: 17 },
  // First-cry hint
  hintContainer: { position: 'absolute', bottom: 0, right: 0, alignItems: 'flex-end' },
  firstCryHint: {
    backgroundColor: 'rgba(13,17,23,0.92)',
    borderWidth: 1, borderColor: '#1f2937', borderRadius: 16,
    paddingHorizontal: 14, paddingVertical: 8,
    // Above the button column (bottom 40 + plus 64 + gap 12 + quick log 48).
    marginRight: 24, marginBottom: 188,
  },
  firstCryHintTxt: { color: '#e2e8f0', fontSize: 13, fontWeight: '600' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },

  // Cluster contents sheet
  clusterCard: {
    backgroundColor: '#111827',
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingTop: 12, borderTopWidth: 1, borderColor: '#1f2937',
  },
  clusterHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  clusterTitle: { color: '#e2e8f0', fontSize: 17, fontWeight: '700' },
  zoomBtn: {
    paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 16, borderWidth: 1, borderColor: '#1f2937',
  },
  zoomTxt: { fontSize: 13, fontWeight: '600' },
  clSep: { height: 1, backgroundColor: '#1f2937', marginLeft: 20 },
  clRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12 },
  clUser: { color: '#e2e8f0', fontSize: 13, fontWeight: '600' },
  clHandle: { color: TEXT_TERTIARY, fontSize: 13, fontWeight: '400' },
  clEmotion: {
    fontSize: 13, fontWeight: '600',
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden',
  },
  clNote: { color: TEXT_SECONDARY, fontSize: 13 },
  clDate: { color: TEXT_TERTIARY, fontSize: 11, fontVariant: ['tabular-nums'] },
  clArrow: { color: TEXT_TERTIARY, fontSize: 20, fontWeight: '300' },
}));
