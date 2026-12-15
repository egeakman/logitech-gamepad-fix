// The toolbar panel. startPanel() takes an api object, so that dev/preview.html
// can render every state with fake data. In the extension it gets chromeApi().
// To add a controller, the panel opens the setup tab. ui/setup-tab.js explains
// why Chrome's device list can't open in this panel.

import { h } from '../ui/dom.js';
import { connectToWorker } from '../ui/worker-port.js';
import { openSetupTab } from '../ui/setup-tab.js';
import { controllerCard, emptyState } from './cards.js';

const STATUS_WAIT_MS = 400;

function chromeApi() {
  return {
    connect: connectToWorker,
    getSettings: () => chrome.storage.local.get({ paused: false, disabledSites: [] }),
    setSettings: (values) => chrome.storage.local.set(values),
    onSettingsChanged(fn) {
      chrome.storage.onChanged.addListener((_changes, area) => { if (area === 'local') fn(); });
    },
    async activeTab() {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      return tab;
    },
    openSetup: openSetupTab,
    copy: (text) => navigator.clipboard.writeText(text),
    platform: () => navigator.userAgentData.platform,
    close: () => window.close(),
  };
}

function originOf(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch (_) {
    return null;
  }
}

export function startPanel(api) {
  const $ = (id) => document.getElementById(id);
  const views = new Map(); // card id -> live drawing
  let status = null;
  let settings = { paused: false, disabledSites: [] };
  let tab = null;
  let siteOrigin = null;
  let layoutKey = '';
  let copyPending = false;

  const port = api.connect((m) => {
    if (m.t === 'status') {
      status = m;
      render();
    } else if (m.t === 'live') {
      const view = views.get(m.id);
      if (view) view.update(m.s);
    } else if (m.t === 'diagnostics') {
      $('log').textContent = m.text;
      if (copyPending) {
        copyPending = false;
        api.copy(m.text).then(showCopied);
      }
    }
  });

  const actions = {
    async add() {
      await api.openSetup();
      api.close();
    },
    rumble: (id) => port.post({ t: 'rumble', id }),
    remove: (key) => port.post({ t: 'remove', key }),
    retry: () => port.post({ t: 'retry' }),
  };

  function showCopied() {
    $('copy').textContent = 'Copied';
    setTimeout(() => { $('copy').textContent = 'Copy diagnostics'; }, 1500);
  }

  // Cards are rebuilt only when something they show changes, so live input
  // can keep updating the same drawings.
  function renderPads() {
    const pads = status ? status.pads : [];
    const key = JSON.stringify([
      settings.paused, !!status,
      pads.map((p) => [p.id, p.status, p.slot, p.error, p.errorDetail, p.canRumble]),
    ]);
    if (key === layoutKey) {
      for (const p of pads) if (views.has(p.id)) views.get(p.id).update(p.state);
      return;
    }
    layoutKey = key;
    views.clear();
    const root = $('pads');
    root.replaceChildren();
    root.classList.toggle('many', pads.filter((p) => p.status === 'ready').length > 1);
    if (settings.paused || !status) return;
    if (!pads.length) root.append(emptyState(views, actions));
    else root.append(...pads.map((p) => controllerCard(views, p, actions)));
  }

  function setSiteStatus(kind, text) {
    $('site-status').replaceChildren(...(kind ? [h('span', { class: `light ${kind}` })] : []), text);
  }

  function renderSite() {
    const show = !!status && !settings.paused && status.pads.length > 0;
    $('site').hidden = !show;
    if (!show) return;
    if (!siteOrigin) {
      $('site-name').textContent = 'This page';
      $('site-switch').hidden = true;
      setSiteStatus('', 'Controllers work on regular websites.');
      return;
    }
    const on = !settings.disabledSites.includes(siteOrigin);
    $('site-name').textContent = new URL(siteOrigin).host;
    $('site-switch').hidden = false;
    $('site-switch').checked = on;
    if (!on) setSiteStatus('', 'Off for this site');
    else if (!status.pads.some((p) => p.status === 'ready')) setSiteStatus('', 'No controller is connected.');
    else if (tab && status.tabs.includes(tab.id)) setSiteStatus('ok', 'This page is using your controller.');
    else setSiteStatus('', "This page hasn't asked for a controller.");
  }

  function renderLight(pads) {
    const light = $('light');
    light.className = 'light';
    if (settings.paused) return;
    if (pads.some((p) => p.status === 'error')) light.classList.add('bad');
    else if (pads.some((p) => p.status === 'ready')) light.classList.add('ok');
    else if (pads.length) light.classList.add('wait');
  }

  // The panel stays invisible until the saved settings and the first status
  // are in, so switches never show a default and then jump to the real value.
  // Switch animations are enabled only after that, for the user's own changes.
  let settingsLoaded = false;
  let revealed = false;

  function reveal() {
    if (revealed) return;
    revealed = true;
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('ready')));
  }

  function render() {
    if (!settingsLoaded) return;
    const pads = status ? status.pads : [];
    renderLight(pads);
    $('power').checked = !settings.paused;
    $('off-note').hidden = !settings.paused;
    $('add-row').hidden = settings.paused || !status || pads.length === 0;
    renderPads();
    renderSite();
    if (status) reveal();
  }

  $('power').addEventListener('change', (e) => api.setSettings({ paused: !e.target.checked }));
  $('site-switch').addEventListener('change', (e) => {
    const others = settings.disabledSites.filter((o) => o !== siteOrigin);
    api.setSettings({ disabledSites: e.target.checked ? others : [...others, siteOrigin] });
  });
  $('add').addEventListener('click', actions.add);
  $('help').addEventListener('toggle', () => {
    if ($('help').open) port.post({ t: 'diagnostics' });
  });
  $('copy').addEventListener('click', () => {
    copyPending = true;
    port.post({ t: 'diagnostics' });
  });

  $('platform-note').hidden = /mac/i.test(api.platform());

  api.onSettingsChanged(async () => {
    settings = await api.getSettings();
    render();
  });
  Promise.all([api.getSettings(), api.activeTab()]).then(([s, t]) => {
    settings = s;
    tab = t;
    siteOrigin = originOf(t && t.url);
    settingsLoaded = true;
    render();
    // If the worker is slow to answer, show the panel without the status
    // rather than leave it blank.
    setTimeout(reveal, STATUS_WAIT_MS);
  });
}

if (globalThis.chrome && chrome.runtime && chrome.runtime.id) startPanel(chromeApi());
