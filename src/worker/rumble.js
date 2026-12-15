// Rumble for open controllers. A pad object (see devices.js) carries
// rumble: { pending, busy, owner }, where owner is the page port that started
// the current effect.

import { rumblePacket } from '../xusb.js';
import { log } from './log.js';

const TEST_STRENGTH = 160;
const TEST_MS = 400;

const clampByte = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));

// Only the newest value matters, so values that arrive while a write is still
// running replace each other, and only the last one is written.
function setRumble(pad, strong, weak) {
  if (pad.status !== 'ready' || !pad.epOut) return;
  pad.rumble.pending = [clampByte(strong), clampByte(weak)];
  if (!pad.rumble.busy) pump(pad);
}

async function pump(pad) {
  pad.rumble.busy = true;
  while (pad.rumble.pending && pad.status === 'ready') {
    const [s, w] = pad.rumble.pending;
    pad.rumble.pending = null;
    try {
      await pad.device.transferOut(pad.epOut, rumblePacket(s, w));
    } catch (e) {
      log(`rumble write failed: ${e.name}: ${e.message}`); // a later write may still work
    }
  }
  pad.rumble.busy = false;
}

export function rumbleFrom(owner, pad, strong, weak) {
  pad.rumble.owner = strong || weak ? owner : null;
  setRumble(pad, strong, weak);
}

// A page that closes or is hidden must not leave a motor running.
export function releaseRumble(owner, pads) {
  for (const pad of pads) {
    if (pad.rumble.owner !== owner) continue;
    pad.rumble.owner = null;
    setRumble(pad, 0, 0);
  }
}

export function testRumble(pad) {
  setRumble(pad, TEST_STRENGTH, TEST_STRENGTH);
  setTimeout(() => setRumble(pad, 0, 0), TEST_MS);
}
