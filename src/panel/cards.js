// The controller cards in the toolbar panel: a live drawing for each connected
// controller, a problem card for one that failed or is not connected, and the
// empty state before any controller was added.
//
// actions: { add(), rumble(id), remove(key), retry() }. views is a Map from a
// card's id to its live drawing, filled here so live input can find it.

import { h } from '../ui/dom.js';
import { createPadView } from '../ui/pad-view.js';
import { controllerLabel } from '../ui/labels.js';

function padDrawing(views, pad, label) {
  const holder = h('div', { class: 'pad-holder' });
  const view = createPadView(holder, label);
  view.update(pad && pad.state);
  view.setIdle(!pad || pad.status !== 'ready');
  if (pad) views.set(pad.id, view);
  return h('div', { class: 'tray' }, holder);
}

function menu(pad, actions) {
  return h('details', { class: 'menu' },
    h('summary', { title: 'More', 'aria-label': `More options for ${pad.name}` }, '⋯'),
    h('div', { class: 'menu-body' },
      h('p', { class: 'muted' }, 'The extension stops using this controller until you add it again.'),
      h('button', { class: 'button', onclick: () => actions.remove(pad.key) }, 'Remove controller')));
}

function problemCard(pad, actions) {
  if (pad.status === 'error') {
    return h('section', { class: 'card problem bad' },
      h('span', { class: 'light bad' }),
      h('div', { class: 'problem-text' },
        h('h2', {}, pad.name),
        h('p', { class: 'advice' }, pad.error),
        pad.errorDetail && h('p', { class: 'detail muted' }, `Details: ${pad.errorDetail}`),
        h('button', { class: 'button', onclick: actions.retry }, 'Try again')),
      menu(pad, actions));
  }
  return h('section', { class: 'card problem' },
    h('span', { class: 'light wait' }),
    h('div', { class: 'problem-text' },
      h('h2', {}, pad.name),
      h('p', { class: 'advice muted' }, "Not connected. Plug in its receiver, then press any button on the controller to wake it. If that doesn't help, add it again.")),
    menu(pad, actions));
}

function liveCard(views, pad, actions) {
  const ready = pad.status === 'ready';
  return h('section', { class: 'card' },
    padDrawing(views, pad, ready ? `Live view of ${controllerLabel(pad.slot)}` : 'Controller drawing'),
    h('div', { class: 'card-row' },
      h('div', { class: 'card-title' },
        h('h2', {}, ready ? controllerLabel(pad.slot) : 'Starting…'),
        h('p', { class: 'muted' }, pad.name)),
      pad.canRumble && h('button', { class: 'button', onclick: () => actions.rumble(pad.id) }, 'Test rumble'),
      menu(pad, actions)));
}

export function controllerCard(views, pad, actions) {
  return pad.status === 'error' || pad.status === 'absent'
    ? problemCard(pad, actions)
    : liveCard(views, pad, actions);
}

export function emptyState(views, actions) {
  return h('div', { class: 'empty' },
    padDrawing(views, null, 'Controller drawing'),
    h('h2', {}, 'No controller yet'),
    h('p', { class: 'muted' }, "Slide your controller's switch to X, plug in its receiver, then add it. You do this only once per controller."),
    h('button', { class: 'button primary large', onclick: actions.add }, 'Add controller'),
    h('p', { class: 'hint muted' }, 'Opens a setup tab, because Chrome shows its controller list only there.'));
}
