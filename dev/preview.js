// Renders the toolbar panel or the setup page outside the extension, with
// fake data, so each state can be checked and screenshotted without a
// controller. Run pnpm preview and open the printed URL. The states are in
// dev/states.js. Not part of the packaged extension.

import { startPanel } from '../src/panel/panel.js';
import { startSetup } from '../src/setup/setup.js';
import { PANEL_STATES, SETUP_STATES, LOG } from './states.js';

const params = new URLSearchParams(location.search);
const page = params.get('page') || 'panel';
const state = params.get('state') || (page === 'setup' ? 'new' : 'connected');

async function mount(htmlPath, cssPath) {
  const html = await (await fetch(htmlPath)).text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const s of doc.querySelectorAll('script')) s.remove();
  document.body.className = doc.body.className;
  document.body.replaceChildren(...doc.body.childNodes);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = cssPath;
  document.head.append(link);
  await new Promise((resolve) => { link.onload = resolve; });
}

async function previewPanel() {
  const s = PANEL_STATES[state];
  await mount('../src/panel/panel.html', '../src/panel/panel.css');
  const settings = { paused: !!s.paused, disabledSites: s.disabledSites || [] };
  startPanel({
    connect(onMessage) {
      queueMicrotask(() => onMessage({ t: 'status', pads: s.pads, paused: settings.paused, tabs: s.tabs || [] }));
      return {
        post(m) {
          if (m.t === 'diagnostics') queueMicrotask(() => onMessage({ t: 'diagnostics', text: LOG }));
        },
      };
    },
    getSettings: async () => settings,
    setSettings: async () => {},
    onSettingsChanged() {},
    activeTab: async () => ({ id: 1, url: s.url || 'https://luna.amazon.pl/games' }),
    openSetup: async () => {},
    copy: async () => {},
    platform: () => s.platform || 'macOS',
    close() {},
  });
  if (s.openHelp) document.getElementById('help').open = true;
}

async function previewSetup() {
  const s = SETUP_STATES[state];
  await mount('../src/setup/setup.html', '../src/setup/setup.css');
  let sendStatus = () => {};
  startSetup({
    requestDevice: async () => {
      if (!s.paired) throw new DOMException('No device selected.', 'NotFoundError');
      return { vendorId: 0x046d, productId: 0xc21f, serialNumber: '00000001' };
    },
    paired: async () => ({ pads: s.paired, paused: false, tabs: [] }),
    turnOn: () => sendStatus(false),
    connect(onMessage) {
      sendStatus = (paused, pads = s.pads) => onMessage({ t: 'status', pads, paused, tabs: [] });
      queueMicrotask(() => sendStatus(!!s.paused));
      return { post() {} };
    },
    finish() {},
  });
  if (s.choose) {
    // Let the first status arrive before the click, as it would for a user.
    setTimeout(() => document.getElementById('choose').click(), 0);
  }
  if (s.later) setTimeout(() => sendStatus(false, s.later), 500);
}

if (page === 'setup') previewSetup(); else previewPanel();
