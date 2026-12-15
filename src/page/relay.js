// Runs in the extension's isolated world, between shim.js and the extension's
// worker. A page connects to the worker only after it asks for a gamepad (it
// calls getGamepads() or sets ongamepadconnected, and shim.js says hello), and
// only while the site is on and the extension is on. A hidden page waits until
// it is shown to connect, because it would get no input before that.
//
// For a page that hasn't asked, this script only tells shim.js to fire
// gamepadconnected, while a controller is connected and the page is visible. It
// reads the connected slots from a list the worker saves. Pages that wait for
// that event call getGamepads() next, which connects them.
//
// Messages to and from shim.js travel as window events with JSON payloads.
(() => {
  'use strict';
  if (globalThis.__lgfixRelay) return;
  globalThis.__lgfixRelay = true;

  // The same check as in shim.js, which explains it.
  const policy = document.permissionsPolicy || document.featurePolicy;
  if (policy && !policy.allowsFeature('gamepad')) return;

  const PORT_NAME = 'lgfix-page';
  const STATE_EVENT = 'lgfix:state';
  const RUMBLE_EVENT = 'lgfix:rumble';
  const HELLO_EVENT = 'lgfix:hello';
  const READY_EVENT = 'lgfix:ready';
  const SETTINGS = { paused: false, disabledSites: [], connectedSlots: [] };
  const NEUTRAL = [0, 0, 0, 0, 0, 0, 0];
  const RECONNECT_MS = 1000;

  // Settings apply per site, so frames use their top-level page's origin.
  const ancestors = location.ancestorOrigins;
  const topOrigin = ancestors.length ? ancestors[ancestors.length - 1] : location.origin;

  let asked = false;
  let allowed = false;
  let slots = []; // slots of the connected controllers, saved by the worker
  let dead = false; // the extension was reloaded or removed
  let port = null;
  let reported = '';
  let announced = ''; // the slots this script announced to a page that hasn't asked
  let reconnectTimer = 0;

  const visible = () => document.visibilityState === 'visible';

  function toPage(msg) {
    window.dispatchEvent(new CustomEvent(STATE_EVENT, { detail: JSON.stringify(msg) }));
  }

  // Connecting makes the worker look for controllers again. So reloading a game,
  // or coming back to its tab, also retries a controller that failed to start.
  function sync() {
    const wanted = !dead && allowed && asked;
    if (!wanted && port) disconnect();
    else if (port) report();
    else if (wanted && visible()) connect();
    if (!port) announce();
  }

  // A hidden page keeps what it was told until it is shown, as Chrome does for
  // real gamepads. The worker sends a connected page the real state, so this
  // runs only for pages without a connection.
  function announce() {
    if (allowed && !dead && !visible()) return;
    const want = allowed && !dead ? slots : [];
    if (want.join(',') === announced) return;
    announced = want.join(',');
    toPage({ t: 'pads', pads: want.map((slot) => ({ slot, s: NEUTRAL })) });
  }

  function report() {
    const state = String(visible());
    if (state === reported) return;
    reported = state;
    try { port.postMessage({ t: 'page', visible: visible() }); } catch (_) { /* onDisconnect handles it */ }
  }

  function connect() {
    clearTimeout(reconnectTimer);
    try {
      port = chrome.runtime.connect({ name: PORT_NAME });
    } catch (_) {
      dead = true;
      return;
    }
    reported = '';
    port.onMessage.addListener(toPage);
    // Chrome stops an idle worker when no controller is open, which closes this
    // connection. Reconnecting then would only start the worker again, every
    // time it stops. Plugging in a controller starts the worker without a page,
    // and the change to connectedSlots reconnects this one.
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (!chrome.runtime.id) dead = true;
      disconnected();
      if (!dead && slots.length) reconnectTimer = setTimeout(sync, RECONNECT_MS);
    });
    report();
  }

  function disconnect() {
    port.disconnect();
    disconnected();
  }

  function disconnected() {
    port = null;
    announced = '';
    toPage({ t: 'pads', pads: [] });
  }

  function applySettings({ paused, disabledSites, connectedSlots }) {
    allowed = !paused && !disabledSites.includes(topOrigin);
    slots = connectedSlots;
    sync();
  }

  window.addEventListener(HELLO_EVENT, () => {
    asked = true;
    sync();
  });

  // The page can put anything in this event, so only a rumble message rebuilt
  // from its fields is passed on. Anything else could, for example, claim the
  // page is visible and get input while it is in a background tab.
  window.addEventListener(RUMBLE_EVENT, (e) => {
    if (!port || typeof e.detail !== 'string') return;
    let m;
    try { m = JSON.parse(e.detail); } catch (_) { return; }
    if (!m || m.t !== 'r') return;
    try {
      port.postMessage({ t: 'r', slot: Number(m.slot), s: Number(m.s), w: Number(m.w) });
    } catch (_) { /* onDisconnect handles it */ }
  });

  document.addEventListener('visibilitychange', sync);

  chrome.storage.local.get(SETTINGS).then(applySettings);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !Object.keys(SETTINGS).some((k) => changes[k])) return;
    chrome.storage.local.get(SETTINGS).then(applySettings);
  });

  window.dispatchEvent(new CustomEvent(READY_EVENT));
})();
