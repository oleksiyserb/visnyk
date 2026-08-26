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
    /**
     * How many reverse proxies stand in front, counted from this server outwards.
     * Trusting the whole `X-Forwarded-For` chain means trusting whatever the client wrote
     * at the front of it -- nginx appends rather than replaces -- so every counter keyed
     * on the client address was keyed on a value the attacker chose.
     *
     * Defaults to one in production, which is the deployment in docker-compose.yml, and
     * to none anywhere else, where nothing stands in front and a forwarded header is
     * simply a claim.
     */
    VISNYK_TRUSTED_PROXIES: z.coerce.number().int().min(0).max(8).optional(),
    VISNYK_DOWNLOAD_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

    /** Set the endpoint and the rest becomes required: published artifacts move to S3. */
    VISNYK_S3_ENDPOINT: z.url().optional(),
    VISNYK_S3_BUCKET: z.string().min(1).optional(),
    VISNYK_S3_REGION: z.string().min(1).default('us-east-1'),
    VISNYK_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    VISNYK_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),

    /**
     * Single sign-on. Set the issuer and the client id and a Product may opt in; leave them
     * unset and nothing changes. The client id is public -- native applications hold no
     * secret, and neither does this server. See ADR-0015.
     */
    VISNYK_OIDC_ISSUER: z.url().optional(),
    VISNYK_OIDC_CLIENT_ID: z.string().min(1).optional(),
    /** Only for a provider whose discovery document cannot be reached from here. */
    VISNYK_OIDC_JWKS_URI: z.url().optional(),

    /** Anything nodemailer accepts, e.g. smtp://user:pass@host:587. Unset disables mail. */
    /**
     * `owner/repo` of the Visnyk source, which the console quotes when it tells a
     * developer how to publish: `uses: <owner>/visnyk@v1`. Configuration rather than a
     * constant because a repository changes hands, and the instructions people follow
     * should not have to be found in three translation files when it does.
     */
    VISNYK_SOURCE_REPO: z
      .string()
      .regex(/^[\w.-]+\/[\w.-]+$/, 'must look like owner/repo')
      .optional(),

    VISNYK_SMTP_URL: z.string().min(1).optional(),
    VISNYK_MAIL_FROM: z.string().min(1).default('Visnyk <visnyk@localhost>'),

    VISNYK_BOOTSTRAP_ADMIN_IDENTIFIER: z.string().min(1).optional(),
    VISNYK_BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12).optional(),
  })
  .refine((c) => !c.VISNYK_OIDC_ISSUER === !c.VISNYK_OIDC_CLIENT_ID, {
    message: 'VISNYK_OIDC_ISSUER and VISNYK_OIDC_CLIENT_ID are set together or not at all',
    path: ['VISNYK_OIDC_ISSUER'],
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

export type Config = z.infer<typeof Env> & {
  isProduction: boolean;
  /** Resolved: the schema leaves it optional so the default can depend on NODE_ENV. */
  VISNYK_TRUSTED_PROXIES: number;
};

/**
 * A key present but empty means the operator left the line in and filled nothing in --
 * `.env.example` ships several of them that way, and the documented reading is "off".
 * Passing the empty string through instead fails validation and the server never starts.
 */
const withoutBlanks = (source: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(withoutBlanks(source));
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid configuration:\n${problems}\n\nSee .env.example.`);
  }
  const isProduction = parsed.data.NODE_ENV === 'production';
  return {
    ...parsed.data,
    VISNYK_TRUSTED_PROXIES: parsed.data.VISNYK_TRUSTED_PROXIES ?? (isProduction ? 1 : 0),
    isProduction,
  };
}

export const CONFIG = Symbol('visnyk.config');
