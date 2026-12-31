import { createHash } from 'node:crypto';
import type { ClientBase } from 'pg';

/**
 * The methods of pg through which a result and its rows go, and a hash of each source that we have read. None of these sources gives a result or a row to other code before the driver gets it.
 *
 * They are those of pg 8.22.0 to 8.23.1. When the test of this file fails after an update of pg, read what changed in the method. If the rows still go only to whoever called `query()`, add the hash that the test prints. Until then the driver is slower with that version, and right.
 */
export const knownSources = {
  client: {
    // Each version as it is, and as esbuild prints it.
    query: [
      '5d05e37abdd31b89', // 8.22.0
      '77e6d5d330704201',
      '6ba8acef47a80f2a', // 8.23.0
      '34ef2baee010f450',
      '5eac8ba3cb473903', // 8.23.1
      'fae6cf8cb1a7e0bf',
    ],
    _handleRowDescription: ['8290838151ab2b6b'],
    _handleDataRow: ['ce38e66e478e372b'],
    _handleCommandComplete: ['a8e75f1c0586c069'],
    _handleReadyForQuery: ['cf53f9ca1ecf1733'],
  },
  query: {
    handleRowDescription: ['808cca8dbc32bac6'],
    handleDataRow: ['9fb4a6ba244c61b0'],
    handleCommandComplete: ['1b4e24f66e90a72c'],
    handleReadyForQuery: ['8734c6e777529a27'],
    _checkForMultirow: ['1c802c90ddda22e2'],
  },
  result: {
    addFields: ['5c5512593546c20e'],
    addRow: ['5cd0c80e8b36705c'],
    parseRow: ['ead4bd59394edf9b'],
    _parseRowAsArray: ['22ba2d616845335f'],
    addCommandComplete: ['03b5152c84f07f63'],
  },
} as const satisfies Record<string, Record<string, readonly string[]>>;

const functionToString = Function.prototype.toString;
/** Whether that is the JavaScript engine's own function. A tool can replace it before this module loads. Sentry does, and then a wrapper shows the source of the function that it wraps. */
const showsRealSource = /^function toString\(\) \{\s*\[native code\]\s*\}$/.test(
  functionToString.call(functionToString),
);

/** What a bundler leaves as it is when it doesn't minify: it changes comments, spaces, quotes, `const` and the numbers at the end of names. */
function withoutFormatting(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\/|(^|[^:'"])\/\/[^\n]*/g, '$1')
    .replace(/\b(?:let|const|var)\b/g, 'let')
    .replace(/["'`]/g, "'")
    .replace(/\(([\w$]+)\)\s*=>/g, '$1=>')
    .replace(/([A-Za-z_$])\d+\b/g, '$1')
    .replace(/[\s;]/g, '')
    .replace(/,([)\]}])/g, '$1');
}

const hashes = new WeakMap<object, string>();

export function sourceHash(method: unknown): string | undefined {
  if (!showsRealSource || typeof method !== 'function') return undefined;
  let hash = hashes.get(method);
  if (hash === undefined) {
    const source = withoutFormatting(functionToString.call(method));
    hash = createHash('sha256').update(source).digest('hex').slice(0, 16);
    hashes.set(method, hash);
  }
  return hash;
}

interface MethodCheck {
  readonly name: string;
  readonly hashes: readonly string[];
  /** The function that was found and known last, so that a statement usually only compares it. */
  accepted: unknown;
}

function checksFor(known: Readonly<Record<string, readonly string[]>>): readonly MethodCheck[] {
  return Object.entries(known).map(([name, hashes]) => ({ name, hashes, accepted: undefined }));
}

const checks = {
  client: checksFor(knownSources.client),
  query: checksFor(knownSources.query),
  result: checksFor(knownSources.result),
};

function hasOnlyKnownMethods(owner: object, methods: readonly MethodCheck[]): boolean {
  for (const check of methods) {
    const method: unknown = Reflect.get(owner, check.name);
    if (method !== undefined && method === check.accepted) continue;
    const hash = sourceHash(method);
    if (hash === undefined || !check.hashes.includes(hash)) return false;
    check.accepted = method;
  }
  return true;
}

const resultPrototypes = new WeakMap<object, object>();

/** The prototype of the results that pg makes for a statement. pg gives its class only through a statement. */
function resultPrototypeOf(Query: new (config: { text: string }) => object): object | undefined {
  let prototype = resultPrototypes.get(Query);
  if (prototype === undefined) {
    const result: unknown = Reflect.get(new Query({ text: '' }), '_result');
    if (typeof result !== 'object' || result === null) return undefined;
    prototype = Object.getPrototypeOf(result);
    if (prototype === undefined) return undefined;
    resultPrototypes.set(Query, prototype);
  }
  return prototype;
}

function isClass(value: unknown): value is new (config: { text: string }) => object {
  return typeof value === 'function' && typeof value.prototype === 'object';
}

/**
 * Whether it is certain that only pg's own code handles a statement that is sent on this client now, so that nobody but the caller sees the result. The caller may then ask for rows in another form, and take them out of the result.
 *
 * It isn't certain when code wraps `query`, wherever it does so, when a tool rewrote pg while it was loaded, as New Relic and Sentry do, when an application patched pg, or when this version of pg or the minified form of it isn't known. Such code may read rows by column name, change them, for example to mask a value, or keep the result. So the caller then has to do what everybody does with pg.
 *
 * Ask at the moment the statement is sent, because a method can be replaced at any time.
 */
export function isAnsweredByKnownPgCode(client: ClientBase): boolean {
  const Query: unknown = Reflect.get(client.constructor, 'Query');
  if (!isClass(Query) || Reflect.get(client, '_Promise') !== Promise) return false;
  if (!hasOnlyKnownMethods(client, checks.client)) return false;
  if (!hasOnlyKnownMethods(Query.prototype, checks.query)) return false;
  const resultPrototype = resultPrototypeOf(Query);
  return resultPrototype !== undefined && hasOnlyKnownMethods(resultPrototype, checks.result);
}
