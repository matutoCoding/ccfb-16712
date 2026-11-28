// hash 路由
export type Route =
  | 'projects'
  | 'building'
  | 'glass'
  | 'reflection'
  | 'risk'
  | 'measures'
  | 'settings';

const ROUTES: Route[] = ['projects', 'building', 'glass', 'reflection', 'risk', 'measures', 'settings'];

export function currentRoute(): Route {
  const r = location.hash.replace('#/', '') as Route;
  return ROUTES.includes(r) ? r : 'projects';
}

export function navigate(route: Route): void {
  location.hash = `#/${route}`;
}

export function onRouteChange(fn: (r: Route) => void): () => void {
  const handler = (): void => fn(currentRoute());
  window.addEventListener('hashchange', handler);
  return () => window.removeEventListener('hashchange', handler);
}
