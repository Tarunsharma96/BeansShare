import { html } from './html.js';

const DAY = 24 * 60 * 60 * 1000;
export const TREND_DAYS = 14;
export const dayOf = (time) => Math.floor(time / DAY);

/** `count(day, end)` for each of the last 14 days, oldest first. `end` is when the day ended, or now for today. */
export function eachDay(count, now = Date.now()) {
  const today = dayOf(now);
  return Array.from({ length: TREND_DAYS }, (_, i) => {
    const day = today - TREND_DAYS + 1 + i;
    return count(day, Math.min(now, (day + 1) * DAY - 1));
  });
}
/** How many of `times` were on each day. */
export const perDay = (times) => eachDay((day) => times.filter((time) => dayOf(time) === day).length);

const [WIDTH, HEIGHT] = [108, 36];
function trendLine(name, color, days) {
  const top = Math.max(1, ...days);
  const points = days.map((n, i) => `${((i * WIDTH) / (days.length - 1)).toFixed(1)},${(HEIGHT - 2 - (n / top) * (HEIGHT - 4)).toFixed(1)}`).join(' ');
  return html`<dd class="trend"><svg viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none" role="img" aria-label="${name}, last ${TREND_DAYS} days: ${days.join(', ')}"><title>Last ${TREND_DAYS} days</title><linearGradient id="fade-${color}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".22"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient><polygon points="0,${HEIGHT} ${points} ${WIDTH},${HEIGHT}" fill="url(#fade-${color})"/><polyline points="${points}"/></svg></dd>`;
}

/** A ring that is filled as far as `share` (0 to 1). */
export const ringMark = (share) => html`<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/>${share > 0 && html`<circle cx="18" cy="18" r="15" pathLength="100" stroke-dasharray="${Math.max(1, Math.round(share * 100))} 100"/>`}</svg>`;

/** A number on a card. `days` draws its trend, and `share` (0 to 1) a ring. */
export const stat = (color, name, value, note, { days, share } = {}) => html`<div class="card stat ${color}"><dt>${name}</dt><dd class="value">${value.toLocaleString('en')}</dd><dd class="about">${note}</dd>${share !== undefined && html`<dd class="ring" aria-hidden="true">${ringMark(share)}</dd>`}${days && trendLine(name, color, days)}</div>`;
