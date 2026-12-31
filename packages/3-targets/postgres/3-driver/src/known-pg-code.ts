import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ClientBase } from 'pg';

/** Stands in the list for a method that a known version doesn't have. */
const absent = 'absent';

/**
 * A hash of the source of each method of pg through which a statement goes out and its rows come back: those of `Client` on that way, and every method of `Query` and `Result`. `constructor` stands for the source of the whole class. We have read these sources. They give a result or a row to no other code before the driver gets it, except to `emit`, which is checked, too.
 *
 * They are those of pg 8.22.0 to 8.23.1. When the test of this file fails after an update of pg, read what changed in the method. If the rows still go only to whoever called `query()`, add the hash that the test prints. Until then the driver still works correctly with that version, only slower.
 */
export const knownSourceHashes = {
  client: {
    // Two for each version: pg as it is published, and as esbuild prints it.
    query: [
      '5d05e37abdd31b89', // 8.22.0
      '77e6d5d330704201',
      '6ba8acef47a80f2a', // 8.23.0
      '34ef2baee010f450',
      '5eac8ba3cb473903', // 8.23.1
      'fae6cf8cb1a7e0bf',
    ],
    _pulseQueryQueue: ['f68b0ff2403042e9', 'c26dd2f40b677c76'],
    _pulsePipelinedQueryQueue: [absent, '08cc227eb23d28c8'],
    _getActiveQuery: ['96009be0d691c9ff'],
    _handleRowDescription: ['8290838151ab2b6b'],
    _handleDataRow: ['ce38e66e478e372b'],
    _handleCommandComplete: ['a8e75f1c0586c069'],
    _handleReadyForQuery: ['cf53f9ca1ecf1733'],
  },
  query: {
    constructor: [
      '59406895c609eb3f', // 8.22.0
      '66645d8727edc403',
      '702cf07e977139e8', // 8.23.0
      'e554cde7309b6425',
      'abeafd2f9d5c5c3d', // 8.23.1
      '832b2c39b7ede144',
    ],
    requiresPreparation: ['7975fa11bf5749a7'],
    _checkForMultirow: ['1c802c90ddda22e2'],
    handleRowDescription: ['808cca8dbc32bac6'],
    handleDataRow: ['9fb4a6ba244c61b0'],
    handleCommandComplete: ['1b4e24f66e90a72c'],
    handleEmptyQuery: ['ea46ee2cd8ee550f'],
    handleError: ['512168cac6ed3659'],
    handleReadyForQuery: ['8734c6e777529a27'],
    submit: ['aecd27d2d43dde21', '33ef17a68fb22dc9'],
    hasBeenParsed: ['950fa52e21912d2c', '415cca5aceb52f4c', 'a2aad24751ac650b', 'a16112d3410373ef'],
    handlePortalSuspended: ['04315f4de03d95b1'],
    _getRows: ['1d4d42ed83954984', 'cd7626e268ba8588'],
    prepare: ['757a457069333630', '8b359861f6f79b94'],
    handleCopyInResponse: ['edd06c86473e9ddb'],
    handleCopyData: ['c3771118864343b5'],
  },
  result: {
    constructor: ['2fe8f0228bafcdf4', '793e91cccfd3ec57'],
    addFields: ['5c5512593546c20e'],
    addRow: ['5cd0c80e8b36705c'],
    parseRow: ['ead4bd59394edf9b'],
    _parseRowAsArray: ['22ba2d616845335f'],
    addCommandComplete: ['03b5152c84f07f63'],
  },
} as const satisfies Record<string, Record<string, readonly string[]>>;

const functionToString = Function.prototype.toString;
/** Whether `Function.prototype.toString` is still the JavaScript engine's own function. A tool can replace it before this module loads. Sentry does, and then a wrapper shows the source of the function that it wraps. */
const isFunctionToStringNative = /^function toString\(\) \{\s*\[native code\]\s*\}$/.test(
  functionToString.call(functionToString),
);

