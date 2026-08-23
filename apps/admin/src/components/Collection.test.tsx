import { renderToString } from 'react-dom/server';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import en from '../locales/en.json' with { type: 'json' };
import { ApiError } from '../lib/api.js';
import { Collection } from './Collection.jsx';

beforeAll(async () => {
  await i18next.use(initReactI18next).init({
    resources: { en: { translation: en } },
    lng: 'en',
    fallbackLng: false,
    interpolation: { escapeValue: false },
    returnNull: false,
  });
});

const EMPTY = 'No components yet.';
const state = (over: Record<string, unknown>) => ({
  isPending: false,
  isError: false,
  error: null,
  data: undefined,
  refetch: () => undefined,
  ...over,
});

const render = (query: Parameters<typeof Collection<string[]>>[0]['query']) =>
  renderToString(
    <Collection query={query} empty={EMPTY}>
      {(rows) => (
        <ul>
          {rows.map((row) => (
            <li key={row}>{row}</li>
          ))}
        </ul>
      )}
    </Collection>,
  );

describe('a card that lists something', () => {
  it('says nothing is here only when nothing is here', () => {
    expect(render(state({ data: [] }))).toContain(EMPTY);
  });

  it('says the server could not be reached rather than that the list is empty', () => {
    const html = render(state({ isError: true, error: new ApiError('network.unreachable', 0) }));
    expect(html).toContain(en.error['network.unreachable']);
    expect(html).not.toContain(EMPTY);
  });

  /** A route the server does not have is the exact case that read as a fresh install. */
  it('does not present a missing route as an empty collection', () => {
    const html = render(state({ isError: true, error: new ApiError('route.not_found', 404) }));
    expect(html).toContain(en.error['route.not_found']);
    expect(html).not.toContain(EMPTY);
  });

  it('draws the rows when there are rows', () => {
    expect(render(state({ data: ['esp32', 'stm32'] }))).toContain('esp32');
  });
});
