import { readFile } from 'node:fs/promises';
import type { NewestContractFormatVersion } from '@internal/contract/format-version';
import { CONTRACT_FORMAT, readStoredDocument } from '@internal/contract/stored-format';
import type { ControlTargetDescriptor } from '@internal/framework-components/control';
import { hasMigrations } from '@internal/framework-components/control';
import type { MigrationGraph } from '@internal/migration-tools/graph';
import type { MigrationDirResolution } from '@internal/migration-tools/ref-resolution';
import { APP_SPACE_ID, spaceMigrationDirectory } from '@internal/migration-tools/spaces';
import { blindCast } from '@internal/utils/casts';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { NextAction } from '@internal/utils/structured-error';
import { relative, resolve } from 'pathe';
import type { ControlClient } from '../control-api/types';
import { migrationsDirFor } from '../orm/migration/paths';
import {
  CliStructuredError,
  errorContractTypesModuleMissing,
  errorMigrationModuleMissing,
  errorRuntime,
} from './cli-errors';
import { editFileAction } from './next-actions';
import {
  hasUrlScheme,
  passwordQueryValues,
  redactUrlCredentials,
  urlUserinfo,
} from './url-credentials';

const PASSWORD_QUERY_KEY = /password/i;
const PASSWORD_ASSIGNMENT = /(\b\w*password\w*\s*=\s*)('[^']*'|"[^"]*"|[^\s&'"]+)/gi;

export function contractTypesModuleOf(config: {
  readonly contract?: { readonly typesModule?: string };
}): Result<string, CliStructuredError> {
  const module = config.contract?.typesModule;
  return module === undefined ? notOk(errorContractTypesModuleMissing()) : ok(module);
}

export function migrationModuleOf(config: {
  readonly migrations?: { readonly module?: string };
}): Result<string, CliStructuredError> {
  const module = config.migrations?.module;
  return module === undefined ? notOk(errorMigrationModuleMissing()) : ok(module);
}

/**
 * Resolves the absolute path to contract.json from the config.
 */
export function resolveContractPath(config: { contract?: { output?: string } }): string {
  if (config.contract?.output === undefined) {
    throw errorRuntime(
      'CONFIG.VALIDATION_FAILED',
      'config.contract.output is required to resolve the contract path',
      {
        why: 'CLI commands read the emitted contract from config.contract.output; the config has no value to read.',
        nextActions: [
          editFileAction(
            'Ensure your prisma.config.ts goes through `defineConfig()`, which normalises a default output when the provider supplies an input path, or set `contract.output` explicitly.',
          ),
        ],
      },
    );
  }
  return resolve(config.contract.output);
}

/**
 * Resolves the migrations directory and config path from CLI options.
 * Shared by migrate, migration-plan, and migration-status.
 *
 * - `migrationsDir` is the project's top-level `migrations/` directory
 *   (the root that the aggregate loader walks for every contract space).
 * - `appMigrationsDir` is the app subspace directory under it
 *   (`<migrationsDir>/<APP_SPACE_ID>/`). Every per-app reader / writer
 *   (`migration new`, `migration plan`, `migrate`,
 *   `migration status`, `migration show`, `migration ref`) operates on
 *   this directory. Extensions own their own `migrations/<spaceId>/`.
 * - `refsDir` is the app's refs directory (`<appMigrationsDir>/refs/`).
 *   The framework does not maintain refs at the migrations root.
 *
 * `cwd` is the directory the command was invoked from; every relative path in
 * the result is computed against it.
 */
export function resolveMigrationPaths(
  config: { baseDir?: string; migrations?: { dir?: string } },
  cwd: string,
): {
  configPath: string;
  migrationsDir: string;
  migrationsRelative: string;
  appMigrationsDir: string;
  appMigrationsRelative: string;
  refsDir: string;
} {
  const configPath = 'prisma.config.ts';
  // A validated config carries the directory absolute; a config handed in
  // raw by a programmatic caller is anchored on its baseDir, else on cwd.
  const migrationsDir = migrationsDirFor(config, cwd);
  const migrationsRelative = relative(cwd, migrationsDir);
  const appMigrationsDir = spaceMigrationDirectory(migrationsDir, APP_SPACE_ID);
  const appMigrationsRelative = relative(cwd, appMigrationsDir);
  const refsDir = resolve(appMigrationsDir, 'refs');
  return {
    configPath,
    migrationsDir,
    migrationsRelative,
    appMigrationsDir,
    appMigrationsRelative,
    refsDir,
  };
}

/** What a path to an app-space migration directory, given as a contract reference, is resolved against. */
export function migrationDirResolutionFor(
  config: { baseDir?: string; migrations?: { dir?: string } },
  cwd: string,
): MigrationDirResolution {
  return { cwd, spaceMigrationsDir: resolveMigrationPaths(config, cwd).appMigrationsDir };
}

