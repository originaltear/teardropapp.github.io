import { computeWrapped } from '../lib/wrapped';
import { tearTypeFor, timeTitleFor } from '../lib/tear-types';
import { EMOTIONS, QUICK_EMOTION } from '../lib/emotions';
import type { Cry } from '../lib/storage';
import { cryAt } from './helpers';

const typeOf = (cries: Cry[]) => tearTypeFor(computeWrapped(cries, 2026), cries)?.id ?? null;
const titleOf = (cries: Cry[]) => timeTitleFor(computeWrapped(cries, 2026));
const three = (emotion: string) => [1, 2, 3].map(d => cryAt(2026, 5, d, 10, 0, { emotion }));

test('one or two cries get no type', () => {
  expect(typeOf([])).toBeNull();
  expect(typeOf(three('joy').slice(0, 2))).toBeNull();
});

test('every feeling has a type of its own', () => {
  const ids = EMOTIONS.map(e => typeOf(three(e.id)));
  expect(ids).not.toContain(null);
  expect(new Set(ids).size).toBe(EMOTIONS.length);
});

test('only quick logs: no type', () => {
  expect(typeOf(three(QUICK_EMOTION))).toBeNull();
});

test('six feelings make the full spectrum, and onions do not count towards it', () => {
  const pick = (ids: string[]) => ids.map((emotion, i) => cryAt(2026, 5, i + 1, 10, 0, { emotion }));
  const five = ['joy', 'rage', 'anxiety', 'relief', 'pain'];
  expect(typeOf(pick([...five, 'mixed']))).toBe('spectrum');
  expect(typeOf(pick([...five, 'cutting_onions']))).toBe('onion');
});

test('time titles follow the part of the day', () => {
  const at = (h: number) => [1, 2, 3].map(d => cryAt(2026, 5, d, h));
  expect(titleOf(at(0))).toBe('Moonlit Tears');
  expect(titleOf(at(5))).toBe('Moonlit Tears');
  expect(titleOf(at(6))).toBe('Morning Dew');
  expect(titleOf(at(12))).toBe('Afternoon Rain');
  expect(titleOf(at(23))).toBe('Evening Tide');
});

test('no time title for two cries or a tie', () => {
  expect(titleOf([cryAt(2026, 5, 1, 8), cryAt(2026, 5, 2, 8)])).toBeNull();
  expect(titleOf([8, 8, 20, 20].map((h, i) => cryAt(2026, 5, i + 1, h)))).toBeNull();
});
