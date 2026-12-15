// The scripts that run in web pages (src/page/). They are registered only
// while at least one controller has been added and the extension is on, so
// nothing is injected anywhere before setup or while the extension is off.

import { log } from './log.js';
import { settings, settingsReady, addedControllers } from './settings.js';

const PAGE_SCRIPTS = [
  {
    id: 'lgfix-shim',
    js: ['src/page/shim.js'],
    matches: ['<all_urls>'],
    allFrames: true,
    matchOriginAsFallback: true,
    runAt: 'document_start',
    world: 'MAIN',
  },
  {
    id: 'lgfix-relay',
    js: ['src/page/relay.js'],
    matches: ['<all_urls>'],
    allFrames: true,
    matchOriginAsFallback: true,
    runAt: 'document_start',
  },
];

let queue = Promise.resolve();

export function syncPageScripts() {
  queue = queue.then(sync).catch((e) => log(`page script update failed: ${e.message}`));
  return queue;
}

async function sync() {
  await settingsReady;
  const want = !settings.paused && addedControllers().length > 0;
  const ids = PAGE_SCRIPTS.map((s) => s.id);
  const current = await chrome.scripting.getRegisteredContentScripts({ ids });
  if (want && current.length !== ids.length) {
    if (current.length) await chrome.scripting.unregisterContentScripts({ ids: current.map((s) => s.id) });
    await chrome.scripting.registerContentScripts(PAGE_SCRIPTS);
    log('page scripts on');
    injectIntoOpenTabs();
  } else if (!want && current.length) {
    await chrome.scripting.unregisterContentScripts({ ids: current.map((s) => s.id) });
    log('page scripts off');
  }
}

// Registered scripts only reach pages loaded afterwards. Pages that are already
// open get them now, so a game tab works without a reload. Both scripts guard
// against running twice. No tab waits for another, because Chrome never answers
// for a page that is stuck.
async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'], discarded: false });
  for (const tab of tabs) injectInto(tab.id);
}

async function injectInto(tabId) {
  for (const s of PAGE_SCRIPTS) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: s.js,
        world: s.world || 'ISOLATED',
        injectImmediately: true,
      });
    } catch (_) {
      // Some pages, such as the Chrome Web Store, never allow extension scripts.
    }
  }
}
