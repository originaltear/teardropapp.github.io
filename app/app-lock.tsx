/** Turning the lock on and off, and what it can and cannot do. */
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { ChooseCode } from '../components/ChooseCode';
import { CodePad } from '../components/CodePad';
import { SettingsGroup, SettingsRow, SubScreen, ToggleRow } from '../components/SettingsRows';
import { UiIcon } from '../components/UiIcon';
import { useAuth } from '../lib/auth';
import { TEXT_PRIMARY, TEXT_SECONDARY } from '../lib/colors';
import { confirm, done, notice } from '../lib/dialogs';
import {
  askQuick, checkCode, phoneHasLock, QUICK_LABELS, quickName, removeLock, setQuick, useLock, waitLeft, type QuickName,
} from '../lib/lock';
import { themedStyles, useTheme } from '../lib/themes';
import { type } from '../lib/type';

export default function AppLockScreen() {
  const s = useS();
  const { session } = useAuth();
  const { theme: { accent } } = useTheme();
  const { status, digits, quick } = useLock();
  const [step, setStep] = useState<'home' | 'code' | 'choose'>('home');
  const [name, setName] = useState<QuickName | null>(null);
  const [wrong, setWrong] = useState(0);
  const [message, setMessage] = useState<string | undefined>();
  /** What the code was asked for. */
  const then = useRef<() => void>(() => {});
  const on = status === 'on';

  useEffect(() => { quickName().then(setName); }, []);

  async function begin() {
    if (!session && !(await phoneHasLock())) {
      notice(
        'Your phone needs a screen lock first',
        "Without one, and without an account, there would be no way back in if you forgot the code. You can turn it on in your phone's settings.",
        { icon: 'lock' },
      );
      return;
    }
    setStep('choose');
  }

  /** Someone who has borrowed the phone while it is open must not get to change this. */
  function withCode(next: () => void) {
    then.current = next;
    setMessage(undefined);
    setStep('code');
  }

  async function enter(code: string) {
    const answer = await checkCode(code);
    if (answer === 'right') { then.current(); return; }
    setWrong(w => w + 1);
    setMessage(answer === 'wait'
      ? `Too many tries. Wait ${Math.ceil(await waitLeft() / 1000)} seconds.`
      : answer === 'broken' ? 'Close Teardrop and open it again to choose a new code.' : "That wasn't it.");
  }

  async function chosen(wasOn: boolean) {
    setStep('home');
    if (!wasOn && name) {
      const yes = await confirm({
        title: `Use ${name === 'face' || name === 'fingerprint' ? `your ${name}` : name} too?`,
        message: 'Quicker than typing. Your code always works as well.',
        action: 'Yes, use it', cancel: 'Only the code', icon: name === 'fingerprint' || name === 'Touch ID' ? 'fingerprint' : 'scanFace',
        destructive: false,
      });
      if (yes && await askQuick()) await setQuick(true);
    }
    done(wasOn ? 'Code changed' : 'Lock turned on');
  }

  async function toggleQuick(to: boolean) {
    if (to && !(await askQuick())) return;
    if (!(await setQuick(to))) notice('Not saved', "Your phone couldn't keep the change. Try again.");
  }

  if (step !== 'home') {
    return (
      <SubScreen title="App lock">
        <ScrollView contentContainerStyle={s.pad} alwaysBounceVertical={false}>
          {step === 'choose'
            ? <ChooseCode quick={quick} onDone={() => chosen(on)} />
            : <CodePad digits={digits} title="Enter your code" message={message} wrong={wrong} onCode={enter} />}
          <TouchableOpacity style={s.cancel} onPress={() => setStep('home')} activeOpacity={0.7} accessibilityRole="button">
            <Text style={s.cancelTxt}>Cancel</Text>
          </TouchableOpacity>
        </ScrollView>
      </SubScreen>
    );
  }

  return (
    <SubScreen title="App lock">
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={s.top}>
          <View style={[s.circle, { backgroundColor: accent + '24' }]}><UiIcon name="lock" size={28} color={accent} /></View>
          <Text style={s.title} accessibilityRole="header">{on ? 'The lock is on' : 'Keep Teardrop to yourself'}</Text>
          <Text style={s.text}>
            Teardrop asks for a code when it's opened, and again when you've been away for three minutes.
          </Text>
        </View>

        {on ? (
          <SettingsGroup>
            {name && <ToggleRow label={QUICK_LABELS[name]} value={quick} onChange={toggleQuick} />}
            <SettingsRow label="Change code" onPress={() => withCode(() => setStep('choose'))} />
            <SettingsRow
              label="Turn off the lock" danger
              onPress={() => withCode(async () => { await removeLock(); setStep('home'); done('Lock turned off'); })}
            />
          </SettingsGroup>
        ) : (
          <TouchableOpacity style={s.button} onPress={begin} activeOpacity={0.85} accessibilityRole="button">
            <Text style={s.buttonTxt}>Choose a code</Text>
          </TouchableOpacity>
        )}

        <View style={s.notes}>
          <Text style={s.note}>
            <Text style={s.strong}>If you forget the code, </Text>
            your phone's own lock lets you choose a new one. So anyone who can unlock your phone can do that too.
          </Text>
          <Text style={s.note}>
            <Text style={s.strong}>Nothing is ever deleted, </Text>
            however many wrong codes are typed.
          </Text>
        </View>
      </ScrollView>
    </SubScreen>
  );
}

const useS = themedStyles(accent => ({
  pad: { flexGrow: 1, justifyContent: 'center', paddingVertical: 20 },
  cancel: { alignSelf: 'center', minHeight: 48, justifyContent: 'center', paddingHorizontal: 24 },
  cancelTxt: { color: TEXT_SECONDARY, fontSize: type.body, fontWeight: '600' },
  top: { alignItems: 'center', paddingHorizontal: 28, paddingTop: 32, paddingBottom: 24 },
  circle: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { color: TEXT_PRIMARY, fontSize: type.title, fontWeight: '700', textAlign: 'center' },
  text: { color: TEXT_SECONDARY, fontSize: type.body, lineHeight: 22, textAlign: 'center', marginTop: 8, maxWidth: 420 },
  button: {
    marginHorizontal: 20, minHeight: 52, borderRadius: 14, paddingVertical: 14,
    alignItems: 'center', justifyContent: 'center', backgroundColor: accent,
  },
  buttonTxt: { color: '#0d1117', fontSize: type.subhead, fontWeight: '700' },
  notes: { paddingHorizontal: 24, paddingTop: 24, gap: 12 },
  note: { color: TEXT_SECONDARY, fontSize: type.caption, lineHeight: 19 },
  strong: { color: TEXT_PRIMARY, fontWeight: '600' },
}));
