// Runs in the page's main world. Adds the controllers that the extension reads
// over USB to navigator.getGamepads() as standard-mapping gamepads, and sends
// rumble requests back. It stays passive until the page calls getGamepads() or
// sets ongamepadconnected. Only then does it ask relay.js (isolated world) to
// connect. Before that, relay.js can still announce connected controllers, so
// pages that only listen for gamepadconnected learn about them.
(() => {
  'use strict';
  if (window.__lgfixShim) return;
  Object.defineProperty(window, '__lgfixShim', { value: true });

  // A page can turn the Gamepad API off for itself with a permissions policy
  // (Permissions-Policy: gamepad=()). Chrome's getGamepads() then throws a
  // SecurityError, and the extension must not add gamepads to that page either,
  // so this script does nothing there. Chrome calls the policy object
  // featurePolicy. permissionsPolicy is its newer name.
  const policy = document.permissionsPolicy || document.featurePolicy;
  if (policy && !policy.allowsFeature('gamepad')) return;

  const STATE_EVENT = 'lgfix:state';
  const RUMBLE_EVENT = 'lgfix:rumble';
  const HELLO_EVENT = 'lgfix:hello';
  const READY_EVENT = 'lgfix:ready';
  // Chrome reports a genuine wired Xbox 360 pad with this id, and sites such as
  // Amazon Luna accept it as a standard controller.
  const PAD_ID = 'Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)';
  // Same trigger threshold XInput uses (XINPUT_GAMEPAD_TRIGGER_THRESHOLD = 30).
  const TRIGGER_THRESHOLD = 30 / 255;
  const MAX_EFFECT_MS = 5000;

  // Bit positions in the Xbox 360 button word (report bytes 2 and 3). A copy of
  // BUTTON_BITS in src/xusb.js, because a page script can't import modules.
  const BIT = {
    up: 0, down: 1, left: 2, right: 3, start: 4, back: 5, ls: 6, rs: 7,
    lb: 8, rb: 9, guide: 10, a: 12, b: 13, x: 14, y: 15,
  };
  // W3C standard gamepad button order.
  const STANDARD_ORDER = [
    'a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start',
    'ls', 'rs', 'up', 'down', 'left', 'right', 'guide',
  ];

  const nativeGetGamepads = Navigator.prototype.getGamepads;
  const GAMEPAD_PROTO = Gamepad.prototype;
  const BUTTON_PROTO = GamepadButton.prototype;
  const ACTUATOR_PROTO = GamepadHapticActuator.prototype;
  const EVENT_PROTO = GamepadEvent.prototype;

  const pads = new Map(); // slot from the extension -> { slot, index, raw, snapshot, actuator, effect }

  const ro = (value) => ({ value, enumerable: true });
  const isState = (s) => Array.isArray(s) && s.length === 7 && s.every(Number.isFinite);

  // ---- noticing that the page uses the Gamepad API ----

  let interested = false;

  function markInterest() {
    if (interested) return;
    interested = true;
    watchRealGamepads(pads.size > 0);
    window.dispatchEvent(new CustomEvent(HELLO_EVENT));
  }

  // relay.js may start after this script. It then announces itself, and this
  // script sends the hello again.
  window.addEventListener(READY_EVENT, () => {
    if (interested) window.dispatchEvent(new CustomEvent(HELLO_EVENT));
  });

  // ---- snapshots ----

  function axis(v) {
    return v < 0 ? Math.max(-1, v / 32768) : Math.min(1, v / 32767);
  }

  function makeButton(pressed, value) {
    const b = Object.create(BUTTON_PROTO);
    Object.defineProperties(b, { pressed: ro(pressed), touched: ro(pressed), value: ro(value) });
    return b;
  }

  function buildPad(pad, isConnected) {
    const [bits, lt, rt, lx, ly, rx, ry] = pad.raw;
    const buttons = STANDARD_ORDER.map((name) => {
      if (name === 'lt' || name === 'rt') {
        const v = (name === 'lt' ? lt : rt) / 255;
        return makeButton(v > TRIGGER_THRESHOLD, v);
      }
      const on = ((bits >> BIT[name]) & 1) === 1;
      return makeButton(on, on ? 1 : 0);
    });
    const g = Object.create(GAMEPAD_PROTO);
    Object.defineProperties(g, {
      id: ro(PAD_ID),
      index: ro(pad.index),
      connected: ro(isConnected),
      timestamp: ro(performance.now()),
      mapping: ro('standard'),
      // Standard mapping: negative Y is up, the Xbox 360 report has positive Y up.
      axes: ro(Object.freeze([axis(lx), -axis(ly), axis(rx), -axis(ry)])),
      buttons: ro(Object.freeze(buttons)),
      vibrationActuator: ro(pad.actuator),
    });
    return g;
  }

  let firing = false; // true while fire() dispatches this script's own events

  function fire(type, gamepad) {
    const ev = new Event(type);
    Object.setPrototypeOf(ev, EVENT_PROTO);
    Object.defineProperty(ev, 'gamepad', ro(gamepad));
    firing = true;
    try {
      window.dispatchEvent(ev);
    } finally {
      firing = false;
    }
  }

  // The lowest index that neither a real gamepad nor another virtual pad uses.
  function freeIndex(list, self) {
    const taken = new Set();
    for (const p of pads.values()) if (p !== self) taken.add(p.index);
    for (let i = 0; ; i += 1) if (!list[i] && !taken.has(i)) return i;
  }

  // ---- rumble ----

  function sendRumble(slot, strong, weak) {
    window.dispatchEvent(new CustomEvent(RUMBLE_EVENT, {
      detail: JSON.stringify({ t: 'r', slot, s: strong, w: weak }),
    }));
  }

  function endEffect(pad, result, sendStop) {
    const effect = pad.effect;
    clearTimeout(effect.timer);
    effect.timer = 0;
    if (effect.resolve) {
      const resolve = effect.resolve;
      effect.resolve = null;
      resolve(result);
    }
    if (sendStop) sendRumble(pad.slot, 0, 0);
  }

  const unit = (v) => Math.max(0, Math.min(1, Number(v) || 0));

  function makeActuator(pad) {
    const actuator = Object.create(ACTUATOR_PROTO);
    Object.defineProperties(actuator, {
      type: ro('dual-rumble'),
      effects: ro(Object.freeze(['dual-rumble'])),
      playEffect: ro(function playEffect(type, params = {}) {
        if (type !== 'dual-rumble') {
          return Promise.reject(new DOMException(`Effect "${type}" is not supported.`, 'NotSupportedError'));
        }
        if (pads.get(pad.slot) !== pad) {
          return Promise.reject(new DOMException('The gamepad is not connected.', 'InvalidStateError'));
        }
        endEffect(pad, 'preempted', false);
        const delay = Math.min(MAX_EFFECT_MS, Math.max(0, Number(params.startDelay) || 0));
        const duration = Math.min(MAX_EFFECT_MS - delay, Math.max(0, Number(params.duration) || 0));
        const strong = Math.round(unit(params.strongMagnitude) * 255);
        const weak = Math.round(unit(params.weakMagnitude) * 255);
        return new Promise((resolve) => {
          pad.effect.resolve = resolve;
          pad.effect.timer = setTimeout(() => {
            sendRumble(pad.slot, strong, weak);
            pad.effect.timer = setTimeout(() => endEffect(pad, 'complete', true), duration);
          }, delay);
        });
      }),
      reset: ro(function reset() {
        endEffect(pad, 'preempted', true);
        return Promise.resolve('complete');
      }),
    });
    return actuator;
  }

  // ---- real gamepads next to these ----

  // Chrome gives a real gamepad the lowest index free in its own list, which
  // doesn't include these pads, so a real one can land on an index one of
  // these uses. That pad then moves to a free index, announced as a disconnect
  // and a connect so the page's own list follows it. Games read gamepads by
  // index, and a silent move would leave them reading the real pad as this one.
  function moveAside(pad, list) {
    const before = buildPad(pad, false);
    pad.index = freeIndex(list, pad);
    pad.snapshot = buildPad(pad, true);
    fire('gamepaddisconnected', before);
    fire('gamepadconnected', pad.snapshot);
  }

  // Runs in the capture phase, before the page's own listeners, so the page
  // gets the move events before the real gamepad's connect event. It is added
  // only while these pads exist and the page has asked for gamepads. A gamepad
  // listener makes Chrome check for gamepads on the page continuously, and
  // pages that never use gamepads shouldn't have that cost.
  function onRealConnected(e) {
    if (firing || !e.gamepad) return;
    const list = Array.from(nativeGetGamepads.call(navigator));
    for (const pad of pads.values()) if (pad.index === e.gamepad.index) moveAside(pad, list);
  }

  let watchingReal = false;

  function watchRealGamepads(on) {
    if (on === watchingReal) return;
    watchingReal = on;
    if (on) window.addEventListener('gamepadconnected', onRealConnected, true);
    else window.removeEventListener('gamepadconnected', onRealConnected, true);
  }

  // ---- connect, update, disconnect ----

  function connectPad(slot, raw) {
    const pad = { slot, index: -1, raw, snapshot: null, actuator: null, effect: { timer: 0, resolve: null } };
    pad.actuator = makeActuator(pad);
    // Chrome's own list is read only for a page that already uses the Gamepad
    // API. On any other page, reading it would start Chrome's gamepad polling
    // there. If a real gamepad holds the chosen index, the pad moves aside the
    // first time the page calls getGamepads().
    pad.index = freeIndex(interested ? Array.from(nativeGetGamepads.call(navigator)) : [], pad);
    pads.set(slot, pad);
    watchRealGamepads(interested);
    pad.snapshot = buildPad(pad, true);
    fire('gamepadconnected', pad.snapshot);
  }

  function updatePad(pad, raw) {
    pad.raw = raw;
    pad.snapshot = buildPad(pad, true);
  }

  function disconnectPad(pad) {
    endEffect(pad, 'preempted', false);
    pads.delete(pad.slot);
    watchRealGamepads(interested && pads.size > 0);
    fire('gamepaddisconnected', buildPad(pad, false));
  }

  window.addEventListener(STATE_EVENT, (e) => {
    let m;
    try { m = JSON.parse(e.detail); } catch (_) { return; }
    if (!m) return;
    if (m.t === 'pads' && Array.isArray(m.pads)) {
      const incoming = new Map();
      for (const p of m.pads) if (p && Number.isInteger(p.slot) && isState(p.s)) incoming.set(p.slot, p.s);
      for (const pad of [...pads.values()]) if (!incoming.has(pad.slot)) disconnectPad(pad);
      for (const [slot, raw] of incoming) {
        const pad = pads.get(slot);
        if (pad) updatePad(pad, raw); else connectPad(slot, raw);
      }
    } else if (m.t === 's' && Number.isInteger(m.slot) && isState(m.s)) {
      const pad = pads.get(m.slot);
      if (pad) updatePad(pad, m.s); else connectPad(m.slot, m.s);
    }
  });

  // ---- hooks into the page's Gamepad API use ----

  Object.defineProperty(Navigator.prototype, 'getGamepads', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: function getGamepads() {
      markInterest();
      const native = nativeGetGamepads.call(this);
      if (!pads.size) return native;
      const list = Array.from(native);
      for (const pad of pads.values()) {
        // Normally onRealConnected has already moved it. This handles a real
        // gamepad that appeared without a connect event reaching this script.
        if (list[pad.index]) moveAside(pad, list);
        while (list.length <= pad.index) list.push(null);
        list[pad.index] = pad.snapshot;
      }
      return list;
    },
  });

  // This script deliberately doesn't wrap window.addEventListener to find
  // gamepad listeners. A wrapper would be on the call stack of every listener
  // the page adds, so Chrome would attribute the page's own warnings to this
  // file. An example is an unload handler that the page's permissions policy
  // blocks.
  for (const name of ['ongamepadconnected', 'ongamepaddisconnected']) {
    const d = Object.getOwnPropertyDescriptor(window, name);
    Object.defineProperty(window, name, {
      ...d,
      set(v) {
        markInterest();
        d.set.call(this, v);
      },
    });
  }
})();
