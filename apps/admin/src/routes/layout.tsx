import { Logo } from '../components/Logo.jsx';
import { Link, Outlet, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiError, endpoints, type Me } from '../lib/api.js';
import { Button, Spinner } from '../components/ui.jsx';
import { LanguageToggle } from '../components/LanguageToggle.jsx';
import { ThemeToggle } from '../components/ThemeToggle.jsx';

export function useMe() {
  return useQuery<Me, ApiError>({
    queryKey: ['me'],
    queryFn: endpoints.me,
    retry: (count, error) => !error.isUnauthenticated && count < 2,
    staleTime: 30_000,
  });
}

export function AppLayout() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe();

  const signOut = useMutation({
    mutationFn: endpoints.logout,
    onSettled: async () => {
      queryClient.clear();
      await navigate({ to: '/login' });
    },
  });

  if (me.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center gap-2 text-sm text-faint">
        <Spinner />
        {t('common.loading')}
      </div>
    );
  }

  if (me.isError) {
    if (me.error.isUnauthenticated) {
      void navigate({ to: '/login' });
      return null;
    }
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 text-sm">
        <p className="text-muted">{t('error.network.unreachable')}</p>
        <Button onClick={() => void me.refetch()}>{t('common.retry')}</Button>
      </div>
    );
  }

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-line bg-surface/95 backdrop-blur">
        <div className="vk-container flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1">
          <Link
            to="/products"
            className="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-accent"
          >
            <Logo size={17} />
            <span className="text-ink">{t('app.name')}</span>
          </Link>
          <nav className="vk-scroll flex min-w-0 flex-1 gap-1 overflow-x-auto">
            <Link
              to="/products"
              className="rounded-[--radius-sm] px-2 py-1 text-sm text-muted hover:text-ink"
              activeProps={{ className: 'text-ink' }}
            >
              {t('nav.products')}
            </Link>
            {me.data.isServerAdmin ? (
              <Link
                to="/users"
                className="rounded-[--radius-sm] px-2 py-1 text-sm text-muted hover:text-ink"
                activeProps={{ className: 'text-ink' }}
              >
                {t('nav.users')}
              </Link>
            ) : null}
            {me.data.isServerAdmin ? (
              <Link
                to="/rotation"
                className="rounded-[--radius-sm] px-2 py-1 text-sm text-muted hover:text-ink"
                activeProps={{ className: 'text-ink' }}
              >
                {t('nav.rotation')}
              </Link>
            ) : null}
            <Link
              to="/audit"
              className="rounded-[--radius-sm] px-2 py-1 text-sm text-muted hover:text-ink"
              activeProps={{ className: 'text-ink' }}
            >
              {t('nav.audit')}
            </Link>
          </nav>
          <Link
            to="/account"
            className="hidden text-xs text-faint hover:text-ink sm:inline"
            activeProps={{ className: 'text-ink' }}
          >
            {me.data.identifier}
          </Link>
          <LanguageToggle />
          <ThemeToggle />
          <Button size="sm" variant="ghost" onClick={() => signOut.mutate()}>
            {t('nav.signOut')}
          </Button>
        </div>
      </header>
      <main className="vk-container px-4 py-5">
        <Outlet />
      </main>
    </div>
  );
}
