/**
 * The last part of signing up, the same for everyone, also with Apple:
 * who may see your cries, the last time you cried, and notifications.
 *
 * "Only me" is chosen beforehand and is already what the account has, so
 * nothing can be shared before someone has decided to. Everything can be
 * skipped, and nobody is asked to cry again: it is about one they have had.
 */
import { useEffect, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, ActivityIndicator, Platform,
} from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '../../lib/auth';
import { useAchievementToast } from '../../components/AchievementToastProvider';
import { PushAskContent } from '../../components/PushAskContent';
import { PressableScale } from '../../components/PressableScale';
import { EmotionIcon } from '../../components/EmotionIcon';
import { UiIcon } from '../../components/UiIcon';
import { checkAndSaveAchievements } from '../../lib/achievements';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../../lib/colors';
import { confirm, done, notice, openSettingsNotice } from '../../lib/dialogs';
import { EMOTIONS } from '../../lib/emotions';
import { isFeatureOn } from '../../lib/flags';
import { DATE_LOCALE } from '../../lib/format';
import { reverseCountry } from '../../lib/geo';
import { selection, success, warning } from '../../lib/haptics';
import { registerPushToken } from '../../lib/notifications';
import { markPushAsked, shouldAskForPush } from '../../lib/push-ask';
import { NEEDS_CONNECTION } from '../../lib/reach';
import { updateProfileSettings, type ProfileSettings } from '../../lib/social';
import { generateCryId, loadCries, saveCry } from '../../lib/storage';
import { themedStyles, useTheme } from '../../lib/themes';
import { track } from '../../lib/track';
import { findMe, momentOf, welcomeSteps, type WelcomeStep, type When } from '../../lib/welcome';

type Visibility = ProfileSettings['profile_visibility'];

const VISIBILITY: { value: Visibility; icon: string; label: string; sub: string }[] = [
  { value: 'only_me', icon: 'lock', label: 'Only me', sub: 'Completely private, just for you' },
  { value: 'followers', icon: 'users', label: 'Friends', sub: 'People you follow who follow you back' },
  { value: 'everyone', icon: 'globe', label: 'Everyone', sub: 'Anyone can see your profile. New cries still start with friends' },
];

