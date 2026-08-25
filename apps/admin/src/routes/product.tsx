import { Link, useParams, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { endpoints, type Product } from '../lib/api.js';
import { Badge, Spinner } from '../components/ui.jsx';
import { AccessTab } from './tabs/AccessTab.jsx';
import { DevicesTab } from './tabs/DevicesTab.jsx';
import { InstallationsTab } from './tabs/InstallationsTab.jsx';
import { IntegrationTab } from './tabs/IntegrationTab.jsx';
import { KeysTab } from './tabs/KeysTab.jsx';
import { SettingsTab } from './tabs/SettingsTab.jsx';
import { StatsTab } from './tabs/StatsTab.jsx';
import { ReleasesTab } from './tabs/ReleasesTab.jsx';
import { PRODUCT_TABS, type ProductTab } from './productTabs.js';

export { PRODUCT_TABS, type ProductTab } from './productTabs.js';

const LABELS: Record<ProductTab, string> = {
  releases: 'product.releases',
  enrollments: 'product.enrollments',
  installations: 'product.installations',
  devices: 'product.devices',
  stats: 'product.stats',
  access: 'product.access',
  integration: 'product.integration',
  settings: 'product.settings',
};

export function ProductPage() {
  const { t } = useTranslation();
  const { slug } = useParams({ from: '/app/products/$slug' });
  const { tab } = useSearch({ from: '/app/products/$slug' });

  const product = useQuery<Product>({
    queryKey: ['product', slug],
    queryFn: () => endpoints.product(slug),
  });

  /**
   * An Application has Members and Installations; a Firmware has Devices. Neither has the
   * other's, so those tabs are not hidden detail -- there is nothing behind them.
   * See ADR-0013 and ADR-0017.
   */
  const isFirmware = product.data?.kind === 'firmware';
  const tabs = PRODUCT_TABS.filter((name) =>
    isFirmware ? name !== 'enrollments' && name !== 'installations' : name !== 'devices',
  );

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold tracking-tight">
          {product.data?.name ?? <Spinner />}
        </h1>
        {product.data ? (
          <>
            {isFirmware ? <Badge tone="accent">{t('products.kindFirmware')}</Badge> : null}
            <Badge tone={product.data.audience === 'external' ? 'warning' : 'neutral'}>
              {product.data.audience}
            </Badge>
            <code className="font-mono text-xs text-faint select-all">{product.data.slug}</code>
          </>
        ) : null}
      </header>

      <nav className="flex gap-1 border-b border-line" role="tablist">
        {tabs.map((name) => (
          <Link
            key={name}
            to="/products/$slug"
            params={{ slug }}
            search={{ tab: name }}
            role="tab"
            aria-selected={tab === name}
            className={
              '-mb-px border-b-2 px-3 py-1.5 text-sm transition-colors ' +
              (tab === name
                ? 'border-accent text-ink'
                : 'border-transparent text-muted hover:text-ink')
            }
          >
            {t(LABELS[name])}
          </Link>
        ))}
      </nav>

      {tab === 'releases' ? <ReleasesTab slug={slug} /> : null}
      {tab === 'enrollments' && !isFirmware ? <AccessTab slug={slug} /> : null}
      {tab === 'installations' && !isFirmware ? <InstallationsTab slug={slug} /> : null}
      {tab === 'devices' && isFirmware ? <DevicesTab slug={slug} /> : null}
      {tab === 'stats' ? <StatsTab slug={slug} /> : null}
      {tab === 'access' ? <KeysTab slug={slug} /> : null}
      {tab === 'integration' ? <IntegrationTab slug={slug} /> : null}
      {tab === 'settings' ? <SettingsTab slug={slug} /> : null}
    </div>
  );
}
