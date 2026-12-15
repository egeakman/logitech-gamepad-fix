import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Runs the real worker (src/worker/) against fake chrome.* and navigator.usb
// objects, to check how controllers are opened, removed, added again and
// turned off.

console.log = () => {}; // the worker logs every step

// Each test loads its own copy of the worker. The ?instance=N query on the
// entry file is passed down to every module it imports, so module state (open
// pads, settings, ports) is never shared between tests.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    const instance = context.parentURL && new URL(context.parentURL).searchParams.get('instance');
    if (instance && result.url.includes('/src/') && !result.url.includes('?')) {
      return { ...result, url: `${result.url}?instance=${instance}` };
    }
    return result;
  },
});

const F710_CONFIG = {
  configurationValue: 1,
  interfaces: [{
    interfaceNumber: 0,
    alternates: [{
      alternateSetting: 0,
      interfaceClass: 0xff,
      interfaceSubclass: 0x5d,
      interfaceProtocol: 0x01,
      endpoints: [
        { endpointNumber: 1, direction: 'in', packetSize: 32 },
        { endpointNumber: 2, direction: 'out', packetSize: 32 },
      ],
    }],
  }],
};
const KEY = '046d:c21f:00000001';
const A_PRESSED = '00 14 00 10 00 00 80 00 80 00 80 00 80 00 b4 00 55 00 00 00';
const RUMBLE = 'write 00 08 00 c8 64 00 00 00'; // strong 200, weak 100
const RUMBLE_STOP = 'write 00 08 00 00 00 00 00 00';

function event() {
  const listeners = [];
  return { addListener: (fn) => listeners.push(fn), fire: (...args) => listeners.map((fn) => fn(...args)) };
}

function fakeEnvironment() {
  const local = {};
  const onChanged = event();
  const registered = new Map();
  const usbListeners = { connect: [], disconnect: [] };
  const granted = new Set();
  const env = {
    local,
    registered,
    granted,
    onConnect: event(),
    onMessage: event(),
    chrome: {
      storage: {
        local: {
          async get(defaults) { return { ...defaults, ...structuredClone(local) }; },
          async set(values) {
            const changes = {};
            for (const [k, v] of Object.entries(values)) {
              changes[k] = { oldValue: local[k], newValue: structuredClone(v) };
              local[k] = structuredClone(v);
            }
            setTimeout(() => onChanged.fire(changes, 'local'), 0);
          },
        },
        session: { get: async () => ({}), set: async () => {} },
        onChanged,
      },
      runtime: {
        getManifest: () => ({ name: 'Test', version: 'test' }),
        onInstalled: event(),
        onStartup: event(),
      },
      scripting: {
        async getRegisteredContentScripts({ ids }) { return ids.filter((id) => registered.has(id)).map((id) => registered.get(id)); },
        async registerContentScripts(list) {
          for (const s of list) {
            if (registered.has(s.id)) throw new Error(`Duplicate script ID '${s.id}'`);
            registered.set(s.id, s);
          }
        },
        async unregisterContentScripts({ ids }) { for (const id of ids) registered.delete(id); },
        async executeScript() {},
      },
      tabs: { query: async () => [] },
      action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setBadgeTextColor() {}, setTitle() {} },
    },
    usb: {
      async getDevices() { return [...granted]; },
      addEventListener(type, fn) { usbListeners[type].push(fn); },
    },
  };
  env.chrome.runtime.onConnect = env.onConnect;
  env.chrome.runtime.onMessage = env.onMessage;
  return env;
}

function fakeF710(env, { claimFailures = 0, serialNumber = '00000001' } = {}) {
  const reads = [];
  let dead = false;
  const d = {
    vendorId: 0x046d,
    productId: 0xc21f,
    productName: 'Wireless Gamepad F710',
    serialNumber,
    configurations: [F710_CONFIG],
    configuration: null,
    opened: false,
    calls: [],
    async open() {
      d.calls.push('open');
      if (dead) throw new DOMException("Failed to execute 'open' on 'USBDevice': The device was disconnected.", 'NotFoundError');
      d.opened = true;
    },
    async close() {
      d.calls.push('close');
      d.opened = false;
      for (const r of reads.splice(0)) r.reject(new DOMException('The transfer was cancelled.', 'AbortError'));
    },
    async selectConfiguration() { d.configuration = F710_CONFIG; },
    failRead() { reads.shift().reject(new DOMException('A transfer error has occurred.', 'NetworkError')); },
    async claimInterface() {
      d.calls.push('claim');
      if (claimFailures > 0) {
        claimFailures -= 1;
        throw new DOMException('Unable to claim interface.', 'NetworkError');
      }
    },
    async selectAlternateInterface() {},
    async controlTransferIn() { return { status: 'ok', data: new DataView(new ArrayBuffer(20)) }; },
    transferIn() { return new Promise((resolve, reject) => reads.push({ resolve, reject })); },
    // Logged in calls with the open and close calls, so tests can check the order.
    async transferOut(_endpoint, data) {
      d.calls.push(`write ${Array.from(data, (b) => b.toString(16).padStart(2, '0')).join(' ')}`);
      return { status: 'ok', bytesWritten: data.length };
    },
    async clearHalt() {},
    // Mimics what Chrome did on a real F710: the worker's object for that
    // physical connection stays dead, and open() on it fails until a replug.
    async forget() {
      d.calls.push('forget');
      env.granted.delete(d);
      d.opened = false;
      dead = true;
    },
    // Answers the read the worker is waiting on with one input report.
    report(hexBytes) {
      const bytes = Uint8Array.from(hexBytes.split(' ').map((b) => parseInt(b, 16)));
      reads.shift().resolve({ status: 'ok', data: new DataView(bytes.buffer) });
    },
  };
  return d;
}

