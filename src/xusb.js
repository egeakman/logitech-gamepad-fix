// Xbox 360 wired controller protocol ("XUSB"), used by the Logitech F310, F510
// and F710 in X mode and by many other third-party pads. Report layout and
// packets follow Linux's xpad driver (drivers/input/joystick/xpad.c).

const XUSB_CLASS = 0xff;
const XUSB_SUBCLASS = 0x5d;
const XUSB_PROTOCOL = 0x01;

// Matches Chrome's own limit (kItemsLengthCap in Chromium's
// device/gamepad/public/cpp/gamepads.h). Many games only read gamepad indexes
// 0 to 3, so those games may ignore pads past the fourth.
export const MAX_PADS = 8;

// What Chrome's device list shows: every controller with this USB interface,
// which the Logitech ones have only in X mode.
export const DEVICE_FILTERS = [
  { classCode: XUSB_CLASS, subclassCode: XUSB_SUBCLASS, protocolCode: XUSB_PROTOCOL },
];

const MODEL_NAMES = {
  '046d:c21d': 'Logitech F310',
  '046d:c21e': 'Logitech F510',
  '046d:c21f': 'Logitech F710',
};

// Chrome's built-in Xbox driver on Mac (device/gamepad/xbox_data_fetcher_mac.cc)
// opens Microsoft's pads itself. Used only to explain why this extension can't
// open such a pad.
export const NATIVE_VENDOR_IDS = new Set([0x045e]);

// Bit positions in the report's 16-bit button word. Bit 11 is unused.
// src/page/shim.js has a copy, so change both.
export const BUTTON_BITS = {
  up: 0, down: 1, left: 2, right: 3, start: 4, back: 5, ls: 6, rs: 7,
  lb: 8, rb: 9, guide: 10, a: 12, b: 13, x: 14, y: 15,
};

// Sent to every Xbox 360 type pad by xpad_start_input() in Linux. xpad says some
// third-party pads need it to finish initialization. The F710 answers it and
// keeps working. The sender adds index, the interface number.
export const INIT_SETUP = {
  requestType: 'vendor',
  recipient: 'interface',
  request: 0x01,
  value: 0x0100,
};
export const INIT_LENGTH = 20;

export const hex4 = (n) => n.toString(16).padStart(4, '0');

// USB bytes as text for logs and bug reports, such as "00 14 00 10". Takes a
// DataView or a typed array.
export const hex = (bytes) => Array.from(
  new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
  (b) => b.toString(16).padStart(2, '0'),
).join(' ');

// The ID a controller is saved under. Controllers without a serial number
// share it with every controller of the same model. Chrome offers no other way
// to tell them apart after a replug, so they are added and removed together.
export function deviceKey(d) {
  return `${hex4(d.vendorId)}:${hex4(d.productId)}:${d.serialNumber || ''}`;
}

export function describeDevice(d) {
  const cfg = d.configuration ? d.configuration.configurationValue : 'none';
  return `${hex4(d.vendorId)}:${hex4(d.productId)} "${d.productName || '?'}" config=${cfg}`;
}

export function modelName(d) {
  return MODEL_NAMES[`${hex4(d.vendorId)}:${hex4(d.productId)}`] || d.productName || 'Controller';
}

function isXusbAlternate(a) {
  return a.interfaceClass === XUSB_CLASS &&
    a.interfaceSubclass === XUSB_SUBCLASS &&
    a.interfaceProtocol === XUSB_PROTOCOL;
}

export function looksLikeXusbPad(d) {
  return d.configurations.some((c) =>
    c.interfaces.some((i) => i.alternates.some(isXusbAlternate)));
}

export function findXusbInterface(configuration) {
  for (const iface of configuration.interfaces) {
    const alt = iface.alternates.find(isXusbAlternate);
    if (alt) return { iface, alt };
  }
  return null;
}

// Input report: [0]=0x00, [1]=0x14 (length), [2..3]=buttons, [4]=LT, [5]=RT,
// [6..13]=LX, LY, RX, RY as little-endian int16 with Y positive = up. Bytes 14
// to 19 are not used. The F710 puts b4 00 55 00 there, where genuine pads send
// zeros. Other message types, such as LED status, return null.
export function parseReport(dataView) {
  if (dataView.byteLength < 14) return null;
  if (dataView.getUint8(0) !== 0x00 || dataView.getUint8(1) < 0x14) return null;
  return [
    dataView.getUint8(2) | (dataView.getUint8(3) << 8),
    dataView.getUint8(4),
    dataView.getUint8(5),
    dataView.getInt16(6, true),
    dataView.getInt16(8, true),
    dataView.getInt16(10, true),
    dataView.getInt16(12, true),
  ];
}

export function sameState(a, b) {
  return !!a && !!b && a.every((v, i) => v === b[i]);
}

// strong drives the left (low frequency) motor, weak the right one, 0 to 255.
export function rumblePacket(strong, weak) {
  return new Uint8Array([0x00, 0x08, 0x00, strong & 0xff, weak & 0xff, 0x00, 0x00, 0x00]);
}

// There is deliberately no LED packet (01 03 xx). In a raw USB test the F710
// sent no input reports after 01 03 06, and it has no player-number lights.
