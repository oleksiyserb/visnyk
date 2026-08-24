import { z } from 'zod';

const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    VISNYK_PUBLIC_URL: z.url(),
    DATABASE_URL: z.string().min(1),

    /**
     * Ed25519 seed for signing served Manifests. A published identity: clients pin its
     * public half, so replacing it needs the procedure in ADR-0009. Not a release key —
     * see ADR-0002.
     */
    VISNYK_MANIFEST_KEY: z.string().length(43),

    /**
     * Symmetric secret for everything the server signs only for itself — download URLs and
     * login challenges. Nobody pins it, so it can be replaced whenever, at the cost of a
     * few minutes of in-flight links. Kept apart from the manifest key so rotating the one
     * clients depend on does not disturb the ones they do not. See ADR-0010.
     */
    VISNYK_SECRET_KEY: z.string().min(32),

    /**
     * Always needed: uploads are staged here whatever the durable store is, because S3 has
     * no append and a 2 GB installer arrives in chunks. See ADR-0014.
     */
    VISNYK_STORAGE_DIR: z.string().min(1),
    VISNYK_XACCEL_PREFIX: z.string().startsWith('/').default('/_artifacts/'),
    VISNYK_DOWNLOAD_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

    /** Set the endpoint and the rest becomes required: published artifacts move to S3. */
    VISNYK_S3_ENDPOINT: z.url().optional(),
    VISNYK_S3_BUCKET: z.string().min(1).optional(),
    VISNYK_S3_REGION: z.string().min(1).default('us-east-1'),
    VISNYK_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    VISNYK_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),

    /** Anything nodemailer accepts, e.g. smtp://user:pass@host:587. Unset disables mail. */
    VISNYK_SMTP_URL: z.string().min(1).optional(),
    VISNYK_MAIL_FROM: z.string().min(1).default('Visnyk <visnyk@localhost>'),

    VISNYK_BOOTSTRAP_ADMIN_IDENTIFIER: z.string().min(1).optional(),
    VISNYK_BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12).optional(),
  })
  .refine(
    (c) =>
      c.VISNYK_S3_ENDPOINT === undefined ||
      (c.VISNYK_S3_BUCKET && c.VISNYK_S3_ACCESS_KEY_ID && c.VISNYK_S3_SECRET_ACCESS_KEY),
    {
      message:
        'VISNYK_S3_ENDPOINT needs VISNYK_S3_BUCKET, VISNYK_S3_ACCESS_KEY_ID and VISNYK_S3_SECRET_ACCESS_KEY',
      path: ['VISNYK_S3_ENDPOINT'],
    },
  );

export type Config = z.infer<typeof Env> & { isProduction: boolean };

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid configuration:\n${problems}\n\nSee .env.example.`);
  }
  return { ...parsed.data, isProduction: parsed.data.NODE_ENV === 'production' };
}

export const CONFIG = Symbol('visnyk.config');
