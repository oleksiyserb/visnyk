import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from './ui.jsx';

/** Shown when a second factor is first set up, and again when one is replaced. */
export function EnrolmentSecret({ otpauthUrl, secret }: { otpauthUrl: string; secret: string }) {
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
        <img
          src={dataUrl}
          alt=""
          width={160}
          height={160}
          className="rounded-[--radius-sm] bg-white p-1"
        />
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
