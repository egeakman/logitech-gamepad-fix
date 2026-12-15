// Builds an element in one call: h('p', { class: 'muted' }, 'text', child).
// Props starting with "on" become event listeners. Falsy children are
// skipped, so optional parts can be written inline as `cond && h(...)`.
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter(Boolean));
  return node;
}
