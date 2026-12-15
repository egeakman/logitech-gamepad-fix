// Connections from web pages (relay.js) and from the extension's own pages
// (the toolbar panel and the setup tab).
//
// A page connects only after it has asked for a gamepad, so every page
// connection counts as a page that uses the controller. Page connections send
// only two messages, both built by relay.js itself:
//   { t: 'page', visible }  whether the page is on screen
//   { t: 'r', slot, s, w }  rumble for one controller
// Only visible pages get input, and only they may rumble.

import { allPads, readyPads, padById, ensureDevices, removeController, retryFailed } from './devices.js';
import { rumbleFrom, releaseRumble, testRumble } from './rumble.js';
import { statusMessage, updateBadge, storeConnectedSlots } from './status.js';
import { diagnosticsText } from './diagnostics.js';

const PAGE_PORT = 'lgfix-page';
const PANEL_PORT = 'lgfix-panel';
const NEUTRAL = [0, 0, 0, 0, 0, 0, 0];

const pagePorts = new Map(); // port -> { visible, tabId }
const panelPorts = new Set();

// The panel can close while diagnosticsText() runs, and postMessage on a closed
// port throws.
function send(port, msg) {
  try {
    port.postMessage(msg);
  } catch (_) {
    pagePorts.delete(port);
    panelPorts.delete(port);
  }
}

const tabsUsingPads = () => [...new Set([...pagePorts.values()].map((i) => i.tabId))];

export const currentStatus = () => statusMessage(tabsUsingPads());

const padsMessage = () => ({
  t: 'pads',
  pads: readyPads().map((p) => ({ slot: p.slot, s: p.state || NEUTRAL })),
});

export function broadcastPads() {
  const msg = padsMessage();
  for (const [port, info] of pagePorts) if (info.visible) send(port, msg);
}

export function sendInput(pad) {
  const msg = { t: 's', slot: pad.slot, s: pad.state };
  for (const [port, info] of pagePorts) if (info.visible) send(port, msg);
  for (const port of panelPorts) send(port, { t: 'live', id: pad.id, s: pad.state });
}

export function publish() {
  updateBadge();
  storeConnectedSlots();
  if (!panelPorts.size) return;
  const msg = currentStatus();
  for (const port of panelPorts) send(port, msg);
}

function onPagePort(port) {
  const info = { visible: false, tabId: port.sender && port.sender.tab ? port.sender.tab.id : -1 };
  pagePorts.set(port, info);
  port.onMessage.addListener((m) => {
    if (m.t === 'page') {
      const wasVisible = info.visible;
      info.visible = !!m.visible;
      if (info.visible && !wasVisible) {
        send(port, padsMessage());
        ensureDevices('page');
      }
      if (!info.visible) releaseRumble(port, allPads());
    } else if (m.t === 'r' && info.visible) {
      const pad = readyPads().find((p) => p.slot === Number(m.slot));
      if (pad) rumbleFrom(port, pad, m.s, m.w);
    }
  });
  port.onDisconnect.addListener(() => {
    pagePorts.delete(port);
    releaseRumble(port, allPads());
    publish();
  });
  publish();
}

function onPanelPort(port) {
  panelPorts.add(port);
  port.onMessage.addListener(async (m) => {
    if (m.t === 'rumble') {
      const pad = padById(m.id);
      if (pad) testRumble(pad);
    } else if (m.t === 'remove') {
      removeController(m.key);
    } else if (m.t === 'retry') {
      retryFailed();
    } else if (m.t === 'diagnostics') {
      send(port, { t: 'diagnostics', text: await diagnosticsText(pagePorts.size) });
    }
  });
  port.onDisconnect.addListener(() => panelPorts.delete(port));
  send(port, currentStatus());
  ensureDevices('panel');
}

export function onConnect(port) {
  if (port.name === PAGE_PORT) onPagePort(port);
  else if (port.name === PANEL_PORT) onPanelPort(port);
}
