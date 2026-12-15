// Finds, opens, reads, closes and removes the controllers.
//
// Each open controller is a pad object. Its id is unique for this worker's
// lifetime, so two identical controllers without serial numbers still get
// their own live drawing and test rumble. Its key is the saved ID (deviceKey).
//
// padEvents fires 'change' when a pad opens, closes or fails, and 'input'
// (detail: the pad) when a pad's buttons, triggers or sticks change.

import {
  MAX_PADS, INIT_SETUP, INIT_LENGTH,
  deviceKey, describeDevice, modelName, looksLikeXusbPad, findXusbInterface, parseReport, sameState, rumblePacket, hex,
} from '../xusb.js';
import { log } from './log.js';
import { settings, settingsReady, isRemoved, rememberController, setRemoved } from './settings.js';
import { padError, explainOpenError, errorDetail } from './errors.js';
import { syncPageScripts } from './page-scripts.js';

const RAW_LOG_LIMIT = 8; // first transfers after each open, logged in hex for bug reports
const RETRY_ERRORED_MS = 5000;
const STOP_WAIT_MS = 200;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export const padEvents = new EventTarget();
const changed = () => padEvents.dispatchEvent(new Event('change'));

const pads = new Map(); // USBDevice -> pad
let nextId = 1;

export const allPads = () => [...pads.values()];
export const readyPads = () => allPads().filter((p) => p.status === 'ready');
export const padById = (id) => allPads().find((p) => p.id === id);

// Checks, removal and turning off run one at a time, so a check can never
// reopen a controller that is being removed or closed.
let taskChain = Promise.resolve();

function runTask(task) {
  const run = taskChain.then(task).catch((e) => log(`device task failed: ${e.name}: ${e.message}`));
  taskChain = run;
  return run;
}

// A call made while a check runs gets a fresh check afterwards, because the
// user may have granted a device after the running check listed them. Calls
// made while a check is waiting share that check.
let checkWaiting = null;

export function ensureDevices(reason) {
  if (checkWaiting) return checkWaiting;
  checkWaiting = runTask(() => {
    checkWaiting = null;
    return check(reason);
  });
  return checkWaiting;
}

async function check(reason) {
  await settingsReady;
  const devices = (await navigator.usb.getDevices())
    .filter((d) => looksLikeXusbPad(d) && !isRemoved(deviceKey(d)));
  if (reason !== 'page') log(`device check (${reason}): ${devices.length} pad(s) available`);
  for (const [d, pad] of pads) {
    if (!devices.includes(d)) await closePad(pad, 'no longer available');
  }
  if (!settings.paused) {
    for (const d of devices) {
      const pad = pads.get(d);
      if (pad && pad.status !== 'error') continue;
      if (pad && Date.now() - pad.lastAttempt < RETRY_ERRORED_MS) continue;
      await openPad(d);
    }
  }
  await syncPageScripts();
  changed();
}

// ---- open, read, close ----

function freeSlot() {
  const used = new Set(allPads().filter((p) => p.slot >= 0).map((p) => p.slot));
  for (let i = 0; i < MAX_PADS; i += 1) if (!used.has(i)) return i;
  return -1;
}

function newPad(d) {
  return {
    id: `p${nextId++}`,
    device: d,
    key: deviceKey(d),
    name: modelName(d),
    slot: -1,
    status: 'opening',
    error: '',
    errorDetail: '',
    state: null,
    epIn: 0,
    epOut: 0,
    packetSize: 0,
    rawLogged: 0,
    lastAttempt: 0,
    rumble: { pending: null, busy: false, owner: null },
  };
}

async function openPad(d) {
  let pad = pads.get(d);
  if (!pad) {
    pad = newPad(d);
    pads.set(d, pad);
  }
  Object.assign(pad, { status: 'opening', error: '', errorDetail: '', lastAttempt: Date.now() });
  await rememberController(pad.key, pad.name);
  log(`opening ${describeDevice(d)}`);
  try {
    if (pad.slot < 0) pad.slot = freeSlot();
    if (pad.slot < 0) throw padError('tooMany', `more than ${MAX_PADS} pads`);
    if (!d.opened) await d.open();
    if (d.configuration === null) await d.selectConfiguration(1);
    const { iface, alt } = findXusbInterface(d.configuration);
    await claimInterface(d, iface.interfaceNumber);
    if (alt.alternateSetting !== 0) {
      await d.selectAlternateInterface(iface.interfaceNumber, alt.alternateSetting);
    }
    const inEp = alt.endpoints.find((e) => e.direction === 'in');
    const outEp = alt.endpoints.find((e) => e.direction === 'out');
    if (!inEp) throw new Error('no input endpoint on the Xbox 360 interface');
    pad.epIn = inEp.endpointNumber;
    pad.packetSize = inEp.packetSize;
    pad.epOut = outEp ? outEp.endpointNumber : 0;
    await sendInitRequest(d, iface.interfaceNumber);
    pad.status = 'ready';
    pad.rawLogged = 0;
    log(`ready: ${pad.name} as controller ${pad.slot + 1}, IN ${pad.epIn}, OUT ${pad.epOut || 'none'}`);
    changed();
    readLoop(pad);
  } catch (e) {
    Object.assign(pad, { status: 'error', error: explainOpenError(d, e), errorDetail: errorDetail(e), slot: -1 });
    log(`open failed: ${e.name}: ${e.message}`);
    try { if (d.opened) await d.close(); } catch (_) { /* already closed */ }
    changed();
  }
}

