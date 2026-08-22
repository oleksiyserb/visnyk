import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiError, endpoints } from '../lib/api.js';
import { messageFor } from '../lib/errors.js';
import { Button, Callout, Dialog, Field, Input, Spinner } from './ui.jsx';

type Guard = <T>(action: () => Promise<T>) => Promise<T>;

const ElevationContext = createContext<Guard | null>(null);

/**
 * Runs an action, and if the server demands re-authentication (ADR-0006) collects the
 * password and code, then runs it again. Callers stay unaware of the interruption.
 */
export function ElevationProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ resolve: (ok: boolean) => void } | null>(null);

  const close = useCallback((elevated: boolean) => {
    setOpen(false);
    setPassword('');
    setCode('');
    setError(null);
    pending.current?.resolve(elevated);
    pending.current = null;
  }, []);

  const guard = useCallback<Guard>(
    async (action) => {
      try {
        return await action();
      } catch (cause) {
        if (!(cause instanceof ApiError) || !cause.needsReauth) throw cause;

        const elevated = await new Promise<boolean>((resolve) => {
          pending.current = { resolve };
          setOpen(true);
        });
        if (!elevated) throw cause;
        return await action();
      }
    },
    [],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    void endpoints
      .elevate(password, code)
      .then(async () => {
        await queryClient.invalidateQueries({ queryKey: ['me'] });
        close(true);
      })
      .catch((cause: unknown) => setError(messageFor(cause, t)))
      .finally(() => setBusy(false));
  };

  return (
    <ElevationContext.Provider value={guard}>
      {children}
      <Dialog open={open} title={t('elevate.title')} onClose={() => close(false)}>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <p className="text-xs text-muted">{t('elevate.help')}</p>
          {error ? <Callout>{error}</Callout> : null}
          <Field label={t('login.password')} htmlFor="elevate-password">
            <Input
              id="elevate-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field label={t('login.totpCode')} htmlFor="elevate-code">
            <Input
              id="elevate-code"
              inputMode="numeric"
              maxLength={6}
              required
              className="tabular tracking-[0.3em]"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              {t('elevate.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={busy || code.length !== 6}>
              {busy ? <Spinner /> : null}
              {t('elevate.confirm')}
            </Button>
          </div>
        </form>
      </Dialog>
    </ElevationContext.Provider>
  );
}

export function useElevation(): Guard {
  const guard = useContext(ElevationContext);
  if (!guard) throw new Error('useElevation used outside ElevationProvider');
  return guard;
}
