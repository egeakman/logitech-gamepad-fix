// What the user sees of the worker's state: the status sent to the panel and
// the setup tab, the toolbar badge, and the list of connected controllers that
// the page scripts read.

import { allPads, readyPads } from './devices.js';
import { settings, addedControllers } from './settings.js';

const OK_COLOR = '#1a7f37';
const BAD_COLOR = '#cf222e';

// One card per open controller, plus one per added controller that is not
// open (status 'absent'). Absent cards have no open device, so their id is
// derived from the saved ID.
export function statusMessage(tabsUsingPads) {
  const cards = allPads().map((p) => ({
    id: p.id,
    key: p.key,
    name: p.name,
    slot: p.slot,
    status: p.status,
    error: p.error,
    errorDetail: p.errorDetail,
    state: p.state,
    canRumble: p.status === 'ready' && !!p.epOut,
  }));
  for (const [key, info] of addedControllers()) {
    if (cards.some((c) => c.key === key)) continue;
    cards.push({
      id: `added:${key}`, key, name: info.name, slot: -1, status: 'absent',
      error: '', errorDetail: '', state: null, canRumble: false,
    });
  }
  cards.sort((a, b) => (a.slot < 0 ? 99 : a.slot) - (b.slot < 0 ? 99 : b.slot));
  return { t: 'status', pads: cards, paused: settings.paused, tabs: tabsUsingPads };
}

export function updateBadge() {
  const ready = readyPads().length;
  const failing = allPads().some((p) => p.status === 'error');
  let text = '';
  let color = OK_COLOR;
  let title = chrome.runtime.getManifest().name;
  if (settings.paused) {
    title += ': off';
  } else if (failing) {
    text = '!';
    color = BAD_COLOR;
    title += ': a controller needs attention';
  } else if (ready) {
    text = String(ready);
    title += `: ${ready} controller${ready > 1 ? 's' : ''} connected`;
  }
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeTextColor({ color: '#ffffff' });
  chrome.action.setTitle({ title });
}

// The slots of the connected controllers, for pages without a connection to
// the worker. relay.js reads this list to announce the controllers to a page
// that hasn't asked for a gamepad, and to reconnect a page that has.
let storedSlots = null;

export function storeConnectedSlots() {
  const slots = settings.paused ? [] : readyPads().map((p) => p.slot).sort((a, b) => a - b);
  const key = slots.join(',');
  if (key === storedSlots) return;
  storedSlots = key;
  chrome.storage.local.set({ connectedSlots: slots });
}
