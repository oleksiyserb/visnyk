import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { RouteError } from './components/RouteError.jsx';
import { AppLayout } from './routes/layout.jsx';
import { LoginPage } from './routes/login.jsx';
import { PRODUCT_TABS, type ProductTab } from './routes/productTabs.js';

/**
 * Split per screen. `defaultPreload: 'intent'` fetches a chunk when the pointer touches
 * its link, so the wait lands before the click rather than after it.
 *
 * The layout and the login page stay eager: one is on every screen and the other is the
 * first thing an unauthenticated visitor sees, so deferring either only adds a round trip.
 */
const lazyPage = <T extends string>(load: () => Promise<Record<T, unknown>>, exported: T) =>
  lazyRouteComponent(load as never, exported as never);

const rootRoute = createRootRoute({ component: Outlet });

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  component: AppLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/products' });
  },
});

const productsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/products',
  component: lazyPage(() => import('./routes/products.jsx'), 'ProductsPage'),
});

const usersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/users',
  component: lazyPage(() => import('./routes/users.jsx'), 'UsersPage'),
});

const accountRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/account',
  component: lazyPage(() => import('./routes/account.jsx'), 'AccountPage'),
});

const auditRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/audit',
  component: lazyPage(() => import('./routes/audit.jsx'), 'AuditPage'),
});

const rotationRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/rotation',
  component: lazyPage(() => import('./routes/rotation.jsx'), 'RotationPage'),
});

const productRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/products/$slug',
  component: lazyPage(() => import('./routes/product.jsx'), 'ProductPage'),
  validateSearch: (search: Record<string, unknown>): { tab: ProductTab } => {
    const tab = search['tab'];
    return {
      tab: PRODUCT_TABS.includes(tab as ProductTab) ? (tab as ProductTab) : 'releases',
    };
  },
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  appRoute.addChildren([
    indexRoute,
    productsRoute,
    productRoute,
    usersRoute,
    accountRoute,
    auditRoute,
    rotationRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  // Per route, so a screen that throws is replaced inside the layout rather than instead of it.
  defaultErrorComponent: RouteError,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