let instance = 0;

async function startWorker(env) {
  globalThis.chrome = env.chrome;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { usb: env.usb },
  });
  instance += 1;
  await import(`../src/worker/main.js?instance=${instance}`);
}

// Every copy of the worker reads the global chrome and navigator, which the
// next test replaces, so each test waits for queued work to finish first.
afterEach(() => new Promise((resolve) => { setTimeout(resolve, 150); }));

function connect(env, name, tabId = 7) {
  const sent = [];
  const onMessage = event();
  const onDisconnect = event();
  const port = { name, sender: { tab: { id: tabId } }, postMessage: (m) => sent.push(m), onMessage, onDisconnect, disconnect() {} };
  env.onConnect.fire(port);
  return {
    sent,
    post: (m) => onMessage.fire(m),
    close: () => onDisconnect.fire(),
    lastStatus: () => sent.filter((m) => m.t === 'status').at(-1),
  };
}

async function waitFor(check, what) {
  const until = Date.now() + 3000;
  while (Date.now() < until) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  assert.fail(`timed out waiting for ${what}`);
}

const settle = () => new Promise((resolve) => { setTimeout(resolve, 50); });

const padStatus = (panel) => {
  const s = panel.lastStatus();
  return s ? s.pads.map((p) => `${p.status}:${p.key}`) : null;
};

async function startWithF710(options) {
  const env = fakeEnvironment();
  const pad = fakeF710(env, options);
  env.granted.add(pad);
  await startWorker(env);
  const panel = connect(env, 'lgfix-panel');
  return { env, pad, panel };
}

const ready = (panel) => waitFor(() => padStatus(panel)?.join() === `ready:${KEY}`, 'the pad to be ready');

test('opens a granted controller at start, saves it and turns the page scripts on', async () => {
  const { env, panel } = await startWithF710();
  await ready(panel);
  assert.deepEqual(env.local.controllers, { [KEY]: { name: 'Logitech F710', removed: false } });
  assert.equal(env.registered.size, 2);
  assert.deepEqual(env.local.connectedSlots, [0]);
});

test('remove closes the controller and no other check opens it again', async () => {
  const { env, pad, panel } = await startWithF710();
  await ready(panel);

  panel.post({ t: 'remove', key: KEY });
  // Device checks that other events start while the removal runs.
  connect(env, 'lgfix-page').post({ t: 'page', visible: true });
  connect(env, 'lgfix-panel');
  panel.post({ t: 'retry' });

  await waitFor(() => padStatus(panel)?.length === 0 && env.registered.size === 0, 'the pad to be removed');
  await settle();
  assert.deepEqual(padStatus(panel), []);
  assert.equal(pad.opened, false);
  assert.equal(pad.calls.filter((c) => c === 'open').length, 1, 'the pad must not be opened again');
  assert.ok(!pad.calls.includes('forget'), 'Chrome keeps the permission');
  assert.ok(env.granted.has(pad));
  assert.deepEqual(env.local.controllers, { [KEY]: { name: 'Logitech F710', removed: true } });
  assert.deepEqual(env.local.connectedSlots, []);
});

test('adding a removed controller again, without unplugging it, opens it', async () => {
  const { env, panel } = await startWithF710();
  await ready(panel);
  panel.post({ t: 'remove', key: KEY });
  await waitFor(() => padStatus(panel)?.length === 0, 'the pad to be removed');

  // The setup tab: the user picks the same controller in Chrome's list, and
  // Chrome gives the worker the same device object as before.
  const result = await new Promise((resolve) => {
    env.onMessage.fire({ t: 'paired', key: KEY }, {}, resolve);
  });
  assert.deepEqual(result.pads.map((p) => `${p.status}:${p.key}`), [`ready:${KEY}`]);
  assert.equal(env.local.controllers[KEY].removed, false);
  assert.equal(env.registered.size, 2);
});