/** Removes the differences that a bundler makes when it doesn't minify, so that pg has the same hash in a bundle: comments, spaces, quotes, `const` or `var`, the name of a class, and numbers that it adds to names. */
function withoutBundlerChanges(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\/|(^|[^:'"])\/\/[^\n]*/g, '$1')
    .replace(/^class\s+[\w$]+(?=\s+extends\b|\s*\{)/, 'class')
    .replace(/\b(?:let|const|var)\b/g, 'let')
    .replace(/["'`]/g, "'")
    .replace(/\(([\w$]+)\)\s*=>/g, '$1=>')
    .replace(/([A-Za-z_$])\d+\b/g, '$1')
    .replace(/[\s;]/g, '')
    .replace(/,([)\]}])/g, '$1');
}

const hashByFunction = new WeakMap<object, string>();

export function sourceHash(method: unknown): string | undefined {
  if (method === undefined) return absent;
  if (!isFunctionToStringNative || typeof method !== 'function') return undefined;
  let hash = hashByFunction.get(method);
  if (hash === undefined) {
    const source = withoutBundlerChanges(functionToString.call(method));
    hash = createHash('sha256').update(source).digest('hex').slice(0, 16);
    hashByFunction.set(method, hash);
  }
  return hash;
}

interface MethodCheck {
  readonly name: string;
  readonly knownHashes: readonly string[];
  /** The last function that passed this check. While the method is still that function, no hash has to be looked up. */
  lastKnown: unknown;
}

function checksFor(known: Readonly<Record<string, readonly string[]>>): readonly MethodCheck[] {
  return Object.entries(known).map(([name, knownHashes]) => ({
    name,
    knownHashes,
    lastKnown: undefined,
  }));
}

const checks = {
  client: checksFor(knownSourceHashes.client),
  query: checksFor(knownSourceHashes.query),
  result: checksFor(knownSourceHashes.result),
};

function allMethodsKnown(owner: object, methodChecks: readonly MethodCheck[]): boolean {
  for (const check of methodChecks) {
    const method: unknown = Reflect.get(owner, check.name);
    if (method !== undefined && method === check.lastKnown) continue;
    const hash = sourceHash(method);
    if (hash === undefined || !check.knownHashes.includes(hash)) return false;
    check.lastKnown = method;
  }
  return true;
}

type QueryClass = new (config: { text: string }) => object;

/** Whether this is a class and not something in its place, such as a function or a `Proxy` that shares its prototype. */
function isQueryClass(value: unknown): value is QueryClass {
  return typeof value === 'function' && value.prototype?.constructor === value;
}

/** pg gives each row to `emit('row', …)`, which its `Query` inherits from Node. */
const emitOfNode = EventEmitter.prototype.emit;

interface Sample {
  readonly query: object;
  readonly result: object;
}

const samples = new WeakMap<QueryClass, Sample>();

/** A query that is never sent, and its empty result. pg doesn't export the class of its results, and something in the place of that class may give each result methods of its own. */
function sampleOf(Query: QueryClass): Sample | undefined {
  let sample = samples.get(Query);
  if (sample === undefined) {
    let query: object;
    try {
      query = new Query({ text: '' });
    } catch {
      return undefined;
    }
    const result: unknown = Reflect.get(query, '_result');
    if (typeof result !== 'object' || result === null) return undefined;
    sample = { query, result };
    samples.set(Query, sample);
  }
  return sample;
}

/**
 * Whether it is certain that only pg's own code handles a statement that is sent on this client now, so that nobody but the caller sees the result. The caller may then ask for rows in another form, and take them out of the result.
 *
 * It isn't certain when code wraps `query`, wherever it does so, when a tool rewrote pg while it was loaded, as New Relic and Sentry do, when an application patched pg, or when this version of pg or the minified form of it isn't known. Such code may read rows by column name, change them, for example to mask a value, or keep the result. The caller must then ask for rows as objects and leave them in the result.
 *
 * It doesn't see code that goes past the methods of pg: a listener on `client.connection`, code that replaces a member that pg marks as its own with `_` and that isn't listed above, an accessor on a prototype of pg, such as `callback` on that of `Query`, and code that replaced `emit` for all of Node before this module was loaded.
 *
 * Ask at the moment the statement is sent, because a method can be replaced at any time.
 */
export function isKnownUnchangedPg(client: ClientBase): boolean {
  if (typeof client.constructor !== 'function') return false;
  const Query: unknown = Reflect.get(client.constructor, 'Query');
  if (!isQueryClass(Query) || Reflect.get(client, '_Promise') !== Promise) return false;
  if (!allMethodsKnown(client, checks.client)) return false;
  const sample = sampleOf(Query);
  return (
    sample !== undefined &&
    Reflect.get(sample.query, 'emit') === emitOfNode &&
    allMethodsKnown(sample.query, checks.query) &&
    allMethodsKnown(sample.result, checks.result)
  );
}
