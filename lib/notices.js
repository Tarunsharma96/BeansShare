import { html, timestamp } from './html.js';
import { platformMark } from './icons.js';
import { placeName } from './places.js';
import { PLATFORM, version } from './views.js';

const MAX_SHOWN = 50;

/** What a notification remembers about a build. `from` is the uploader's device and place, as far as they're known. */
export const noticeOf = ({ id, name, platform, version, build_number, created_at }, from) => ({ id, name, platform, version, build_number, created_at, from });

/** The same for a build shared with someone's `teams`. `by` is the address of who shared it, if they have an account. */
export const sharedNoticeOf = (build, { by, teams }) => ({ ...noticeOf(build), shared_at: Date.now(), shared_by: by, teams });

export const noticeTime = (notice) => notice.shared_at ?? notice.created_at;

const inWords = new Intl.ListFormat('en-GB');

/** The unread notifications, for the panel under the bell. public/notices.js puts them there. `nameOf` gives the name of who shared one. */
export const noticeList = (notices, nameOf) => String(html`<div data-count="${notices.length}">${
  notices.length
    ? html`<ul>${notices.slice(0, MAX_SHOWN).map((n) => {
        const from = [n.from?.model, n.from && placeName(n.from)].filter(Boolean).join(', ');
        const about = n.shared_at ? `${nameOf(n.shared_by)} shared this with ${inWords.format(n.teams)}` : `Guest upload${from && ` from ${from}`}`;
        return html`<li${n.shared_at && html` class="shared"`}><a href="/admin/${n.id}"><span class="mark">${platformMark[n.platform]}</span><span class="what"><strong>${n.name}</strong><span>${PLATFORM[n.platform]} ${version(n)}</span><span>${timestamp(noticeTime(n))}</span><span>${about}</span></span><span class="dot"><span class="sr">Unread</span></span></a></li>`;
      })}</ul>${notices.length > MAX_SHOWN && html`<p>And ${notices.length - MAX_SHOWN} older. They’ll appear as you open these.</p>`}`
    : html`<p class="none">No unread notifications</p>`
}</div>`);
