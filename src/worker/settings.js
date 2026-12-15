// Saved settings: the on/off switch and the controllers the user added.
//
// controllers maps a controller's ID (deviceKey in xusb.js) to
// { name, removed }. An added controller stays listed while it is unplugged, so
// the page scripts stay registered and work again when it is plugged back in.
// A removed one keeps Chrome's USB permission (see removeController in
// devices.js), so it stays listed with removed: true and is ignored until it is
// added again in the setup tab. Only this worker writes controllers, so the
// copy in memory is always the current one.

import { log } from './log.js';

export const settings = { paused: false, controllers: {} };

// Fires 'paused' when the on/off switch changes.
export const settingsEvents = new EventTarget();

export const settingsReady = chrome.storage.local.get(settings).then((saved) => {
  Object.assign(settings, saved);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.paused) {
    settings.paused = changes.paused.newValue;
    log(settings.paused ? 'turned off' : 'turned on');
    settingsEvents.dispatchEvent(new Event('paused'));
  }
});

export const isRemoved = (key) => key in settings.controllers && settings.controllers[key].removed;

export const addedControllers = () => Object.entries(settings.controllers).filter(([, c]) => !c.removed);

function saveControllers(next) {
  settings.controllers = next;
  return chrome.storage.local.set({ controllers: next });
}

export function rememberController(key, name) {
  if (settings.controllers[key]) return Promise.resolve();
  return saveControllers({ ...settings.controllers, [key]: { name, removed: false } });
}

// Does nothing for a controller that isn't saved yet. rememberController saves
// it when it is first opened.
export function setRemoved(key, removed) {
  const current = settings.controllers[key];
  if (!current || current.removed === removed) return Promise.resolve();
  return saveControllers({ ...settings.controllers, [key]: { ...current, removed } });
}