test('turning off closes every controller and the page scripts, turning on reopens', async () => {
  const { env, pad, panel } = await startWithF710();
  await ready(panel);

  await env.chrome.storage.local.set({ paused: true });
  await waitFor(() => padStatus(panel)?.join() === `absent:${KEY}` && env.registered.size === 0, 'everything to close');
  assert.equal(pad.opened, false);
  assert.deepEqual(env.local.connectedSlots, []);
  assert.equal(panel.lastStatus().paused, true);
  connect(env, 'lgfix-page').post({ t: 'page', visible: true });
  await settle();
  assert.equal(pad.calls.filter((c) => c === 'open').length, 1, 'no check may open it while off');

  await env.chrome.storage.local.set({ paused: false });
  await ready(panel);
  assert.equal(env.registered.size, 2);
  assert.deepEqual(env.local.connectedSlots, [0]);
});

test('identical controllers without serial numbers get their own cards and live input', async () => {
  const env = fakeEnvironment();
  const first = fakeF710(env, { serialNumber: '' });
  const second = fakeF710(env, { serialNumber: '' });
  env.granted.add(first);
  env.granted.add(second);
  await startWorker(env);
  const panel = connect(env, 'lgfix-panel');
  await waitFor(() => panel.lastStatus()?.pads.filter((p) => p.status === 'ready').length === 2, 'both pads');
  const [one, two] = panel.lastStatus().pads;
  assert.notEqual(one.id, two.id);

  second.report(A_PRESSED);
  await waitFor(() => panel.sent.some((m) => m.t === 'live'), 'live input');
  const live = panel.sent.filter((m) => m.t === 'live');
  assert.deepEqual(live.map((m) => m.id), [two.id]);
});

test('a connected page counts as using the controller until it disconnects', async () => {
  const { env, panel } = await startWithF710();
  await ready(panel);
  const game = connect(env, 'lgfix-page', 9);
  game.post({ t: 'page', visible: true });
  await waitFor(() => panel.lastStatus().tabs.includes(9), 'the game tab to be listed');
  game.close();
  await waitFor(() => panel.lastStatus().tabs.length === 0, 'the game tab to be gone');
});

test('hidden pages get no input', async () => {
  const { env, pad, panel } = await startWithF710();
  await ready(panel);
  const shown = connect(env, 'lgfix-page', 7);
  shown.post({ t: 'page', visible: true });
  const hidden = connect(env, 'lgfix-page', 9);
  hidden.post({ t: 'page', visible: false });
  pad.report(A_PRESSED);
  await waitFor(() => shown.sent.some((m) => m.t === 's'), 'input on the visible page');
  assert.equal(hidden.sent.length, 0);
});

test('a device object Chrome lost is reported with replug advice, not as another app', async () => {
  const env = fakeEnvironment();
  const pad = fakeF710(env);
  await pad.forget();
  env.granted.add(pad);
  await startWorker(env);
  const panel = connect(env, 'lgfix-panel');
  await waitFor(() => panel.lastStatus()?.pads[0]?.status === 'error', 'the error');
  const card = panel.lastStatus().pads[0];
  assert.match(card.error, /Unplug its receiver, plug it back in/);
  assert.doesNotMatch(card.error, /Another app/);
});

test('a claim that fails briefly is retried instead of reported', async () => {
  const { pad, panel } = await startWithF710({ claimFailures: 1 });
  await ready(panel);
  assert.equal(pad.calls.filter((c) => c === 'claim').length, 2);
});

test('a claim that keeps failing is reported as another app, with details', async () => {
  const { panel } = await startWithF710({ claimFailures: 99 });
  await waitFor(() => panel.lastStatus()?.pads[0]?.status === 'error', 'the error');
  const card = panel.lastStatus().pads[0];
  assert.match(card.error, /Another app, such as Steam, is using this controller/);
  assert.equal(card.errorDetail, 'NetworkError: Unable to claim interface.');
});

test('other open errors are not blamed on another app', async () => {
  const env = fakeEnvironment();
  const pad = fakeF710(env);
  pad.open = async () => { throw new DOMException('The device must be opened first.', 'InvalidStateError'); };
  env.granted.add(pad);
  await startWorker(env);
  const panel = connect(env, 'lgfix-panel');
  await waitFor(() => panel.lastStatus()?.pads[0]?.status === 'error', 'the error');
  assert.doesNotMatch(panel.lastStatus().pads[0].error, /Another app/);
});

// Starts a rumble from a visible page, as relay.js sends it.
async function rumbling(env, pad) {
  const game = connect(env, 'lgfix-page');
  game.post({ t: 'page', visible: true });
  game.post({ t: 'r', slot: 0, s: 200, w: 100 });
  await waitFor(() => pad.calls.includes(RUMBLE), 'the rumble');
  return game;
}

