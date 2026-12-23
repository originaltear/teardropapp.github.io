/**
 * Onboarding — shown once on first launch (guest or new user).
 * Persisted via AsyncStorage key 'onboarding_complete'.
 * Route: /onboarding
 */

import { useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity,
  FlatList, useWindowDimensions, NativeScrollEvent, NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { UiIcon } from '../components/UiIcon';
import { Tear } from '../components/EmotionIcon';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { themedStyles, useTheme } from '../lib/themes';

export const ONBOARDING_KEY = 'onboarding_complete';

interface Slide {
  icon: string;
  title: string;
  body: string;
}

const SLIDES: Slide[] = [
  {
    icon: 'tear',
    title: 'Map Your Tears',
    body: 'Every cry has a place. Drop a pin wherever life gets to you, and watch your emotional map grow.',
  },
  {
    icon: 'globe',
    title: 'Every Cry Tells a Story',
    body: 'Add what you felt, how intense it was, a note, a photo, or a voice recording. Your story, your way.',
  },
  {
    icon: 'users',
    title: "You're Not Alone",
    body: "Follow friends, see where they've cried, and show up for each other without saying a word.",
  },
  {
    icon: 'lock',
    title: 'Your Privacy, Your Rules',
    body: 'Share with everyone, just your friends, your close circle, or keep it entirely to yourself.',
  },
];

export default function OnboardingScreen() {
  const s = useS();
  const { theme: { accent } } = useTheme();
  // Read at render, not at import. Dimensions.get('window') at module scope is
  // measured once when the bundle loads and never again, so a rotation, a
  // split screen or a foldable being opened left the pages the wrong width and
  // the paging maths reading the wrong slide.
  const { width: W } = useWindowDimensions();
  const router = useRouter();
  const listRef = useRef<FlatList>(null);
  const [index, setIndex] = useState(0);

  function onScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const newIndex = Math.round(e.nativeEvent.contentOffset.x / W);
    setIndex(newIndex);
  }

  function goNext() {
    if (index < SLIDES.length - 1) {
      listRef.current?.scrollToIndex({ index: index + 1, animated: true });
    }
  }

  async function finish() {
    await AsyncStorage.setItem(ONBOARDING_KEY, 'true');
    router.replace('/(auth)/login');
  }

  async function skip() {
    await AsyncStorage.setItem(ONBOARDING_KEY, 'true');
    router.replace('/(auth)/login');
  }

  const isLast = index === SLIDES.length - 1;

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>

      {/* Skip button */}
      <View style={s.topBar}>
        {!isLast ? (
          <TouchableOpacity onPress={skip} activeOpacity={0.7} style={s.skipBtn}>
            <Text style={s.skipTxt}>Skip</Text>
          </TouchableOpacity>
        ) : <View style={s.skipBtn} />}
      </View>

      {/* Slides */}
      <FlatList
        ref={listRef}
        data={SLIDES}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyExtractor={(_, i) => String(i)}
        renderItem={({ item }) => (
          <View style={[s.slide, { width: W }]}>
            <View style={s.iconCircle}>
              {item.icon === 'tear'
                ? <Tear size={56} filled={false} color={accent} />
                : <UiIcon name={item.icon} size={52} color={accent} strokeWidth={1.5} />}
            </View>
            <Text style={s.title}>{item.title}</Text>
            <Text style={s.body}>{item.body}</Text>
          </View>
        )}
      />

      {/* Dots */}
      <View style={s.dots}>
        {SLIDES.map((_, i) => (
          <View key={i} style={[s.dot, i === index && s.dotActive]} />
        ))}
      </View>

      {/* CTA */}
      <View style={s.footer}>
        {isLast ? (
          <TouchableOpacity style={s.getStartedBtn} onPress={finish} activeOpacity={0.85}>
            <Text style={s.getStartedTxt}>Get Started</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={s.nextBtn} onPress={goNext} activeOpacity={0.75}>
            <Text style={s.nextTxt}>Next  →</Text>
          </TouchableOpacity>
        )}
      </View>

    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const useS = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },

  topBar: {
    alignItems: 'flex-end',
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 4,
  },
  skipBtn: { paddingVertical: 6, paddingHorizontal: 4, minWidth: 50, alignItems: 'flex-end' },
  skipTxt: { color: TEXT_TERTIARY, fontSize: 15, fontWeight: '500' },

  slide: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 40,
    gap: 20,
  },

  iconCircle: {
    width: 120, height: 120, borderRadius: 60,
    backgroundColor: '#111827',
    borderWidth: 1, borderColor: '#1f2937',
    alignItems: 'center', justifyContent: 'center',
    marginBottom: 8,
    shadowColor: accent, shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.25, shadowRadius: 24, elevation: 10,
  },

  title: {
    color: '#e2e8f0',
    fontSize: 28,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: 36,
  },
  body: {
    color: TEXT_SECONDARY,
    fontSize: 17,
    textAlign: 'center',
    lineHeight: 26,
  },

  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginVertical: 20,
  },
  dot: {
    width: 6, height: 6, borderRadius: 3,
    backgroundColor: '#1f2937',
  },
  dotActive: {
    width: 20, backgroundColor: accent,
  },

  footer: { paddingHorizontal: 32, paddingBottom: 12 },

  getStartedBtn: {
    backgroundColor: accent,
    borderRadius: 16,
    paddingVertical: 18,
    alignItems: 'center',
  },
  getStartedTxt: { color: '#0d1117', fontSize: 17, fontWeight: '800' },

  nextBtn: {
    borderWidth: 1, borderColor: '#1f2937',
    borderRadius: 16,
    paddingVertical: 18,
    alignItems: 'center',
    backgroundColor: '#111827',
  },
  nextTxt: { color: accent, fontSize: 17, fontWeight: '600' },
}));
