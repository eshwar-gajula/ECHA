// Apply the saved theme before the application stylesheet paints. Storage can be unavailable.
(() => {
  let preference = 'system';
  try { preference = localStorage.getItem('echa.theme') || 'system'; } catch { /* use system */ }
  if (!['system', 'light', 'dark'].includes(preference)) preference = 'system';
  const dark = preference === 'dark' || (preference === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.themePreference = preference;
})();
