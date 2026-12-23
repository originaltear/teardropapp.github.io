// @ts-nocheck: reads the source files with Node, whose types the app does not install.
import fs from 'fs';
import path from 'path';
import { UI_ICONS } from '../lib/ui-icons';

const root = path.join(__dirname, '..');

function sources(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });
}
const files = ['app', 'components', 'lib'].flatMap(sources)
  .map(file => ({ file: file.replace(/\\/g, '/'), code: fs.readFileSync(path.join(root, file), 'utf8') }));

// The review question is left on its own until it is replaced by the store's.
test('the grey system alerts are not used: see lib/dialogs.ts', () => {
  const bad = files.filter(f => /Alert\.alert\(/.test(f.code) && f.file !== 'lib/review.ts').map(f => f.file);
  expect(bad).toEqual([]);
});

// An unknown name draws nothing, without a word. Onboarding has a 'tear' of its own.
test('every icon asked for by name exists', () => {
  const missing = files.filter(f => f.file !== 'app/onboarding.tsx').flatMap(f =>
    [...f.code.matchAll(/\bicon: '(\w+)'|openSettingsNotice\([^;]*'(\w+)'\);/g)]
      .map(m => m[1] ?? m[2]).filter(name => !UI_ICONS[name]).map(name => `${f.file}: ${name}`));
  expect(missing).toEqual([]);
});
