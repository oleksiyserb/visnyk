import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type AdminUser, type ProductAdmin } from '../../lib/api.js';
import { messageFor } from '../../lib/errors.js';
import { useElevation } from '../../components/Elevation.jsx';
import {
  Button,
  Callout,
  Card,
  Cell,
  EmptyState,
  Row,
  Select,
  Spinner,
  Table,
} from '../../components/ui.jsx';
import { useMe } from '../layout.jsx';

/** Only a Server Admin may change this, so the whole card is hidden from anyone else. */
export function ProductAdmins({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const guard = useElevation();
  const me = useMe();
  const [picked, setPicked] = useState('');
  const [error, setError] = useState<string | null>(null);

  const admins = useQuery<ProductAdmin[]>({
    queryKey: ['product-admins', slug],
    queryFn: () => endpoints.productAdmins(slug),
  });

  const candidates = useQuery<AdminUser[]>({
    queryKey: ['users', '', ''],
    queryFn: () => endpoints.users(),
    enabled: me.data?.isServerAdmin === true,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['product-admins', slug] });
  const onError = (cause: unknown) => setError(messageFor(cause, t));

  const add = useMutation({
    mutationFn: (userId: string) => endpoints.addProductAdmin(slug, userId),
    onSuccess: async () => {
      await refresh();
      setPicked('');
    },
    onError,
  });

  const remove = useMutation({
    mutationFn: (userId: string) => guard(() => endpoints.removeProductAdmin(slug, userId)),
    onSuccess: refresh,
    onError,
  });

  if (!me.data?.isServerAdmin) return null;

  const alreadyAdmin = new Set((admins.data ?? []).map((a) => a.userId));
  const available = (candidates.data ?? []).filter(
    (user) => !alreadyAdmin.has(user.id) && user.status === 'active',
  );

  return (
    <Card
      title={t('settings.admins')}
      actions={
        <div className="flex gap-2">
          <div className="w-56">
            <Select value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">{t('settings.pickUser')}</option>
              {available.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.identifier}
                  {user.email ? ` — ${user.email}` : ''}
                </option>
              ))}
            </Select>
          </div>
          <Button
            size="md"
            variant="primary"
            disabled={!picked || add.isPending}
            onClick={() => add.mutate(picked)}
          >
            {add.isPending ? <Spinner /> : null}
            {t('settings.addAdmin')}
          </Button>
        </div>
      }
    >
      {error ? (
        <div className="p-3">
          <Callout>{error}</Callout>
        </div>
      ) : null}

      {admins.isPending ? (
        <EmptyState>
          <Spinner />
        </EmptyState>
      ) : admins.data && admins.data.length > 0 ? (
        <Table head={[t('users.user'), '']}>
          {admins.data.map((admin) => (
            <Row key={admin.userId}>
              <Cell>
                <span className="font-medium">{admin.identifier}</span>
                {admin.email ? <span className="ml-2 text-xs text-faint">{admin.email}</span> : null}
              </Cell>
              <Cell className="text-right">
                <Button size="sm" variant="danger" onClick={() => remove.mutate(admin.userId)}>
                  {t('settings.remove')}
                </Button>
              </Cell>
            </Row>
          ))}
        </Table>
      ) : (
        <EmptyState>{t('settings.adminsEmpty')}</EmptyState>
      )}

      <p className="px-3 pb-3 text-xs text-faint">{t('settings.adminsHint')}</p>
    </Card>
  );
}