export default function WelcomeScreen() {
  const s = useS();
  const router = useRouter();
  const { theme: { accent } } = useTheme();
  const { session, finishWelcome } = useAuth();
  const { queueAchievements } = useAchievementToast();

  const [steps, setSteps] = useState<WelcomeStep[] | null>(null);
  const [at, setAt] = useState(0);
  const [visibility, setVisibility] = useState<Visibility>('only_me');
  const [emotion, setEmotion] = useState<string | null>(null);
  const [when, setWhen] = useState<When>('now');
  const [pickingDay, setPickingDay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logged = useRef(false);
  const working = useRef(false);   // a second tap can land before the button is disabled

  useEffect(() => {
    Promise.all([loadCries().catch(() => []), shouldAskForPush('signup')])
      .then(([cries, askPush]) => setSteps(welcomeSteps({ hasCries: cries.length > 0, askPush })));
  }, []);

  const step = steps?.[at];
  useEffect(() => {
    if (step !== 'push') return;
    markPushAsked();
    track('push_ask_shown', { reason: 'signup' });
  }, [step]);

  /** Runs one step at a time, whatever is tapped meanwhile. */
  async function once(work: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try { await work(); } finally { working.current = false; setBusy(false); }
  }

  async function next(result: 'done' | 'skipped') {
    if (step) track('signup_step', { step, result });
    if (steps && at < steps.length - 1) { setAt(at + 1); return; }
    await finish();
  }

  async function finish() {
    await finishWelcome();   // the root sends them on to the map
    if (!logged.current) return;
    if (visibility !== 'only_me' && isFeatureOn('signup_friends')) {
      const go = await confirm({
        title: 'Your first tear is on the map',
        message: 'Add friends, so you can send each other hugs.',
        action: 'Find friends', cancel: 'Later', icon: 'users', destructive: false,
      });
      if (go) router.push('/friends');
    } else {
      done('Your first tear is on the map');
    }
    if (!session) return;
    const cries = await loadCries().catch(() => null);
    const unlocked = cries && await checkAndSaveAchievements(cries, session).catch(() => []);
    if (unlocked?.length) queueAchievements(unlocked);
  }

  const saveVisibility = () => once(async () => {
    // Only me is what the account was made with, so it holds without a
    // connection. Anything more open has to be saved before it is believed.
    const saved = await updateProfileSettings({ profile_visibility: visibility });
    if (!saved && visibility !== 'only_me') { setError(NEEDS_CONNECTION); return; }
    await next('done');
  });

  const saveFirst = () => once(async () => {
    if (!emotion) return;
    const found = await findMe();
    if ('problem' in found) {
      warning();
      if (found.problem === 'denied') {
        openSettingsNotice('Location is off', 'Teardrop needs your location to place a tear on the map. You can also skip this and do it later.', 'mapPin');
      } else if (found.problem === 'off') {
        notice('Location is off', "Turn on location in your phone's settings and try again, or skip this for now.", { icon: 'mapPin' });
      } else {
        notice('Still looking for you', "Your phone couldn't find its position yet. Try again, or skip this for now.", { icon: 'mapPin' });
      }
      return;
    }
    const place = await reverseCountry(found.coords.latitude, found.coords.longitude);
    try {
      await saveCry({
        id: generateCryId(),
        createdAt: momentOf(when).toISOString(),
        ...found.coords,
        emotion,
        intensity: 3,
        country: place.name,
        countryCode: place.code,
        placeName: place.city,
        visibility: visibility === 'only_me' ? 'only_me' : 'followers',
      });
    } catch (e) {
      console.warn('[welcome] save failed:', e);
      warning();
      notice('Could not save', 'Something went wrong saving your cry. Please try again.');
      return;
    }
    success();
    logged.current = true;
    track('log_saved', { how: 'signup' });
    await next('done');
  });

  const answerPush = (on: boolean) => once(async () => {
    track('push_ask_answer', { answer: on ? 'turn_on' : 'not_now' });
    if (on) await registerPushToken();
    await next(on ? 'done' : 'skipped');
  });

  function onDay(event: DateTimePickerEvent, day?: Date) {
    if (Platform.OS === 'android') setPickingDay(false);
    if (event.type === 'set' && day) setWhen(day);
  }

  if (!steps || !step) {
    return <SafeAreaView style={s.loading}><ActivityIndicator color={accent} /></SafeAreaView>;
  }

  const anotherDay = when instanceof Date;
  const main = step === 'visibility'
    ? { label: 'Continue', run: saveVisibility, ready: true }
    : step === 'cry'
      ? { label: 'Drop it on my map', run: saveFirst, ready: !!emotion }
      : { label: 'Turn on notifications', run: () => answerPush(true), ready: true };
  const skip = step === 'cry'
    ? { label: 'Skip for now', run: () => once(() => next('skipped')) }
    : step === 'push' ? { label: 'Not now', run: () => answerPush(false) } : null;

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      {steps.length > 1 && (
        <View style={s.dots} accessible accessibilityLabel={`Step ${at + 1} of ${steps.length}`}>
          {steps.map((name, i) => <View key={name} style={[s.dot, i === at && s.dotNow]} />)}
        </View>
      )}

      <ScrollView key={step} contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        {step === 'visibility' && (
          <>
            <Text style={s.title} accessibilityRole="header">Who can see your cries?</Text>
            <Text style={s.sub}>Only you, unless you choose otherwise. You can change it for each cry, and in Settings.</Text>
            <View style={s.options}>
              {VISIBILITY.map(o => {
                const chosen = visibility === o.value;
                return (
                  <TouchableOpacity
                    key={o.value}
                    style={[s.option, chosen && s.optionOn]}
                    onPress={() => { selection(); setVisibility(o.value); }}
                    activeOpacity={0.75}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: chosen }}
                    accessibilityLabel={`${o.label}. ${o.sub}`}
                  >
                    <UiIcon name={o.icon} size={21} color={chosen ? accent : TEXT_TERTIARY} />
                    <View style={{ flex: 1 }}>
                      <Text style={[s.optionLabel, chosen && { color: accent }]}>{o.label}</Text>
                      <Text style={s.optionSub}>{o.sub}</Text>
                    </View>
                    <View style={[s.radio, chosen && { borderColor: accent }]}>
                      {chosen && <View style={s.radioDot} />}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        {step === 'cry' && (
          <>
            <Text style={s.title} accessibilityRole="header">When did you last cry?</Text>
            <Text style={s.sub}>
              Pick how it felt. It lands on your map where you are now, and {visibility === 'only_me' ? 'only you' : 'only you and your friends'} can see it.
            </Text>
            <View style={s.whenRow}>
              {([['now', 'Just now'], ['today', 'Earlier today']] as const).map(([value, label]) => (
                <TouchableOpacity
                  key={value} style={[s.when, when === value && s.whenOn]} activeOpacity={0.75}
                  onPress={() => { selection(); setPickingDay(false); setWhen(value); }}
                  accessibilityRole="radio" accessibilityState={{ checked: when === value }}
                >
                  <Text style={[s.whenTxt, when === value && { color: accent }]}>{label}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={[s.when, anotherDay && s.whenOn]} activeOpacity={0.75}
                onPress={() => { selection(); setPickingDay(true); }}
                accessibilityRole="radio" accessibilityState={{ checked: anotherDay }}
              >
                <Text style={[s.whenTxt, anotherDay && { color: accent }]}>
                  {anotherDay ? when.toLocaleDateString(DATE_LOCALE, { day: 'numeric', month: 'short' }) : 'Another day'}
                </Text>
              </TouchableOpacity>
            </View>
            {pickingDay && (
              <View style={Platform.OS === 'ios' ? s.iosPicker : undefined}>
                <DateTimePicker
                  value={anotherDay ? when : new Date()}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  maximumDate={new Date()}
                  textColor="#e2e8f0"
                  onChange={onDay}
                />
                {Platform.OS === 'ios' && (
                  <TouchableOpacity onPress={() => { if (!anotherDay) setWhen(new Date()); setPickingDay(false); }} hitSlop={10} accessibilityRole="button">
                    <Text style={s.pickerDone}>Done</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
            <View style={s.grid}>
              {EMOTIONS.map(e => (
                <TouchableOpacity
                  key={e.id}
                  style={[s.chip, { borderColor: e.color }, emotion === e.id && { backgroundColor: e.color + '33' }]}
                  onPress={() => { selection(); setEmotion(e.id); }}
                  activeOpacity={0.75}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: emotion === e.id }}
                  accessibilityLabel={e.label}
                >
                  <EmotionIcon emotion={e.id} size={30} />
                  <Text style={[s.chipTxt, emotion === e.id && { color: e.color }]} numberOfLines={1}>{e.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        {step === 'push' && <PushAskContent />}
      </ScrollView>

      <View style={s.footer}>
        {error ? <Text style={s.error}>{error}</Text> : null}
        <PressableScale
          style={[s.btn, (!main.ready || busy) && { opacity: 0.45 }]}
          onPress={main.run} disabled={!main.ready || busy}
          accessibilityRole="button" accessibilityState={{ disabled: !main.ready || busy, busy }}
        >
          {busy ? <ActivityIndicator color="#0d1117" /> : <Text style={s.btnTxt}>{main.label}</Text>}
        </PressableScale>
        {skip && (
          <TouchableOpacity style={s.skip} onPress={skip.run} disabled={busy} accessibilityRole="button">
            <Text style={s.skipTxt}>{skip.label}</Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const useS = themedStyles(accent => ({
  loading: { flex: 1, backgroundColor: '#0d1117', alignItems: 'center', justifyContent: 'center' },
  container: { flex: 1, backgroundColor: '#0d1117' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8, paddingTop: 18 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#374151' },
  dotNow: { width: 22, backgroundColor: accent },

  scroll: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 24 },
  title: { color: '#e2e8f0', fontSize: 26, fontWeight: '800', textAlign: 'center' },
  sub: { color: TEXT_SECONDARY, fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 8 },

  options: { gap: 10, marginTop: 28 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    backgroundColor: '#111827', borderRadius: 14, borderWidth: 1.5, borderColor: '#1f2937',
    paddingHorizontal: 16, paddingVertical: 15,
  },
  optionOn: { borderColor: accent, backgroundColor: accent + '10' },
  optionLabel: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  optionSub: { color: TEXT_SECONDARY, fontSize: 13, lineHeight: 18, marginTop: 2 },
  radio: {
    width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#374151',
    alignItems: 'center', justifyContent: 'center',
  },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: accent },

  whenRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 20 },
  when: {
    minHeight: 40, justifyContent: 'center', paddingHorizontal: 14,
    borderRadius: 20, borderWidth: 1, borderColor: '#374151', backgroundColor: '#111827',
  },
  whenOn: { borderColor: accent, backgroundColor: accent + '14' },
  whenTxt: { color: '#94a3b8', fontSize: 13, fontWeight: '600' },
  iosPicker: { backgroundColor: '#111827', borderRadius: 14, marginTop: 12, paddingBottom: 14 },
  pickerDone: { color: accent, fontSize: 15, fontWeight: '700', textAlign: 'center' },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', marginTop: 20 },
  chip: {
    width: '48%', flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, borderWidth: 1,
  },
  chipTxt: { flex: 1, color: '#94a3b8', fontSize: 14, fontWeight: '600' },

  footer: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 12 },
  error: { color: '#ef6f6f', fontSize: 13, textAlign: 'center', marginBottom: 10 },
  btn: { backgroundColor: accent, borderRadius: 14, minHeight: 54, alignItems: 'center', justifyContent: 'center' },
  btnTxt: { color: '#0d1117', fontSize: 17, fontWeight: '700' },
  skip: { minHeight: 46, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  skipTxt: { color: TEXT_SECONDARY, fontSize: 15, fontWeight: '600' },
}));
