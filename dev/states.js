// The fake data behind dev/preview.html. Plain data, so both the browser
// preview and scripts/screenshots.js (in Node) read the same list of states.

const A = 1 << 12;
const B = 1 << 13;
const RB = 1 << 9;
const UP = 1 << 0;

const ANOTHER_APP = 'Another app, such as Steam, is using this controller. Quit that app, then unplug the receiver and plug it back in.';

const f710 = (over = {}) => ({
  id: 'p1',
  key: '046d:c21f:00000001',
  name: 'Logitech F710',
  slot: 0,
  status: 'ready',
  error: '',
  errorDetail: '',
  state: [A | RB | UP, 0, 150, 12000, 24000, -6000, 0],
  canRumble: true,
  ...over,
});

const f310 = (over = {}) => f710({ id: 'p2', key: '046d:c21d:', name: 'Logitech F310', slot: 1, state: [B, 255, 0, 0, 0, 0, 0], ...over });

export const LOG = [
  'Logitech Gamepad Fix for Mac 1.0.0',
  'Browser Google Chrome 159.0.8154.58',
  'Platform macOS 27.3.0',
  '',
  '10:12:01.200 worker started, version 1.0.0',
  '10:12:01.240 opening 046d:c21f "Wireless Gamepad F710" config=none',
  '10:12:01.290 init request: ok 00 14 ff f7 ff ff c0 ff c0 ff c0 ff c0 ff 00 00 00 00 01 00',
  '10:12:01.291 ready: Logitech F710 as controller 1, IN 1, OUT 2',
].join('\n');

export const PANEL_STATES = {
  empty: { pads: [] },
  connected: { pads: [f710()], tabs: [1] },
  two: { pads: [f710(), f310()], tabs: [1] },
  error: {
    pads: [f710({
      status: 'error', slot: -1, canRumble: false, error: ANOTHER_APP,
      errorDetail: 'NetworkError: Unable to claim interface.',
    })],
  },
  absent: { pads: [f710({ id: 'added:1', status: 'absent', slot: -1, state: null, canRumble: false })] },
  paused: { pads: [], paused: true },
  siteoff: { pads: [f710()], disabledSites: ['https://luna.amazon.pl'] },
  notweb: { pads: [f710()], url: 'chrome://newtab/' },
  windows: { pads: [], platform: 'Windows' },
  help: { pads: [f710()], tabs: [1], openHelp: true },
};

// pads: the status when the page opens. paired: the result after choosing a
// controller, or null when the user closes Chrome's list without choosing.
// later: a status that arrives after that result.
export const SETUP_STATES = {
  new: { pads: [] },
  cancel: { pads: [], choose: true, paired: null },
  error: { pads: [], choose: true, paired: [f710({ status: 'error', slot: -1, error: ANOTHER_APP })] },
  recovered: {
    pads: [], choose: true, paired: [f710({ status: 'error', slot: -1, error: ANOTHER_APP })], later: [f710()],
  },
  success: { pads: [], choose: true, paired: [f710()] },
  existing: { pads: [f710(), f310({ id: 'added:b', status: 'absent', slot: -1 })] },
  off: { pads: [], paused: true },
};
