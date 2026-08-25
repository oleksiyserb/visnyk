import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type AccountDetails } from '../lib/api.js';
import { formatRelative } from '../lib/format.js';
import { Phone } from '@visnyk/schemas';
import { messageFor } from '../lib/errors.js';
import { useElevation } from '../components/Elevation.jsx';
import { EnrolmentSecret } from '../components/EnrolmentSecret.jsx';
import { Badge, Button, Callout, Card, Field, Input, Spinner } from '../components/ui.jsx';

export function AccountPage() {
  const { t } = useTranslation();

  const account = useQuery<AccountDetails>({
    queryKey: ['account'],
    queryFn: endpoints.account,
  });

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold tracking-tight">{t('account.title')}</h1>

      {account.isPending ? (
        <Card>
          <div className="flex justify-center p-6">
            <Spinner />
          </div>
        </Card>
      ) : account.data ? (
        <>
          <Details account={account.data} />
          <PasswordCard />
          <AuthenticatorCard enrolled={account.data.totpEnrolled} />
        </>
      ) : (
        <Card>
          <Callout>{messageFor(account.error, t)}</Callout>
        </Card>
      )}
    </div>
  );
}

function Details({ account }: { account: AccountDetails }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [draft, setDraft] = useState(account);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => setDraft(account), [account]);

  const save = useMutation({
    mutationFn: () =>
      guard(() =>
        endpoints.updateAccount({
          identifier: draft.identifier,
          email: draft.email ?? '',
          fullName: draft.fullName ?? '',
          company: draft.company ?? '',
          phone: draft.phone ?? '',
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account'] });
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      setError(null);
      setSaved(true);
    },
    onError: (cause) => {
      setError(messageFor(cause, t));
      setSaved(false);
    },
  });

  const dirty = JSON.stringify(draft) !== JSON.stringify(account);
  /**
   * The same rule the server applies, so a number is refused while it is being typed
   * rather than after a round trip. Empty is not wrong -- it is a field nobody filled in.
   */
  const badPhone = (draft.phone ?? '') !== '' && !Phone.safeParse(draft.phone).success;
  const patch = (change: Partial<AccountDetails>) => {
    setDraft((current) => ({ ...current, ...change }));
    setSaved(false);
  };

  return (
    <Card title={t('account.details')}>
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      <div className="grid gap-3 p-3 sm:grid-cols-2">
        <Field label={t('users.identifier')} hint={t('account.identifierHint')} htmlFor="a-login">
          <Input
            id="a-login"
            placeholder={t('account.identifierExample')}
            value={draft.identifier}
            onChange={(e) => patch({ identifier: e.target.value })}
          />
        </Field>
        <Field label={t('users.fullName')} htmlFor="a-name">
          <Input
            id="a-name"
            placeholder={t('account.fullNameExample')}
            value={draft.fullName ?? ''}
            onChange={(e) => patch({ fullName: e.target.value })}
          />
        </Field>
        <Field label={t('account.email')} htmlFor="a-email">
          <Input
            id="a-email"
            type="email"
            placeholder={t('account.emailExample')}
            value={draft.email ?? ''}
            onChange={(e) => patch({ email: e.target.value })}
          />
        </Field>
        <Field label={t('account.company')} htmlFor="a-company">
          <Input
            id="a-company"
            placeholder={t('account.companyExample')}
            value={draft.company ?? ''}
            onChange={(e) => patch({ company: e.target.value })}
          />
        </Field>
        <Field
          label={t('account.phone')}
          {...(badPhone ? { hint: t('account.phoneHint') } : {})}
          htmlFor="a-phone"
        >
          <Input
            id="a-phone"
            type="tel"
            inputMode="tel"
            placeholder={t('account.phoneExample')}
            aria-invalid={badPhone}
            className={badPhone ? 'border-danger' : undefined}
            value={draft.phone ?? ''}
            onChange={(e) => patch({ phone: e.target.value })}
          />
        </Field>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line p-3">
        <span className="text-xs text-faint">
          {t('account.lastLogin', {
            when: formatRelative(account.lastLoginAt) ?? t('users.never'),
          })}
        </span>
        <div className="flex items-center gap-2">
          {saved ? <Badge tone="success">{t('account.saved')}</Badge> : null}
          <Button
            variant="primary"
            disabled={!dirty || badPhone || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Spinner /> : null}
            {t('settings.save')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function PasswordCard() {
  const { t } = useTranslation();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const change = useMutation({
    mutationFn: () => endpoints.changePassword(current, next),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setAgain('');
      setError(null);
      setDone(true);
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setDone(false);
    change.mutate();
  };

  const mismatch = again.length > 0 && next !== again;

  return (
    <Card title={t('account.password')}>
      <form onSubmit={submit} className="flex flex-col gap-3 p-3">
        {error ? <Callout>{error}</Callout> : null}
        {done ? <Callout tone="success">{t('account.passwordChanged')}</Callout> : null}

        <Field label={t('account.currentPassword')} htmlFor="a-current">
          <Input
            id="a-current"
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
        <Field label={t('account.newPassword')} hint={t('account.passwordHint')} htmlFor="a-next">
          <Input
            id="a-next"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </Field>
        <Field
          label={t('account.repeatPassword')}
          {...(mismatch ? { hint: t('account.passwordMismatch') } : {})}
          htmlFor="a-again"
        >
          <Input
            id="a-again"
            type="password"
            autoComplete="new-password"
            required
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </Field>

        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            disabled={change.isPending || mismatch || next.length < 12}
          >
            {change.isPending ? <Spinner /> : null}
            {t('account.changePassword')}
          </Button>
        </div>
      </form>

      <p className="border-t border-line px-3 py-2 text-xs text-faint">
        {t('account.passwordEndsSessions')}
      </p>
    </Card>
  );
}

function AuthenticatorCard({ enrolled }: { enrolled: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [enrolment, setEnrolment] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const begin = useMutation({
    mutationFn: () => guard(() => endpoints.beginTotpChange()),
    onSuccess: (result) => {
      setEnrolment(result);
      setError(null);
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const confirm = useMutation({
    mutationFn: () => guard(() => endpoints.confirmTotpChange(code)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account'] });
      setEnrolment(null);
      setCode('');
      setError(null);
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  return (
    <Card
      title={t('account.authenticator')}
      actions={
        enrolled ? (
          <Badge tone="success">{t('account.enrolled')}</Badge>
        ) : (
          <Badge tone="warning">{t('users.noTotp')}</Badge>
        )
      }
    >
      <div className="flex flex-col gap-3 p-3">
        {error ? <Callout>{error}</Callout> : null}

        {enrolment ? (
          <>
            <EnrolmentSecret otpauthUrl={enrolment.otpauthUrl} secret={enrolment.secret} />
            <Field label={t('login.totpCode')} htmlFor="a-code">
              <Input
                id="a-code"
                inputMode="numeric"
                maxLength={6}
                className="tabular tracking-[0.3em]"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEnrolment(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={code.length !== 6 || confirm.isPending}
                onClick={() => confirm.mutate()}
              >
                {confirm.isPending ? <Spinner /> : null}
                {t('account.confirmAuthenticator')}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">{t('account.authenticatorHint')}</p>
            <Button disabled={begin.isPending} onClick={() => begin.mutate()}>
              {begin.isPending ? <Spinner /> : null}
              {t('account.replaceAuthenticator')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
