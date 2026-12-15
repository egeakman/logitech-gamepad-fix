// Messages that must stand out from the page text: success, a warning that
// needs the user to act, or an error. Each has its own color and icon.

const ICONS = {
  ok: '<path d="M4.6 8.4l2.2 2.2 4.6-4.9"/><circle cx="8" cy="8" r="6.6"/>',
  warn: '<path d="M8 1.9l6.4 11.4H1.6z"/><path d="M8 6.2v3.3"/><circle class="dot" cx="8" cy="11.4" r=".55"/>',
  bad: '<circle cx="8" cy="8" r="6.6"/><path d="M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6"/>',
};

export function showCallout(el, kind, title, text) {
  if (!kind) {
    el.hidden = true;
    el.replaceChildren();
    return;
  }
  el.className = `callout ${kind}`;
  el.setAttribute('role', kind === 'ok' ? 'status' : 'alert');
  const icon = document.createElement('span');
  icon.className = 'callout-icon';
  icon.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${ICONS[kind]}</svg>`;
  const body = document.createElement('div');
  const heading = document.createElement('p');
  heading.className = 'callout-title';
  heading.textContent = title;
  body.append(heading);
  if (text) {
    const detail = document.createElement('p');
    detail.textContent = text;
    body.append(detail);
  }
  el.replaceChildren(icon, body);
  el.hidden = false;
}
