// Builds the zip to upload to the Chrome Web Store or attach to a release:
// pnpm package. The zip contains only the files the extension needs, with no
// tests, dev tools or docs. Node has no zip writer, so this script uses the zip
// command that macOS and Linux include.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const out = `dist/logitech-gamepad-fix-${version}.zip`;
const icons = readdirSync(new URL('../icons/', import.meta.url))
  .filter((name) => name.endsWith('.png'))
  .map((name) => `icons/${name}`);

mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
rmSync(new URL(`../${out}`, import.meta.url), { force: true });
execFileSync('zip', ['-qr', out, 'manifest.json', 'src', ...icons, '-x', '*.DS_Store'], { cwd: root, stdio: 'inherit' });
console.log(out);
