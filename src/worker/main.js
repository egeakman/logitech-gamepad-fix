// The extension's background worker, which opens and reads the controllers.
// This file passes USB events, settings changes and new connections to the
// modules that handle them.
//
// An open USB device keeps the worker running, so no window has to stay open.
// requestDevice() is not available in a worker, so the setup tab asks for each
// device, and the worker opens every device it may use.

import { looksLikeXusbPad, describeDevice } from '../xusb.js';
import { openSetupTab } from '../ui/setup-tab.js';
import { log } from './log.js';
import { settings, settingsEvents } from './settings.js';
import { padEvents, ensureDevices, addController, turnOff, unplugged } from './devices.js';
import { onConnect, broadcastPads, sendInput, publish, currentStatus } from './ports.js';

padEvents.addEventListener('change', () => {
  broadcastPads();
  publish();
});
padEvents.addEventListener('input', (e) => sendInput(e.detail));

settingsEvents.addEventListener('paused', () => {
  if (settings.paused) turnOff();
  else ensureDevices('turned on');
});

chrome.runtime.onConnect.addListener(onConnect);

chrome.runtime.onMessage.addListener((m, _sender, sendResponse) => {
  if (m.t !== 'paired') return false;
  addController(m.key).then(() => sendResponse(currentStatus()));
  return true;
});

// Added at the top level, so that Chrome starts a stopped worker when a
// controller is plugged in.
navigator.usb.addEventListener('connect', (e) => {
  if (!looksLikeXusbPad(e.device)) return;
  log(`plugged in: ${describeDevice(e.device)}`);
  ensureDevices('plugged in');
});

navigator.usb.addEventListener('disconnect', (e) => unplugged(e.device));

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') openSetupTab();
});

// An onStartup listener makes Chrome start this worker at launch, so controllers
// that are already plugged in reconnect before any page asks for them.
chrome.runtime.onStartup.addListener(() => {});

log(`worker started, version ${chrome.runtime.getManifest().version}`);
ensureDevices('start');
