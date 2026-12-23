/**
 * The panel every menu and question slides up in.
 *
 * It can always be left: a tap outside, a swipe down, or the back button.
 *
 * On iOS it is drawn in a window overlay instead of a Modal. A Modal cannot
 * open from the root of the app while a screen like Log a cry is up, and
 * nothing else can open until it has finished closing.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Modal, Animated, Easing, Keyboard, PanResponder, Platform,
  StyleSheet, TouchableOpacity, useWindowDimensions,
} from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReduceMotion } from '../lib/reduce-motion';

export function Sheet({ visible, onClose, onClosed, children }: {
  visible: boolean;
  onClose: () => void;
  /** After it has left the screen: the moment to open something else. */
  onClosed?: () => void;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const [mounted, setMounted] = useState(false);
  const [sheetHeight, setSheetHeight] = useState(height);
  const progress = useRef(new Animated.Value(0)).current;
  const drag = useRef(new Animated.Value(0)).current;
  const wasMounted = useRef(false);
  const latest = useRef({ onClose, onClosed });
  latest.current = { onClose, onClosed };

  function slide(open: boolean, then?: () => void) {
    Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: reduceMotion ? 0 : open ? 240 : 170,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
      useNativeDriver: true,
    }).start(({ finished }) => { if (finished) then?.(); });
  }

  useEffect(() => {
    if (visible) {
      Keyboard.dismiss();
      drag.setValue(0);
      if (mounted) slide(true); else setMounted(true);   // otherwise onLayout starts it
    } else if (mounted) {
      slide(false, () => setMounted(false));
    }
  }, [visible]);

  useEffect(() => {
    if (wasMounted.current && !mounted) latest.current.onClosed?.();
    wasMounted.current = mounted;
  }, [mounted]);

  const pan = useMemo(() => PanResponder.create({
    // Buttons still get the touch first. Without this, a swipe that starts on the
    // handle or the title is never picked up.
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, g) => g.dy > 8 && g.dy > Math.abs(g.dx),
    onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
    onPanResponderRelease: (_, g) => {
      if (g.dy > 70 || g.vy > 0.8) latest.current.onClose();
      else Animated.timing(drag, { toValue: 0, duration: 150, useNativeDriver: true }).start();
    },
    onPanResponderTerminate: () => {
      Animated.timing(drag, { toValue: 0, duration: 150, useNativeDriver: true }).start();
    },
  }), []);

  if (!mounted) return null;

  const translateY = Animated.add(
    progress.interpolate({ inputRange: [0, 1], outputRange: [sheetHeight, 0] }), drag,
  );
  const content = (
    <View style={s.fill}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress }]}>
        <TouchableOpacity
          style={s.outside} activeOpacity={1} onPress={onClose}
          accessibilityRole="button" accessibilityLabel="Close"
        />
      </Animated.View>
      <Animated.View
        style={[
          s.sheet,
          { maxHeight: height - insets.top - 24, paddingBottom: insets.bottom + 12, transform: [{ translateY }] },
        ]}
        onLayout={e => {
          setSheetHeight(e.nativeEvent.layout.height);
          if (visible) slide(true);
        }}
        {...pan.panHandlers}
      >
        <View style={s.handle} />
        {children}
      </Animated.View>
    </View>
  );

  if (Platform.OS === 'ios') return <FullWindowOverlay>{content}</FullWindowOverlay>;
  return (
    <Modal
      visible transparent animationType="none"
      statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}
    >
      {content}
    </Modal>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  outside: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: {
    width: '100%', maxWidth: 560, alignSelf: 'center',
    backgroundColor: '#111827',
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    borderTopWidth: 1, borderColor: '#1f2937',
    paddingHorizontal: 18, paddingTop: 10,
  },
  handle: {
    width: 36, height: 4, borderRadius: 2, backgroundColor: '#374151',
    alignSelf: 'center', marginBottom: 14,
  },
});
