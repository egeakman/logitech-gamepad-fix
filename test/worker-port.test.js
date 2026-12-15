import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectToWorker } from '../src/ui/worker-port.js';

test('a page is connected to the worker only while it is visible', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const doc = new EventTarget();
  const ports = [];
  globalThis.document = doc;
  globalThis.chrome = {
    runtime: {
      connect() {
        const port = {
          open: true,
          onMessage: { addListener() {} },
          onDisconnect: { addListener: (fn) => { port.drop = () => { port.open = false; fn(); }; } },
          disconnect() { port.open = false; },
        };
        ports.push(port);
        return port;
      },
    },
  };
  const show = (state) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  const open = () => ports.filter((p) => p.open).length;

  doc.visibilityState = 'visible';
  connectToWorker(() => {});
  assert.equal(open(), 1);

  ports[0].drop();
  t.mock.timers.tick(1000);
  assert.equal(open(), 1, 'reconnects while visible');

  ports[1].drop();
  show('hidden');
  t.mock.timers.tick(1000);
  assert.equal(ports.length, 2, 'does not start the worker again while hidden');

  show('visible');
  assert.equal(open(), 1);
  show('hidden');
  assert.equal(open(), 0, 'gets no input while hidden');
});
