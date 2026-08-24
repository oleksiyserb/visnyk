import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ENROLLMENT_FIELDS, type EnrollmentField } from '@visnyk/schemas';
import { endpoints, type Audience, type Product } from '../../lib/api.js';
import { messageFor } from '../../lib/errors.js';
import {
  reconcile,
  toggleField,
  toggleRequired,
  validate,
  type Adjustment,
  type Policy,
} from '../../lib/policy.js';
import {
  Button,
  Callout,
  Card,
  Field,
  Input,
  Select,
  Spinner,
  Switch,
  TagList,
} from '../../components/ui.jsx';
import { FirmwareCard } from './FirmwareCard.jsx';
import { ProductAdmins } from './ProductAdmins.jsx';

interface Draft {
  name: string;
  description: string;
  audience: Audience;
  policy: Policy;
}

const draftOf = (product: Product): Draft => ({
  name: product.name,
  description: product.description ?? '',
  audience: product.audience,
  policy: product.enrollmentPolicy as Policy,
});

export function SettingsTab({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const product = useQuery<Product>({
    queryKey: ['product', slug],
    queryFn: () => endpoints.product(slug),
  });

  const [draft, setDraft] = useState<Draft | null>(null);
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (product.data) setDraft(draftOf(product.data));
  }, [product.data]);

  const save = useMutation({
    mutationFn: (next: Draft) =>
      endpoints.updateProduct(slug, {
        name: next.name,
        description: next.description,
        audience: next.audience,
        enrollmentPolicy: next.policy,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['product', slug] });
      await queryClient.invalidateQueries({ queryKey: ['products'] });
      setAdjustments([]);
      setSaved(true);
    },
    onError: (cause) => setError(messageFor(cause, t)),
  });

  if (!draft || product.isPending) {
    return (
      <Card>
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      </Card>
    );
  }

  const collects = (field: EnrollmentField) => draft.policy.collectFields.includes(field);
  const hasEmail = collects('email');
  const problems = validate(draft.policy);
  const dirty = product.data
    ? JSON.stringify(draft) !== JSON.stringify(draftOf(product.data))
    : false;

  const apply = (result: { policy: Policy; adjustments: Adjustment[] }) => {
    setDraft({ ...draft, policy: result.policy });
    setAdjustments(result.adjustments);
    setSaved(false);
    setError(null);
  };

  const patch = (patchDraft: Partial<Draft>) => {
    setDraft({ ...draft, ...patchDraft });
    setSaved(false);
  };

  return (
    <div className="flex flex-col gap-4 pb-16">
      {error ? <Callout>{error}</Callout> : null}
      {adjustments.length > 0 ? (
        <Callout tone="warning">
          <ul className="list-inside list-disc">
            {adjustments.map((key) => (
              <li key={key}>{t(`settings.adjusted.${key}`)}</li>
            ))}
          </ul>
        </Callout>
      ) : null}

      <Card title={t('settings.product')}>
        <div className="grid gap-3 p-3 sm:grid-cols-2">
          <Field label={t('products.name')} htmlFor="s-name">
            <Input
              id="s-name"
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </Field>
          <Field label={t('products.audience')} htmlFor="s-audience">
            <Select
              id="s-audience"
              value={draft.audience}
              onChange={(e) => patch({ audience: e.target.value as Audience })}
            >
              <option value="internal">{t('products.audienceInternal')}</option>
              <option value="external">{t('products.audienceExternal')}</option>
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <Field label={t('products.description')} htmlFor="s-description">
              <Input
                id="s-description"
                value={draft.description}
                onChange={(e) => patch({ description: e.target.value })}
              />
            </Field>
          </div>
        </div>
        <p className="border-t border-line px-3 py-2 text-xs text-faint">
          {t('settings.serial', { serial: product.data?.manifestSerial ?? 0 })}
        </p>
      </Card>

      <Card title={t('settings.whoGetsIn')}>
        <div className="flex flex-col gap-1 p-3">
          <Switch
            label={t('settings.allowSelfEnrollment')}
            hint={t('settings.allowSelfEnrollmentHint')}
            checked={draft.policy.allowSelfEnrollment}
            onChange={(v) => apply(reconcile({ ...draft.policy, allowSelfEnrollment: v }))}
          />
          <Switch
            label={t('settings.requiresApproval')}
            hint={t('settings.requiresApprovalHint')}
            checked={draft.policy.requiresApproval}
            onChange={(v) => apply(reconcile({ ...draft.policy, requiresApproval: v }))}
          />
          <Switch
            label={t('settings.allowOidc')}
            hint={hasEmail ? t('settings.allowOidcHint') : t('settings.allowOidcNeedsEmail')}
            checked={draft.policy.allowOidc}
            disabled={!hasEmail}
            onChange={(v) => apply(reconcile({ ...draft.policy, allowOidc: v }))}
          />
          <div className="mt-2">
            <Field
              label={t('settings.autoApproveDomains')}
              hint={hasEmail ? t('settings.autoApproveDomainsHint') : undefined}
            >
              {hasEmail ? (
                <TagList
                  values={draft.policy.autoApproveEmailDomains}
                  placeholder="company.com"
                  addLabel={t('settings.addDomain')}
                  onChange={(values) =>
                    apply(reconcile({ ...draft.policy, autoApproveEmailDomains: values }))
                  }
                />
              ) : (
                <p className="text-xs text-warning">{t('settings.needsEmail')}</p>
              )}
            </Field>
          </div>
        </div>
      </Card>

      <Card title={t('settings.whatToCollect')}>
        <div className="flex flex-col gap-1 p-3">
          <p className="mb-1 text-xs text-muted">{t('settings.whatToCollectHint')}</p>
          {ENROLLMENT_FIELDS.map((field) => (
            <div key={field} className="flex flex-wrap items-center gap-x-6">
              <div className="min-w-40">
                <Switch
                  label={t(`settings.field.${field}`)}
                  checked={collects(field)}
                  onChange={(v) => apply(toggleField(draft.policy, field, v))}
                />
              </div>
              <Switch
                label={t('settings.required')}
                checked={draft.policy.requiredFields.includes(field)}
                disabled={!collects(field)}
                onChange={(v) => apply(toggleRequired(draft.policy, field, v))}
              />
            </div>
          ))}
          <div className="mt-2 border-t border-line pt-2">
            <Switch
              label={t('settings.requiresPassword')}
              hint={t('settings.requiresPasswordHint')}
              checked={draft.policy.requiresPassword}
              disabled={!hasEmail}
              disabledReason={t('settings.needsEmail')}
              onChange={(v) => apply(reconcile({ ...draft.policy, requiresPassword: v }))}
            />
          </div>
        </div>
      </Card>

      {product.data ? <FirmwareCard slug={slug} product={product.data} /> : null}

      <ProductAdmins slug={slug} />

      <Card title={t('settings.timing')}>
        <div className="grid gap-3 p-3 sm:grid-cols-3">
          <Field label={t('settings.defaultChannel')} htmlFor="s-channel">
            <Select
              id="s-channel"
              value={draft.policy.defaultChannel}
              onChange={(e) =>
                apply(
                  reconcile({
                    ...draft.policy,
                    defaultChannel: e.target.value as Policy['defaultChannel'],
                  }),
                )
              }
            >
              <option value="stable">{t('status.stable')}</option>
              <option value="beta">{t('status.beta')}</option>
            </Select>
          </Field>
          <Field
            label={t('settings.offlineGrace')}
            hint={t('settings.offlineGraceHint')}
            htmlFor="s-grace"
          >
            <Input
              id="s-grace"
              type="number"
              min={1}
              max={365}
              className="tabular"
              value={draft.policy.offlineGraceDays}
              onChange={(e) =>
                apply(reconcile({ ...draft.policy, offlineGraceDays: Number(e.target.value) }))
              }
            />
          </Field>
          <Field
            label={t('settings.manifestTtl')}
            hint={t('settings.manifestTtlHint')}
            htmlFor="s-ttl"
          >
            <Input
              id="s-ttl"
              type="number"
              min={5}
              max={10080}
              className="tabular"
              value={draft.policy.manifestTtlMinutes}
              onChange={(e) =>
                apply(reconcile({ ...draft.policy, manifestTtlMinutes: Number(e.target.value) }))
              }
            />
          </Field>
        </div>
      </Card>

      <div className="fixed inset-x-0 bottom-0 border-t border-line bg-surface/95 backdrop-blur">
        <div className="vk-container flex items-center justify-end gap-3 px-4 py-2">
          {problems.length > 0 ? (
            <span className="mr-auto text-xs text-danger">{problems[0]}</span>
          ) : saved ? (
            <span className="mr-auto text-xs text-success">{t('settings.saved')}</span>
          ) : dirty ? (
            <span className="mr-auto text-xs text-muted">{t('settings.unsaved')}</span>
          ) : null}
          <Button
            variant="ghost"
            disabled={!dirty}
            onClick={() => {
              if (!product.data) return;
              setDraft(draftOf(product.data));
              setAdjustments([]);
              setError(null);
              setSaved(false);
            }}
          >
            {t('settings.discard')}
          </Button>
          <Button
            variant="primary"
            disabled={!dirty || problems.length > 0 || save.isPending}
            onClick={() => save.mutate(draft)}
          >
            {save.isPending ? <Spinner /> : null}
            {t('settings.save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
