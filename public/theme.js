// Runs before the page is drawn, so it never flashes in the wrong colours.
{
  const device = matchMedia('(prefers-color-scheme: dark)');
  const deviceTheme = () => (device.matches ? 'dark' : 'light');
  let chosen = null; // null follows the device
  const read = () => {
    try {
      chosen = localStorage.getItem('theme');
    } catch {} // storage is blocked: the choice lasts until the page is left
  };
  const apply = () => {
    document.documentElement.dataset.theme = chosen === 'dark' || chosen === 'light' ? chosen : deviceTheme();
  };
  read();
  apply();
  device.addEventListener('change', apply);
  addEventListener('storage', () => { read(); apply(); }); // changed in another tab
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.theme')) return;
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    chosen = next === deviceTheme() ? null : next; // back to following the device
    try {
      if (chosen) localStorage.setItem('theme', chosen);
      else localStorage.removeItem('theme');
    } catch {}
    apply();
  });
}
