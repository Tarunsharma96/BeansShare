class Html extends String {}

const escape = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function render(value) {
  if (value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return value.map(render).join('');
  return value instanceof Html ? String(value) : escape(value);
}

/** Template tag that escapes every interpolated value unless it is itself html`…`. */
export const html = (strings, ...values) =>
  new Html(strings.reduce((out, s, i) => out + s + (i < values.length ? render(values[i]) : ''), ''));

export function size(bytes) {
  const [value, unit] = bytes < 2 ** 20 ? [bytes / 2 ** 10, 'KB'] : bytes < 2 ** 30 ? [bytes / 2 ** 20, 'MB'] : [bytes / 2 ** 30, 'GB'];
  return `${Number(value.toFixed(unit === 'KB' ? 0 : 1)) || 1} ${unit}`;
}

// public/app.js rewrites these in the viewer's own time zone.
export const date = (ms) => html`<time datetime="${new Date(ms).toISOString()}">${new Date(ms).toISOString().slice(0, 10)}</time>`;

export const timestamp = (ms) => html`<time data-clock datetime="${new Date(ms).toISOString()}">${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC</time>`;

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