export function collectDeclaredInvariants(graph: MigrationGraph): ReadonlySet<string> {
  const declared = new Set<string>();
  for (const edges of graph.forwardChain.values()) {
    for (const edge of edges) {
      for (const inv of edge.invariants) {
        declared.add(inv);
      }
    }
  }
  return declared;
}

export function targetSupportsMigrations(target: ControlTargetDescriptor<string, string>): boolean {
  return hasMigrations(target);
}

/**
 * Hangs up without letting the hang-up decide the command's result. A rejection out of a
 * `finally` replaces the value the `try`/`catch` already returned, so an unguarded close turns a
 * mapped connection error into an unmapped one — and that is the case it hits most, because a
 * `connect()` that failed leaves nothing to close.
 */
export async function closeQuietly(client: Pick<ControlClient, 'close'>): Promise<void> {
  try {
    await client.close();
  } catch {
    // The command already decided its result; failing to hang up cannot change it.
  }
}

export function getTargetMigrations(target: ControlTargetDescriptor<string, string>) {
  return hasMigrations(target) ? target.migrations : undefined;
}

/**
 * The framework-level envelope of `contract.json`: the fields every family
 * shares. Other fields exist in the JSON but are opaque at this layer — the
 * index signature preserves them for downstream consumers that operate at
 * the family level (e.g., the control client).
 */
export interface ContractEnvelope {
  readonly storageHash: string;
  readonly formatVersion: NewestContractFormatVersion;
  readonly target: string;
  readonly targetFamily: string;
  readonly profileHash?: string;
  readonly [key: string]: unknown;
}

/**
 * Reads and parses contract.json, reading its format version first and
 * converting it to the newest one, then validating the framework-level
 * envelope fields (storageHash, target, targetFamily). A format version this
 * release cannot read throws a format version error naming the file.
 *
 * Family-specific validation (storage structure, codec mappings, etc.)
 * happens downstream in the control client via the family instance.
 */
export async function readContractEnvelope(config: {
  contract?: { output?: string };
}): Promise<ContractEnvelope> {
  const contractPath = resolveContractPath(config);
  const content = await readFile(contractPath, 'utf-8');
  const parsed: unknown = JSON.parse(content);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CliStructuredError(
      'CONTRACT.VALIDATION_FAILED',
      `Contract at ${relative(process.cwd(), contractPath)} is not a JSON object. Run \`{bin} contract emit\` to regenerate.`,
      { where: { path: contractPath } },
    );
  }
  const { formatVersion, document: json } = readStoredDocument(parsed, CONTRACT_FORMAT, {
    path: contractPath,
  });

  const { target, targetFamily, profileHash } = json;
  const storage = json['storage'] as Record<string, unknown> | undefined;
  const storageHash = storage?.['storageHash'];

  if (typeof storageHash !== 'string') {
    throw new CliStructuredError(
      'CONTRACT.VALIDATION_FAILED',
      `Contract at ${relative(process.cwd(), contractPath)} is missing a valid storage.storageHash. Run \`{bin} contract emit\` to regenerate.`,
      { where: { path: contractPath } },
    );
  }
  if (typeof target !== 'string') {
    throw new CliStructuredError(
      'CONTRACT.VALIDATION_FAILED',
      `Contract at ${relative(process.cwd(), contractPath)} is missing target.`,
      { where: { path: contractPath } },
    );
  }
  if (typeof targetFamily !== 'string') {
    throw new CliStructuredError(
      'CONTRACT.VALIDATION_FAILED',
      `Contract at ${relative(process.cwd(), contractPath)} is missing targetFamily.`,
      { where: { path: contractPath } },
    );
  }

  return {
    ...json,
    storageHash,
    formatVersion,
    target,
    targetFamily,
    ...(typeof profileHash === 'string' ? { profileHash } : {}),
  };
}

/**
 * Masks credentials in a database connection URL.
 * Handles standard URLs (username + password + query params), URLs `new URL` rejects (such as
 * multi-host URLs), and libpq-style key=value strings.
 */
export function maskConnectionUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.username) {
      parsed.username = '****';
    }
    if (parsed.password) {
      parsed.password = '****';
    }
    // Also mask password in query parameters (e.g., ?password=secret, ?sslpassword=secret)
    for (const key of [...parsed.searchParams.keys()]) {
      if (PASSWORD_QUERY_KEY.test(key)) {
        parsed.searchParams.set(key, '****');
      }
    }
    return parsed.toString();
  } catch {
    return hasUrlScheme(url) ? redactUrlCredentials(url) : maskKeyValueCredentials(url);
  }
}

/**
 * Strips raw connection URL fragments from an error message to prevent credential leakage.
 * Call this before surfacing driver errors to the user.
 */
