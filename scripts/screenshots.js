// Renders every state of the toolbar panel and the setup page with headless
// Chrome, in light and dark mode, into dist/screenshots/: pnpm screenshots
// Uses Chrome at its usual macOS path, or the path in the CHROME variable.

import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PANEL_STATES, SETUP_STATES } from '../dev/states.js';
import { serve } from './serve.js';

const run = promisify(execFile);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PAGES = [
  { page: 'panel', states: Object.keys(PANEL_STATES), size: '340,620' },
  { page: 'setup', states: Object.keys(SETUP_STATES), size: '760,980' },
];
// Blink's preferredColorScheme setting: 0 is dark, 1 is light.
const SCHEMES = { light: 1, dark: 0 };
// Long enough for the page's modules, its fake status and the first render.
const RENDER_BUDGET_MS = 3000;

const outDir = fileURLToPath(new URL('../dist/screenshots/', import.meta.url));
mkdirSync(outDir, { recursive: true });

const { server, url } = await serve(0);
try {
  for (const { page, states, size } of PAGES) {
    for (const state of states) {
      for (const [scheme, value] of Object.entries(SCHEMES)) {
        // A fresh profile per shot, so no cached file from an earlier run is used.
        const profile = mkdtempSync(join(tmpdir(), 'lgfix-shot-'));
        const file = join(outDir, `${page}-${state}-${scheme}.png`);
        try {
          await run(CHROME, [
            '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
            `--user-data-dir=${profile}`,
            `--virtual-time-budget=${RENDER_BUDGET_MS}`,
            `--window-size=${size}`,
            `--blink-settings=preferredColorScheme=${value}`,
            `--screenshot=${file}`,
            `${url}/dev/preview.html?page=${page}&state=${state}`,
          ], { timeout: 60000 });
        } finally {
          rmSync(profile, { recursive: true, force: true });
        }
        console.log(`dist/screenshots/${page}-${state}-${scheme}.png`);
      }
    }
  }
} finally {
  server.close();
}
