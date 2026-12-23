const VALID_ROUTES = new Set(['terminal', 'strategies', 'backtest', 'news', 'journal', 'settings', 'about']);

export function getRoute() {
  const raw = (window.location.hash || '#/terminal').replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
  return VALID_ROUTES.has(raw) ? raw : 'terminal';
}

export function navigate(route) {
  const target = VALID_ROUTES.has(route) ? route : 'terminal';
  if (getRoute() !== target) {
    window.location.hash = '#/' + target;
  }
}

export function onRouteChange(handler) {
  const listener = () => handler(getRoute());
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}