export function sanitizeErrorMessage(message: string, connectionUrl?: string): string {
  if (!connectionUrl) {
    return message;
  }
  if (!hasUrlScheme(connectionUrl)) {
    return maskKeyValueCredentials(message);
  }
  let sanitized = maskPasswordAssignments(
    redactUrlCredentials(message.replaceAll(connectionUrl, maskConnectionUrl(connectionUrl))),
  );
  for (const password of connectionUrlPasswords(connectionUrl).sort(longestFirst)) {
    sanitized = sanitized.replaceAll(password, '****');
  }
  return sanitized;
}

/**
 * Next actions with the connection string removed from each of their strings but `kind`. An extension written in JavaScript can raise an error with malformed next actions, such as one without a label. This function must not throw on them, because its exception would replace the error that is being reported. So it cleans the strings that it finds, and leaves the rest as it is.
 */
export function nextActionsWithoutConnectionString(
  actions: readonly NextAction[],
  connectionUrl: string,
): readonly NextAction[] {
  const clean = (value: unknown): unknown => withoutConnectionString(value, connectionUrl);
  const cleaned: unknown = Array.isArray(actions)
    ? actions.map((action: unknown) =>
        isRecord(action)
          ? mapEntries(withInheritedFields(action), (value, key) =>
              key === 'kind' ? value : clean(value),
            )
          : clean(action),
      )
    : clean(actions);
  return blindCast<readonly NextAction[], 'only the text of strings changed'>(cleaned);
}

const ACTION_FIELDS = [
  'kind',
  'label',
  'command',
  'commands',
  'url',
  'reason',
] as const satisfies readonly (keyof NextAction)[];

/** `action` with the fields of a next action that it inherits, such as the getters of a class, as its own. A field whose getter throws is left out, so that its exception doesn't replace the error that is being reported. */
function withInheritedFields(action: Record<string, unknown>): Record<string, unknown> {
  const inherited = ACTION_FIELDS.flatMap((field): readonly (readonly [string, unknown])[] => {
    if (Object.hasOwn(action, field) || !(field in action)) return [];
    try {
      return [[field, action[field]]];
    } catch {
      return [];
    }
  });
  return { ...Object.fromEntries(inherited), ...action };
}

/** `meta` with the connection string removed from every string it holds, however deeply nested. */
export function metaWithoutConnectionString(
  meta: Record<string, unknown>,
  connectionUrl: string,
): Record<string, unknown> {
  return mapEntries(meta, (value) => withoutConnectionString(value, connectionUrl));
}

/** A copy of `value` with the connection string removed from each string in it. `seen` maps each object already visited to its copy, so an object that contains itself doesn't recurse forever, and its copy contains itself too. */
function withoutConnectionString(
  value: unknown,
  connectionUrl: string,
  seen: Map<object, unknown> = new Map(),
): unknown {
  if (typeof value === 'string') return sanitizeErrorMessage(value, connectionUrl);
  if (typeof value !== 'object' || value === null) return value;
  const known = seen.get(value);
  if (known !== undefined) return known;
  const clean = (nested: unknown): unknown => withoutConnectionString(nested, connectionUrl, seen);
  if (Array.isArray(value)) {
    const cleaned: unknown[] = [];
    seen.set(value, cleaned);
    for (const nested of value) cleaned.push(clean(nested));
    return cleaned;
  }
  const cleaned: Record<string, unknown> = {};
  seen.set(value, cleaned);
  for (const [key, nested] of Object.entries(value)) {
    // An assignment to `__proto__` would set the prototype in place of a property.
    Object.defineProperty(cleaned, key, {
      value: clean(nested),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return cleaned;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function mapEntries(
  record: Record<string, unknown>,
  change: (value: unknown, key: string) => unknown,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, change(value, key)]),
  );
}

function maskPasswordAssignments(text: string): string {
  return text.replace(PASSWORD_ASSIGNMENT, (_match, key: string, value: string) => {
    const quote = value.startsWith("'") || value.startsWith('"') ? value[0] : '';
    return `${key}${quote}****${quote}`;
  });
}

/**
 * The connection's passwords, masked wherever a message contains them, even where one equals an ordinary word: a leaked password costs more than a garbled word. The user name is not secret, so it is masked only inside connection URLs.
 */
function connectionUrlPasswords(connectionUrl: string): string[] {
  let passwords: string[];
  try {
    const { password, searchParams } = new URL(connectionUrl);
    passwords = [
      password,
      ...[...searchParams]
        .filter(([key]) => PASSWORD_QUERY_KEY.test(key))
        .map(([, value]) => value),
    ];
  } catch {
    passwords = [urlUserinfo(connectionUrl).password, ...passwordQueryValues(connectionUrl)];
  }
  return passwords.filter(Boolean);
}

function longestFirst(a: string, b: string): number {
  return b.length - a.length;
}

function maskKeyValueCredentials(text: string): string {
  return text
    .replace(/password\s*=\s*\S+/gi, 'password=****')
    .replace(/user\s*=\s*\S+/gi, 'user=****');
}
