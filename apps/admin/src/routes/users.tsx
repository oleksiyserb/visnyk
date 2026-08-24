import { useState, type FormEvent } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type UserPage } from '../lib/api.js';
import { formatRelative } from '../lib/format.js';
import { messageFor } from '../lib/errors.js';
import { useDebounced } from '../lib/useDebounced.js';
import { useElevation } from '../components/Elevation.jsx';
import { Collection } from '../components/Collection.jsx';
import {
  Badge,
  Button,
  Callout,
  Card,
  Cell,
  Dialog,
  Field,
  Input,
  Row,
  Select,
  Spinner,
  Table,
} from '../components/ui.jsx';
import { useMe } from './layout.jsx';

export function UsersPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const me = useMe();

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const q = useDebounced(search);
  const users = useInfiniteQuery<UserPage>({
    queryKey: ['users', q, status],
    queryFn: ({ pageParam }) =>
      endpoints.users({ q, status, ...(pageParam ? { before: pageParam as string } : {}) }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });

  // `?? []` twice: an answer that is not the shape we expect must not become a row.
  const rows = users.data?.pages.flatMap((page) => page.users ?? []) ?? [];

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['users'] });
  const onError = (cause: unknown) => setError(messageFor(cause, t));

  const setUserStatus = useMutation({
    mutationFn: ({ id, next }: { id: string; next: 'active' | 'suspended' }) =>
      guard(() => endpoints.setUserStatus(id, next)),
    onSuccess: refresh,
    onError,
  });

  const setServerAdmin = useMutation({
    mutationFn: ({ id, next }: { id: string; next: boolean }) =>
      guard(() => endpoints.setServerAdmin(id, next)),
    onSuccess: refresh,
    onError,
  });

  const revokeSessions = useMutation({
    mutationFn: (id: string) => endpoints.revokeUserSessions(id),
    onSuccess: refresh,
    onError,
  });

  const resetTotp = useMutation({
    mutationFn: (id: string) => guard(() => endpoints.resetUserTotp(id)),
    onSuccess: refresh,
    onError,
  });

  return (
    <div className="flex flex-col gap-3">
      {error ? <Callout>{error}</Callout> : null}

      <Card
        title={t('users.title')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              {t('users.create')}
            </Button>
            <div className="w-64">
              <Input
                placeholder={t('users.search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="w-36">
              <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">{t('users.filterAll')}</option>
                <option value="active">{t('users.filterActive')}</option>
                <option value="suspended">{t('users.filterSuspended')}</option>
              </Select>
            </div>
          </div>
        }
      >
        <Collection query={users} empty={t('users.empty')} isEmpty={rows.length === 0}>
          {() => (
            <Table
              head={[
                t('users.user'),
                t('users.roles'),
                t('users.access'),
                t('users.lastLogin'),
                '',
              ]}
            >
              {rows.map((user) => {
                const isSelf = user.id === me.data?.userId;
                return (
                  <Row key={user.id}>
                    <Cell>
                      <span className="font-medium">{user.identifier}</span>
                      {isSelf ? (
                        <span className="ml-2 text-xs text-faint">({t('users.you')})</span>
                      ) : null}
                      {user.email ? (
                        <span className="ml-2 text-xs text-faint">{user.email}</span>
                      ) : null}
                    </Cell>
                    <Cell>
                      <div className="flex flex-wrap gap-1.5">
                        {user.isServerAdmin ? (
                          <Badge tone="accent">{t('users.serverAdmin')}</Badge>
                        ) : null}
                        {user.adminOfCount > 0 ? (
                          <Badge>{t('users.productAdmin', { count: user.adminOfCount })}</Badge>
                        ) : null}
                        {user.status === 'suspended' ? (
                          <Badge tone="danger">{t('status.suspended')}</Badge>
                        ) : null}
                        {!user.totpEnrolled && (user.isServerAdmin || user.adminOfCount > 0) ? (
                          <Badge tone="warning">{t('users.noTotp')}</Badge>
                        ) : null}
                      </div>
                    </Cell>
                    <Cell className="text-muted">
                      {t('users.member', { count: user.productCount })}
                    </Cell>
                    <Cell className="text-muted">
                      {formatRelative(user.lastLoginAt) ?? t('users.never')}
                    </Cell>
                    <Cell>
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          onClick={() =>
                            setServerAdmin.mutate({ id: user.id, next: !user.isServerAdmin })
                          }
                          disabled={isSelf && user.isServerAdmin}
                        >
                          {user.isServerAdmin
                            ? t('users.revokeServerAdmin')
                            : t('users.grantServerAdmin')}
                        </Button>
                        {user.totpEnrolled ? (
                          <Button size="sm" onClick={() => resetTotp.mutate(user.id)}>
                            {t('users.resetTotp')}
                          </Button>
                        ) : null}
                        <Button size="sm" onClick={() => revokeSessions.mutate(user.id)}>
                          {t('users.revokeSessions')}
                        </Button>
                        <Button
                          size="sm"
                          variant={user.status === 'active' ? 'danger' : 'default'}
                          disabled={isSelf}
                          onClick={() =>
                            setUserStatus.mutate({
                              id: user.id,
                              next: user.status === 'active' ? 'suspended' : 'active',
                            })
                          }
                        >
                          {user.status === 'active' ? t('users.suspend') : t('users.reactivate')}
                        </Button>
                      </div>
                    </Cell>
                  </Row>
                );
              })}
            </Table>
          )}
        </Collection>
      </Card>

      <CreatePersonDialog open={creating} onClose={() => setCreating(false)} />

      {users.hasNextPage ? (
        <div className="flex justify-center">
          <Button onClick={() => void users.fetchNextPage()} disabled={users.isFetchingNextPage}>
            {users.isFetchingNextPage ? <Spinner /> : null}
            {t('users.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * An admin may open an account rather than waiting to be asked. It grants nothing: the
 * person still enrols, or is enrolled, before they can install anything.
 */
function CreatePersonDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      guard(() =>
        endpoints.createUser({
          identifier: identifier.trim(),
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(fullName.trim() ? { fullName: fullName.trim() } : {}),
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      setIdentifier('');
      setEmail('');
      setFullName('');
      onClose();
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    create.mutate();
  };

  return (
    <Dialog open={open} title={t('users.createTitle')} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        {error ? <Callout>{error}</Callout> : null}
        <Field label={t('users.identifier')} htmlFor="new-identifier">
          <Input
            id="new-identifier"
            required
            minLength={2}
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
        </Field>
        <Field label={t('users.fullName')} htmlFor="new-full-name">
          <Input
            id="new-full-name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </Field>
        <Field label={t('enrollments.email')} hint={t('users.createHint')} htmlFor="new-email">
          <Input
            id="new-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={create.isPending}>
            {create.isPending ? <Spinner /> : null}
            {t('users.create')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
