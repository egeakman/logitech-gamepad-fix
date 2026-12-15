// Talks to an Xbox 360-style controller directly, outside Chrome, through the
// same WebUSB calls the extension makes and the same protocol code
// (src/xusb.js). Use it to check a controller the extension doesn't handle
// well, and attach the output to a bug report.
//
// Turn the extension off first (the switch in its toolbar panel), or quit
// Chrome, because only one program can use the controller at a time.
//
//   pnpm probe                   start the first Xbox 360-style controller found
//   pnpm probe --list            only list the controllers found, without opening them
//   pnpm probe --id 046d:c21f    a specific vendor:product ID
//   pnpm probe --seconds 30      read input for longer (default 15)

import { parseArgs } from 'node:util';
import { usb } from 'usb';
import {
  INIT_SETUP, INIT_LENGTH, describeDevice, findXusbInterface, hex, hex4, looksLikeXusbPad, parseReport, rumblePacket,
} from '../src/xusb.js';

const { values: opts } = parseArgs({
  options: {
    list: { type: 'boolean', default: false },
    id: { type: 'string' },
    seconds: { type: 'string', default: '15' },
  },
});

const MAX_PRINTED = 60;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function findController() {
  const devices = (await usb.getDevices()).filter((d) => {
    if (!opts.id) return looksLikeXusbPad(d);
    return `${hex4(d.vendorId)}:${hex4(d.productId)}` === opts.id.toLowerCase();
  });
  if (opts.list) {
    for (const d of devices) console.log(describeDevice(d), d.serialNumber ? 'with serial' : 'no serial');
    if (!devices.length) console.log('No Xbox 360-style controller found.');
    process.exit(0);
  }
  return devices[0];
}

// WebUSB transfers have no timeout, so each read races against the deadline,
// and closing the device cancels the last one.
async function readFor(device, endpoint, seconds) {
  console.log(`\nReading for ${seconds} s. Press buttons and move the sticks now.`);
  const deadline = Date.now() + seconds * 1000;
  let pending = null;
  let count = 0;
  while (Date.now() < deadline) {
    pending ??= device.transferIn(endpoint.endpointNumber, endpoint.packetSize);
    const result = await Promise.race([pending, sleep(deadline - Date.now()).then(() => null)]);
    if (!result) break;
    pending = null;
    if (result.status !== 'ok' || !result.data) continue;
    count += 1;
    if (count <= MAX_PRINTED) {
      const state = parseReport(result.data);
      console.log(`  ${hex(result.data)}${state ? `   buttons ${hex4(state[0])} lt ${state[1]} rt ${state[2]} sticks ${state.slice(3).join(' ')}` : ''}`);
    }
  }
  console.log(`  ${count} reports`);
}

async function write(device, endpoint, bytes, label) {
  if (!endpoint) {
    console.log(`  ${label}: no OUT endpoint`);
    return;
  }
  try {
    await device.transferOut(endpoint.endpointNumber, bytes);
    console.log(`  ${label}: sent ${hex(bytes)}`);
  } catch (e) {
    console.log(`  ${label}: failed: ${e.name}: ${e.message}`);
  }
}

const device = await findController();
if (!device) {
  console.error('No controller found. Check that it is plugged in and, on Logitech pads, that the switch is on X.');
  process.exit(1);
}
console.log(describeDevice(device));

await device.open();
if (device.configuration === null) await device.selectConfiguration(1);
const found = findXusbInterface(device.configuration);
if (!found) {
  console.error('This device has no Xbox 360 interface (class FF, subclass 5D, protocol 01).');
  await device.close();
  process.exit(1);
}
const { iface, alt } = found;
await device.claimInterface(iface.interfaceNumber);
const epIn = alt.endpoints.find((e) => e.direction === 'in');
const epOut = alt.endpoints.find((e) => e.direction === 'out');
console.log(`Claimed interface ${iface.interfaceNumber}. IN ${epIn.endpointNumber}, OUT ${epOut ? epOut.endpointNumber : 'none'}`);

try {
  try {
    const r = await device.controlTransferIn({ ...INIT_SETUP, index: iface.interfaceNumber }, INIT_LENGTH);
    console.log(`  start request reply: ${r.status} ${r.data ? hex(r.data) : ''}`);
  } catch (e) {
    console.log(`  start request failed: ${e.name}: ${e.message}`);
  }

  await readFor(device, epIn, Number(opts.seconds) || 15);

  await write(device, epOut, rumblePacket(128, 128), 'rumble on');
  await sleep(500);
  await write(device, epOut, rumblePacket(0, 0), 'rumble off');
} finally {
  await device.releaseInterface(iface.interfaceNumber).catch(() => {});
  await device.close().catch(() => {});
}
process.exit(0);
