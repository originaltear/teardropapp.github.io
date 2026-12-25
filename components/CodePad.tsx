/**
 * Typing a code: the drops that fill up, and the number keys. Our own keys, so
 * the phone's keyboard has nothing to remember or suggest.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { TEXT_PRIMARY, TEXT_SECONDARY } from '../lib/colors';
import { selection, warning } from '../lib/haptics';
import { useReduceMotion } from '../lib/reduce-motion';
import { themedStyles, useTheme } from '../lib/themes';
import { type } from '../lib/type';
import { Tear } from './EmotionIcon';
import { UiIcon } from './UiIcon';

export function CodePad({ digits, title, message, wrong, disabled, onCode, quick }: {
  digits: 4 | 6;
  title: string;
  message?: string;
  /** Counts up for every wrong code: empties the drops and shakes them. */
  wrong: number;
  disabled?: boolean;
  onCode: (code: string) => void;
  /** Face ID or a fingerprint, in the empty corner. */
  quick?: { icon: string; label: string; onPress: () => void };
}) {
  const s = useS();
  const { theme: { accent } } = useTheme();
  const { width, height } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const [code, setCode] = useState('');
  const typed = useRef('');
  const shake = useRef(new Animated.Value(0)).current;
  // Three keys and their gaps across, four down, on the smallest phone too.
  const key = Math.min(76, Math.floor((Math.min(width, 420) - 2 * 32 - 2 * 24) / 3), Math.floor(height * 0.105));

  const put = (next: string) => { typed.current = next; setCode(next); };

  useEffect(() => { put(''); }, [digits, title]);
  useEffect(() => {
    if (!wrong) return;
    warning();
    put('');
    if (reduceMotion) return;
    Animated.sequence([10, -10, 7, -7, 0].map(toValue =>
      Animated.timing(shake, { toValue, duration: 55, useNativeDriver: true }))).start();
  }, [wrong]);

  function press(n: string) {
    if (disabled || typed.current.length >= digits) return;
    selection();
    const next = typed.current + n;
    put(next);
    // Lets the last drop be seen filled before anything happens.
    if (next.length === digits) setTimeout(() => onCode(next), 90);
  }

  const number = (n: string) => (
    <TouchableOpacity
      key={n} onPress={() => press(n)} disabled={disabled} activeOpacity={0.6}
      style={[s.key, { width: key, height: key, borderRadius: key / 2 }, disabled && s.off]}
      accessibilityRole="button" accessibilityLabel={n}
    >
      <Text style={s.number} maxFontSizeMultiplier={1.2}>{n}</Text>
    </TouchableOpacity>
  );
  const corner = (label: string, onPress: () => void, child: React.ReactNode, show = true) => (
    <TouchableOpacity
      style={[s.corner, { width: key, height: key }, !show && { opacity: 0 }]} disabled={!show}
      onPress={onPress} activeOpacity={0.6} accessibilityRole="button" accessibilityLabel={label}
      accessibilityElementsHidden={!show} importantForAccessibility={show ? 'yes' : 'no-hide-descendants'}
    >
      {child}
    </TouchableOpacity>
  );

  return (
    <View style={s.pad}>
      <Text style={s.title} accessibilityRole="header" maxFontSizeMultiplier={1.4}>{title}</Text>
      <Text style={s.message} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.4}>{message ?? ' '}</Text>
      <Animated.View
        style={[s.drops, { transform: [{ translateX: shake }] }]}
        accessible accessibilityLabel={`${code.length} of ${digits} digits entered`}
      >
        {Array.from({ length: digits }, (_, i) => (
          <Tear key={i} size={30} filled={i < code.length} color={accent} />
        ))}
      </Animated.View>
      <View style={s.keys}>
        {[['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']].map(row => (
          <View key={row[0]} style={s.row}>{row.map(number)}</View>
        ))}
        <View style={s.row}>
          {corner(quick?.label ?? '', () => quick?.onPress(), <UiIcon name={quick?.icon ?? 'scanFace'} size={30} color={accent} />, !!quick)}
          {number('0')}
          {corner('Delete', () => { selection(); put(typed.current.slice(0, -1)); },
            <UiIcon name="delete" size={28} color={TEXT_SECONDARY} />, code.length > 0)}
        </View>
      </View>
    </View>
  );
}

const useS = themedStyles(() => ({
  pad: { alignItems: 'center', width: '100%' },
  title: { color: TEXT_PRIMARY, fontSize: type.title, fontWeight: '700', textAlign: 'center' },
  message: {
    color: TEXT_SECONDARY, fontSize: type.body, lineHeight: 21, textAlign: 'center',
    marginTop: 6, minHeight: 42, paddingHorizontal: 24,
  },
  drops: { flexDirection: 'row', gap: 12, marginTop: 10, marginBottom: 26 },
  keys: { gap: 14 },
  row: { flexDirection: 'row', gap: 24, justifyContent: 'center' },
  key: {
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#111827', borderWidth: 1, borderColor: '#1f2937',
  },
  off: { opacity: 0.35 },
  corner: { alignItems: 'center', justifyContent: 'center' },
  number: { color: TEXT_PRIMARY, fontSize: 28, fontWeight: '500' },
}));
