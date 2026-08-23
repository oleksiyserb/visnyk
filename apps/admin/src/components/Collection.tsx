import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { messageFor } from '../lib/errors.js';
import { Button, EmptyState, Spinner } from './ui.jsx';

/** The part of a query result this needs, so a normal and an infinite one both fit. */
interface Queried<T> {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  data: T | undefined;
  refetch: () => unknown;
}

/**
 * Loading, failed and empty are three different answers. Written by hand they collapse
 * into two, because a failed query has no data and every card then says the collection
 * is empty -- which is how an API that was answering nothing looked like a fresh install.
 */
export function Collection<T>({
  query,
  empty,
  isEmpty,
  children,
}: {
  query: Queried<T>;
  empty: ReactNode;
  /** For a list the caller filters itself, where `data.length` is not the question. */
  isEmpty?: boolean;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) {
    return (
      <EmptyState>
        <Spinner />
      </EmptyState>
    );
  }

  if (query.isError || query.data === undefined) {
    return <QueryError error={query.error} onRetry={query.refetch} />;
  }

  const nothing = isEmpty ?? (Array.isArray(query.data) && query.data.length === 0);
  return nothing ? <EmptyState>{empty}</EmptyState> : <>{children(query.data)}</>;
}

export function QueryError({ error, onRetry }: { error: unknown; onRetry: () => unknown }) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col items-center gap-2 px-3 py-10 text-center text-sm">
      <p className="text-danger">{messageFor(error, t)}</p>
      <Button size="sm" onClick={() => void onRetry()}>
        {t('common.retry')}
      </Button>
    </div>
  );
}