test('a page\'s rumble stops when the page is hidden or closes', async () => {
  const { env, pad, panel } = await startWithF710();
  await ready(panel);
  const hidden = await rumbling(env, pad);
  hidden.post({ t: 'page', visible: false });
  await waitFor(() => pad.calls.at(-1) === RUMBLE_STOP, 'the stop after hiding');

  const closed = await rumbling(env, pad);
  closed.close();
  await waitFor(() => pad.calls.at(-1) === RUMBLE_STOP, 'the stop after closing');
});

test('turning off or removing during rumble stops the motors before closing', async () => {
  for (const stop of [
    (env) => env.chrome.storage.local.set({ paused: true }),
    (_env, panel) => panel.post({ t: 'remove', key: KEY }),
  ]) {
    const { env, pad, panel } = await startWithF710();
    await ready(panel);
    await rumbling(env, pad);
    await stop(env, panel);
    await waitFor(() => !pad.opened, 'the pad to close');
    // The page is still open, so only the worker can send this stop.
    assert.deepEqual(pad.calls.slice(-2), [RUMBLE_STOP, 'close']);
    await settle();
  }
});

test('turning off releases a controller that never accepts the rumble stop', async () => {
  const { env, pad, panel } = await startWithF710();
  await ready(panel);
  pad.transferOut = () => new Promise(() => {});
  await env.chrome.storage.local.set({ paused: true });
  await waitFor(() => !pad.opened, 'the pad to close');
});

// Runs the worker's waits of several seconds almost at once.
function shortenWaits(t) {
  const realSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => realSetTimeout(fn, Math.min(ms, 20)));
}

test('a controller that is still plugged in is opened again after a failed read', async (t) => {
  shortenWaits(t);
  const { pad, panel } = await startWithF710();
  await ready(panel);
  pad.failRead();
  await waitFor(() => padStatus(panel)?.join() === `absent:${KEY}`, 'the pad to close');
  await ready(panel);
  assert.equal(pad.calls.filter((c) => c === 'open').length, 2);
});

test('showing a game page again retries a controller that failed to start', async (t) => {
  const { env, panel } = await startWithF710({ claimFailures: 3 });
  await waitFor(() => panel.lastStatus()?.pads[0]?.status === 'error', 'the error');
  const game = connect(env, 'lgfix-page');
  game.post({ t: 'page', visible: false });

  // The worker waits 5 seconds between attempts, so the clock moves past that.
  const later = Date.now() + 6000;
  t.mock.method(Date, 'now', () => later);
  game.post({ t: 'page', visible: true });
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.deepEqual(padStatus(panel), [`ready:${KEY}`]);
});

test('a check that starts while a failed controller is closing waits for the close', async () => {
  const { env, pad, panel } = await startWithF710();
  await ready(panel);
  let closed;
  pad.transferOut = () => new Promise((resolve) => { setTimeout(() => { closed = true; resolve(); }, 50); });
  pad.failRead();
  await waitFor(() => padStatus(panel), 'the read to fail');
  connect(env, 'lgfix-page').post({ t: 'page', visible: true });
  await waitFor(() => closed && pad.calls.filter((c) => c === 'open').length === 2, 'the pad to reopen');
  await settle();
  assert.deepEqual(pad.calls, ['open', 'claim', 'close', 'open', 'claim']);
  await ready(panel);
});

test('adding a removed controller works when it starts the worker', async () => {
  const env = fakeEnvironment();
  env.local.controllers = { [KEY]: { name: 'Logitech F710', removed: true } };
  env.granted.add(fakeF710(env));
  // The message arrives before the saved settings are loaded.
  const { get } = env.chrome.storage.local;
  env.chrome.storage.local.get = async (defaults) => { await settle(); return get(defaults); };
  await startWorker(env);
  const result = await new Promise((resolve) => { env.onMessage.fire({ t: 'paired', key: KEY }, {}, resolve); });
  assert.deepEqual(result.pads.map((p) => p.status), ['ready']);
});

test('a page that is stuck does not keep the page scripts from the other tabs', async () => {
  const env = fakeEnvironment();
  const injected = [];
  env.chrome.tabs.query = async () => [{ id: 1 }, { id: 2 }];
  env.chrome.scripting.executeScript = ({ target, files }) => {
    if (target.tabId === 1) return new Promise(() => {});
    injected.push(...files);
    return Promise.resolve();
  };
  env.granted.add(fakeF710(env));
  await startWorker(env);
  await waitFor(() => injected.length === 2, 'the scripts in the second tab');
  assert.deepEqual(injected, ['src/page/shim.js', 'src/page/relay.js']);
});
