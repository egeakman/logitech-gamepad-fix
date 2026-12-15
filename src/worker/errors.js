// Turns a failure to start a controller into advice the user can act on.

import { MAX_PADS, NATIVE_VENDOR_IDS } from '../xusb.js';

// Failures this extension detects itself, as opposed to WebUSB errors.
export const padError = (reason, message) => Object.assign(new Error(message), { reason });

// Only WebUSB's own failures to open or claim mean that something else holds
// the device. Other errors (a state error, a lost device object) get their own
// text, so the advice matches what happened.
export function explainOpenError(device, e) {
  if (e.reason === 'tooMany') return `Only ${MAX_PADS} controllers can be used at once.`;
  if (NATIVE_VENDOR_IDS.has(device.vendorId)) {
    return 'Chrome already supports this controller, so it works without this extension.';
  }
  if (e.name === 'NotFoundError') {
    return 'Chrome lost track of this controller. Unplug its receiver, plug it back in, and try again.';
  }
  if (e.name === 'SecurityError' || /unable to (claim|open)|access denied|busy/i.test(e.message)) {
    return 'Another app, such as Steam, is using this controller. Quit that app, then unplug the receiver and plug it back in.';
  }
  return "This controller didn't start. Unplug its receiver, plug it back in, and try again.";
}

// The exact WebUSB error, shown under the advice and in bug reports.
export const errorDetail = (e) => (e.reason ? '' : `${e.name}: ${e.message}`);
