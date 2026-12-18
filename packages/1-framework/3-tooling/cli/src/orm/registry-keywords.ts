import { type } from 'arktype';
import { redactUrlCredentials } from '../utils/url-credentials';
import { type ReleaseVersion, releaseVersionOf } from './init-release';
import { keywordsOf } from './package-manifest';

/** What asking the registry for the latest version of a package gave. `registry` is the URL asked, without credentials. */
export type RegistryLookup =
  | { readonly kind: 'read'; readonly registry: string; readonly keywords: readonly string[] }
  | { readonly kind: 'not-found'; readonly registry: string }
  | { readonly kind: 'lookup-failed'; readonly registry: string; readonly cause: string };

/**
 * Reads the `keywords` of version `spec` of a package (a version, or a dist-tag such as `latest`) from
 * the registry `env` names. Rejects with the signal's reason when `signal` aborts.
 */
export type LookUpRegistryKeywords = (
  packageName: string,
  options: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly signal: AbortSignal;
    readonly spec: string;
  },
) => Promise<RegistryLookup>;

export const DEFAULT_REGISTRY = 'https://registry.npmjs.org';

export const REGISTRY_LOOKUP_TIMEOUT_MILLIS = 10_000;

export const REGISTRY_MANIFEST_LIMIT_BYTES = 1024 * 1024;

const REGISTRY_VARIABLE = 'npm_config_registry';

const LatestManifest = type({ name: 'string', version: 'string' });

/** Every published version, with its `peerDependencies`; it grows with each release, so it may be far larger than one manifest. */
export const REGISTRY_PACKUMENT_LIMIT_BYTES = 64 * 1024 * 1024;

const ABBREVIATED_PACKUMENT = 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8';

const Packument = type({ name: 'string', versions: 'Record<string, unknown>' });

const DistTags = type('Record<string, string>');

class ManifestTooLarge extends Error {}

/** Package managers read their environment settings in any letter case; the lower-case one wins. */
function configuredRegistry(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const lower = env[REGISTRY_VARIABLE];
  if (lower !== undefined) {
    return lower;
  }
  const other = Object.keys(env).find((key) => key.toLowerCase() === REGISTRY_VARIABLE);
  return other === undefined ? undefined : env[other];
}

function registryOf(env: Readonly<Record<string, string | undefined>>): string {
  const configured = configuredRegistry(env)?.trim();
  return (configured === undefined || configured === '' ? DEFAULT_REGISTRY : configured).replace(
    /\/+$/,
    '',
  );
}

/** The registry URL without its userinfo, since init sends no credentials. */
function withoutCredentials(registry: string): string {
  try {
    const url = new URL(registry);
    url.username = '';
    url.password = '';
    return url.href.replace(/\/+$/, '');
  } catch {
    return redactUrlCredentials(registry);
  }
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const code = Reflect.get(error, 'code');
  return error.message !== '' ? error.message : typeof code === 'string' ? code : error.name;
}

function failureMessage(error: unknown): string {
  const message = describeError(error);
  if (!(error instanceof Error) || error.cause === undefined) {
    return message;
  }
  const cause = describeError(error.cause);
  return cause === '' ? message : `${message} (${cause})`;
}

