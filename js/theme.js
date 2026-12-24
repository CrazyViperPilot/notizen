// Helle oder dunkle Oberfläche, je Gerät gemerkt (PRD 5). Kein Modul: läuft im <head>, bevor etwas zu sehen ist.
// Farben: css/base.css (:root[data-theme="dark"]). Das Papier bleibt immer hell, auch beim Drucken und im PDF.
(() => {
  const KEY = 'notizen:theme';
  const root = document.documentElement;
  const isDark = () => root.dataset.theme === 'dark';
  const apply = (dark) => {
    if (dark) root.dataset.theme = 'dark'; else delete root.dataset.theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#14171c' : '#eef0f3';
  };
  const read = () => { try { return localStorage.getItem(KEY) === 'dark'; } catch { return false; } };
  const set = (dark) => {
    apply(dark);
    try { if (dark) localStorage.setItem(KEY, 'dark'); else localStorage.removeItem(KEY); } catch { /* private mode */ }
  };
  apply(read());
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) apply(read()); });
  window.nzTheme = { isDark, set };
})();
