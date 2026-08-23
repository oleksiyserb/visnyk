import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import uk from '../locales/uk.json' with { type: 'json' };

vi.mock('../lib/api.js', async () => {
  const actual = await vi.importActual<typeof import('../lib/api.js')>('../lib/api.js');
  return { ...actual, endpoints: { ...actual.endpoints } };
});

const { UsersPage } = await import('./users.jsx');
const { ElevationProvider } = await import('../components/Elevation.jsx');

beforeAll(async () => {
  await i18next.use(initReactI18next).init({
    resources: { uk: { translation: uk } },
    lng: 'uk',
    fallbackLng: false,
    interpolation: { escapeValue: false },
    returnNull: false,
  });
});

const person = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  identifier: 'dana.k',
  email: 'dana.k@example.test',
  fullName: 'Dana Kovalenko',
  company: 'Halo Robotics',
  isServerAdmin: false,
  status: 'active',
  totpEnrolled: false,
  lastLoginAt: null,
  createdAt: '2026-08-23T17:46:44.356Z',
  productCount: 1,
  adminOfCount: 0,
  ...over,
});

/** Renders the page with the directory already loaded, which is when it draws rows. */
function render(page: unknown, me: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['me'], me);
  client.setQueryData(['users', '', ''], { pages: [page], pageParams: [undefined] });

  return renderToString(
    <QueryClientProvider client={client}>
      <ElevationProvider>
        <UsersPage />
      </ElevationProvider>
    </QueryClientProvider>,
  );
}

const me = {
  userId: 'e2f1a0b4-0000-4000-8000-000000000001',
  identifier: 'oleksii',
  isServerAdmin: true,
  elevated: false,
  administers: [],
};

describe('the user directory', () => {
  it('draws a row for each person', () => {
    const html = render(
      { users: [person(), person({ identifier: 'm.petrov' })], nextBefore: null },
      me,
    );
    expect(html).toContain('dana.k');
    expect(html).toContain('m.petrov');
  });

  it('survives a page that arrives before the viewer does', () => {
    expect(() => render({ users: [person()], nextBefore: null }, undefined)).not.toThrow();
  });

  it('survives an empty directory', () => {
    const html = render({ users: [], nextBefore: null }, me);
    expect(html).toContain(uk.users.empty);
  });
});
