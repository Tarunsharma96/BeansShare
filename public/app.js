/** Shows dates in the viewer's own language and time zone. */
function localDates(root) {
  for (const time of root.querySelectorAll('time')) {
    const date = new Date(time.dateTime);
    time.textContent = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    if ('clock' in time.dataset) time.textContent += ` ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
    time.title = date.toLocaleString();
  }
}
localDates(document);

const menu = document.querySelector('.menu-button');
if (menu) {
  const nav = document.querySelector('#site-nav');
  const open = (value) => {
    menu.setAttribute('aria-expanded', value);
    nav.classList.toggle('open', value);
  };
  menu.addEventListener('click', () => open(menu.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', () => open(false));
  addEventListener('keydown', (event) => event.key === 'Escape' && open(false));
}

// On the right kind of phone, show how to install.
const install = document.querySelector('.install');
if (install) {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const device = ios ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
  if (device === install.dataset.platform) install.classList.add('phone');
}

// Listens on the document, because the upload box adds links later.
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-copy]');
  if (!button) return;
  button.dataset.idle ??= button.textContent;
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
  } catch {
    // The clipboard API needs HTTPS or localhost.
    const field = document.createElement('textarea');
    field.value = button.dataset.copy;
    button.after(field);
    field.select();
    document.execCommand('copy');
    field.remove();
    button.focus();
  }
  button.textContent = 'Copied';
  setTimeout(() => (button.textContent = button.dataset.idle), 2000);
});

/** Shows or hides what's typed in a password field. */
function reveal(button, visible) {
  button.previousElementSibling.type = visible ? 'text' : 'password';
  button.title = visible ? 'Hide password' : 'Show password';
  button.setAttribute('aria-label', button.title);
}
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-reveal]');
  if (button) reveal(button, button.previousElementSibling.type === 'password');
});
document.addEventListener('reset', (event) => {
  for (const button of event.target.querySelectorAll('[data-reveal]')) reveal(button, false);
});

for (const form of document.querySelectorAll('[data-confirm]')) {
  form.addEventListener('submit', (event) => {
    if (!confirm(form.dataset.confirm)) event.preventDefault();
  });
}

document.addEventListener('input', (event) => {
  if (event.target.id !== 'search') return;
  const query = event.target.value.trim().toLowerCase();
  let shown = 0;
  for (const row of document.querySelectorAll('.builds tbody tr')) {
    row.hidden = !row.textContent.toLowerCase().includes(query);
    if (!row.hidden) shown++;
  }
  document.querySelector('.builds').hidden = shown === 0;
  document.querySelector('#no-match').hidden = shown > 0;
});
