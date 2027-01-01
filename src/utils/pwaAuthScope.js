export const getPwaAuthScope = (pathname) => {
  const path = String(pathname || '/').replace(/\/+$/, '') || '/';

  if (path === '/vendor' || path === '/shop' || path.startsWith('/shop/')) return 'shop';
  if (path === '/planner' || path.startsWith('/planner/')) return 'planner';
  if (path === '/paz-world' || path.startsWith('/paz-world/')) return 'world';
  return null;
};
