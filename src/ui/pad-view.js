// Live line drawing of a controller laid out like the F310, F510 and F710:
// D-pad upper left, face buttons upper right, both sticks low in the middle.
// update() takes the raw state the worker sends:
// [buttons, lt, rt, lx, ly, rx, ry].

import { BUTTON_BITS } from '../xusb.js';

const STICK_TRAVEL = 6;
const TRIGGER_WIDTH = 32;

const SVG = `
<svg class="pad" viewBox="0 0 240 150" role="img">
  <rect class="part" x="46" y="2" width="${TRIGGER_WIDTH}" height="7" rx="3.5"/>
  <rect class="trigger-fill" data-k="lt" x="46" y="2" width="0" height="7" rx="3.5"/>
  <rect class="part" x="162" y="2" width="${TRIGGER_WIDTH}" height="7" rx="3.5"/>
  <rect class="trigger-fill" data-k="rt" x="162" y="2" width="0" height="7" rx="3.5"/>
  <rect class="part" data-k="lb" x="40" y="14" width="44" height="9" rx="4.5"/>
  <rect class="part" data-k="rb" x="156" y="14" width="44" height="9" rx="4.5"/>
  <path class="body" d="M64 26H176C204 26 222 40 230 72L237 112C240 132 228 146 212 146C199 146 191 139 184 130L178 124C174 120 168 118 160 118H80C72 118 66 120 62 124L56 130C49 139 41 146 28 146C12 146 0 132 3 112L10 72C18 40 36 26 64 26Z"/>
  <rect class="part" data-k="up" x="55" y="47" width="10" height="13" rx="2"/>
  <rect class="part" data-k="down" x="55" y="68" width="10" height="13" rx="2"/>
  <rect class="part" data-k="left" x="42" y="59" width="13" height="10" rx="2"/>
  <rect class="part" data-k="right" x="65" y="59" width="13" height="10" rx="2"/>
  <rect class="part" data-k="back" x="99" y="50" width="14" height="7" rx="3.5"/>
  <rect class="part" data-k="start" x="127" y="50" width="14" height="7" rx="3.5"/>
  <circle class="part" data-k="guide" cx="120" cy="71" r="6"/>
  <circle class="face y" data-k="y" cx="180" cy="49" r="7"/><text class="face-label" x="180" y="49">Y</text>
  <circle class="face x" data-k="x" cx="166" cy="64" r="7"/><text class="face-label" x="166" y="64">X</text>
  <circle class="face b" data-k="b" cx="194" cy="64" r="7"/><text class="face-label" x="194" y="64">B</text>
  <circle class="face a" data-k="a" cx="180" cy="79" r="7"/><text class="face-label" x="180" y="79">A</text>
  <circle class="stick-ring" cx="92" cy="96" r="13"/>
  <circle class="knob" data-k="ls" cx="92" cy="96" r="8"/>
  <circle class="stick-ring" cx="148" cy="96" r="13"/>
  <circle class="knob" data-k="rs" cx="148" cy="96" r="8"/>
</svg>`;

export function createPadView(container, label) {
  container.innerHTML = SVG;
  const svg = container.querySelector('svg');
  svg.setAttribute('aria-label', label);
  const parts = {};
  for (const node of svg.querySelectorAll('[data-k]')) parts[node.dataset.k] = node;

  return {
    setIdle(idle) {
      svg.classList.toggle('idle', idle);
    },
    update(state) {
      const [bits, lt, rt, lx, ly, rx, ry] = state || [0, 0, 0, 0, 0, 0, 0];
      for (const [name, bit] of Object.entries(BUTTON_BITS)) {
        parts[name].classList.toggle('on', ((bits >> bit) & 1) === 1);
      }
      parts.lt.setAttribute('width', String((TRIGGER_WIDTH * lt) / 255));
      parts.rt.setAttribute('width', String((TRIGGER_WIDTH * rt) / 255));
      // Report Y is positive up, SVG y grows downward.
      parts.ls.setAttribute('transform', `translate(${(lx / 32768) * STICK_TRAVEL} ${(-ly / 32768) * STICK_TRAVEL})`);
      parts.rs.setAttribute('transform', `translate(${(rx / 32768) * STICK_TRAVEL} ${(-ry / 32768) * STICK_TRAVEL})`);
    },
  };
}