function abortedWith(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

async function readBody(response: Response, signal: AbortSignal, limit: number): Promise<string> {
  if (response.body === null) {
    return '';
  }
  const reader = response.body.getReader();
  const aborted = abortedWith(signal);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size > limit) {
        throw new ManifestTooLarge();
      }
      chunks.push(value);
    }
  } catch (error) {
    reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    aborted.catch(() => undefined);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

async function readDocument(
  url: string,
  signal: AbortSignal,
  request: DocumentRequest,
): Promise<{ readonly status: number; readonly ok: boolean; readonly text: string }> {
  const response = await Promise.race([
    fetch(url, { signal, headers: { accept: request.accept } }),
    abortedWith(signal),
  ]);
  return {
    status: response.status,
    ok: response.ok,
    text: await readBody(response, signal, request.limit),
  };
}

interface DocumentRequest {
  readonly accept: string;
  readonly limit: number;
}

const MANIFEST_REQUEST: DocumentRequest = {
  accept: 'application/json',
  limit: REGISTRY_MANIFEST_LIMIT_BYTES,
};

/** A version's manifest, as the registry gave it, or why it could not be read. */
type ManifestLookup =
  | { readonly kind: 'read'; readonly registry: string; readonly manifest: Record<string, unknown> }
  | Exclude<RegistryLookup, { readonly kind: 'read' }>;

function lookUpManifest(
  packageName: string,
  spec: string,
  options: LookupOptions,
): Promise<ManifestLookup> {
  return lookUpDocument(
    `${packageName.replace('/', '%2F')}/${encodeURIComponent(spec)}`,
    options,
    MANIFEST_REQUEST,
    (body) => {
      const manifest = LatestManifest(body);
      return manifest instanceof type.errors ? manifest.summary : manifest;
    },
  );
}

interface LookupOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly signal: AbortSignal;
  /** One time limit shared by several reads; each read gets its own when absent. */
  readonly deadline?: AbortSignal;
}

async function lookUpDocument(
  path: string,
  options: LookupOptions,
  request: DocumentRequest,
  validate: (body: unknown) => Record<string, unknown> | string,
): Promise<ManifestLookup> {
  const configured = registryOf(options.env);
  const registry = withoutCredentials(configured);
  const url = `${registry}/${path}`;
  const failed = (cause: string): ManifestLookup => ({
    kind: 'lookup-failed',
    registry,
    cause: redactUrlCredentials(cause),
  });

  const own = new AbortController();
  const timer =
    options.deadline === undefined
      ? setTimeout(() => own.abort(), REGISTRY_LOOKUP_TIMEOUT_MILLIS)
      : undefined;
  const timeout = options.deadline ?? own.signal;
  const signal = AbortSignal.any([options.signal, timeout]);
  let answer: Awaited<ReturnType<typeof readDocument>>;
  try {
    answer = await readDocument(url, signal, request);
  } catch (error) {
    if (options.signal.aborted) {
      throw options.signal.reason;
    }
    if (timeout.aborted) {
      return failed(
        `the registry did not answer within ${REGISTRY_LOOKUP_TIMEOUT_MILLIS / 1000} seconds`,
      );
    }
    if (error instanceof ManifestTooLarge) {
      return failed(`the registry's answer is larger than ${request.limit / 1024 / 1024} MiB`);
    }
    return failed(failureMessage(error));
  } finally {
    clearTimeout(timer);
  }

  if (answer.status === 404) {
    return { kind: 'not-found', registry };
  }
  if (!answer.ok) {
    return failed(`the registry answered with status ${answer.status}`);
  }
  let body: unknown;
  try {
    body = JSON.parse(answer.text);
  } catch (error) {
    return failed(`the registry's answer is not a package manifest: ${failureMessage(error)}`);
  }
  const manifest = validate(body);
  if (typeof manifest === 'string') {
    return failed(`the registry's answer is not a package manifest: ${manifest}`);
  }
  return { kind: 'read', registry, manifest };
}

export const lookUpRegistryKeywords: LookUpRegistryKeywords = async (packageName, options) => {
  const lookup = await lookUpManifest(packageName, options.spec, options);
  return lookup.kind === 'read'
    ? { kind: 'read', registry: lookup.registry, keywords: keywordsOf(lookup.manifest) }
    : lookup;
};

/**
 * The version and `peerDependencies` the registry `env` names publishes for `spec` (a version or a
 * dist-tag) of a package; `undefined` when it cannot be read.
 */
export type LookUpRegistryPeers = (
  packageName: string,
  spec: string,
  options: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly signal: AbortSignal;
  },
) => Promise<PublishedPackage | undefined>;

