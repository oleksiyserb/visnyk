#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import {
  Channel,
  isValidVersion,
  VersionScheme,
  RELEASE_DESCRIPTOR_SCHEMA,
  SignedReleaseDescriptor,
  type DescriptorArtifact,
  type DescriptorFirmware,
  type ReleaseDescriptor,
} from '@visnyk/schemas';
import { digestFile } from './hash.js';
import { generateKeyPair, keyIdOf } from './keys.js';
import { publishRelease } from './publish.js';
import { signDescriptor, verifyDescriptor } from './sign.js';

const USAGE = `visnyk-sign — build and sign a Release Descriptor

  keygen
      Generate an Ed25519 signing key. Store the private key as a CI secret and
      register the public key on the Product.

  secret
      Generate the server's symmetric secret (VISNYK_SECRET_KEY). Unlike a signing
      key nobody pins this, so it can be replaced whenever.

  sign --product <slug> --version <version>
       [--versioning semver|date] [--channel stable|beta]
       --artifact <target>=<path> [--artifact ...]
       [--firmware <slug>=<version> ...]
       [--notes-file <path>] [--released-at <iso>] [--out <path>]
      Reads the private key from VISNYK_SIGNING_KEY.

  verify --file <path> --public-key <base64url>

  publish --server <url> --product <slug> --release <path>
          --artifact <target>=<path> [--artifact ...]
      Uploads each artifact in resumable chunks, then publishes the signed release.
      Reads the CI credential from VISNYK_CI_TOKEN.
`;

async function keygen(): Promise<void> {
  const { privateKey, publicKey, keyId } = generateKeyPair();
  process.stderr.write('Store the private key as a secret. It is shown once.\n\n');
  process.stdout.write(
    `VISNYK_SIGNING_KEY=${privateKey}\nPUBLIC_KEY=${publicKey}\nKEY_ID=${keyId}\n`,
  );
}

function secret(): void {
  // 256 bits, the same strength as every other credential the server issues.
  process.stderr.write('Set this as VISNYK_SECRET_KEY. It is shown once.\n\n');
  process.stdout.write(`VISNYK_SECRET_KEY=${randomBytes(32).toString('base64url')}\n`);
}

async function sign(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      product: { type: 'string' },
      version: { type: 'string' },
      versioning: { type: 'string', default: 'semver' },
      channel: { type: 'string', default: 'stable' },
      artifact: { type: 'string', multiple: true, default: [] },
      firmware: { type: 'string', multiple: true, default: [] },
      'notes-file': { type: 'string' },
      'released-at': { type: 'string' },
      out: { type: 'string', default: 'release.json' },
    },
  });

  const seed = process.env['VISNYK_SIGNING_KEY'];
  if (!seed) throw new Error('VISNYK_SIGNING_KEY is not set');
  if (!values.product) throw new Error('--product is required');
  if (!values.version) throw new Error('--version is required');

  const versioning = VersionScheme.parse(values.versioning);
  if (!isValidVersion(versioning, values.version)) {
    throw new Error(`"${values.version}" is not a valid ${versioning} version`);
  }
  if (values.artifact.length === 0) throw new Error('at least one --artifact is required');

  const artifacts: DescriptorArtifact[] = [];
  for (const entry of values.artifact) {
    const separator = entry.indexOf('=');
    if (separator < 1) throw new Error(`--artifact must be <target>=<path>, got "${entry}"`);
    const target = entry.slice(0, separator);
    const path = entry.slice(separator + 1);
    const { sha256, sizeBytes } = await digestFile(path);
    artifacts.push({ target, filename: basename(path), sizeBytes, sha256 });
  }

  // Which firmware this build was made against, pinned inside the signature. ADR-0018.
  const firmware: DescriptorFirmware[] = values.firmware.map((entry) => {
    const separator = entry.indexOf('=');
    if (separator < 1) throw new Error(`--firmware must be <slug>=<version>, got "${entry}"`);
    return { productSlug: entry.slice(0, separator), version: entry.slice(separator + 1) };
  });

  const notes = values['notes-file'] ? await readFile(values['notes-file'], 'utf8') : undefined;

  const descriptor: ReleaseDescriptor = {
    schema: RELEASE_DESCRIPTOR_SCHEMA,
    productSlug: values.product,
    versioning,
    channel: Channel.parse(values.channel),
    version: values.version,
    releasedAt: values['released-at'] ?? new Date().toISOString(),
    ...(notes !== undefined ? { notes } : {}),
    artifacts,
    ...(firmware.length > 0 ? { firmware } : {}),
  };

  const signed = signDescriptor(descriptor, seed);
  await writeFile(values.out, `${JSON.stringify(signed, null, 2)}\n`, 'utf8');
  process.stderr.write(
    `Signed ${artifacts.length} artifact(s) for ${values.product}@${values.version} ` +
      `(${signed.keyId}) → ${values.out}\n`,
  );
}

async function verify(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: { file: { type: 'string' }, 'public-key': { type: 'string' } },
  });
  if (!values.file || !values['public-key']) {
    throw new Error('--file and --public-key are required');
  }
  const signed = SignedReleaseDescriptor.parse(JSON.parse(await readFile(values.file, 'utf8')));
  const result = verifyDescriptor(signed, values['public-key']);
  if (!result.ok) throw new Error(`verification failed: ${result.code}`);
  process.stderr.write(
    `OK ${result.value.productSlug}@${result.value.version} on ${result.value.channel} ` +
      `(key ${keyIdOf(values['public-key'])})\n`,
  );
}

async function publish(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      server: { type: 'string' },
      product: { type: 'string' },
      release: { type: 'string', default: 'release.json' },
      artifact: { type: 'string', multiple: true, default: [] },
    },
  });

  const token = process.env['VISNYK_CI_TOKEN'];
  if (!token) throw new Error('VISNYK_CI_TOKEN is not set');
  if (!values.server) throw new Error('--server is required');
  if (!values.product) throw new Error('--product is required');

  const files: Record<string, string> = {};
  for (const entry of values.artifact) {
    const separator = entry.indexOf('=');
    if (separator < 1) throw new Error(`--artifact must be <target>=<path>, got "${entry}"`);
    files[entry.slice(0, separator)] = entry.slice(separator + 1);
  }

  const release = SignedReleaseDescriptor.parse(JSON.parse(await readFile(values.release, 'utf8')));
  const result = await publishRelease({
    server: values.server,
    token,
    productSlug: values.product,
    release,
    files,
    onProgress: (message) => process.stderr.write(`${message}\n`),
  });
  process.stderr.write(`Published ${values.product}@${result.version}\n`);
}

const [command, ...rest] = process.argv.slice(2);

try {
  switch (command) {
    case 'keygen':
      await keygen();
      break;
    case 'secret':
      secret();
      break;
    case 'sign':
      await sign(rest);
      break;
    case 'verify':
      await verify(rest);
      break;
    case 'publish':
      await publish(rest);
      break;
    default:
      process.stderr.write(USAGE);
      process.exitCode = command === undefined || command === '--help' ? 0 : 1;
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  // Not process.exit: it tears down sockets mid-close, which aborts the process on Windows.
  process.exitCode = 1;
}
