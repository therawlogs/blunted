// A marketing page has no unsaved input. Refresh a stale open tab on return,
// and check visible tabs periodically. Compare HTML directly, so future static
// deployments need no manually maintained version identifier.
(() => {
  let baseline;
  let checking = false;
  async function check() {
    if (document.hidden || checking) return;
    checking = true;
    try {
      const response = await fetch('/', { cache: 'no-store' });
      if (!response.ok) return;
      const html = await response.text();
      if (!html.includes('<title>blunted')) return;
      if (baseline !== undefined && html !== baseline) location.reload();
      baseline = html;
    } catch { /* Stay usable when offline. */ }
    finally { checking = false; }
  }
  check();
  addEventListener('focus', check);
  addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
  setInterval(check, 60_000);
})();