export const lookUpRegistryPeers: LookUpRegistryPeers = async (packageName, spec, options) => {
  const lookup = await lookUpManifest(packageName, spec, options);
  if (lookup.kind !== 'read') {
    return undefined;
  }
  const version = lookup.manifest['version'];
  const peers = lookup.manifest['peerDependencies'];
  return {
    version: typeof version === 'string' ? version : undefined,
    peerDependencies:
      typeof peers === 'object' && peers !== null && !Array.isArray(peers)
        ? Object.fromEntries(
            Object.entries(peers).filter(
              (entry): entry is [string, string] => typeof entry[1] === 'string',
            ),
          )
        : {},
    peerDependenciesMeta: lookup.manifest['peerDependenciesMeta'],
  };
};

/** What a published version names as its version and peers. */
export interface PublishedPackage {
  readonly version: string | undefined;
  readonly peerDependencies: Readonly<Record<string, string>>;
  /** Its `peerDependenciesMeta`, as published, which says which peers are optional. */
  readonly peerDependenciesMeta: unknown;
}

/**
 * The version of `packageName` that belongs to the release of the running toolchain,
 * `toolchainVersion`: the newest whose `@prisma/orm-toolchain` peer admits it. The versions behind
 * the package's dist-tags are read first; the whole list of versions only when none of them admits
 * it, or when the dist-tags or a tagged version cannot be read. Every read shares one time limit. Rejects with the signal's reason when `signal` aborts.
 */
export type LookUpReleaseVersion = (
  packageName: string,
  toolchainVersion: string,
  options: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly signal: AbortSignal;
  },
) => Promise<ReleaseVersion>;

export const lookUpReleaseVersion: LookUpReleaseVersion = async (
  packageName,
  toolchainVersion,
  options,
) => {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), REGISTRY_LOOKUP_TIMEOUT_MILLIS);
  const shared: LookupOptions = { ...options, deadline: limit.signal };
  const name = packageName.replace('/', '%2F');
  const releaseFromTags = async (tags: Record<string, unknown>) => {
    const tagged = [...new Set(Object.values(tags).filter(isString))];
    const manifests = await Promise.all(
      tagged.map((version) => lookUpManifest(packageName, version, shared)),
    );
    const read = manifests.flatMap((manifest) =>
      manifest.kind === 'read' && typeof manifest.manifest['version'] === 'string'
        ? [[manifest.manifest['version'], stringRecord(manifest.manifest['peerDependencies'])]]
        : [],
    );
    return read.length === manifests.length
      ? releaseVersionOf(Object.fromEntries(read), toolchainVersion)
      : undefined;
  };
  try {
    const tags = await lookUpDocument(
      `-/package/${name}/dist-tags`,
      shared,
      MANIFEST_REQUEST,
      (body) => {
        const read = DistTags(body);
        return read instanceof type.errors ? read.summary : read;
      },
    );
    const fromTags = tags.kind === 'read' ? await releaseFromTags(tags.manifest) : undefined;
    if (fromTags !== undefined && fromTags.kind !== 'none-admits') return fromTags;
    const packument = await lookUpDocument(
      name,
      shared,
      { accept: ABBREVIATED_PACKUMENT, limit: REGISTRY_PACKUMENT_LIMIT_BYTES },
      (body) => {
        const read = Packument(body);
        return read instanceof type.errors ? read.summary : read;
      },
    );
    if (packument.kind !== 'read') return unread(packageName, packument);
    const versions = packument.manifest['versions'];
    const match = releaseVersionOf(
      typeof versions === 'object' && versions !== null
        ? Object.fromEntries(
            Object.entries(versions).map(([version, manifest]) => [
              version,
              stringRecord(
                typeof manifest === 'object' && manifest !== null
                  ? Reflect.get(manifest, 'peerDependencies')
                  : undefined,
              ),
            ]),
          )
        : {},
      toolchainVersion,
    );
    return match.kind === 'none-admits' ? { ...match, registry: packument.registry } : match;
  } finally {
    clearTimeout(timer);
  }
};

function unread(
  packageName: string,
  lookup: Exclude<ManifestLookup, { readonly kind: 'read' }>,
): ReleaseVersion {
  return {
    kind: 'unread',
    registry: lookup.registry,
    cause:
      lookup.kind === 'not-found' ? `the registry has no package ${packageName}` : lookup.cause,
  };
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function stringRecord(value: unknown): Readonly<Record<string, string>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
    : {};
}
