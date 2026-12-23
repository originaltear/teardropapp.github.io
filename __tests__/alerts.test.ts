// @ts-nocheck: reads the source files with Node, whose types the app does not install.
import fs from 'fs';
import path from 'path';

const root = path.join(__dirname, '..');

function sources(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** The button list of each Alert.alert call: its third argument. */
function buttonLists(code: string): string[] {
  return [...code.matchAll(/Alert\.alert\(/g)].map(m => {
    let depth = 1, commas = 0, start = -1, quote = '';
    for (let i = m.index! + m[0].length; i < code.length; i++) {
      const c = code[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
      if (`'"\``.includes(c)) { quote = c; continue; }
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) depth--;
      if (depth === 0) return start < 0 ? '' : code.slice(start, i).trim().replace(/,$/, '');
      if (c === ',' && depth === 1 && ++commas === 2) start = i + 1;
    }
    return '';
  });
}

/** How many buttons are in a list written out as [ {...}, {...} ]. */
function countButtons(list: string): number {
  let depth = 0, n = 0;
  for (const c of list) {
    if ('([{'.includes(c)) { depth++; if (c === '{' && depth === 2) n++; }
    if (')]}'.includes(c)) depth--;
  }
  return n;
}

// Android shows three buttons and silently drops the rest. A list built from
// data or a variable can grow past that without anyone noticing.
test('no alert has more buttons than Android can show', () => {
  const bad = ['app', 'components', 'lib'].flatMap(sources).flatMap(file =>
    buttonLists(fs.readFileSync(path.join(root, file), 'utf8'))
      .filter(b => b && (!b.startsWith('[') || /^\[\s*\.\.\./.test(b) || countButtons(b) > 3))
      .map(b => `${file}: ${b.slice(0, 80)}`));
  expect(bad).toEqual([]);
});

test('the check itself notices the old visibility menu', () => {
  const [list] = buttonLists("Alert.alert('Who?', `${n} (x)`, [...OPTIONS.map(o => ({ text: o })), { text: 'Cancel' }])");
  expect(list.startsWith('[...')).toBe(true);
  expect(countButtons("[{ text: 'a' }, { text: 'b' }, { text: 'c' }, { text: 'd' }]")).toBe(4);
});
