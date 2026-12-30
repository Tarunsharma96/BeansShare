import { html } from './html.js';
import { icon } from './icons.js';
import { BuildError } from './parse.js';

// The Basecamp to-dos and cards a build belongs to. Only people who manage builds set them, and testers see each one as a button.

const MAX_TICKETS = 10;
const MAX_NAME = 120;
const MAX_LINK = 500;
// The browser checks the links too, before a file is sent.
const LINK = '(?:https://)?(?:[a-z0-9\\-]+\\.)*basecamp\\.com/(?:(?!basecamp\\.com/)\\S)+';
const HELP = 'Paste the ticket’s link from Basecamp, such as https://3.basecamp.com/…';

/** A build's tickets. The first version of this saved a single link, as `ticket`. */
export const ticketsOf = ({ tickets, ticket } = {}) => tickets ?? (ticket ? [{ name: '', url: ticket }] : []);

const ticketRow = ({ name, url }, i) => html`
  <div class="ticket-row">
    <a href="${url}" target="_blank" rel="noopener noreferrer"${!url && html` hidden`}>${name || url}</a>
    <input${i === 0 && html` id="ticket"`} name="ticket_link" inputmode="url" enterkeyhint="next" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="${MAX_LINK}" placeholder="Paste a Basecamp link" value="${url}" pattern="\\s*${LINK}\\s*" data-help="${HELP}" aria-label="Basecamp link" aria-describedby="tickets-hint"${url && html` hidden`}>
    <input type="hidden" name="ticket_name" value="${name}">
    <button class="secondary" type="button" data-remove-ticket title="Remove ticket" aria-label="Remove ticket">${icon('trash')}</button>
  </div>`;

/** Each ticket as a link, and an empty box for the next. `public/app.js` adds more. */
export const ticketsField = (build) => html`
<label for="ticket">Basecamp tickets (optional)</label>
<div class="ticket-rows" data-max="${MAX_TICKETS}">${[...ticketsOf(build), {}].slice(0, MAX_TICKETS).map(ticketRow)}</div>
<p class="hint" id="tickets-hint">Paste a link, or a title copied with its link, and press Enter to add another, up to ${MAX_TICKETS}. Testers see a button for each, but only people in your Basecamp project can open them.</p>`;

/** Each opens in a new tab, without telling Basecamp which page it came from. */
export const ticketButtons = (build, heading = (title) => html`<p>${title}</p>`) => {
  const tickets = ticketsOf(build);
  return tickets.length > 0 && html`${heading(tickets.length > 1 ? 'Basecamp tickets' : 'Basecamp ticket')}<div class="tickets">${tickets.map(({ name, url }, i) => html`<a class="button soft small" href="${url}" target="_blank" rel="noopener noreferrer">${icon('link')} <span>${name || (tickets.length > 1 ? `Ticket ${i + 1}` : 'View ticket')}</span><span class="sr"> in Basecamp, in a new tab</span>${icon('external')}</a>`)}</div>`;
};

/** Reads the tickets from a submitted form. Anything but Basecamp links is refused, since testers will open them. */
export function readTickets(body) {
  const links = [body?.ticket_link ?? []].flat();
  const names = [body?.ticket_name ?? []].flat();
  const tickets = new Map(); // the same ticket is kept once
  links.forEach((value, i) => {
    const link = String(value).trim();
    const name = String(names[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    if (!link && !name) return;
    const address = /^https:/i.test(link) ? link : `https://${link}`;
    if (!new RegExp(`^${LINK}$`, 'i').test(link) || !URL.canParse(address) || new URL(address).href.length > MAX_LINK) throw new BuildError(HELP);
    const { href } = new URL(address);
    if (!tickets.has(href)) tickets.set(href, { name, url: href });
  });
  if (tickets.size > MAX_TICKETS) throw new BuildError(`Add up to ${MAX_TICKETS} tickets.`);
  return [...tickets.values()];
}
