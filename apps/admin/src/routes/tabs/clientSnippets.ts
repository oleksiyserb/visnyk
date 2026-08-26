export const CLIENT_LANGUAGES = ['cpp', 'python', 'typescript'] as const;
export type ClientLanguage = (typeof CLIENT_LANGUAGES)[number];

export const CLIENT_LANGUAGE_NAMES: Record<ClientLanguage, string> = {
  cpp: 'C++ / Qt',
  python: 'Python / Qt',
  typescript: 'TypeScript',
};

export interface SnippetContext {
  serverUrl: string;
  productSlug: string;
  /** `owner/repo` of the Visnyk source, or null when the server has not been told. */
  sourceRepo: string | null;
  releaseKeys: Record<string, string>;
  serverKeys: Record<string, string>;
}

interface ClientSnippets {
  create: string;
  signIn: string;
  update: string;
}

const firstOf = (keys: Record<string, string>): [string, string] | null => {
  const [id] = Object.keys(keys);
  return id ? [id, keys[id]!] : null;
};

function typescript(context: SnippetContext): ClientSnippets {
  const release = firstOf(context.releaseKeys);
  const serverEntries = Object.entries(context.serverKeys)
    .map(([id, key]) => `    '${id}': '${key}',`)
    .join('\n');

  return {
    create: [
      "import { VisnykClient, fileStorage } from '@visnyk/client-sdk';",
      '',
      'const client = new VisnykClient({',
      `  server: '${context.serverUrl}',`,
      `  productSlug: '${context.productSlug}',`,
      release
        ? `  releaseKeys: { '${release[0]}': '${release[1]}' },`
        : '  releaseKeys: { /* register a signing key first */ },',
      '  serverKeys: {',
      serverEntries,
      '  },',
      "  storage: fileStorage(configPath('visnyk.json')),",
      "  target: 'windows-x64',",
      '  currentVersion: app.getVersion(),',
      '});',
    ].join('\n'),
    signIn: [
      'const policy = await client.policy();',
      '// render exactly policy.collectFields, mark policy.requiredFields',
      '',
      "let state = await client.activate('this-machine');",
      "if (state.state === 'not_registered') {",
      '  state = await client.register({ identifier, fields });',
      '}',
      "// 'awaiting_approval' → show a waiting screen and retry on next start",
    ].join('\n'),
    update: [
      'const update = await client.checkForUpdate();',
      'if (update) {',
      '  const bytes = await client.download(update); // hash-checked',
      '  installAndRestart(bytes);',
      '}',
    ].join('\n'),
  };
}

function python(context: SnippetContext): ClientSnippets {
  const release = firstOf(context.releaseKeys);
  const serverEntries = Object.entries(context.serverKeys)
    .map(([id, key]) => `        "${id}": "${key}",`)
    .join('\n');

  return {
    create: [
      context.sourceRepo
        ? `# pip install "visnyk-client @ git+ssh://git@github.com/${context.sourceRepo}.git#subdirectory=clients/python"`
        : '# pip install the client from a checkout of the Visnyk repository, subdirectory clients/python',
      '# `cryptography`, so it drops into a PySide or PyQt application unchanged.',
      'from pathlib import Path',
      'from visnyk_client import VisnykClient, VisnykError',
      '',
      'client = VisnykClient(',
      `    server="${context.serverUrl}",`,
      `    product_slug="${context.productSlug}",`,
      release
        ? `    release_keys={"${release[0]}": "${release[1]}"},`
        : '    release_keys={},  # register a signing key first',
      '    server_keys={',
      serverEntries,
      '    },',
      '    target="windows-x64",',
      '    current_version=APP_VERSION,',
      '    state_path=Path.home() / ".config" / "atlas" / "visnyk.json",',
      ')',
    ].join('\n'),
    signIn: [
      'policy = client.policy()',
      '# build the form from policy["collectFields"]; mark policy["requiredFields"]',
      '',
      'state = client.activate(label=platform.node())',
      'if state == "not_registered":',
      '    state = client.register(identifier, fields)',
      '',
      'if state == "awaiting_approval":',
      '    show_waiting_screen()   # retry on next start; nothing is installable yet',
    ].join('\n'),
    update: [
      'update = client.check_for_update()',
      'if update is not None:',
      '    # QThread, or anything else that keeps the event loop free.',
      '    payload = client.download(update)   # size and sha256 checked before it returns',
      '    install_and_restart(payload)',
    ].join('\n'),
  };
}

function cpp(context: SnippetContext): ClientSnippets {
  const release = firstOf(context.releaseKeys);
  const serverEntries = Object.entries(context.serverKeys)
    .map(([id, key]) => `      {"${id}", "${key}"},`)
    .join('\n');

  return {
    create: [
      '// clients/cpp is a verification core, not an HTTP client: it has no dependencies',
      '// and does not know about networks. Qt does the fetching, this does the trusting.',
      '#include <visnyk/verify.hpp>',
      '#include <visnyk/openssl_crypto.hpp>',
      '',
      'visnyk::TrustAnchors anchors;',
      release
        ? `anchors.releaseKeys = {{"${release[0]}", "${release[1]}"}};`
        : 'anchors.releaseKeys = {};  // register a signing key first',
      'anchors.serverKeys = {',
      serverEntries,
      '};',
      '// Persisted across restarts, or the rollback check does nothing.',
      'anchors.lastAcceptedSerial = settings.value("visnyk/serial", -1).toLongLong();',
    ].join('\n'),
    signIn: [
      '// Registration and activation are plain JSON over HTTPS — use QNetworkAccessManager',
      '// and the endpoints listed below. Store the returned token where Qt keeps secrets.',
      'const QJsonObject policy = getJson(kPolicyUrl);',
      '// build the form from policy["collectFields"], mark policy["requiredFields"]',
      '',
      'QJsonObject body{{"identifier", identifier}, {"fields", fields}};',
      'const QJsonObject registered = postJson(kRegisterUrl, body);',
      'settings.setValue("visnyk/claim", registered["claimSecret"].toString());',
    ].join('\n'),
    update: [
      'visnyk::Json signed;',
      'if (!visnyk::Json::parse(reply->readAll().toStdString(), signed)) return;',
      '',
      'const visnyk::OpenSslCrypto crypto;   // or your own Crypto, it is two methods',
      'const auto result = visnyk::verifyManifest(signed, anchors, crypto);',
      'if (!result.ok) {',
      '  qWarning() << "manifest refused:" << QString::fromStdString(result.code);',
      '  return;   // install nothing',
      '}',
      '',
      'visnyk::UpdateQuery query;',
      `query.productSlug = "${context.productSlug}";`,
      'query.target = "windows-x64";',
      'query.currentVersion = APP_VERSION;',
      'query.subscribedChannel = "stable";',
      '',
      'const visnyk::Json update = visnyk::pickUpdate(result.manifest, query);',
      'if (!update.isNull()) downloadAndVerifyHash(update);',
    ].join('\n'),
  };
}

const BUILDERS: Record<ClientLanguage, (context: SnippetContext) => ClientSnippets> = {
  cpp,
  python,
  typescript,
};

export const snippetsFor = (language: ClientLanguage, context: SnippetContext): ClientSnippets =>
  BUILDERS[language](context);
