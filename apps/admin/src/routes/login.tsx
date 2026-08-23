import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints } from '../lib/api.js';
import { messageFor } from '../lib/errors.js';
import { Button, Callout, Field, Input, Spinner } from '../components/ui.jsx';
import { LanguageToggle } from '../components/LanguageToggle.jsx';
import { ThemeToggle } from '../components/ThemeToggle.jsx';

type Step =
  | { name: 'credentials' }
  | { name: 'totp'; challenge: string }
  | { name: 'enrol'; challenge: string; secret: string; otpauthUrl: string };

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [step, setStep] = useState<Step>({ name: 'credentials' });
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(messageFor(cause, t));
    } finally {
      setBusy(false);
    }
  }

  const submitCredentials = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const outcome = await endpoints.login(identifier, password);
      if (outcome.status === 'totp_required') {
        setStep({ name: 'totp', challenge: outcome.challenge });
        return;
      }
      const enrolment = await endpoints.totpSetup(outcome.challenge);
      setStep({ name: 'enrol', challenge: outcome.challenge, ...enrolment });
    });
  };

  const submitCode = (event: FormEvent) => {
    event.preventDefault();
    if (step.name === 'credentials') return;
    void run(async () => {
      if (step.name === 'totp') await endpoints.totp(step.challenge, code);
      else await endpoints.totpConfirm(step.challenge, code);
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      await navigate({ to: '/products' });
    });
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4">
      <div className="flex w-full max-w-sm items-baseline justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t('app.name')}</h1>
          <p className="text-xs text-faint">{t('app.tagline')}</p>
        </div>
        <div className="flex items-center gap-2">
          <LanguageToggle />
          <ThemeToggle />
        </div>
      </div>

      <div className="vk-card w-full max-w-sm p-4">
        {error ? (
          <div className="mb-3">
            <Callout>{error}</Callout>
          </div>
        ) : null}

        {step.name === 'credentials' ? (
          <form onSubmit={submitCredentials} className="flex flex-col gap-3">
            <h2 className="text-sm font-medium">{t('login.title')}</h2>
            <Field label={t('login.identifier')} htmlFor="identifier">
              <Input
                id="identifier"
                autoComplete="username"
                autoFocus
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
              />
            </Field>
            <Field label={t('login.password')} htmlFor="password">
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? <Spinner /> : null}
              {t('login.submit')}
            </Button>
          </form>
        ) : (
          <form onSubmit={submitCode} className="flex flex-col gap-3">
            <h2 className="text-sm font-medium">
              {step.name === 'enrol' ? t('login.enrolTitle') : t('login.totpTitle')}
            </h2>
            <p className="text-xs text-muted">
              {step.name === 'enrol' ? t('login.enrolHelp') : t('login.totpHelp')}
            </p>

            {step.name === 'enrol' ? (
              <EnrolmentSecret otpauthUrl={step.otpauthUrl} secret={step.secret} />
            ) : null}

            <Field label={t('login.totpCode')} htmlFor="code">
              <Input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                autoFocus
                required
                className="tabular text-center text-lg tracking-[0.4em]"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            </Field>
            <Button type="submit" variant="primary" disabled={busy || code.length !== 6}>
              {busy ? <Spinner /> : null}
              {t('login.verify')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setStep({ name: 'credentials' });
                setCode('');
                setError(null);
              }}
            >
              {t('login.back')}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

function EnrolmentSecret({ otpauthUrl, secret }: { otpauthUrl: string; secret: string }) {
  const { t } = useTranslation();
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    // Rendered locally: the secret must never travel to a QR service. Loaded on demand
    // because enrolling a second factor happens once per administrator, ever.
    void import('qrcode').then((module) =>
      module.default.toDataURL(otpauthUrl, { margin: 1, width: 320 }).then(setDataUrl),
    );
  }, [otpauthUrl]);

  return (
    <div className="flex flex-col items-center gap-2 rounded-[--radius-md] border border-line bg-sunken p-3">
      {dataUrl ? (
        <img src={dataUrl} alt="" width={160} height={160} className="rounded-[--radius-sm] bg-white p-1" />
      ) : (
        <div className="flex size-40 items-center justify-center">
          <Spinner />
        </div>
      )}
      <p className="text-xs text-faint">{t('login.enrolManual')}</p>
      <code className="font-mono text-xs break-all text-muted select-all">{secret}</code>
    </div>
  );
}
