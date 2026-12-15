import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SHIM = readFileSync(new URL('../src/page/shim.js', import.meta.url), 'utf8');
const NEUTRAL = [0, 0, 0, 0, 0, 0, 0];

// Runs shim.js in a fresh context that stands in for a page's main world.
function loadShim({ native = [], gamepadAllowed = true } = {}) {
  const target = new EventTarget();
  const nativeAdd = target.addEventListener.bind(target);
  let nativeList = native;
  class Navigator {}
  let nativeCalls = 0;
  Navigator.prototype.getGamepads = function getGamepads() {
    nativeCalls += 1;
    return nativeList;
  };
  let handler = null;
  const sandbox = {
    Navigator,
    navigator: new Navigator(),
    Gamepad: class Gamepad {},
    GamepadButton: class GamepadButton {},
    GamepadHapticActuator: class GamepadHapticActuator {},
    GamepadEvent: class GamepadEvent extends Event {},
    document: { featurePolicy: { allowsFeature: (feature) => feature !== 'gamepad' || gamepadAllowed } },
    CustomEvent,
    Event,
    DOMException,
    performance,
    setTimeout,
    clearTimeout,
    addEventListener: nativeAdd,
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
  // Chrome puts these two on the window itself, not on Window.prototype.
  for (const name of ['ongamepadconnected', 'ongamepaddisconnected']) {
    Object.defineProperty(sandbox, name, {
      configurable: true,
      get: () => handler,
      set: (v) => { handler = v; },
    });
  }
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SHIM, sandbox, { filename: 'shim.js' });

  const seen = [];
  for (const type of ['lgfix:hello', 'lgfix:rumble', 'gamepadconnected', 'gamepaddisconnected']) {
    target.addEventListener(type, (e) => seen.push({ type, detail: e.detail, gamepad: e.gamepad }));
  }
  return {
    window: sandbox,
    nativeAdd,
    seen,
    count: (type) => seen.filter((e) => e.type === type).length,
    send: (msg) => target.dispatchEvent(new CustomEvent('lgfix:state', { detail: JSON.stringify(msg) })),
    pads: () => sandbox.navigator.getGamepads(),
    setNative: (list) => { nativeList = list; },
    nativeCalls: () => nativeCalls,
  };
}

test('passes getGamepads() through untouched when no controller is connected', () => {
  const native = [null];
  const page = loadShim({ native });
  assert.equal(page.pads(), native);
});

test('does nothing on a page whose permissions policy blocks gamepads', () => {
  const native = [];
  const page = loadShim({ native, gamepadAllowed: false });
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }] });
  assert.equal(page.pads(), native);
  assert.equal(page.count('gamepadconnected'), 0);
  assert.equal(page.count('lgfix:hello'), 0);
});

test('says hello once, on the first getGamepads() call', () => {
  const page = loadShim();
  assert.equal(page.count('lgfix:hello'), 0);
  page.pads();
  page.pads();
  assert.equal(page.count('lgfix:hello'), 1);
});

test('setting ongamepadconnected counts as interest', () => {
  const page = loadShim();
  page.window.ongamepadconnected = () => {};
  assert.equal(page.count('lgfix:hello'), 1);
});

test('leaves window.addEventListener alone, so page warnings are not blamed on the shim', () => {
  const page = loadShim();
  assert.equal(page.window.addEventListener, page.nativeAdd);
  page.window.addEventListener('gamepadconnected', () => {});
  assert.equal(page.count('lgfix:hello'), 0, 'listener-only pages are handled by relay.js instead');
});

test('repeats the hello when relay.js starts later', () => {
  const page = loadShim();
  page.pads();
  page.window.dispatchEvent(new CustomEvent('lgfix:ready'));
  assert.equal(page.count('lgfix:hello'), 2);
});

test('connects a pad with the standard mapping', () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }] });
  assert.equal(page.count('gamepadconnected'), 1);
  const [pad] = page.pads();
  assert.equal(pad.id, 'Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)');
  assert.equal(pad.mapping, 'standard');
  assert.equal(pad.connected, true);
  assert.equal(pad.buttons.length, 17);
  assert.equal(pad.axes.length, 4);
});

test('maps buttons, triggers and sticks to standard positions', () => {
  const page = loadShim();
  const A = 1 << 12;
  const RB = 1 << 9;
  const GUIDE = 1 << 10;
  const UP = 1 << 0;
  page.send({ t: 'pads', pads: [{ slot: 0, s: [A | RB | GUIDE | UP, 0, 0x32, 32767, 32767, -32768, 0] }] });
  const [pad] = page.pads();
  // Arrays built inside the vm context belong to another realm, so they are
  // copied before a strict deep comparison.
  const pressed = [...pad.buttons.flatMap((b, i) => (b.pressed ? [i] : []))];
  assert.deepEqual(pressed, [0, 5, 7, 12, 16]);
  assert.ok(Math.abs(pad.buttons[7].value - 0x32 / 255) < 1e-9);
  assert.deepEqual([...pad.axes], [1, -1, -1, -0]);
});

