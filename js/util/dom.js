/* Safe DOM helpers — zero innerHTML for untrusted external text */

export function sanitizeUrl(url) {
  if (!url || typeof url !== 'string') return '#';
  const trimmed = url.trim();
  if (trimmed === '#') return '#';
  if (trimmed.startsWith('./') || trimmed.startsWith('#/')) return trimmed;
  try {
    const parsed = new URL(trimmed, window.location.href);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {
    return '#';
  }
  return '#';
}

export function el(tag, attrs = null, children = null) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') {
        node.className = String(v);
      } else if (k === 'text') {
        node.textContent = String(v);
      } else if (k === 'style' && typeof v === 'object') {
        Object.assign(node.style, v);
      } else if (k === 'dataset' && typeof v === 'object') {
        for (const [dk, dv] of Object.entries(v)) {
          if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
        }
      } else if (k === 'href' || k === 'src') {
        node.setAttribute(k, sanitizeUrl(String(v)));
      } else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'readOnly' || k === 'open') {
        node[k] = Boolean(v);
      } else if (k === 'value') {
        node.value = String(v);
      } else {
        node.setAttribute(k, String(v));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

export function appendChildren(parent, children) {
  if (children === null || children === undefined || children === false) return parent;
  const list = Array.isArray(children) ? children : [children];
  for (const ch of list) {
    if (ch === null || ch === undefined || ch === false) continue;
    if (ch instanceof Node) {
      parent.appendChild(ch);
    } else if (Array.isArray(ch)) {
      appendChildren(parent, ch);
    } else {
      parent.appendChild(document.createTextNode(String(ch)));
    }
  }
  return parent;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function svgEl(markupSafeStatic) {
  // ONLY used for hardcoded internal icon paths from ui/icons.js (never external strings)
  const tpl = document.createElement('template');
  tpl.innerHTML = markupSafeStatic.trim();
  return tpl.content.firstChild;
}
