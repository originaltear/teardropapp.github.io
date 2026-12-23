/**
 * Forgot password: email → a 6-digit code by mail → a new password.
 *
 * A code rather than a link: mail programs open links on their own to scan
 * them, which uses the link up, and a link opened on a computer could never
 * come back to the app on the phone.
 */
import { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, ScrollView,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { useTheme } from '../../lib/themes';
import { requestResetCode, setNewPassword, MIN_PASSWORD } from '../../lib/password-reset';
import { success, warning } from '../../lib/haptics';
import { type } from '../../lib/type';
import { PressableScale } from '../../components/PressableScale';
import { UiIcon } from '../../components/UiIcon';
import { TEXT_TERTIARY } from '../../lib/colors';
import { notice } from '../../lib/dialogs';

export default function ResetPasswordScreen() {
  const router = useRouter();
  const { theme: { accent } } = useTheme();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(again = false) {
    if (busy) return;
    setError(null);
    setNote(null);
    setBusy(true);
    const problem = await requestResetCode(email);
    setBusy(false);
    if (problem) { warning(); setError(problem); return; }
    setSent(true);
    if (again) { setCode(''); setNote('A new code is on its way. The old one no longer works.'); }
  }

  async function save() {
    if (busy) return;
    setError(null);
    setNote(null);
    setBusy(true);
    const problem = await setNewPassword(email, code, password);
    setBusy(false);
    if (problem) {
      warning();
      setError(problem);
      // The code logs them in, which leaves this screen, so say it out loud.
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        notice('Password not changed', `You're logged in, but the new password wasn't saved. ${problem}`);
      }
      return;
    }
    success();
    // Logged in now, so RootNav leaves for the map on its own.
  }

  const back = () => (router.canGoBack() ? router.back() : router.replace('/(auth)/login'));

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <TouchableOpacity
        onPress={back} style={s.back} hitSlop={8}
        accessibilityRole="button" accessibilityLabel="Go back"
      >
        <Text style={[s.backTxt, { color: accent }]}>←</Text>
      </TouchableOpacity>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" automaticOffset>
        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
          <View style={[s.icon, { backgroundColor: accent + '1c' }]}>
            <UiIcon name={sent ? 'mail' : 'lock'} size={26} color={accent} />
          </View>
          <Text style={s.title}>{sent ? 'Check your email' : 'Forgot your password?'}</Text>
          <Text style={s.body}>
            {sent
              ? `If ${email.trim().toLowerCase()} has an account, a 6-digit code is on its way. Look in spam too.`
              : 'Write the email you signed up with, and we send you a code to choose a new one.'}
          </Text>

          {!sent ? (
            <>
              <Text style={s.label}>Email</Text>
              <TextInput
                style={s.input} value={email} onChangeText={setEmail}
                placeholder="you@example.com" placeholderTextColor={TEXT_TERTIARY}
                autoCapitalize="none" autoCorrect={false}
                keyboardType="email-address" textContentType="emailAddress" autoComplete="email"
                returnKeyType="send" onSubmitEditing={() => send()}
              />
            </>
          ) : (
            <>
              <Text style={s.label}>Code</Text>
              <TextInput
                style={[s.input, s.code]} value={code}
                onChangeText={t => setCode(t.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000" placeholderTextColor={TEXT_TERTIARY}
                keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code"
                accessibilityLabel="6-digit code"
              />
              <Text style={[s.label, { marginTop: 16 }]}>New password</Text>
              <View style={{ justifyContent: 'center' }}>
                <TextInput
                  style={[s.input, { paddingRight: 68 }]} value={password} onChangeText={setPassword}
                  placeholder={`At least ${MIN_PASSWORD} characters`} placeholderTextColor={TEXT_TERTIARY}
                  secureTextEntry={!showPassword} textContentType="newPassword" autoComplete="new-password"
                  autoCapitalize="none" returnKeyType="done" onSubmitEditing={save}
                />
                <TouchableOpacity
                  style={s.reveal} onPress={() => setShowPassword(v => !v)} hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                >
                  <Text style={[s.link, { color: accent }]}>{showPassword ? 'Hide' : 'Show'}</Text>
                </TouchableOpacity>
              </View>
            </>
          )}

          {error ? <Text style={s.error}>{error}</Text> : null}
          {note ? <Text style={s.note}>{note}</Text> : null}

          <PressableScale
            style={[s.btn, { backgroundColor: accent }, busy && { opacity: 0.5 }]}
            onPress={() => (sent ? save() : send())} disabled={busy}
          >
            {busy
              ? <ActivityIndicator color="#0d1117" />
              : <Text style={s.btnTxt}>{sent ? 'Save and log in' : 'Send code'}</Text>}
          </PressableScale>

          {sent ? (
            <TouchableOpacity
              style={s.again} onPress={() => send(true)} disabled={busy} accessibilityRole="button"
            >
              <Text style={[s.link, { color: accent }]}>Send a new code</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0d1117' },
  back: { paddingHorizontal: 20, paddingVertical: 10, alignSelf: 'flex-start' },
  backTxt: { fontSize: type.heading },
  scroll: { flexGrow: 1, paddingHorizontal: 28, paddingTop: 24, paddingBottom: 32 },
  icon: {
    width: 56, height: 56, borderRadius: 28, alignSelf: 'center',
    alignItems: 'center', justifyContent: 'center', marginBottom: 16,
  },
  title: { color: '#e2e8f0', fontSize: type.heading, fontWeight: '700', textAlign: 'center' },
  body: {
    color: '#94a3b8', fontSize: type.body, lineHeight: 22,
    textAlign: 'center', marginTop: 8, marginBottom: 28,
  },
  label: { color: '#94a3b8', fontSize: type.caption, fontWeight: '600', marginBottom: 6 },
  input: {
    backgroundColor: '#111827', borderWidth: 1, borderColor: '#1f2937', borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 14, color: '#e2e8f0', fontSize: type.body,
  },
  code: { fontSize: type.heading, fontWeight: '700', letterSpacing: 8, textAlign: 'center' },
  reveal: { position: 'absolute', right: 6, paddingHorizontal: 10, paddingVertical: 8 },
  link: { fontSize: type.caption, fontWeight: '600' },
  error: { color: '#ef6f6f', fontSize: type.caption, lineHeight: 18, marginTop: 10 },
  note: { color: '#94a3b8', fontSize: type.caption, lineHeight: 18, marginTop: 10 },
  btn: { borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginTop: 24 },
  btnTxt: { color: '#0d1117', fontSize: type.subhead, fontWeight: '700' },
  again: { alignItems: 'center', paddingVertical: 14, marginTop: 6 },
});
