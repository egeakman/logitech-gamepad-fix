// A connection to the background worker for extension pages. The worker stops
// when it has been idle with no controller open, which closes the port, so the
// page reconnects and the worker answers with a fresh status. A hidden page has
// no connection. Otherwise a setup tab left open in the background would start
// the worker again every time it stops, and get all input while the user plays.

const PORT_NAME = 'lgfix-panel';
const RECONNECT_MS = 500;

export function connectToWorker(onMessage) {
  let port = null;
  const open = () => {
    if (port || document.visibilityState !== 'visible') return;
    port = chrome.runtime.connect({ name: PORT_NAME });
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => {
      port = null;
      setTimeout(open, RECONNECT_MS);
    });
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      open();
    } else if (port) {
      port.disconnect();
      port = null;
    }
  });
  open();
  return {
    post(m) {
      open();
      port.postMessage(m);
    },
  };
}
