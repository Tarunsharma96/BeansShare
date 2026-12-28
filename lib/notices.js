import { html, timestamp } from './html.js';
import { platformMark } from './icons.js';
import { placeName } from './places.js';
import { PLATFORM, version } from './views.js';

const MAX_SHOWN = 50;

/** What a notification remembers about a build. `from` is the uploader's device and place, as far as they're known. */
export const noticeOf = ({ id, name, platform, version, build_number, created_at }, from) => ({ id, name, platform, version, build_number, created_at, from });

/** The unread notifications, for the panel under the bell. public/notices.js puts them there. */
export const noticeList = (notices) => String(html`<div data-count="${notices.length}">${
  notices.length
    ? html`<ul>${notices.slice(0, MAX_SHOWN).map((n) => {
        const from = [n.from?.model, n.from && placeName(n.from)].filter(Boolean).join(', ');
        return html`<li><a href="/admin/${n.id}"><span class="mark">${platformMark[n.platform]}</span><span class="what"><strong>${n.name}</strong><span>${PLATFORM[n.platform]} ${version(n)}</span><span>${timestamp(n.created_at)}</span>${from && html`<span>From ${from}</span>`}</span><span class="dot"><span class="sr">Unread</span></span></a></li>`;
      })}</ul>${notices.length > MAX_SHOWN && html`<p>And ${notices.length - MAX_SHOWN} older. They’ll appear as you open these.</p>`}`
    : html`<p class="none">No unread notifications</p>`
}</div>`);
