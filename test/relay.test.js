import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const RELAY = readFileSync(new URL('../src/page/relay.js', import.meta.url), 'utf8');

function event() {
  const listeners = [];
  return { addListener: (fn) => listeners.push(fn), fire: (...args) => listeners.forEach((fn) => fn(...args)) };
}

// Messages a port received, copied out of the vm realm so strict deep
// comparisons work.
const sent = (port) => port.sent.map((m) => ({ ...m }));

// Longer than any wait in relay.js, which the sandbox cuts to 10 ms.
const afterWaits = () => new Promise((resolve) => { setTimeout(resolve, 40); });

// Runs relay.js in a fresh context that stands in for a frame's isolated world,
// with fake chrome.storage and chrome.runtime.connect.
function loadRelay({ visibility = 'visible', stored = {}, origin = 'https://game.test', gamepadAllowed = true } = {}) {
  const win = new EventTarget();
  const doc = new EventTarget();
  doc.visibilityState = visibility;
  doc.featurePolicy = { allowsFeature: (feature) => feature !== 'gamepad' || gamepadAllowed };
  const store = { ...stored };
  const onChanged = event();
  const ports = [];
  const toPage = [];
  win.addEventListener('lgfix:state', (e) => toPage.push(JSON.parse(e.detail)));
  const sandbox = {
    window: win,
    document: doc,
    location: { origin, ancestorOrigins: [] },
    CustomEvent,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 10)),
    clearTimeout,
    chrome: {
      runtime: {
        id: 'test',
        lastError: undefined,
        connect({ name }) {
          const port = {
            name,
            open: true,
            sent: [],
            onMessage: event(),
            onDisconnect: event(),
            postMessage(m) { port.sent.push(m); },
            disconnect() { port.open = false; },
            // Closed from the other side: the worker stopped.
            drop() { port.open = false; port.onDisconnect.fire(); },
          };
          ports.push(port);
          return port;
        },
      },
      storage: {
        local: { get: async (defaults) => ({ ...defaults, ...store }) },
        onChanged,
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(RELAY, sandbox, { filename: 'relay.js' });

  const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  return {
    fromPage: (detail) => win.dispatchEvent(new CustomEvent('lgfix:rumble', { detail })),
    ports,
    toPage,
    tick,
    openPorts: () => ports.filter((p) => p.open),
    reloadExtension() {
      sandbox.chrome.runtime.id = undefined;
      ports.at(-1).drop();
    },
    hello: () => win.dispatchEvent(new CustomEvent('lgfix:hello')),
    async setStored(values) {
      const changes = {};
      for (const [k, v] of Object.entries(values)) {
        changes[k] = { oldValue: store[k], newValue: v };
        store[k] = v;
      }
      onChanged.fire(changes, 'local');
      await tick();
    },
    async setVisibility(v) {
      doc.visibilityState = v;
      doc.dispatchEvent(new Event('visibilitychange'));
      await tick();
    },
  };
}

const NEUTRAL = [0, 0, 0, 0, 0, 0, 0];
const announcement = (...slots) => ({ t: 'pads', pads: slots.map((slot) => ({ slot, s: NEUTRAL })) });

test('a page whose permissions policy blocks gamepads gets nothing', async () => {
  const page = loadRelay({ stored: { connectedSlots: [0] }, gamepadAllowed: false });
  await page.tick();
  page.hello();
  assert.equal(page.ports.length, 0);
  assert.deepEqual(page.toPage, []);
});

test('a page that never asks and has no controller gets nothing', async () => {
  const page = loadRelay();
  await page.tick();
  assert.equal(page.ports.length, 0);
  assert.deepEqual(page.toPage, []);
});

test('a page that asks connects even with no controller, so the worker looks for one', async () => {
  const page = loadRelay();
  await page.tick();
  page.hello();
  assert.equal(page.openPorts().length, 1);
  assert.deepEqual(sent(page.ports[0]), [{ t: 'page', visible: true }]);
});

test('a visible page that hasn\'t asked gets an announcement, not a connection', async () => {
  const page = loadRelay({ stored: { connectedSlots: [0, 2] } });
  await page.tick();
  assert.equal(page.ports.length, 0);
  assert.deepEqual(page.toPage, [announcement(0, 2)]);
});

test('a hidden page gets the announcement when it is shown', async () => {
  const page = loadRelay({ visibility: 'hidden', stored: { connectedSlots: [0] } });
  await page.tick();
  assert.deepEqual(page.toPage, []);
  await page.setVisibility('visible');
  assert.deepEqual(page.toPage, [announcement(0)]);
});

test('a page that was told keeps the controller while hidden', async () => {
  const page = loadRelay({ stored: { connectedSlots: [0] } });
  await page.tick();
  await page.setVisibility('hidden');
  assert.deepEqual(page.toPage, [announcement(0)]);
});

test('an announced controller is withdrawn when it goes away', async () => {
  const page = loadRelay({ stored: { connectedSlots: [0] } });
  await page.tick();
  await page.setStored({ connectedSlots: [] });
  assert.deepEqual(page.toPage, [announcement(0), announcement()]);
});

test('an announced page that asks connects', async () => {
  const page = loadRelay({ stored: { connectedSlots: [0] } });
  await page.tick();
  page.hello();
  assert.equal(page.openPorts().length, 1);
});

test('a page that asked stays connected when the controller goes away', async () => {
  const page = loadRelay({ stored: { connectedSlots: [0] } });
  await page.tick();
  page.hello();
  await page.setStored({ connectedSlots: [] });
  assert.equal(page.openPorts().length, 1);
});

test('a site that is turned off gets nothing, and loses what it had when turned off later', async () => {
  const off = loadRelay({ stored: { connectedSlots: [0], disabledSites: ['https://game.test'] } });
  await off.tick();
  off.hello();
  assert.equal(off.ports.length, 0);
  assert.deepEqual(off.toPage, []);

  const told = loadRelay({ stored: { connectedSlots: [0] } });
  await told.tick();
  await told.setStored({ disabledSites: ['https://game.test'] });
  assert.deepEqual(told.toPage, [announcement(0), announcement()]);

  const connected = loadRelay({ stored: { connectedSlots: [0] } });
  await connected.tick();
  connected.hello();
  await connected.setStored({ disabledSites: ['https://game.test'] });
  assert.equal(connected.openPorts().length, 0);
});

test('turning the extension off disconnects every page', async () => {
  const page = loadRelay({ stored: { connectedSlots: [0] } });
  await page.tick();
  page.hello();
  await page.setStored({ paused: true });
  assert.equal(page.openPorts().length, 0);
});

test('a connected page reports its visibility once per change', async () => {
  const page = loadRelay();
  await page.tick();
  page.hello();
  await page.setVisibility('visible');
  await page.setVisibility('hidden');
  await page.setVisibility('visible');
  assert.deepEqual(sent(page.ports[0]).map((m) => m.visible), [true, false, true]);
});

test('a hidden page that asked connects when it is shown', async () => {
  const page = loadRelay({ visibility: 'hidden', stored: { connectedSlots: [0] } });
  await page.tick();
  page.hello();
  assert.equal(page.ports.length, 0);
  await page.setVisibility('visible');
  assert.equal(page.openPorts().length, 1);
});

test('a worker that stops with no controller stays stopped until there is a reason to start it', async () => {
  const page = loadRelay();
  await page.tick();
  page.hello();
  page.ports[0].drop();
  await afterWaits();
  assert.equal(page.ports.length, 1, 'no reconnect by itself');

  await page.setStored({ connectedSlots: [0] });
  assert.equal(page.ports.length, 2, 'a controller connected');
  await page.setStored({ connectedSlots: [] });
  page.ports[1].drop();

  await page.setVisibility('hidden');
  assert.equal(page.ports.length, 2);
  await page.setVisibility('visible');
  assert.equal(page.ports.length, 3, 'the user came back to the page');
});

test('a connection that drops with a controller connected withdraws it and reconnects', async () => {
  const page = loadRelay({ stored: { connectedSlots: [0] } });
  await page.tick();
  page.hello();
  page.ports[0].drop();
  assert.deepEqual(page.toPage.at(-1), announcement());
  await afterWaits();
  assert.equal(page.openPorts().length, 1);
});

test('a page left over from before an extension reload loses the controller for good', async () => {
  const page = loadRelay({ stored: { connectedSlots: [0] } });
  await page.tick();
  page.hello();
  page.reloadExtension();
  await afterWaits();
  await page.setVisibility('hidden');
  await page.setVisibility('visible');
  assert.deepEqual(page.toPage.at(-1), announcement());
  assert.equal(page.ports.length, 1);
});

test('only rumble passes from the page to the extension, rebuilt from its fields', async () => {
  const page = loadRelay();
  await page.tick();
  page.hello();
  page.fromPage('{"t":"page","visible":true}');
  page.fromPage('{"t":"r","slot":0,"s":"255","w":1,"extra":"dropped"}');
  page.fromPage('not json');
  assert.deepEqual(sent(page.ports[0]), [
    { t: 'page', visible: true },
    { t: 'r', slot: 0, s: 255, w: 1 },
  ]);
});
