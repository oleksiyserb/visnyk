import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { AppLayout } from './routes/layout.jsx';
import { LoginPage } from './routes/login.jsx';
import { AuditPage } from './routes/audit.jsx';
import { ProductsPage } from './routes/products.jsx';
import { RotationPage } from './routes/rotation.jsx';
import { UsersPage } from './routes/users.jsx';
import { PRODUCT_TABS, ProductPage, type ProductTab } from './routes/product.jsx';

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
  component: ProductsPage,
});

const usersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/users',
  component: UsersPage,
});

const auditRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/audit',
  component: AuditPage,
});

const rotationRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/rotation',
  component: RotationPage,
});

const productRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/products/$slug',
  component: ProductPage,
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
    auditRoute,
    rotationRoute,
  ]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
