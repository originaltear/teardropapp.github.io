/**
 * Paywall screen — /paywall
 * Opens as a modal from Settings or when a premium feature is tapped.
 *
 * Platform-specific: iOS + Android — billing copy and store wording adapt to
 * the active platform (App Store on iOS, Google Play on Android).
 */

import { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  ActivityIndicator, Platform, Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  getPlans, purchasePlan, restorePurchases,
  PRODUCT_IDS, type PlanOption,
} from '../lib/purchases';
import { useTheme } from '../lib/themes';
import { PressableScale } from '../components/PressableScale';
import { UiIcon } from '../components/UiIcon';
import { TEXT_TERTIARY } from '../lib/colors';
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
  { icon: 'ban', label: 'Ad-free experience' },
  { icon: 'gem', label: 'Crystal Tear emblem' },
  { icon: 'chartColumn', label: 'Pro Analytics' },
  { icon: 'palette', label: 'Themes: Crimson, Forest, Dusk' },
  { icon: 'mic', label: 'Voice notes up to 5 minutes' },
];

export default function PaywallScreen() {
  const router = useRouter();
  const { theme: { accent } } = useTheme();
  const [plans, setPlans]         = useState<PlanOption[]>([]);
  const [selected, setSelected]   = useState<string>(PRODUCT_IDS.yearly);
  const [loading, setLoading]     = useState(true);
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    getPlans()
      .then(p => { setPlans(p); })
      .catch(() => { setPlans([]); })
      .finally(() => { setLoading(false); });
  }, []);

  async function handlePurchase() {
    const plan = plans.find(p => p.identifier === selected);
    if (!plan) return;
    setPurchasing(true);
    const result = await purchasePlan(plan);
    setPurchasing(false);
    if (result === 'success') {
      await notice('Welcome to Teardrop Pro!', 'Your Crystal Tear has been unlocked.', { icon: 'gem', button: 'Nice!' });
      router.back();
    } else if (result === 'error') {
      notice('Purchase failed', 'Something went wrong. Please try again.');
    }
    // 'cancelled' — do nothing
  }

  async function handleRestore() {
    setRestoring(true);
    const hasPro = await restorePurchases();
    setRestoring(false);
    if (hasPro) {
      router.back();
      done('Your Pro subscription is restored');
    } else {
      notice('Nothing to restore', 'No active purchases found for this account.');
    }
  }

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>

      {/* Close */}
      <TouchableOpacity style={s.closeBtn} onPress={() => router.back()} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="Close">
        <UiIcon name="x" size={18} color="#94a3b8" />
      </TouchableOpacity>

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>

        {/* Hero */}
        <View style={s.crown}><UiIcon name="gem" size={64} color="#6fe0e6" strokeWidth={1.5} /></View>
        <Text style={s.heroTitle}>Teardrop Pro</Text>
        <Text style={s.heroSub}>Everything you need to go deeper.</Text>

        {/* Perks */}
        <View style={s.perksCard}>
          {PERKS.map(p => (
            <View key={p.label} style={s.perkRow}>
              <UiIcon name={p.icon} size={19} color="#6fe0e6" />
              <Text style={s.perkLabel}>{p.label}</Text>
            </View>
          ))}
        </View>

        {/* Plans */}
        {loading ? (
          <ActivityIndicator color={accent} style={{ marginVertical: 32 }} />
        ) : (
          <View style={s.plans}>
            {plans.map(plan => {
              const sel = selected === plan.identifier;
              return (
                <TouchableOpacity
                  key={plan.identifier}
                  style={[s.planCard, sel && { borderColor: accent, backgroundColor: accent + '08' }]}
                  onPress={() => setSelected(plan.identifier)}
                  activeOpacity={0.8}
                >
                  {plan.badge && (
                    <View style={s.badge}>
                      <Text style={s.badgeTxt}>{plan.badge}</Text>
                    </View>
                  )}
                  <View style={s.planLeft}>
                    <View style={[s.radio, sel && { borderColor: accent }]}>
                      {sel && <View style={[s.radioDot, { backgroundColor: accent }]} />}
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
        )}

        {/* CTA */}
        <PressableScale
          style={[s.cta, { backgroundColor: accent }, purchasing && { opacity: 0.6 }]}
          onPress={handlePurchase}
          disabled={purchasing || loading}
        >
          {purchasing
            ? <ActivityIndicator color="#0d1117" />
            : <Text style={s.ctaTxt}>Get Pro</Text>}
        </PressableScale>

        {/* Platform-specific store line */}
        <Text style={s.storeLine}>
          {Platform.OS === 'ios'
            ? 'Billed securely through the App Store'
            : 'Billed securely through Google Play'}
        </Text>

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

        {/* Restore */}
        <TouchableOpacity onPress={handleRestore} disabled={restoring} activeOpacity={0.7}>
          {restoring
            ? <ActivityIndicator color="#4a5568" />
            : <Text style={s.restoreTxt}>Restore purchases</Text>}
        </TouchableOpacity>

      </ScrollView>
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0d1117' },
  scroll: { paddingHorizontal: 24, paddingBottom: 40, alignItems: 'center' },

  closeBtn: {
    // Its own row above the list, so prices never scroll underneath it.
    alignSelf: 'flex-end', marginTop: 12, marginRight: 20, marginBottom: 4,
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center',
  },

  crown: { marginTop: 4, marginBottom: 12 },
  heroTitle: { color: '#e2e8f0', fontSize: 30, fontWeight: '800', marginBottom: 6 },
  heroSub: { color: TEXT_TERTIARY, fontSize: 15, marginBottom: 28, textAlign: 'center' },

  perksCard: {
    width: '100%',
    backgroundColor: '#111827',
    borderRadius: 16, borderWidth: 1, borderColor: '#1f2937',
    paddingVertical: 8, paddingHorizontal: 20, marginBottom: 24,
    gap: 4,
  },
  perkRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 },
  perkLabel: { flex: 1, color: '#94a3b8', fontSize: 15 },

  plans: { width: '100%', gap: 10, marginBottom: 24 },
  planCard: {
    width: '100%', flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#111827', borderRadius: 14,
    borderWidth: 1.5, borderColor: '#1f2937',
    paddingHorizontal: 18, paddingVertical: 16,
  },
  planCardActive: { borderColor: '#6fe0e6', backgroundColor: '#6fe0e608' },
  badge: {
    position: 'absolute', top: -10, right: 16,
    backgroundColor: '#6fe0e6', borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 3,
  },
  badgeTxt: { color: '#0d1117', fontSize: 11, fontWeight: '800' },
  planLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  radio: {
    width: 20, height: 20, borderRadius: 10,
    borderWidth: 2, borderColor: '#374151',
    alignItems: 'center', justifyContent: 'center',
  },
  radioActive: { borderColor: '#6fe0e6' },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#6fe0e6' },
  planTitle: { color: '#94a3b8', fontSize: 17, fontWeight: '600' },
  planTitleActive: { color: '#e2e8f0' },
  planRight: { alignItems: 'flex-end' },
  planPrice: { color: '#94a3b8', fontSize: 17, fontWeight: '700' },
  planPriceActive: { color: '#6fe0e6' },
  planPeriod: { color: TEXT_TERTIARY, fontSize: 11, fontVariant: ['tabular-nums'] },

  cta: {
    width: '100%', backgroundColor: '#6fe0e6',
    borderRadius: 16, paddingVertical: 18,
    alignItems: 'center', marginBottom: 16,
  },
  ctaTxt: { color: '#0d1117', fontSize: 17, fontWeight: '800' },

  storeLine: {
    color: TEXT_TERTIARY, fontSize: 13, textAlign: 'center',
    fontWeight: '500', marginBottom: 12,
  },
  legalNote: {
    color: TEXT_TERTIARY, fontSize: 11, textAlign: 'center',
    lineHeight: 16, marginBottom: 12, paddingHorizontal: 8,
  },
  legalLinks: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, marginBottom: 16,
  },
  legalLink: { color: '#6fe0e6', fontSize: 13, fontWeight: '600' },
  legalDot: { color: TEXT_TERTIARY, fontSize: 13 },
  restoreTxt: { color: TEXT_TERTIARY, fontSize: 15, fontWeight: '500', paddingVertical: 8 },
});
