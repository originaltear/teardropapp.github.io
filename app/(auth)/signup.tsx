import { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, Platform,
  ActivityIndicator, ScrollView,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as AppleAuthentication from 'expo-apple-authentication';
import { supabase } from '../../lib/supabase';
import { errorText } from '../../lib/reach';
import { runOAuth, friendlyOAuthError } from '../../lib/oauth';
import { signInWithApple } from '../../lib/apple-auth';
import { useTheme, themedStyles } from '../../lib/themes';
import { PressableScale } from '../../components/PressableScale';
import { UiIcon } from '../../components/UiIcon';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../../lib/colors';

const TERMS_URL = 'https://teardropapp.com/terms.html';

function openTerms() {
  WebBrowser.openBrowserAsync(TERMS_URL).catch(() => {});
}

WebBrowser.maybeCompleteAuthSession();

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function SignupScreen() {
  const styles = useStyles();
  const router = useRouter();
  const { theme: { accent } } = useTheme();
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading]   = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'google' | null>(null);
  const [appleLoading, setAppleLoading] = useState(false);
  const [error, setError]       = useState<string | null>(null);
  const [emailSent, setEmailSent] = useState(false);

  async function handleSignup() {
    setError(null);
    const trimmed = email.trim().toLowerCase();
    if (!trimmed) { setError('Please enter your email.'); return; }
    if (password.length < 6) { setError('Password must be at least 6 characters.'); return; }
    if (password !== confirmPassword) { setError('Passwords do not match.'); return; }

    setLoading(true);
    const { data, error } = await supabase.auth.signUp({
      email: trimmed,
      password,
      options: { data: { display_name: trimmed.split('@')[0] } },
    });
    setLoading(false);

    if (error) { setError(errorText(error)); return; }
    if (data.session) {
      // Email confirmation disabled — RootNav handles navigation
    } else {
      setEmailSent(true);
    }
  }

  async function handleOAuth(provider: 'google') {
    setError(null);
    setOauthLoading(provider);
    try {
      await runOAuth(provider);
    } catch (err) {
      setError(friendlyOAuthError(err));
    } finally {
      setOauthLoading(null);
    }
  }

  async function handleApple() {
    setError(null);
    setAppleLoading(true);
    const result = await signInWithApple();
    setAppleLoading(false);
    if (result === 'error') {
      setError('Apple sign-in failed. Check your connection and try again, or use your email.');
    }
    // 'success' → AuthProvider redirects automatically; 'cancelled' → no-op
  }

  const anyLoading = loading || oauthLoading !== null || appleLoading;

  // ── Email confirmation sent ────────────────────────────────────────────────

  if (emailSent) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.confirmedArea}>
          <View style={styles.confirmedEmoji}>
            <UiIcon name="mail" size={44} color={accent} strokeWidth={1.5} />
          </View>
          <Text style={styles.confirmedTitle}>Check your email</Text>
          <Text style={styles.confirmedSub}>
            We sent a confirmation link to{'\n'}
            <Text style={[styles.confirmedEmail, { color: accent }]}>{email.trim()}</Text>
          </Text>
          <TouchableOpacity
            style={[styles.backBtn, { backgroundColor: accent }]}
            onPress={() => router.replace('/(auth)/login')}
            activeOpacity={0.8}
          >
            <Text style={styles.backBtnTxt}>Back to Login</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ── Form ──────────────────────────────────────────────────────────────────

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
        automaticOffset
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Back button */}
          <TouchableOpacity
            style={styles.backRow}
            onPress={() => router.back()}
            activeOpacity={0.7}
          >
            <Text style={[styles.backArrow, { color: accent }]}>← </Text>
            <Text style={[styles.backTxt, { color: accent }]}>Log in</Text>
          </TouchableOpacity>

          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.title}>Create account</Text>
            <Text style={styles.sub}>Start logging your emotional journey</Text>
          </View>

          {/* Third-party login — Sign in with Apple on iOS (Guideline 4.8),
              Google on Android. */}
          <View style={styles.oauthGroup}>
            {Platform.OS === 'ios' ? (
              appleLoading ? (
                <View style={styles.appleBtnLoading}>
                  <ActivityIndicator color="#0d1117" />
                </View>
              ) : (
                <AppleAuthentication.AppleAuthenticationButton
                  buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_UP}
                  buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
                  cornerRadius={14}
                  style={styles.appleBtn}
                  onPress={handleApple}
                />
              )
            ) : (
              <OAuthButton
                label="Sign up with Google"
                icon="G"
                iconColor={accent}
                loading={oauthLoading === 'google'}
                disabled={anyLoading}
                onPress={() => handleOAuth('google')}
              />
            )}
          </View>

          {/* Divider */}
          <View style={styles.divider}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerTxt}>or</Text>
            <View style={styles.dividerLine} />
          </View>

          {/* Email / password form */}
          <View style={styles.form}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              placeholderTextColor={TEXT_TERTIARY}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
            />

            <Text style={[styles.label, { marginTop: 16 }]}>Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                style={[styles.input, styles.passwordInput]}
                value={password}
                onChangeText={setPassword}
                placeholder="At least 6 characters"
                placeholderTextColor={TEXT_TERTIARY}
                secureTextEntry={!showPassword}
                textContentType="newPassword"
                returnKeyType="next"
              />
              <TouchableOpacity
                style={styles.revealBtn}
                onPress={() => setShowPassword(v => !v)}
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={[styles.revealTxt, { color: accent }]}>{showPassword ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.label, { marginTop: 16 }]}>Confirm password</Text>
            <TextInput
              style={styles.input}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Re-enter your password"
              placeholderTextColor={TEXT_TERTIARY}
              secureTextEntry={!showPassword}
              textContentType="newPassword"
              onSubmitEditing={handleSignup}
              returnKeyType="done"
            />

            {confirmPassword.length > 0 && password !== confirmPassword ? (
              <Text style={styles.mismatchTxt}>Passwords don't match yet</Text>
            ) : null}

            {error ? <Text style={styles.errorTxt}>{error}</Text> : null}

            <PressableScale
              style={[styles.btn, { backgroundColor: accent }, anyLoading && styles.btnDisabled]}
              onPress={handleSignup}
              disabled={anyLoading}
            >
              {loading
                ? <ActivityIndicator color="#0d1117" />
                : <Text style={styles.btnTxt}>Create account</Text>}
            </PressableScale>

            {/* Guideline 1.2 asks that people agree to terms which say plainly
                that abuse is not tolerated. Stated at the moment of creating
                the account, and reachable afterwards from Settings. */}
            <Text style={styles.legal}>
              By creating an account you agree to our{' '}
              <Text style={[styles.legalLink, { color: accent }]} onPress={() => router.push('/guidelines')}>
                Community Guidelines
              </Text>
              {' '}and{' '}
              <Text style={[styles.legalLink, { color: accent }]} onPress={() => openTerms()}>
                Terms of Use
              </Text>
              . Abusive content and the accounts behind it are removed.
            </Text>
          </View>

          <TouchableOpacity
            style={styles.switchRow}
            onPress={() => router.replace('/(auth)/login')}
            activeOpacity={0.7}
          >
            <Text style={styles.switchTxt}>Already have an account? </Text>
            <Text style={[styles.switchLink, { color: accent }]}>Log in</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ─── OAuth button ─────────────────────────────────────────────────────────────