test('a light trigger touch below the XInput threshold is not a press', () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: [0, 20, 0, 0, 0, 0, 0] }] });
  const [pad] = page.pads();
  assert.equal(pad.buttons[6].pressed, false);
  assert.ok(pad.buttons[6].value > 0);
});

test('state updates change the next snapshot', () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }] });
  page.send({ t: 's', slot: 0, s: [1 << 13, 0, 0, 0, 0, 0, 0] });
  assert.equal(page.pads()[0].buttons[1].pressed, true);
});

test('several pads take free indexes, after real gamepads', () => {
  const real = { id: 'real pad', index: 0 };
  const page = loadShim({ native: [real] });
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }, { slot: 1, s: NEUTRAL }] });
  const list = page.pads();
  assert.equal(list[0], real);
  assert.deepEqual([list[1].index, list[2].index], [1, 2]);
});

const PAD_ID = 'Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)';
const ownEvents = (page) => page.seen
  .filter((e) => e.type.startsWith('gamepad') && e.gamepad.id === PAD_ID)
  .map((e) => `${e.type}:${e.gamepad.index}`);

// Chrome's own gamepadconnected event for a real gamepad.
function realConnects(page, gamepad) {
  page.setNative([gamepad]);
  const ev = new Event('gamepadconnected');
  Object.defineProperty(ev, 'gamepad', { value: gamepad });
  page.window.dispatchEvent(ev);
}

test('a page that hasn\'t asked never has Chrome\'s getGamepads() called for it', () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }, { slot: 1, s: NEUTRAL }] });
  page.send({ t: 's', slot: 0, s: [1 << 12, 0, 0, 0, 0, 0, 0] });
  page.send({ t: 'pads', pads: [] });
  assert.equal(page.nativeCalls(), 0);
  assert.equal(page.count('gamepadconnected'), 2);
});

test('before the page asks, a real gamepad moves nothing, then the first read does', () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }] });
  const real = { id: 'real pad', index: 0 };
  realConnects(page, real);
  assert.deepEqual(ownEvents(page), ['gamepadconnected:0']);
  const list = page.pads();
  assert.equal(list[0], real);
  assert.equal(list[1].index, 1);
  assert.deepEqual(ownEvents(page), ['gamepadconnected:0', 'gamepaddisconnected:0', 'gamepadconnected:1']);
});

test('moves aside, announced, when a real gamepad connects on its index', () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }] });
  page.pads();
  const real = { id: 'real pad', index: 0 };
  realConnects(page, real);
  assert.deepEqual(ownEvents(page), ['gamepadconnected:0', 'gamepaddisconnected:0', 'gamepadconnected:1']);
  const list = page.pads();
  assert.equal(list[0], real);
  assert.equal(list[1].index, 1);
});

test('a real gamepad on another index moves nothing', () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }] });
  realConnects(page, { id: 'real pad', index: 3 });
  assert.deepEqual(ownEvents(page), ['gamepadconnected:0']);
});

test('also moves aside, announced, when the real gamepad shows up only in getGamepads()', () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }] });
  const real = { id: 'real pad', index: 0 };
  page.setNative([real]);
  const list = page.pads();
  assert.equal(list[0], real);
  assert.equal(list[1].index, 1);
  assert.deepEqual(ownEvents(page), ['gamepadconnected:0', 'gamepaddisconnected:0', 'gamepadconnected:1']);
});

test('an empty snapshot disconnects the pads', () => {
  const native = [];
  const page = loadShim({ native });
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }] });
  page.send({ t: 'pads', pads: [] });
  assert.equal(page.count('gamepaddisconnected'), 1);
  assert.equal(page.seen.find((e) => e.type === 'gamepaddisconnected').gamepad.connected, false);
  assert.equal(page.pads(), native);
});

test('ignores malformed messages', () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: [1, 2, 3] }] });
  page.send({ t: 's', slot: 'x', s: NEUTRAL });
  page.window.dispatchEvent(new CustomEvent('lgfix:state', { detail: '{not json' }));
  assert.equal(page.count('gamepadconnected'), 0);
});

test('dual-rumble sends strength, then a stop, and resolves', async () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 2, s: NEUTRAL }] });
  const [pad] = page.pads();
  const result = await pad.vibrationActuator.playEffect('dual-rumble', {
    strongMagnitude: 1, weakMagnitude: 0.5, duration: 5,
  });
  assert.equal(result, 'complete');
  const rumbles = page.seen.filter((e) => e.type === 'lgfix:rumble').map((e) => JSON.parse(e.detail));
  assert.deepEqual(rumbles, [{ t: 'r', slot: 2, s: 255, w: 128 }, { t: 'r', slot: 2, s: 0, w: 0 }]);
});

test('unsupported effects are rejected', async () => {
  const page = loadShim();
  page.send({ t: 'pads', pads: [{ slot: 0, s: NEUTRAL }] });
  const [pad] = page.pads();
  await assert.rejects(pad.vibrationActuator.playEffect('trigger-rumble', {}), { name: 'NotSupportedError' });
});
