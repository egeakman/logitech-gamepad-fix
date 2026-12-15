import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVICE_FILTERS, BUTTON_BITS, parseReport, rumblePacket, looksLikeXusbPad, findXusbInterface,
  deviceKey, modelName, sameState,
} from '../src/xusb.js';

const report = (hex) => new DataView(Uint8Array.from(hex.split(' ').map((b) => parseInt(b, 16))).buffer);

// Input reports read from a real Logitech F710 in X mode over WebUSB.
const F710 = {
  idle: '00 14 00 00 00 00 80 00 80 00 80 00 80 00 b4 00 55 00 00 00',
  a: '00 14 00 10 00 00 80 00 80 00 80 00 80 00 b4 00 55 00 00 00',
  b: '00 14 00 20 00 00 80 00 80 00 80 00 80 00 b4 00 55 00 00 00',
  x: '00 14 00 40 00 00 80 00 80 00 80 00 80 00 b4 00 55 00 00 00',
  rb: '00 14 00 02 00 00 80 00 80 00 80 00 80 00 b4 00 55 00 00 00',
  rt: '00 14 00 00 00 32 80 00 80 00 80 00 80 00 b4 00 55 00 00 00',
};

// The F710 descriptor as macOS and WebUSB report it: one FF/5D/01 interface
// with interrupt IN 0x81 and OUT 0x02. The serial number is made up.
const f710Device = {
  vendorId: 0x046d,
  productId: 0xc21f,
  productName: 'Wireless Gamepad F710',
  serialNumber: '00000001',
  configurations: [{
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
  }],
};

const bit = (name) => 1 << BUTTON_BITS[name];

test('idle report: no buttons, centered sticks', () => {
  assert.deepEqual(parseReport(report(F710.idle)), [0, 0, 0, 128, 128, 128, 128]);
});

test('face buttons and bumpers map to their bits', () => {
  assert.equal(parseReport(report(F710.a))[0], bit('a'));
  assert.equal(parseReport(report(F710.b))[0], bit('b'));
  assert.equal(parseReport(report(F710.x))[0], bit('x'));
  assert.equal(parseReport(report(F710.rb))[0], bit('rb'));
});

test('right trigger is analog', () => {
  const [, lt, rt] = parseReport(report(F710.rt));
  assert.equal(lt, 0);
  assert.equal(rt, 0x32);
});

test('stick axes are signed little-endian', () => {
  const s = parseReport(report('00 14 00 00 00 00 00 80 ff 7f 01 00 ff ff 00 00 00 00 00 00'));
  assert.deepEqual(s.slice(3), [-32768, 32767, 1, -1]);
});

test('non-input messages and short packets are ignored', () => {
  assert.equal(parseReport(report('01 03 0e')), null);
  assert.equal(parseReport(report('02 03 00 00 00 00 00 00 00 00 00 00 00 00')), null);
  assert.equal(parseReport(report('00 14 00 10')), null);
});

test('rumble packet layout', () => {
  assert.deepEqual([...rumblePacket(255, 16)], [0x00, 0x08, 0x00, 0xff, 0x10, 0x00, 0x00, 0x00]);
});

test('F710 descriptor is recognized and its interface found', () => {
  assert.equal(looksLikeXusbPad(f710Device), true);
  const found = findXusbInterface(f710Device.configurations[0]);
  assert.equal(found.iface.interfaceNumber, 0);
  assert.deepEqual(found.alt.endpoints.map((e) => e.endpointNumber), [1, 2]);
});

test('a HID-only device is not treated as a pad', () => {
  const hid = { configurations: [{ interfaces: [{ alternates: [{ interfaceClass: 0x03, interfaceSubclass: 0, interfaceProtocol: 0 }] }] }] };
  assert.equal(looksLikeXusbPad(hid), false);
});

test('names and keys', () => {
  assert.equal(modelName(f710Device), 'Logitech F710');
  assert.equal(modelName({ vendorId: 0x1234, productId: 0x5678, productName: 'Some Pad' }), 'Some Pad');
  assert.equal(deviceKey(f710Device), '046d:c21f:00000001');
});

test('the device list shows every controller with the Xbox 360 interface', () => {
  assert.deepEqual(DEVICE_FILTERS, [{ classCode: 0xff, subclassCode: 0x5d, protocolCode: 0x01 }]);
});

test('sameState', () => {
  assert.equal(sameState([1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5, 6, 7]), true);
  assert.equal(sameState([1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5, 6, 8]), false);
  assert.equal(sameState(null, [0, 0, 0, 0, 0, 0, 0]), false);
});
