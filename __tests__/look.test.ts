// @ts-nocheck: reads the source files with Node, whose types the app does not install.
import fs from 'fs';
import path from 'path';
import { TEXT_PRIMARY, TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';

const root = path.join(__dirname, '..');
const files = (dir: string): string[] => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const lines = ['app', 'components', 'lib'].flatMap(files).flatMap(file =>
  fs.readFileSync(path.join(root, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, ''))   // comments, keeping line numbers
    .split('\n').map((text, i) => ({ at: `${file}:${i + 1}`, text: text.replace(/\r$/, '').replace(/(^|\s)\/\/.*$/, '') })));
const found = (re: RegExp) => lines.filter(l => re.test(l.text)).map(l => `${l.at} ${l.text.trim()}`);

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

test('every text colour can be read on a page and on a card', () => {
  for (const text of [TEXT_PRIMARY, TEXT_SECONDARY, TEXT_TERTIARY]) {
    for (const behind of ['#0d1117', '#111827']) expect(contrast(text, behind)).toBeGreaterThanOrEqual(4.5);
  }
});

test('the old greys are never used for text', () => {
  expect(found(/(?<![A-Za-z])color: '#(4a5568|374151|64748b)'|placeholderTextColor="#(4a5568|374151)"/i)).toEqual([]);
});

test('all text is set in the phone\'s own font', () => {
  expect(found(/fontFamily/).filter(l => !/fontFamily: undefined/.test(l))).toEqual([]);
});

test('no dashes in what people read', () => {
  expect(found(/[—–]/).filter(l => !/console\.(log|warn|error)|EXPO_PUBLIC/.test(l))).toEqual([]);
});
