import { useEffect, useRef, useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  ScrollView, ActivityIndicator,
  Image, Keyboard, Platform,
} from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useRouter, useLocalSearchParams, useFocusEffect, useNavigation } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import {
  useAudioPlayer, useAudioPlayerStatus,
  useAudioRecorder, useAudioRecorderState, RecordingPresets,
  requestRecordingPermissionsAsync, setAudioModeAsync,
} from 'expo-audio';
import { EMOTIONS } from '../lib/emotions';
import { EmotionIcon, Tear } from '../components/EmotionIcon';
import { UiIcon } from '../components/UiIcon';
import { ActionSheet } from '../components/ActionSheet';
import { VisibilityPill } from '../components/VisibilityPill';
import { saveCry, updateCry, loadCries, getOwnCry, generateCryId, Cry } from '../lib/storage';
import { PRESET_TAGS, MAX_TAGS, MAX_TAG_LEN, normalizeTag } from '../lib/tags';
import { clockTime, DATE_LOCALE } from '../lib/format';
import { reverseCountry, type ReverseCountry } from '../lib/geo';
import { placeLabel } from '../lib/city';
import { getDefaultCryVisibility, rememberedCryVisibility, getCloseFriends } from '../lib/social';
import { checkAndSaveAchievements } from '../lib/achievements';
import { useAchievementToast } from '../components/AchievementToastProvider';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/themes';
import { checkPremium } from '../lib/purchases';
import { PressableScale } from '../components/PressableScale';
import { tapLight, tapMedium, selection, success, warning } from '../lib/haptics';
import { pushMoment } from '../lib/push-ask';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { confirm, notice, openSettingsNotice } from '../lib/dialogs';

/**
 * Notes were capped at 500 characters. The longest one anyone had written was
 * 499, and a user said there was no room to write what she felt. The column is
 * unbounded text, so the cap was ours alone.
 */
const NOTE_MAX = 2000;
/** How close to the cap the counter appears. */
const NOTE_COUNTER_FROM = 200;

type Visibility = 'everyone' | 'followers' | 'close_friends' | 'only_me';

// Names for the 1–5 intensity scale so the drops carry meaning.
const INTENSITY_LABELS = ['', 'Barely', 'Mild', 'Moderate', 'Heavy', 'Overwhelming'];
const DROP_GAP = 8;

/** "Today · 14:30", "Yesterday · 09:05", else "5 June 2026 · 14:30". */
function whenLabel(d: Date): string {
  const time = clockTime(d);
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  // Measured from midnight rather than in whole days, so a cry logged at
  // exactly 00:00 today still reads as today.
  const since = midnight.getTime() - d.getTime();
  if (since <= 0) return `Today · ${time}`;
  if (since <= 86_400_000) return `Yesterday · ${time}`;
  return `${d.toLocaleDateString(DATE_LOCALE, { day: 'numeric', month: 'long', year: 'numeric' })} · ${time}`;
}

/**
 * Seconds of voice note. The longest anyone had made was about 25, so a minute
 * takes nothing from them; the rest is a small extra with Pro. There has to be
 * an end either way: a forgotten recording would run all night.
 */
const VOICE_SECONDS = { free: 60, pro: 5 * 60 };

// (Achievement toast is now handled by AchievementToast modal component)

// ─── Log Cry screen ───────────────────────────────────────────────────────────

