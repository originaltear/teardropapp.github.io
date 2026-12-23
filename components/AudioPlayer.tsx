/**
 * A voice note: play and pause, how far in it is, and a line to jump along.
 * Shared by every place a cry is opened and by the screen it is recorded on.
 */
import { useEffect, useRef, useState } from 'react';
import { TouchableOpacity, Text, View, Pressable, StyleSheet } from 'react-native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useTheme } from '../lib/themes';
import { notice } from '../lib/dialogs';
import { minutes } from '../lib/format';
import { TEXT_SECONDARY } from '../lib/colors';
import { UiIcon } from './UiIcon';

export function AudioPlayer({ uri, seconds = 0 }: {
  uri: string;
  /** How long it is, when that is known before the file has been opened. */
  seconds?: number;
}) {
  const { theme: { accent } } = useTheme();
  // useAudioPlayer manages the native player's lifecycle — it is released
  // automatically when this component unmounts (sheet closed mid-listen).
  const player = useAudioPlayer({ uri }, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const width = useRef(1);

  // Where it was just told to go, until it reports being there.
  const [target, setTarget] = useState<number | null>(null);
  useEffect(() => setTarget(null), [status.currentTime]);

  const length = status.duration > 0 ? status.duration : seconds;
  const ended = length > 0 && !status.playing && status.currentTime >= length - 0.05;
  const at = ended ? 0 : Math.min(target ?? status.currentTime, length || Infinity);

  async function toggle() {
    try {
      if (status.playing) { player.pause(); return; }
      if (ended) await player.seekTo(0);
      player.play();
    } catch {
      notice('Could not play the voice note', 'Check your connection and try again.');
    }
  }

  function jump(to: number) {
    if (!length) return;
    const t = Math.min(Math.max(to, 0), length - 0.1);
    setTarget(t);
    player.seekTo(t).catch(() => setTarget(null));
  }

  return (
    <View style={s.player}>
      <TouchableOpacity
        style={[s.button, { backgroundColor: accent }]} onPress={toggle} activeOpacity={0.8} hitSlop={6}
        accessibilityRole="button" accessibilityLabel={status.playing ? 'Pause voice note' : 'Play voice note'}
      >
        <UiIcon name={status.playing ? 'pause' : 'play'} size={17} color="#0d1117" filled />
      </TouchableOpacity>
      <Pressable
        style={s.track}
        onLayout={e => { width.current = e.nativeEvent.layout.width; }}
        onPress={e => jump((e.nativeEvent.locationX / width.current) * length)}
        accessible accessibilityRole="adjustable" accessibilityLabel="Position in the voice note"
        accessibilityValue={{ text: `${minutes(at)} of ${minutes(length)}` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={e => jump(at + (e.nativeEvent.actionName === 'increment' ? 10 : -10))}
      >
        <View style={s.line} pointerEvents="none">
          <View style={[s.done, { backgroundColor: accent, width: `${length ? (at / length) * 100 : 0}%` }]} />
        </View>
      </Pressable>
      <Text style={s.time}>{length ? `${minutes(at)} / ${minutes(length)}` : minutes(at)}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  player: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#0d1117', borderRadius: 14, borderWidth: 1, borderColor: '#1f2937',
    paddingHorizontal: 12, paddingVertical: 9,
  },
  button: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  track: { flex: 1, height: 36, justifyContent: 'center' },
  line: { height: 5, borderRadius: 3, backgroundColor: '#374151', overflow: 'hidden' },
  done: { height: 5, borderRadius: 3 },
  time: { color: TEXT_SECONDARY, fontSize: 13, fontVariant: ['tabular-nums'] },
});
