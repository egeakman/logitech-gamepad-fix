// The setup page, the only place to add controllers (ui/setup-tab.js explains
// why). It stays open until the user clicks Done, so that they can test a
// controller here and add more.

import { DEVICE_FILTERS, deviceKey } from '../xusb.js';
import { h } from '../ui/dom.js';
import { createPadView } from '../ui/pad-view.js';
import { showCallout } from '../ui/callout.js';
import { connectToWorker } from '../ui/worker-port.js';
import { controllerLabel } from '../ui/labels.js';

function chromeApi() {
  return {
    requestDevice: () => navigator.usb.requestDevice({ filters: DEVICE_FILTERS }),
    paired: (key) => chrome.runtime.sendMessage({ t: 'paired', key }),
    turnOn: () => chrome.storage.local.set({ paused: false }),
    connect: connectToWorker,
    // Goes back to the tab the user was on. When an extension's tab closes,
    // Chrome shows a neighboring tab instead.
    async finish() {
      const self = await chrome.tabs.getCurrent();
      const tabs = await chrome.tabs.query({ windowId: self.windowId });
      const last = tabs.filter((t) => t.id !== self.id).sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
      if (last) await chrome.tabs.update(last.id, { active: true });
      chrome.tabs.remove(self.id);
    },
  };
}

const LIST_LABELS = { opening: 'Starting', error: 'Problem', absent: 'Not connected' };
const LIGHTS = { ready: 'ok', opening: 'wait', error: 'bad', absent: '' };
const STATUS_WAIT_MS = 400;

export function startSetup(api) {
  const $ = (id) => document.getElementById(id);
  const callout = $('callout');
  const view = createPadView($('pad'), 'Live view of your controller');
  view.setIdle(true);
  let status = null;
  let liveId = null;
  let failedKey = null; // the controller whose error the page shows

  // The drawing follows the controller added last, or else the first ready one.
  function renderLive() {
    const ready = status.pads.filter((p) => p.status === 'ready');
    const pad = ready.find((p) => p.id === liveId) || ready[0] || null;
    liveId = pad && pad.id;
    view.setIdle(!pad);
    view.update(pad && pad.state);
    const any = ready.length > 0;
    $('done').hidden = !any;
    $('done').className = `button large${any ? ' primary' : ''}`;
    $('choose').className = `button large${any ? '' : ' primary'}`;
    $('choose').textContent = any ? 'Add another controller' : 'Choose controller';
  }

  function renderList() {
    $('mine').hidden = status.pads.length === 0;
    $('mine-list').replaceChildren(...status.pads.map((p) => h('li', {},
      h('span', { class: `light ${LIGHTS[p.status]}` }),
      h('span', { class: 'label' }, p.status === 'ready' ? controllerLabel(p.slot) : LIST_LABELS[p.status]),
      h('span', {}, p.name))));
  }

  // The page stays invisible until the first status says whether the
  // extension is on, so it never shows the setup steps and then switches.
  function reveal() {
    document.body.classList.add('ready');
  }

  function showReady(pad) {
    failedKey = null;
    liveId = pad.id;
    showCallout(callout, 'ok', `${controllerLabel(pad.slot)} is ready`,
      'Press any button to try it. The drawing shows what the controller sends. Add another controller, or click Done.');
  }

  function showStatus(next) {
    status = next;
    $('on-view').hidden = status.paused;
    $('off-view').hidden = !status.paused;
    $('turn-on').disabled = false;
    if (status.paused) showCallout(callout, null);
    // A controller that failed can start later without this page, for example
    // after the user replugs its receiver as the error says.
    const recovered = status.pads.find((p) => p.key === failedKey && p.status === 'ready');
    if (recovered) showReady(recovered);
    renderList();
    renderLive();
    reveal();
  }

  api.connect((m) => {
    if (m.t === 'status') showStatus(m);
    else if (m.t === 'live' && m.id === liveId) view.update(m.s);
  });

  async function choose() {
    failedKey = null;
    showCallout(callout, null);
    let device;
    try {
      device = await api.requestDevice();
    } catch (e) {
      if (e.name === 'NotFoundError') {
        showCallout(callout, 'warn', 'No controller was chosen',
          "If yours wasn't in Chrome's list, press any button on it to wake it, and check that its switch is on X and its receiver is plugged in. Then try again.");
      } else {
        showCallout(callout, 'bad', "Chrome couldn't show its controller list", e.message);
      }
      return;
    }
    const button = $('choose');
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Starting…';
    const key = deviceKey(device);
    const result = await api.paired(key);
    button.disabled = false;
    button.textContent = label;
    if (result.paused) {
      showStatus(result);
      return;
    }
    const matches = result.pads.filter((p) => p.key === key);
    const pad = matches.find((p) => p.status === 'ready') || matches[0];
    if (pad && pad.status === 'ready') {
      showReady(pad);
      showStatus(result);
      return;
    }
    failedKey = key;
    if (pad && pad.error) {
      showCallout(callout, 'bad', `${pad.name} didn't start`,
        pad.errorDetail ? `${pad.error} Details: ${pad.errorDetail}` : pad.error);
    } else {
      showCallout(callout, 'bad', "The controller didn't start", 'Unplug its receiver, plug it back in, and choose it again.');
    }
  }

  $('choose').addEventListener('click', choose);
  $('done').addEventListener('click', () => api.finish());
  $('turn-on').addEventListener('click', () => {
    $('turn-on').disabled = true;
    api.turnOn();
  });
  // If the worker is slow to answer, show the setup steps rather than a blank page.
  setTimeout(reveal, STATUS_WAIT_MS);
}

if (globalThis.chrome && chrome.runtime && chrome.runtime.id) startSetup(chromeApi());
