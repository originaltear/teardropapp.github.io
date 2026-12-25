/**
 * The lock itself. Nothing of the app is made before it has been opened the
 * first time, and after that it lies over everything, menus included.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState, BackHandler, Keyboard, Modal, Platform, ScrollView, Text, TouchableOpacity, View,
} from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { uncover } from '../modules/teardrop-phone';
import { useAuth } from '../lib/auth';
import { TEXT_PRIMARY, TEXT_SECONDARY } from '../lib/colors';
import { confirm, notice } from '../lib/dialogs';
import { useFeature } from '../lib/flags';
import {
  askPhone, askQuick, checkCode, loadLock, lookAgain, phoneHasLock, QUICK_LABELS, quickName, removeLock, unlock, useLock,
  waitLeft, watchLock, type QuickName,
} from '../lib/lock';
import { sendEverything } from '../lib/storage';
import { supabase } from '../lib/supabase';
import { themedStyles } from '../lib/themes';
import { type } from '../lib/type';
import { ChooseCode } from './ChooseCode';
import { CodePad } from './CodePad';
import { UiIcon } from './UiIcon';

export function LockGate({ children }: { children: React.ReactNode }) {
  const { status, locked } = useLock();
  const allowed = useFeature('app_lock');
  const shut = status === 'on' && locked && allowed;
  const opened = useRef(false);
  if (status !== 'unknown' && !shut) opened.current = true;

  useEffect(() => { loadLock(); return watchLock(); }, []);

  return (
    <>
      {opened.current ? children : <View style={{ flex: 1, backgroundColor: '#0d1117' }} />}
      {shut ? <LockScreen /> : null}
    </>
  );
}

function LockScreen() {
  const s = useS();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { digits, quick, broken } = useLock();
  const [choosing, setChoosing] = useState(false);
  const [wrong, setWrong] = useState(0);
  const [missed, setMissed] = useState(false);
  const [wait, setWait] = useState(0);
  const [quickLabel, setQuickLabel] = useState<QuickName | null>(null);
  const busy = useRef(false);

  useEffect(() => { Keyboard.dismiss(); waitLeft().then(setWait); }, []);

  useEffect(() => {
    lookAgain();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') lookAgain(); });
    return () => sub.remove();
  }, []);

  // Counts down while there is a pause.
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => waitLeft().then(setWait), Math.min(1000, wait));
    return () => clearTimeout(t);
  }, [wait]);

  const tryQuick = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try { if (await askQuick()) unlock(); } finally { busy.current = false; }
  }, []);

  // Asked for by itself, but only once: after "Use code" it is a button.
  useEffect(() => {
    if (!quick || broken) return;
    let sub: { remove(): void } | undefined;
    quickName().then(name => {
      if (!name) return;
      setQuickLabel(name);
      if (AppState.currentState === 'active') { tryQuick(); return; }
      sub = AppState.addEventListener('change', state => {
        if (state !== 'active') return;
        sub?.remove();
        tryQuick();
      });
    });
    return () => sub?.remove();
  }, [quick, broken]);

  async function enter(code: string) {
    const answer = await checkCode(code);
    if (answer === 'right') { unlock(); return; }
    setMissed(answer === 'wrong');
    setWrong(w => w + 1);
    if (answer === 'wait') setWait(await waitLeft());
  }

  async function forgot() {
    if (busy.current) return;
    busy.current = true;
    try {
      if (await phoneHasLock()) {
        if (await askPhone()) setChoosing(true);
        return;
      }
      if (!session) {
        await notice(
          "Show it's your phone",
          "Turn on a screen lock in your phone's settings, then come back here. Teardrop can then let you in with that.",
          { icon: 'lock' },
        );
        return;
      }
      const yes = await confirm({
        title: 'Log in again?',
        message: "Your phone has no screen lock, so logging in is how Teardrop knows it's you. Your cries are kept.",
        action: 'Log out and in', cancel: 'Not now', icon: 'logOut', destructive: false,
      });
      if (!yes) return;
      // What is only on this phone would be there for anyone once they are out.
      if (!(await sendEverything(session.user.id))) {
        await notice(
          'Not everything is sent yet',
          'Some of your cries are only on this phone. Connect to the internet, then try again.', { icon: 'wifiOff' },
        );
        return;
      }
      const { error } = await supabase.auth.signOut();
      if (error) await notice('Could not log out', "Try again when you're online.", { icon: 'wifiOff' });
      else {
        await removeLock();
        // Once the app behind the lock has had time to be made.
        setTimeout(() => { try { router.push('/(auth)/login'); } catch { /* they can still log in from Settings */ } }, 900);
      }
    } finally {
      busy.current = false;
    }
  }

  const left = Math.ceil(wait / 1000);
  const content = (
    <View style={s.screen} onLayout={() => uncover()} accessibilityViewIsModal>
      <ScrollView
        contentContainerStyle={[s.body, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16 }]}
        alwaysBounceVertical={false} showsVerticalScrollIndicator={false}
      >
        {choosing ? (
          <>
            <ChooseCode quick={quick} onDone={unlock} />
            <TouchableOpacity
              style={s.link} activeOpacity={0.7} accessibilityRole="button" onPress={() => removeLock()}
            >
              <Text style={s.quiet}>Turn the lock off</Text>
            </TouchableOpacity>
          </>
        ) : broken ? (
          <View style={s.broken}>
            <UiIcon name="lock" size={40} color="#94a3b8" />
            <Text style={s.title} accessibilityRole="header">Your code needs to be set again</Text>
            <Text style={s.text}>This phone can no longer read the code you chose. Your cries are safe.</Text>
            <TouchableOpacity style={s.button} onPress={forgot} activeOpacity={0.85} accessibilityRole="button">
              <Text style={s.buttonTxt}>Continue</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <CodePad
              digits={digits} title="Enter your code" wrong={wrong} disabled={left > 0} onCode={enter}
              message={left > 0
                ? `Too many tries. Wait ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}.`
                : missed ? "That wasn't it." : undefined}
              quick={quickLabel ? {
                icon: quickLabel === 'fingerprint' || quickLabel === 'Touch ID' ? 'fingerprint' : 'scanFace',
                label: `Use ${QUICK_LABELS[quickLabel]}`, onPress: tryQuick,
              } : undefined}
            />
            <TouchableOpacity style={s.link} onPress={forgot} activeOpacity={0.7} accessibilityRole="button">
              <Text style={s.linkTxt}>Forgot your code?</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </View>
  );

  if (Platform.OS === 'ios') return <FullWindowOverlay>{content}</FullWindowOverlay>;
  return (
    <Modal
      visible animationType="none" statusBarTranslucent navigationBarTranslucent
      onRequestClose={() => BackHandler.exitApp()}
    >
      {content}
    </Modal>
  );
}

const useS = themedStyles(accent => ({
  screen: { flex: 1, backgroundColor: '#0d1117' },
  body: { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  link: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 20, marginTop: 14 },
  linkTxt: { color: accent, fontSize: type.body, fontWeight: '600' },
  quiet: { color: TEXT_SECONDARY, fontSize: type.body, fontWeight: '600' },
  broken: { alignItems: 'center', paddingHorizontal: 32, gap: 12, maxWidth: 420 },
  title: { color: TEXT_PRIMARY, fontSize: type.title, fontWeight: '700', textAlign: 'center', marginTop: 6 },
  text: { color: TEXT_SECONDARY, fontSize: type.body, lineHeight: 22, textAlign: 'center' },
  button: {
    marginTop: 14, minHeight: 50, borderRadius: 14, paddingHorizontal: 36, paddingVertical: 12,
    alignItems: 'center', justifyContent: 'center', backgroundColor: accent,
  },
  buttonTxt: { color: '#0d1117', fontSize: type.body, fontWeight: '700' },
}));
