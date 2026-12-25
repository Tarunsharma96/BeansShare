// The bell in the admin's header. Unread notifications are kept on the server, so every admin and device sees the same ones.
(() => {
  const bell = document.querySelector('.bell');
  const panel = document.querySelector('#notices');
  const badge = bell.querySelector('b');
  const list = panel.querySelector('.list');

  function showCount(count) {
    badge.hidden = count === 0;
    badge.textContent = count > 99 ? '99+' : count;
    bell.setAttribute('aria-label', count ? `Notifications, ${count} unread` : 'Notifications');
  }

  let unread = 0;
  let latest = 0; // an answer that arrives late must not undo a newer one
  async function ask(url) {
    const request = ++latest;
    const res = await fetch(url).catch(() => null); // offline: try again next time
    if (res?.status === 401) clearInterval(timer); // signed out in another tab
    return res?.ok && request === latest ? res : null;
  }
  const setUnread = (count) => showCount((unread = count));

  /** Gets the whole list, which only the open panel needs. */
  async function load() {
    const res = await ask('/admin/notifications');
    const fresh = res && new DOMParser().parseFromString(await res.text(), 'text/html').querySelector('[data-count]');
    if (!fresh) return;
    localDates(fresh);
    list.replaceChildren(fresh);
    setUnread(Number(fresh.dataset.count));
  }

  /** Gets just the number, which costs the server one small read. */
  async function check() {
    const res = await ask('/admin/notifications/count');
    if (!res) return;
    const { unread: count } = await res.json();
    if (count !== unread && !panel.hidden) load();
    else setUnread(count);
  }
  const timer = setInterval(() => document.hidden || check(), 30_000);
  document.addEventListener('visibilitychange', () => document.hidden || check());
  addEventListener('pageshow', (event) => event.persisted && check()); // came back with the Back button
  check();

  const open = (value) => {
    panel.hidden = !value;
    bell.setAttribute('aria-expanded', value);
  };
  bell.addEventListener('click', () => {
    open(panel.hidden);
    if (!panel.hidden) load();
  });
  document.addEventListener('click', (event) => event.target.closest('.notify') || open(false));
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    open(false);
    bell.focus();
  });

  // The build's page marks it as read. Here it goes right away, also if that page opens in another tab.
  const follow = (event) => {
    const link = event.target.closest('a');
    if (!link || (event.type === 'auxclick' && event.button !== 1)) return;
    latest++;
    setUnread(Math.max(0, unread - 1));
    setTimeout(() => {
      link.closest('li').remove(); // after the browser has followed the link
      if (!list.querySelector('li')) list.innerHTML = '<p class="none">No unread notifications</p>';
    });
  };
  list.addEventListener('click', follow);
  list.addEventListener('auxclick', follow);
})();