// A claim can fail for a moment right after the same interface was released,
// for example when a controller is removed and added again. A few short
// retries tell a brief failure apart from another app that holds the controller.
const CLAIM_RETRIES = 3;
const CLAIM_RETRY_MS = 400;

async function claimInterface(d, number) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await d.claimInterface(number);
      return;
    } catch (e) {
      if (attempt >= CLAIM_RETRIES || e.name !== 'NetworkError') throw e;
      log(`claim failed (${e.message}), retrying`);
      await sleep(CLAIM_RETRY_MS);
    }
  }
}

async function sendInitRequest(d, interfaceNumber) {
  try {
    const r = await d.controlTransferIn({ ...INIT_SETUP, index: interfaceNumber }, INIT_LENGTH);
    log(`init request: ${r.status}${r.data ? ` ${hex(r.data)}` : ''}`);
  } catch (e) {
    log(`init request failed, continuing: ${e.name}: ${e.message}`);
  }
}

async function readLoop(pad) {
  const d = pad.device;
  while (pads.get(d) === pad && pad.status === 'ready') {
    let r;
    try {
      r = await d.transferIn(pad.epIn, pad.packetSize);
    } catch (e) {
      if (pad.status === 'ready') {
        log(`read failed for ${pad.name}: ${e.name}: ${e.message}`);
        // Queued, so that no check opens the controller while it is closing.
        await runTask(() => closePad(pad, 'read error'));
        // The controller is still plugged in, so no plug-in event follows and
        // nothing else would open it again. The wait prevents a tight loop
        // when every read fails.
        setTimeout(() => ensureDevices('read error'), RETRY_ERRORED_MS);
      }
      return;
    }
    if (pad.rawLogged < RAW_LOG_LIMIT) {
      pad.rawLogged += 1;
      log(`in ${r.status} ${r.data ? hex(r.data) : '(no data)'}`);
    }
    if (r.status === 'stall') {
      try { await d.clearHalt('in', pad.epIn); } catch (_) { /* the next read retries */ }
      continue;
    }
    if (r.status !== 'ok' || !r.data) continue;
    const s = parseReport(r.data);
    if (!s || sameState(s, pad.state)) continue;
    pad.state = s;
    padEvents.dispatchEvent(new CustomEvent('input', { detail: pad }));
  }
}

// The rumble packet has no duration, so a pad keeps its motors at the last
// speed it was sent. Closing a pad during rumble (turning off, removing) must
// stop them, because the page's own stop is ignored once the pad is closed. USB
// writes have no time limit, so a pad that never accepts the stop is closed
// anyway after a short wait.
async function closePad(pad, why) {
  if (pads.get(pad.device) !== pad) return;
  pads.delete(pad.device);
  pad.status = 'closed';
  log(`closed ${pad.name}: ${why}`);
  if (pad.device.opened && pad.epOut) {
    const stop = pad.device.transferOut(pad.epOut, rumblePacket(0, 0)).catch(() => { /* unplugged */ });
    await Promise.race([stop, sleep(STOP_WAIT_MS)]);
  }
  try { if (pad.device.opened) await pad.device.close(); } catch (_) { /* unplugged */ }
  changed();
}

export function unplugged(device) {
  const pad = pads.get(device);
  if (pad) closePad(pad, 'unplugged');
}

// ---- actions from the panel, the setup tab and the on/off switch ----

export function turnOff() {
  return runTask(async () => {
    for (const pad of allPads()) await closePad(pad, 'turned off');
    await syncPageScripts();
    changed();
  });
}

// Deliberately doesn't call USBDevice.forget(). Chromium keeps a forgotten
// device object in a cache for each worker (https://crbug.com/443361683) and
// returns that object when the controller is added again. Its open() then fails
// with "The device was disconnected" until the receiver is replugged or the
// worker restarts. Keeping the permission makes adding the controller again
// reliable.
export function removeController(key) {
  return runTask(async () => {
    await setRemoved(key, true);
    for (const pad of allPads()) if (pad.key === key) await closePad(pad, 'removed');
    log('controller removed');
    await syncPageScripts();
    changed();
  });
}

// A controller chosen in the setup tab is wanted again, even if it was removed
// or failed a moment ago. The setup tab's message can be what started this
// worker, so the saved settings may not be loaded yet.
export async function addController(key) {
  await settingsReady;
  await setRemoved(key, false);
  for (const pad of allPads()) if (pad.key === key) pad.lastAttempt = 0;
  return ensureDevices('added');
}

export function retryFailed() {
  for (const pad of allPads()) if (pad.status === 'error') pad.lastAttempt = 0;
  return ensureDevices('retry');
}