function OAuthButton({ label, icon, iconColor, loading, disabled, onPress }: {
  label: string; icon: string; iconColor: string;
  loading: boolean; disabled: boolean; onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <TouchableOpacity
      style={[styles.oauthBtn, disabled && styles.btnDisabled]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.85}
    >
      {loading
        ? <ActivityIndicator color="#e2e8f0" />
        : <>
            <Text style={[styles.oauthIcon, { color: iconColor }]}>{icon}</Text>
            <Text style={styles.oauthTxt}>{label}</Text>
          </>}
    </TouchableOpacity>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const useStyles = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },
  scroll: { flexGrow: 1, paddingHorizontal: 28, paddingTop: 16, paddingBottom: 32 },

  backRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 32 },
  backArrow: { color: accent, fontSize: 17 },
  backTxt: { color: accent, fontSize: 15, fontWeight: '600' },

  header: { marginBottom: 28, gap: 6 },
  title: { color: '#e2e8f0', fontSize: 28, fontWeight: '800' },
  sub: { color: TEXT_SECONDARY, fontSize: 15 },

  oauthGroup: { marginBottom: 4 },
  oauthBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: '#111827', borderWidth: 1, borderColor: '#1f2937',
    borderRadius: 14, paddingVertical: 14,
  },
  oauthIcon: { fontSize: 17, fontWeight: '800', width: 20, textAlign: 'center' },
  oauthTxt: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },

  appleBtn: { width: '100%', height: 50 },
  appleBtnLoading: {
    width: '100%', height: 50, borderRadius: 14, backgroundColor: '#fff',
    alignItems: 'center', justifyContent: 'center',
  },

  divider: { flexDirection: 'row', alignItems: 'center', marginVertical: 20, gap: 12 },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#1f2937' },
  dividerTxt: { color: TEXT_TERTIARY, fontSize: 13 },

  form: { gap: 4 },
  label: { color: '#94a3b8', fontSize: 13, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 6 },
  input: {
    backgroundColor: '#111827', borderWidth: 1, borderColor: '#1f2937',
    borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14,
    color: '#e2e8f0', fontSize: 15,
  },
  passwordRow: { justifyContent: 'center' },
  passwordInput: { paddingRight: 68 },
  revealBtn: {
    position: 'absolute', right: 6, top: 0, bottom: 0,
    paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center',
  },
  revealTxt: { fontSize: 13, fontWeight: '600' },
  mismatchTxt: { color: '#eab308', fontSize: 13, marginTop: 6 },
  errorTxt: { color: '#ef6f6f', fontSize: 13, marginTop: 8, lineHeight: 18 },

  btn: {
    backgroundColor: accent, borderRadius: 14,
    paddingVertical: 16, alignItems: 'center', marginTop: 24,
  },
  btnDisabled: { opacity: 0.5 },
  btnTxt: { color: '#0d1117', fontSize: 17, fontWeight: '700' },

  switchRow: { flexDirection: 'row', justifyContent: 'center', marginTop: 32 },
  switchTxt: { color: TEXT_TERTIARY, fontSize: 15 },
  switchLink: { color: accent, fontSize: 15, fontWeight: '600' },

  // Email confirmation screen
  confirmedArea: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 40 },
  confirmedEmoji: {},
  confirmedTitle: { color: '#e2e8f0', fontSize: 20, fontWeight: '700' },
  confirmedSub: { color: TEXT_TERTIARY, fontSize: 15, textAlign: 'center', lineHeight: 22 },
  confirmedEmail: { color: accent, fontWeight: '600' },
  backBtn: {
    marginTop: 8, backgroundColor: accent, borderRadius: 14,
    paddingVertical: 14, paddingHorizontal: 32,
  },
  backBtnTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700' },
  legal: {
    color: TEXT_TERTIARY, fontSize: 13, lineHeight: 18,
    textAlign: 'center', marginTop: 14, paddingHorizontal: 4,
  },
  legalLink: { textDecorationLine: 'underline' },
}));
