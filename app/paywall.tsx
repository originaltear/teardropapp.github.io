/**
 * Teardrop Pro: /paywall
 * Opens as a modal from Settings, Statistics or when something in Pro is tapped.
 *
 * Billing copy and store wording adapt to the platform (App Store on iOS,
 * Google Play on Android).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView,
  ActivityIndicator, Platform, Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  getPlans, purchasePlan, restorePurchases,
  PRODUCT_IDS, type PlanOption,
} from '../lib/purchases';
import { useAuth } from '../lib/auth';
import { useFeature } from '../lib/flags';
import { THEMES, themedStyles, useTheme } from '../lib/themes';
import { PressableScale } from '../components/PressableScale';
import { UiIcon } from '../components/UiIcon';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { done, notice } from '../lib/dialogs';

// Store name shown in the billing disclosure — must match the platform the
// purchase is actually processed by.
const STORE_NAME = Platform.OS === 'ios' ? 'App Store' : 'Google Play';

// Required by App Store Review Guideline 3.1.2: the paywall must link to the
// Terms of Use and Privacy Policy, both on the marketing site. This used to
// point at Apple's standard EULA, which describes a relationship between the
// reader and Apple and therefore said nothing true to anyone who bought
// through Google Play. One document now covers both stores: it carries Apple's
// required terms in its own section and contradicts nothing in Google's
// distribution agreement.
const TERMS_URL = 'https://teardropapp.com/terms.html';
const PRIVACY_URL = 'https://teardropapp.com/privacy-policy.html';

const PERKS = [
  { icon: 'ban', label: 'No ads', detail: 'Anywhere in the app' },
  { icon: 'chartColumn', label: 'Deeper statistics', detail: 'Your places, hours, weekdays, trends and more' },
  { icon: 'moon', label: 'Past months', detail: 'Month in Tears for every month you logged' },
  { icon: 'mic', label: 'Longer voice notes', detail: 'Up to 5 minutes instead of 1' },
  { icon: 'palette', label: 'Themes', detail: 'Crimson, Forest and Dusk' },
  { icon: 'gem', label: 'Crystal Tear', detail: "A supporter's mark next to your name" },
];

const PRO_THEMES = THEMES.filter(t => t.premium);

export default function PaywallScreen() {
  const s = useS();
  const router = useRouter();
  const { session } = useAuth();
  const monthOn = useFeature('month_in_tears');
  const { theme: { accent } } = useTheme();
  const [plans, setPlans]         = useState<PlanOption[]>([]);
  const [selected, setSelected]   = useState<string>(PRODUCT_IDS.yearly);
  const [loading, setLoading]     = useState(true);
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const busy = useRef(false);   // a second tap can land before the button is disabled

  const loadPlans = useCallback(async () => {
    setLoading(true);
    const found = await getPlans();
    setPlans(found);
    setSelected(now => (found.some(p => p.identifier === now) ? now : found[0]?.identifier ?? now));
    setLoading(false);
  }, []);

  useEffect(() => { loadPlans(); }, [loadPlans]);

  function close() {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/');
  }

  async function handlePurchase() {
    const plan = plans.find(p => p.identifier === selected);
    if (!plan || busy.current) return;
    busy.current = true;
    setPurchasing(true);
    const result = await purchasePlan(plan);
    setPurchasing(false);
    busy.current = false;
    if (result === 'success') {
      await notice('Thank you!', 'You have Teardrop Pro now. Your Crystal Tear is next to your name, and the themes are in Settings.', { icon: 'gem', button: 'Nice!' });
      close();
    } else if (result === 'pending') {
      await notice('Almost there', 'The store is still confirming your purchase. Pro turns on by itself when that is done.', { icon: 'clock' });
      close();
    } else if (result === 'error') {
      notice('Purchase failed', 'Something went wrong. Please try again.');
    }
    // 'cancelled': do nothing
  }

  async function handleRestore() {
    if (busy.current) return;
    busy.current = true;
    setRestoring(true);
    const result = await restorePurchases();
    setRestoring(false);
    busy.current = false;
    if (result === 'restored') {
      close();
      done('Teardrop Pro is restored');
    } else if (result === 'nothing') {
      notice('Nothing to restore', 'No purchases were found for this account.');
    } else {
      notice('Could not restore', "The store can't be reached right now. Check your connection and try again.", { icon: 'wifiOff' });
    }
  }

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>

      <TouchableOpacity style={s.closeBtn} onPress={close} activeOpacity={0.7} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close">
        <UiIcon name="x" size={18} color="#94a3b8" />
      </TouchableOpacity>

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>

        <View style={s.gem}><UiIcon name="gem" size={40} color={accent} strokeWidth={1.5} /></View>
        <Text style={s.heroTitle}>Teardrop Pro</Text>
        <Text style={s.heroSub}>
          Teardrop is made by one person. Pro helps keep it going, and you get a few extras as a thank you.
        </Text>

        <View style={s.perksCard}>
          {PERKS.filter(p => p.label !== 'Past months' || monthOn).map(p => (
            <View key={p.label} style={s.perkRow}>
              <UiIcon name={p.icon} size={20} color={accent} />
              <View style={{ flex: 1 }}>
                <Text style={s.perkLabel}>{p.label}</Text>
                <Text style={s.perkDetail}>{p.detail}</Text>
              </View>
              {p.icon === 'palette' && (
                <View style={s.dots}>
                  {PRO_THEMES.map(t => <View key={t.id} style={[s.dot, { backgroundColor: t.accent }]} />)}
                </View>
              )}
            </View>
          ))}
        </View>
        <Text style={s.freeNote}>Logging, the map, friends and Year in Tears are free for everyone.</Text>

        {loading ? (
          <ActivityIndicator color={accent} style={{ marginVertical: 32 }} />
        ) : plans.length === 0 ? (
          <View style={s.unavailable}>
            <Text style={s.unavailableTitle}>Pro isn't available right now</Text>
            <Text style={s.unavailableTxt}>The prices couldn't be loaded from {STORE_NAME}. Check your connection and try again.</Text>
            <TouchableOpacity style={s.retry} onPress={loadPlans} activeOpacity={0.8} accessibilityRole="button">
              <Text style={s.retryTxt}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <View style={s.plans}>
              {plans.map(plan => {
                const sel = selected === plan.identifier;
                return (
                  <TouchableOpacity
                    key={plan.identifier}
                    style={[s.planCard, sel && s.planCardActive]}
                    onPress={() => setSelected(plan.identifier)}
                    activeOpacity={0.8}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: sel }}
                    accessibilityLabel={`${plan.title}, ${plan.price} ${plan.period}`}
                  >
                    {plan.badge && (
                      <View style={s.badge}>
                        <Text style={s.badgeTxt}>{plan.badge}</Text>
                      </View>
                    )}
                    <View style={s.planLeft}>
                      <View style={[s.radio, sel && { borderColor: accent }]}>
                        {sel && <View style={s.radioDot} />}
                      </View>
                      <Text style={[s.planTitle, sel && s.planTitleActive]}>{plan.title}</Text>
                    </View>
                    <View style={s.planRight}>
                      <Text style={[s.planPrice, sel && { color: accent }]}>{plan.price}</Text>
                      <Text style={s.planPeriod}>{plan.period}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            {session ? (
              <PressableScale
                style={[s.cta, purchasing && { opacity: 0.6 }]}
                onPress={handlePurchase}
                disabled={purchasing}
              >
                {purchasing
                  ? <ActivityIndicator color="#0d1117" />
                  : <Text style={s.ctaTxt}>Get Pro</Text>}
              </PressableScale>
            ) : (
              // Pro belongs to an account. Bought as a guest, it would belong to nobody.
              <PressableScale style={s.cta} onPress={() => router.push('/(auth)/login')}>
                <Text style={s.ctaTxt}>Sign in to get Pro</Text>
              </PressableScale>
            )}

            <Text style={s.legalNote}>
              Prices are shown in your local currency. Payment is charged to your {STORE_NAME} account at confirmation
              of purchase. Subscriptions auto-renew unless cancelled at least 24 hours before the
              end of the current period. Manage or cancel anytime in your account settings.
            </Text>

            {/* Legal links — required by App Store Review Guideline 3.1.2 */}
            <View style={s.legalLinks}>
              <TouchableOpacity onPress={() => Linking.openURL(TERMS_URL)} activeOpacity={0.7}>
                <Text style={s.legalLink}>Terms of Use</Text>
              </TouchableOpacity>
              <Text style={s.legalDot}>·</Text>
              <TouchableOpacity onPress={() => Linking.openURL(PRIVACY_URL)} activeOpacity={0.7}>
                <Text style={s.legalLink}>Privacy Policy</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {session && (
          <TouchableOpacity onPress={handleRestore} disabled={restoring} activeOpacity={0.7} accessibilityRole="button">
            {restoring
              ? <ActivityIndicator color={TEXT_TERTIARY} />
              : <Text style={s.restoreTxt}>Restore purchases</Text>}
          </TouchableOpacity>
        )}

      </ScrollView>
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const useS = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },
  // Tight enough that Get Pro is in sight without scrolling on an ordinary phone.
  scroll: { paddingHorizontal: 24, paddingBottom: 40, alignItems: 'center' },

  closeBtn: {
    // Its own row above the list, so prices never scroll underneath it.
    alignSelf: 'flex-end', marginTop: 12, marginRight: 20, marginBottom: 4,
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center',
  },

  gem: { marginBottom: 8 },
  heroTitle: { color: '#e2e8f0', fontSize: 26, fontWeight: '800', marginBottom: 8 },
  heroSub: { color: TEXT_SECONDARY, fontSize: 15, lineHeight: 22, marginBottom: 16, textAlign: 'center' },

  perksCard: {
    width: '100%',
    backgroundColor: '#111827',
    borderRadius: 16, borderWidth: 1, borderColor: '#1f2937',
    paddingVertical: 6, paddingHorizontal: 18, marginBottom: 12,
  },
  perkRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 6 },
  perkLabel: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  perkDetail: { color: TEXT_SECONDARY, fontSize: 13, marginTop: 1 },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 14, height: 14, borderRadius: 7 },
  freeNote: { color: TEXT_TERTIARY, fontSize: 13, lineHeight: 18, textAlign: 'center', marginBottom: 18 },

  unavailable: { alignItems: 'center', gap: 6, marginBottom: 24, paddingHorizontal: 8 },
  unavailableTitle: { color: '#e2e8f0', fontSize: 15, fontWeight: '700' },
  unavailableTxt: { color: TEXT_SECONDARY, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  retry: {
    marginTop: 10, paddingHorizontal: 22, paddingVertical: 11,
    borderRadius: 14, borderWidth: 1, borderColor: accent,
  },
  retryTxt: { color: accent, fontSize: 15, fontWeight: '700' },

  plans: { width: '100%', gap: 10, marginBottom: 16 },
  planCard: {
    width: '100%', flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#111827', borderRadius: 14,
    borderWidth: 1.5, borderColor: '#1f2937',
    paddingHorizontal: 18, paddingVertical: 12,
  },
  planCardActive: { borderColor: accent, backgroundColor: accent + '08' },
  badge: {
    position: 'absolute', top: -10, right: 16,
    backgroundColor: accent, borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 3,
  },
  badgeTxt: { color: '#0d1117', fontSize: 11, fontWeight: '800' },
  planLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  radio: {
    width: 20, height: 20, borderRadius: 10,
    borderWidth: 2, borderColor: '#374151',
    alignItems: 'center', justifyContent: 'center',
  },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: accent },
  planTitle: { color: '#94a3b8', fontSize: 17, fontWeight: '600' },
  planTitleActive: { color: '#e2e8f0' },
  planRight: { alignItems: 'flex-end' },
  planPrice: { color: '#94a3b8', fontSize: 17, fontWeight: '700' },
  planPeriod: { color: TEXT_TERTIARY, fontSize: 11, fontVariant: ['tabular-nums'] },

  cta: {
    width: '100%', backgroundColor: accent,
    borderRadius: 16, paddingVertical: 17,
    alignItems: 'center', marginBottom: 14,
  },
  ctaTxt: { color: '#0d1117', fontSize: 17, fontWeight: '800' },

  legalNote: {
    color: TEXT_TERTIARY, fontSize: 11, textAlign: 'center',
    lineHeight: 16, marginBottom: 12, paddingHorizontal: 8,
  },
  legalLinks: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, marginBottom: 16,
  },
  legalLink: { color: accent, fontSize: 13, fontWeight: '600' },
  legalDot: { color: TEXT_TERTIARY, fontSize: 13 },
  restoreTxt: { color: TEXT_TERTIARY, fontSize: 15, fontWeight: '500', paddingVertical: 8 },
}));
