import { html } from './html.js';
import { icon } from './icons.js';
import { BuildError } from './parse.js';

// The Basecamp to-dos and cards a build belongs to. Only the admin sets them, and testers see each one as a button.

const MAX_TICKETS = 10;
const MAX_NAME = 60;
const MAX_LINK = 500;
// A line is one link to Basecamp, with or without a name before it. The browser checks it too, before a file is sent.
const LINE = '^(?:((?:(?!basecamp\\.com/).)*)\\s)?((?:https://)?(?:[a-z0-9-]+\\.)*basecamp\\.com/(?:(?!basecamp\\.com/)\\S)+)$';
const HELP = 'Put one Basecamp link on each line, such as https://3.basecamp.com/…';
const TOO_MANY = `Add up to ${MAX_TICKETS} tickets.`;

/** A build's tickets. The first version of this saved a single link, as `ticket`. */
export const ticketsOf = ({ tickets, ticket } = {}) => tickets ?? (ticket ? [{ name: '', url: ticket }] : []);

export const ticketsField = (build) => html`
<label for="tickets">Basecamp tickets (optional)</label>
<textarea id="tickets" name="tickets" rows="3" autocapitalize="none" spellcheck="false" placeholder="Login bug https://3.basecamp.com/…" data-line="${LINE}" data-line-help="${HELP}" data-max-lines="${MAX_TICKETS}" data-max-help="${TOO_MANY}" aria-describedby="tickets-hint">${ticketsOf(build).map(({ name, url }) => `${name ? `${name} ` : ''}${url}`).join('\n')}</textarea>
<p class="hint" id="tickets-hint">One link on each line, with a name before it if you like. Testers see a button for each, but only people in your Basecamp project can open them.</p>`;

/** Each opens in a new tab, without telling Basecamp which page it came from. */
export const ticketButtons = (build) => {
  const tickets = ticketsOf(build);
  return tickets.length > 0 && html`<div class="tickets">${tickets.map(({ name, url }, i) => html`<a class="button secondary small" href="${url}" target="_blank" rel="noopener noreferrer">${icon('link')} <span>${name || (tickets.length > 1 ? `Ticket ${i + 1}` : 'View ticket')}</span><span class="sr"> in Basecamp, in a new tab</span></a>`)}</div>`;
};

/** Reads the tickets from a submitted form. Anything but Basecamp links is refused, since testers will open them. */
export function readTickets(body) {
  const lines = String(body?.tickets ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > MAX_TICKETS) throw new BuildError(TOO_MANY);
  const tickets = new Map(); // the same ticket is kept once
  for (const line of lines) {
    const [, name = '', link] = (line.length <= MAX_NAME + MAX_LINK && line.match(new RegExp(LINE, 'i'))) || [];
    const address = link && (/^https:/i.test(link) ? link : `https://${link}`);
    if (!address || !URL.canParse(address) || new URL(address).href.length > MAX_LINK) throw new BuildError(HELP);
    const { href } = new URL(address);
    if (!tickets.has(href)) tickets.set(href, { name: name.replace(/\s+/g, ' ').trim().replace(/\s*[:,–-]$/, '').slice(0, MAX_NAME), url: href });
  }
  return [...tickets.values()];
}
