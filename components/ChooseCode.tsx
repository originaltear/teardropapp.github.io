/** Choosing a code: how long, the code, and the code once more. */
import { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { setCode } from '../lib/lock';
import { themedStyles } from '../lib/themes';
import { type } from '../lib/type';
import { CodePad } from './CodePad';

export function ChooseCode({ quick, onDone }: {
  /** Whether Face ID or a fingerprint goes on working with the new code. */
  quick: boolean;
  onDone: () => void;
}) {
  const s = useS();
  const [digits, setDigits] = useState<4 | 6>(4);
  const [first, setFirst] = useState<string | null>(null);
  const [wrong, setWrong] = useState(0);
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function take(code: string) {
    if (first === null) { setProblem(undefined); setFirst(code); return; }
    if (code !== first) {
      setFirst(null);
      setProblem("The two codes weren't the same. Choose one again.");
      setWrong(w => w + 1);
      return;
    }
    setBusy(true);
    const kept = await setCode(code, quick);
    setBusy(false);
    if (kept) { onDone(); return; }
    setFirst(null);
    setProblem("Your phone couldn't keep the code. Try again.");
    setWrong(w => w + 1);
  }

  const other = digits === 4 ? 6 : 4;
  return (
    <View>
      <CodePad
        digits={digits}
        title={first === null ? 'Choose a code' : 'Type it once more'}
        message={problem ?? (first === null ? "One you don't use anywhere else is best." : undefined)}
        wrong={wrong} disabled={busy} onCode={take}
      />
      <TouchableOpacity
        style={s.length} activeOpacity={0.7} accessibilityRole="button"
        onPress={() => { setFirst(null); setProblem(undefined); setDigits(other); }}
      >
        <Text style={s.lengthTxt}>Use {other} digits instead</Text>
      </TouchableOpacity>
    </View>
  );
}

const useS = themedStyles(accent => ({
  length: { alignSelf: 'center', minHeight: 48, justifyContent: 'center', paddingHorizontal: 20, marginTop: 14 },
  lengthTxt: { color: accent, fontSize: type.body, fontWeight: '600' },
}));