export default function LogCryScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const { theme: { accent } } = useTheme();
  // Intensity is tinted by whatever feeling is picked, so choosing one
  // colours the whole question rather than only its own pill.

  const { queueAchievements } = useAchievementToast();
  const { lat, lng, editId } = useLocalSearchParams<{ lat: string; lng: string; editId: string }>();
  const isEdit = !!editId;
  const [emotion, setEmotion] = useState<string | null>(null);
  // Intensity stays the app's own colour rather than the feeling's. This screen
  // asks two separate questions, and the chosen pill already answers the first
  // loudly; tinting five more drops to match just floods the screen in one hue.
  const dropColor = accent;
  const [intensity, setIntensity] = useState(3);

  // Which drop is under the finger, from its x inside the row of drops (the
  // row is measured, since a drop is narrower than its size suggests).
  // A tick of haptics each time it crosses into a new one.
  const dropsWidth = useRef(0);
  const pickIntensityAt = (x: number) => {
    if (!dropsWidth.current) return;
    const n = Math.min(5, Math.max(1, Math.floor((x / dropsWidth.current) * 5) + 1));
    if (n !== intensity) { selection(); setIntensity(n); }
  };

  // The drops sit in a scrolling form, so a finger landing on them may only be
  // on its way down the page. Nothing is picked until the touch shows what it
  // is: a tap picks on release, a sideways slide picks as it goes, and a
  // vertical drag is handed to the scroll view untouched.
  const dropTouch = useRef<{ x: number; y: number; sliding: boolean } | null>(null);
  const SLIDE_SLOP = 10;
  // When the cry actually happened. Defaults to now, but people often log after
  // the fact ("I forgot to add yesterday's"), so it can be moved back.
  const [when, setWhen] = useState(() => new Date());
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [visibility, setVisibility] = useState<Visibility>('only_me');
  const [tags, setTags] = useState<string[]>([]);
  // Tags are the least used field in the app: one cry in ten carries one.
  // Folded away rather than removed, because the people who do use them use
  // them properly. Opens by itself when editing a cry that already has some,
  // so nobody loses sight of what is already on their own cry.
  const [tagsOpen, setTagsOpen] = useState(false);
  const [tagInput, setTagInput] = useState('');
  // The cry being edited — carries the fields that never change (id, coords,
  // country, createdAt). Null while loading and in create mode.
  const [editingCry, setEditingCry] = useState<Cry | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(isEdit);
  // Count of the user's close friends, shown as a hint when "Close friends"
  // visibility is picked. null = still loading.
  const [closeFriendCount, setCloseFriendCount] = useState<number | null>(null);

  const pickedVisibility = useRef(false);

  // Load user's default visibility from profile (create mode only — an edit
  // must keep the cry's own visibility)
  useEffect(() => {
    if (isEdit) return;
    // It can take seconds on a bad connection, and must not undo a choice made
    // in the meantime.
    const apply = (v: Visibility) => { if (!pickedVisibility.current) setVisibility(v); };
    rememberedCryVisibility().then(v => { apply(v); return getDefaultCryVisibility(); }).then(apply);
  }, [isEdit]);

  // Edit mode: prefill every field from the existing cry
  useEffect(() => {
    if (!editId) return;
    let cancelled = false;
    getOwnCry(editId).then(found => {
      if (cancelled) return;
      if (!found) {
        notice('Could not open it', "This cry couldn't be loaded. It may have been deleted, or you may be offline.");
        router.back();
        return;
      }
      setEditingCry(found);
      setEmotion(found.emotion);
      setIntensity(found.intensity);
      setNote(found.note ?? '');
      setVisibility(found.visibility ?? 'everyone');
      setTags(found.tags ?? []);
      setPhotoUri(found.photoUri ?? null);
      setAudioUri(found.audioUri ?? null);
      setWhen(new Date(found.createdAt));
      setLoadingEdit(false);
    });
    return () => { cancelled = true; };
  }, [editId]);

  useEffect(() => {
    if (tags.length > 0) setTagsOpen(true);
  }, [tags.length]);

  // Keep the close-friends count fresh — refetched on focus so it reflects any
  // edits made on the manage screen the user just returned from.
  useFocusEffect(useCallback(() => {
    if (!session) { setCloseFriendCount(0); return; }
    let cancelled = false;
    getCloseFriends()
      .then(list => { if (!cancelled) setCloseFriendCount(list.length); })
      .catch(() => { if (!cancelled) setCloseFriendCount(0); });
    return () => { cancelled = true; };
  }, [session]));

  // ── When it happened ──

  /** You can log a cry late, but never one that hasn't happened yet. */
  function capToNow(d: Date): Date {
    const now = new Date();
    return d.getTime() > now.getTime() ? now : d;
  }

  function onPickerChange(event: DateTimePickerEvent, picked?: Date) {
    // Android dismisses its own dialog; iOS keeps the spinner until we close it.
    if (Platform.OS === 'android') setPicker(null);
    if (event.type !== 'set' || !picked) return;

    // iOS shows date and time in a single spinner, so there's nothing to merge.
    if (Platform.OS !== 'android') { setWhen(capToNow(picked)); return; }

    // Android has no combined dialog: take the day, then chain into the time.
    const next = new Date(when);
    if (picker === 'date') {
      next.setFullYear(picked.getFullYear(), picked.getMonth(), picked.getDate());
      setWhen(capToNow(next));
      setPicker('time');
    } else {
      next.setHours(picked.getHours(), picked.getMinutes(), 0, 0);
      setWhen(capToNow(next));
    }
  }

  // ── Tag helpers ──

  function toggleTag(tag: string) {
    selection();
    setTags(prev => {
      if (prev.includes(tag)) return prev.filter(t => t !== tag);
      if (prev.length >= MAX_TAGS) {
        warning();
        return prev;
      }
      return [...prev, tag];
    });
  }

  function addCustomTag() {
    const tag = normalizeTag(tagInput);
    setTagInput('');
    if (!tag) return;
    toggleTag(tag);
  }

  // ── Photo state ──
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoMenu, setPhotoMenu] = useState(false);

  // ── Audio state ──
  // expo-audio hooks manage the native recorder/player lifecycle — both are
  // released automatically when this screen unmounts (mid-recording included).
  const [audioUri, setAudioUri] = useState<string | null>(null);
  const [recordSecs, setRecordSecs] = useState(0);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder);
  const isRecording = recorderState.isRecording;
  const scrollRef = useRef<ScrollView>(null);

  // On a small phone the keyboard leaves room for a few lines, and the field
  // being written in was not among them. It is brought up once the keyboard is
  // in place, and what can wait makes way for it.
  const [typing, setTyping] = useState(false);
  const noteY = useRef(0);
  const writingIn = useRef<'note' | 'tag' | null>(null);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => {
      setTyping(true);
      setTimeout(() => {
        if (writingIn.current === 'note') scrollRef.current?.scrollTo({ y: noteY.current, animated: true });
        else if (writingIn.current === 'tag') scrollRef.current?.scrollToEnd({ animated: true });
      }, 80);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const [pro, setPro] = useState(false);
  useEffect(() => { checkPremium().then(setPro).catch(() => {}); }, []);
  const maxSecs = pro ? VOICE_SECONDS.pro : VOICE_SECONDS.free;
  const [ranOut, setRanOut] = useState(false);
  const tooLong = isRecording && (recorderState.durationMillis ?? 0) >= maxSecs * 1000;
  useEffect(() => {
    if (!tooLong) return;
    setRanOut(true);
    stopRecording();
  }, [tooLong]);

  // ── Leaving without saving ──
  // Only asks when something would be lost that took effort to make: words, a
  // photo or a recording. An emotion picked and nothing else costs one tap to
  // redo, so the form still closes at once. Editing asks only once something
  // actually differs from the saved cry. Covers the X, Android's back gesture
  // and the iOS swipe-down alike, since all three remove the screen.
  const navigation = useNavigation();
  const leaving = useRef(false);   // set once a save has gone through
  const hasUnsaved = isEdit
    ? !!editingCry && (
        note.trim() !== (editingCry.note ?? '').trim() ||
        photoUri !== (editingCry.photoUri ?? null) ||
        audioUri !== (editingCry.audioUri ?? null) ||
        emotion !== editingCry.emotion ||
        intensity !== editingCry.intensity ||
        visibility !== (editingCry.visibility ?? 'everyone') ||
        tags.join('|') !== (editingCry.tags ?? []).join('|') ||
        when.getTime() !== new Date(editingCry.createdAt).getTime()
      )
    : !!note.trim() || !!photoUri || !!audioUri || isRecording;

  usePreventRemove(hasUnsaved && !saving, ({ data }) => {
    if (leaving.current) { navigation.dispatch(data.action); return; }
    confirm({
      title: isEdit ? 'Discard changes?' : 'Discard this cry?',
      message: isEdit ? "Your changes won't be saved." : "What you've added so far won't be saved.",
      action: 'Discard', cancel: 'Keep editing', icon: 'trash',
    }).then(yes => { if (yes) navigation.dispatch(data.action); });
  });
  // ── Where ──

  const [here, setHere] = useState<ReverseCountry | null>(null);
  const atLat = editingCry?.latitude ?? parseFloat(lat ?? '');
  const atLng = editingCry?.longitude ?? parseFloat(lng ?? '');
  useEffect(() => {
    if (!Number.isFinite(atLat) || !Number.isFinite(atLng) || editingCry?.placeName) return;
    let gone = false;
    reverseCountry(atLat, atLng, 8000).then(p => { if (!gone) setHere(p); });
    return () => { gone = true; };
  }, [atLat, atLng, editingCry?.placeName]);

  // Preview player — the source swaps whenever a note is recorded, replaced,
  // or loaded from an existing cry in edit mode.
  const player = useAudioPlayer(null);
  const playerStatus = useAudioPlayerStatus(player);
  const isPlaying = playerStatus.playing;

  useEffect(() => {
    if (audioUri) player.replace({ uri: audioUri });
    // `player` is a stable reference across renders (managed by the hook)
  }, [audioUri]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the screen must never keep the mic session claimed
  useEffect(() => () => {
    setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
  }, []);

  // ── Photo helpers ──

  async function pickFromSource(source: 'camera' | 'library') {
    if (source === 'camera') {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        openSettingsNotice('Camera is off', "Allow the camera in your phone's settings to take a photo.", 'camera');
        return;
      }
      // No forced crop — keep the photo exactly as taken (cards/detail views
      // letterbox any aspect ratio fine, and upload compression handles size)
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: 'images',
        quality: 0.8,
      });
      if (!res.canceled) setPhotoUri(res.assets[0].uri);
    } else {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        openSettingsNotice('Photos are off', "Allow photos in your phone's settings to choose one.", 'image');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: 'images',
        quality: 0.8,
      });
      if (!res.canceled) setPhotoUri(res.assets[0].uri);
    }
  }

  // ── Audio helpers ──

  async function startRecording() {
    try {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!granted) {
        openSettingsNotice('Microphone is off', "Allow the microphone in your phone's settings to record a voice note.", 'mic');
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      tapMedium();
    } catch {
      notice('Could not start recording', 'Close other apps that use the microphone, then try again.', { icon: 'mic' });
    }
  }

  async function stopRecording() {
    tapLight();
    try {
      // Capture the duration before stop resets the recorder state
      const secs = Math.round((recorderState.durationMillis ?? 0) / 1000);
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      setRecordSecs(secs);
      setAudioUri(recorder.uri ?? null);
    } catch {
      notice('Recording not saved', 'Something went wrong. Please record it again.', { icon: 'mic' });
    }
  }

  async function playAudio() {
    if (!audioUri) return;
    try {
      // Restart from the top when the previous playback ran to the end
      if (playerStatus.didJustFinish
        || (playerStatus.duration > 0 && playerStatus.currentTime >= playerStatus.duration)) {
        await player.seekTo(0);
      }
      player.play();
    } catch {
      notice('Could not play the voice note', 'Check your connection and try again.');
    }
  }

  async function stopAudio() {
    player.pause();
    await player.seekTo(0);
  }

  function deleteAudio() {
    setRanOut(false);
    player.pause();
    setAudioUri(null);
    setRecordSecs(0);
  }

  function fmt(secs: number) {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  // ── Save ──

  async function handleSave() {
    if (!emotion) return;

    // ── Edit: persist changes to the existing cry ──
    if (isEdit) {
      if (!editingCry) return;
      setSaving(true);
      try {
        await updateCry({
          ...editingCry,
          createdAt: when.toISOString(),
          emotion,
          intensity,
          note: note.trim() || undefined,
          photoUri: photoUri ?? undefined,
          audioUri: audioUri ?? undefined,
          visibility,
          tags: tags.length ? tags : undefined,
        });
      } catch {
        warning();
        setSaving(false);
        notice('Could not save', 'Something went wrong saving your changes. Please try again.');
        return;
      }
      success();
      // Achievements can change when the emotion does (e.g. Full Spectrum)
      if (session) {
        loadCries()
          .then(cries => checkAndSaveAchievements(cries, session))
          .then(newOnes => { if (newOnes?.length) queueAchievements(newOnes); })
          .catch(() => { /* best-effort */ });
      }
      setSaving(false);
      leaving.current = true;
      if (router.canGoBack()) router.back();
      else router.replace('/(tabs)/');
      return;
    }

    // ── Create ──
    if (!lat || !lng) return;
    setSaving(true);

    // Usually known already, from the line at the top. Otherwise one more try.
    const place = here?.code ? here : await reverseCountry(parseFloat(lat), parseFloat(lng));

    try {
      await saveCry({
        id: generateCryId(),
        createdAt: when.toISOString(),
        latitude: parseFloat(lat),
        longitude: parseFloat(lng),
        emotion,
        intensity,
        note: note.trim() || undefined,
        photoUri: photoUri ?? undefined,
        audioUri: audioUri ?? undefined,
        country: place.name,
        countryCode: place.code,
        placeName: place.city,
        visibility,
        tags: tags.length ? tags : undefined,
      });
    } catch (e) {
      // Without this guard a thrown save (e.g. device storage full) left the
      // button spinning forever and silently dropped the cry.
      console.warn('[log-cry] save failed:', e);
      warning();
      setSaving(false);
      notice('Could not save', 'Something went wrong saving your cry. Please try again.');
      return;
    }

    success();

    // Trigger achievement check in background. Runs after we navigate back, but
    // the toast provider lives at the app root, so the unlock popup still appears
    // over whatever screen the user lands on. The notification question waits
    // behind it (see lib/push-ask.ts).
    if (session) {
      loadCries()
        .then(cries => checkAndSaveAchievements(cries, session))
        .then(newOnes => { if (newOnes?.length) queueAchievements(newOnes); })
        .catch(() => { /* best-effort */ })
        .then(() => pushMoment('cry'));
    }

    setSaving(false);
    leaving.current = true;

    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/');
  }

  // The city, or the country, or that it is on the map. Never a spinner: the
  // name is a nicety, and offline it does not come.
  const locationStr = (isEdit
    ? placeLabel(editingCry?.placeName ?? here?.city, editingCry?.countryCode ?? here?.code, editingCry?.country ?? here?.name)
    : placeLabel(here?.city, here?.code, here?.name)) || 'Pinned on your map';

  // They open under the edge of the screen, where a tap seemed to do nothing.
  const toggleTags = () => {
    setTagsOpen(!tagsOpen);
    if (!tagsOpen) setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
  };

  const extra = (icon: string, label: string, onPress: () => void, on = false) => (
    <TouchableOpacity
      style={[styles.extraBtn, on && { borderColor: accent }]}
      onPress={() => { tapLight(); onPress(); }} activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={icon === 'tag' ? (tagsOpen ? 'Hide tags' : 'Add tags') : `Add a ${label.toLowerCase()}`}
      accessibilityState={icon === 'tag' ? { expanded: tagsOpen } : undefined}
    >
      <UiIcon name={icon} size={18} color={on ? accent : TEXT_SECONDARY} />
      <Text style={[styles.extraTxt, on && { color: accent }]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );

  if (loadingEdit) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/')}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <UiIcon name="x" size={18} color={accent} />
          </TouchableOpacity>
          <Text style={styles.title}>Edit Cry</Text>
          <View style={{ width: 36 }} />
        </View>
        <ActivityIndicator size="large" color={accent} style={{ flex: 1 }} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
        automaticOffset
      >
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/')}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <UiIcon name="x" size={18} color={accent} />
          </TouchableOpacity>
          <Text style={styles.title}>{isEdit ? 'Edit Cry' : 'Log a Cry'}</Text>
          <View style={{ width: 36 }} />
        </View>

        <ScrollView ref={scrollRef} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">

          {/* Where and when */}
          <TouchableOpacity
            style={styles.placeBox}
            onPress={() => { tapLight(); setPicker('date'); }}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={`${locationStr}. Happened ${whenLabel(when)}. Tap to change the time.`}
          >
            <View style={styles.placeLines}>
              <View style={styles.placeLine}>
                <UiIcon name="mapPin" size={15} color={TEXT_TERTIARY} />
                <Text style={styles.locationText} numberOfLines={1}>{locationStr}</Text>
              </View>
              <View style={styles.placeLine}>
                <UiIcon name="clock" size={15} color={TEXT_TERTIARY} />
                <Text style={styles.locationText}>{whenLabel(when)}</Text>
              </View>
            </View>
            <Text style={[styles.whenChange, { color: accent }]}>Change time</Text>
          </TouchableOpacity>
          {!isEdit && when.toDateString() !== new Date().toDateString() && (
            <Text style={styles.whenHint}>The pin still lands where you are now.</Text>
          )}

          {picker && (Platform.OS === 'android' ? (
            <DateTimePicker
              value={when}
              mode={picker}
              is24Hour
              maximumDate={new Date()}
              onChange={onPickerChange}
            />
          ) : (
            <View style={styles.iosPicker}>
              <DateTimePicker
                value={when}
                mode="datetime"
                display="spinner"
                maximumDate={new Date()}
                textColor="#e2e8f0"
                onChange={onPickerChange}
              />
              <TouchableOpacity onPress={() => { tapLight(); setPicker(null); }} hitSlop={10}>
                <Text style={[styles.whenChange, { color: accent, textAlign: 'center' }]}>Done</Text>
              </TouchableOpacity>
            </View>
          ))}

          {/* Emotion picker */}
          <Text style={styles.sectionLabel}>How did it feel?</Text>
          <View style={styles.emotionGrid}>
            {EMOTIONS.map(e => {
              const selected = emotion === e.id;
              return (
                <TouchableOpacity
                  key={e.id}
                  style={[
                    styles.emotionChip,
                    { borderColor: e.color },
                    selected && { backgroundColor: e.color + '33' },
                  ]}
                  onPress={() => { selection(); setEmotion(e.id); }}
                  activeOpacity={0.75}
                >
                  <EmotionIcon emotion={e.id} size={38} />
                  <Text style={[styles.emotionLabel, selected && { color: e.color }]}>
                    {e.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Intensity */}
          <Text style={styles.sectionLabel}>Intensity</Text>
          <View style={styles.intensityRow}>
            {/* One touch area for all five drops, so a finger can tap one or
                slide across them and the fill follows it. */}
            <View
              style={styles.dropsTrack}
              onLayout={e => { dropsWidth.current = e.nativeEvent.layout.width; }}
              onStartShouldSetResponder={() => true}
              onResponderTerminationRequest={() => !dropTouch.current?.sliding}
              onResponderTerminate={() => { dropTouch.current = null; }}
              onResponderGrant={e => {
                dropTouch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, sliding: false };
              }}
              onResponderMove={e => {
                const t = dropTouch.current;
                if (!t) return;
                if (!t.sliding) {
                  const dx = Math.abs(e.nativeEvent.pageX - t.x);
                  const dy = Math.abs(e.nativeEvent.pageY - t.y);
                  if (dx < SLIDE_SLOP || dx < dy) return;
                  t.sliding = true;
                }
                pickIntensityAt(e.nativeEvent.locationX);
              }}
              onResponderRelease={e => {
                const t = dropTouch.current;
                dropTouch.current = null;
                if (t && !t.sliding && Math.abs(e.nativeEvent.pageY - t.y) < SLIDE_SLOP) {
                  pickIntensityAt(e.nativeEvent.locationX);
                }
              }}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="Intensity"
              accessibilityValue={{ min: 1, max: 5, now: intensity, text: INTENSITY_LABELS[intensity] }}
              accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
              onAccessibilityAction={e =>
                setIntensity(i => Math.min(5, Math.max(1, i + (e.nativeEvent.actionName === 'increment' ? 1 : -1))))
              }
            >
              {[1, 2, 3, 4, 5].map(n => (
                <View key={n} style={styles.dropBtn} pointerEvents="none">
                  <Tear size={34} filled={n <= intensity} color={dropColor} />
                </View>
              ))}
            </View>
            <Text style={[styles.intensityLabel, { color: accent }]}>{INTENSITY_LABELS[intensity]}</Text>
          </View>

          {/* Note */}
          <View onLayout={e => { noteY.current = e.nativeEvent.layout.y; }}>
            <Text style={styles.sectionLabel}>
              Note <Text style={styles.optional}>(optional)</Text>
            </Text>
            <TextInput
              style={styles.noteInput}
              value={note}
              onChangeText={setNote}
              onFocus={() => { writingIn.current = 'note'; }}
              placeholder="What happened…"
              placeholderTextColor={TEXT_TERTIARY}
              multiline
              maxLength={NOTE_MAX}
              textAlignVertical="top"
            />
          </View>
          {/* Only near the end: a counter above every note would make a field
              meant for feelings look like a form. */}
          {note.length > NOTE_MAX - NOTE_COUNTER_FROM && (
            <Text style={styles.noteCount}>
              {NOTE_MAX - note.length} characters left
            </Text>
          )}

          {photoUri ? (
            <View style={[styles.photoContainer, styles.added]}>
              {/* contain, not cover: this is the last look before the photo is
                  attached, so it should show what was actually taken. The file
                  is never cropped, but a filled preview made it look as though
                  it had been. Thumbnails elsewhere stay on cover, since a grid
                  of mixed aspect ratios reads as a mess. */}
              <Image source={{ uri: photoUri }} style={styles.photoPreview} resizeMode="contain" />
              <TouchableOpacity style={styles.photoRemove} onPress={() => setPhotoUri(null)} accessibilityRole="button" accessibilityLabel="Remove photo">
                <UiIcon name="x" size={16} color="#e2e8f0" />
              </TouchableOpacity>
            </View>
          ) : null}

          {isRecording && (
            <View style={[styles.recordingActive, styles.added]}>
              <View style={styles.recordingDot} />
              <Text style={styles.recordingTime}>
                {fmt(Math.floor((recorderState.durationMillis ?? 0) / 1000))}
                <Text style={styles.recordingMax}> / {fmt(maxSecs)}</Text>
              </Text>
              <TouchableOpacity
                style={styles.stopBtn} onPress={stopRecording} hitSlop={6}
                accessibilityRole="button" accessibilityLabel="Stop recording"
              >
                <UiIcon name="square" size={13} color="#ef6f6f" filled />
                <Text style={styles.stopTxt}>Stop</Text>
              </TouchableOpacity>
            </View>
          )}
          {audioUri && !isRecording && (
            <View style={[styles.audioRow, styles.added]}>
              <TouchableOpacity
                style={[styles.playBtn, { borderColor: accent }]}
                onPress={isPlaying ? stopAudio : playAudio}
                activeOpacity={0.8}
              >
                <UiIcon name={isPlaying ? 'square' : 'play'} size={17} color={accent} strokeWidth={2.2} />
                <Text style={[styles.playTxt, { color: accent }]}>
                  {isPlaying ? 'Stop' : 'Play'}{recordSecs > 0 ? ` · ${fmt(recordSecs)}` : ''}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.deleteAudioBtn} onPress={deleteAudio}
                accessibilityRole="button" accessibilityLabel="Delete voice note"
              >
                <UiIcon name="trash" size={17} color="#ef4444" />
              </TouchableOpacity>
            </View>
          )}
          {/* Only once it has run out, and only as a fact: nobody is sold
              anything in the middle of this. */}
          {ranOut && audioUri && !isRecording && !pro ? (
            <Text style={styles.voiceHint}>That was the full minute. With Pro it can be up to 5.</Text>
          ) : null}

          {/* What else there is to add, on one line. Most cries are a feeling and
              nothing more, and three empty fields made it look like a form. */}
          <View style={styles.extras}>
            {!photoUri ? extra('camera', 'Photo', () => setPhotoMenu(true)) : null}
            {!audioUri && !isRecording ? extra('mic', 'Voice note', startRecording) : null}
            {extra('tag', tags.length && !tagsOpen ? `${tags.length} ${tags.length === 1 ? 'tag' : 'tags'}` : 'Tags', toggleTags, tagsOpen || tags.length > 0)}
          </View>

          {tagsOpen && (
          <>
          <Text style={styles.sectionLabel}>
            Tags <Text style={styles.optional}>(max {MAX_TAGS})</Text>
          </Text>
          <View style={styles.tagGrid}>
            {/* Custom tags first (selected, removable), then presets */}
            {tags.filter(t => !PRESET_TAGS.includes(t)).map(t => (
              <TouchableOpacity
                key={t}
                style={[styles.tagChip, { borderColor: accent, backgroundColor: accent + '22' }]}
                onPress={() => toggleTag(t)}
                activeOpacity={0.75}
              >
                <View style={styles.tagChipRow}>
                  <Text style={[styles.tagChipTxt, { color: accent }]}>#{t}</Text>
                  <UiIcon name="x" size={12} color={accent} strokeWidth={2.5} />
                </View>
              </TouchableOpacity>
            ))}
            {PRESET_TAGS.map(t => {
              const selected = tags.includes(t);
              return (
                <TouchableOpacity
                  key={t}
                  style={[styles.tagChip, selected && { borderColor: accent, backgroundColor: accent + '22' }]}
                  onPress={() => toggleTag(t)}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.tagChipTxt, selected && { color: accent }]}>#{t}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={styles.tagInputRow}>
            <TextInput
              style={styles.tagInput}
              value={tagInput}
              onChangeText={setTagInput}
              onFocus={() => { writingIn.current = 'tag'; }}
              placeholder="Add your own tag…"
              placeholderTextColor={TEXT_TERTIARY}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={MAX_TAG_LEN}
              onSubmitEditing={addCustomTag}
              returnKeyType="done"
            />
            <TouchableOpacity
              style={[styles.tagAddBtn, { borderColor: accent }, !normalizeTag(tagInput) && { opacity: 0.4 }]}
              onPress={addCustomTag}
              disabled={!normalizeTag(tagInput)}
              activeOpacity={0.75}
            >
              <Text style={[styles.tagAddTxt, { color: accent }]}>+ Add</Text>
            </TouchableOpacity>
          </View>
          </>
          )}

        </ScrollView>

        {/* Save button */}
        <View style={styles.footer}>
          {typing ? null : <VisibilityPill
            value={visibility}
            onPick={v => { pickedVisibility.current = true; setVisibility(v); }}
          />}
          {/* Close-friends hint: who's actually on the list + a shortcut to
              manage it. Especially catches the "list is empty → nobody sees
              this cry" case. */}
          {visibility === 'close_friends' && !typing && (
            <TouchableOpacity
              style={styles.closeFriendsHint}
              onPress={() => router.push('/close-friends')}
              activeOpacity={0.7}
              disabled={closeFriendCount === null}
            >
              <Text style={styles.closeFriendsHintTxt}>
                {closeFriendCount === null ? (
                  'Loading your close friends…'
                ) : closeFriendCount === 0 ? (
                  <>
                    <Text style={{ color: '#eab308' }}>No close friends yet, so only you will see this. </Text>
                    <Text style={[styles.closeFriendsAction, { color: accent }]}>Add some →</Text>
                  </>
                ) : (
                  <>
                    {`${closeFriendCount} close ${closeFriendCount === 1 ? 'friend' : 'friends'} can see this · `}
                    <Text style={[styles.closeFriendsAction, { color: accent }]}>Manage →</Text>
                  </>
                )}
              </Text>
            </TouchableOpacity>
          )}
          <PressableScale
            style={[styles.saveBtn, { backgroundColor: accent }, (!emotion || saving) && styles.saveBtnDisabled]}
            onPress={handleSave}
            disabled={!emotion || saving}
          >
            {saving
              ? <ActivityIndicator color="#0d1117" />
              : <Text style={styles.saveTxt}>{isEdit ? 'Save changes' : 'Save cry'}</Text>
            }
          </PressableScale>
        </View>
      </KeyboardAvoidingView>
      <ActionSheet
        visible={photoMenu}
        onClose={() => setPhotoMenu(false)}
        title="Add a photo"
        actions={[
          { icon: 'camera', label: 'Take a photo', onPress: () => pickFromSource('camera') },
          { icon: 'image', label: 'Choose from library', onPress: () => pickFromSource('library') },
        ]}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0d1117' },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 16,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  closeBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  title: { color: '#e2e8f0', fontSize: 17, fontWeight: '700', letterSpacing: 0.5 },

  body: { padding: 20, paddingBottom: 8 },

  placeBox: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#111827', borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 11,
    borderWidth: 1, borderColor: '#1f2937',
  },
  placeLines: { flex: 1, gap: 6 },
  placeLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  extras: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  extraBtn: {
    flexGrow: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    minHeight: 44, paddingHorizontal: 12, borderRadius: 12,
    backgroundColor: '#111827', borderWidth: 1, borderColor: '#1f2937',
  },
  extraTxt: { color: TEXT_SECONDARY, fontSize: 13, fontWeight: '600' },
  added: { marginTop: 14 },
  locationText: { flexShrink: 1, color: TEXT_SECONDARY, fontSize: 13, fontVariant: ['tabular-nums'] },

  whenChange: { fontSize: 13, fontWeight: '700' },
  whenHint: {
    color: TEXT_TERTIARY, fontSize: 11, fontStyle: 'italic',
    marginTop: -2, marginBottom: 4, paddingHorizontal: 4,
  },
  iosPicker: {
    backgroundColor: '#111827', borderRadius: 10, marginTop: 4, paddingBottom: 10,
    borderWidth: 1, borderColor: '#1f2937',
  },

  sectionLabel: {
    color: '#94a3b8', fontSize: 13,
    letterSpacing: 1, textTransform: 'uppercase',
    marginBottom: 10, marginTop: 20,
  },
  optional: { color: TEXT_TERTIARY, textTransform: 'none' },

  emotionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  emotionChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 20, borderWidth: 1, borderColor: '#1f2937',
    // Content-width chips wrapped 3/3/3/1 and left "Idk" orphaned on its own
    // row. Ten emotions divide evenly into two columns instead.
    flexBasis: '48%', flexGrow: 1,
  },

  emotionLabel: { color: '#94a3b8', fontSize: 15, fontWeight: '600' },

  intensityRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dropsTrack: { flexDirection: 'row', gap: DROP_GAP },
  dropBtn: { padding: 4 },

  intensityLabel: { flex: 1, textAlign: 'right', fontSize: 15, fontWeight: '700' },

  noteCount: { color: TEXT_TERTIARY, fontSize: 12, alignSelf: 'flex-end', marginTop: 6 },
  noteInput: {
    backgroundColor: '#111827', borderWidth: 1, borderColor: '#1f2937',
    borderRadius: 12, padding: 14, color: '#e2e8f0', fontSize: 15,
    // Grows with what you write, up to a point: a 2000 character note used to
    // push the save button several screens down.
    minHeight: 76, maxHeight: 260,
  },

  // Tags
  tagGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tagChip: {
    paddingHorizontal: 12, paddingVertical: 7,
    borderRadius: 16, borderWidth: 1, borderColor: '#1f2937',
    backgroundColor: '#111827',
  },
  tagChipTxt: { color: '#94a3b8', fontSize: 13, fontWeight: '500' },
  tagChipRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tagInputRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  tagInput: {
    flex: 1, backgroundColor: '#111827', borderWidth: 1, borderColor: '#1f2937',
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10,
    color: '#e2e8f0', fontSize: 15,
  },
  tagAddBtn: {
    borderWidth: 1, borderRadius: 12, paddingHorizontal: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  tagAddTxt: { fontSize: 15, fontWeight: '600' },

  // Photo
  photoContainer: { position: 'relative' },
  photoPreview: {
    width: '100%', height: 200, borderRadius: 12,
    backgroundColor: '#111827',
  },
  photoRemove: {
    position: 'absolute', top: 8, right: 8,
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: 'rgba(13,17,23,0.8)',
    alignItems: 'center', justifyContent: 'center',
  },

  // Audio
  recordingActive: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#111827', borderWidth: 1, borderColor: '#ef6f6f',
    borderRadius: 12, padding: 16,
  },
  recordingDot: {
    width: 10, height: 10, borderRadius: 5,
    backgroundColor: '#ef6f6f',
  },
  recordingMax: { color: TEXT_TERTIARY, fontWeight: '400' },
  voiceHint: { color: TEXT_TERTIARY, fontSize: 13, marginTop: 8 },
  recordingTime: { color: '#e2e8f0', fontSize: 17, fontVariant: ['tabular-nums'], flex: 1 },
  stopBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#ef6f6f22', borderRadius: 8,
    paddingHorizontal: 12, paddingVertical: 6,
    borderWidth: 1, borderColor: '#ef6f6f',
  },
  stopTxt: { color: '#ef6f6f', fontSize: 13, fontWeight: '600' },
  audioRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  playBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#111827', borderWidth: 1, borderColor: '#6fe0e6',
    borderRadius: 12, padding: 14,
  },
  playTxt: { color: '#6fe0e6', fontSize: 15, fontWeight: '500' },
  deleteAudioBtn: {
    width: 46, height: 46, borderRadius: 12,
    backgroundColor: '#111827', borderWidth: 1, borderColor: '#1f2937',
    alignItems: 'center', justifyContent: 'center',
  },

  // Visibility
  closeFriendsHint: {
    paddingVertical: 9, paddingHorizontal: 12,
    backgroundColor: '#111827', borderRadius: 10,
    borderWidth: 1, borderColor: '#1f2937',
  },
  closeFriendsHintTxt: { color: '#94a3b8', fontSize: 13, lineHeight: 18 },
  closeFriendsAction: { fontWeight: '600', fontSize: 13 },

  footer: { padding: 20, paddingTop: 12, gap: 12, borderTopWidth: 1, borderTopColor: '#1f2937' },
  saveBtn: {
    backgroundColor: '#6fe0e6', borderRadius: 14,
    paddingVertical: 16, alignItems: 'center',
  },
  saveBtnDisabled: { opacity: 0.4 },
  saveTxt: { color: '#0d1117', fontSize: 17, fontWeight: '700' },
});
