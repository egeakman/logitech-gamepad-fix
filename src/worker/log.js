// The diagnostics log behind the panel's "Something not working?" section. It
// is kept in chrome.storage.session because Chrome stops the worker when it is
// idle, and a bug report needs the lines from before the restart too.

const LOG_LIMIT = 200;
const SAVE_DELAY_MS = 1000;

const lines = [];
let saveTimer = 0;

function trim() {
  if (lines.length > LOG_LIMIT) lines.splice(0, lines.length - LOG_LIMIT);
}

export function log(text) {
  const line = `${new Date().toISOString().slice(11, 23)} ${text}`;
  console.log('[gamepad-fix]', line);
  lines.push(line);
  trim();
  if (!saveTimer) {
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      chrome.storage.session.set({ log: lines });
    }, SAVE_DELAY_MS);
  }
}

export const logText = () => lines.join('\n');

chrome.storage.session.get('log').then(({ log: saved }) => {
  if (!Array.isArray(saved)) return;
  lines.unshift(...saved);
  trim();
});
