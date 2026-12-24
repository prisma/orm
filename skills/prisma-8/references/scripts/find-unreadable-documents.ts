#!/usr/bin/env node
/**
 * Finds the documents of a MongoDB database that a read with your contract refuses, before your
 * application meets them, and the documents that lack a list the read fills with `[]`.
 *
 * Usage, from the root of the application, after installing the release you are moving to:
 *
 *   node --env-file=.env find-unreadable-documents.ts <contract.json>
 *     [--collection <name>] [--ids <count>] [--values] [--extensions <module>]
 *
 * `DATABASE_URL` holds the URL, with the name of the database. Leave `--env-file` out when the
 * variable is already set.
 *
 * An application that still uses its Prisma 6 schema runs it too: the contract is the one
 * `prisma contract emit` writes from that schema.
 *
 * It only reads. It passes every document of each collection in the contract through the Prisma
 * client of the application, so what it reports is what the installed version refuses. For each
 * field it prints how many documents are refused, why, the stored type, and the first ids (5, or
 * `--ids`). Documents whose values have different stored types are counted apart. It counts a field
 * once per document, by the first problem in it. It also reports a
 * relation whose two fields the contract stores as different types: every document can fit, and an
 * include still finds nothing. It prints a stored value only with `--values`.
 *
 * It does not check embedded models, the length of a vector, or relations whose document is gone.
 *
 * It reads every document, so for production point it at a copy, or at a secondary with
 * `readPreference=secondary` in the URL. Progress goes to standard error.
 *
 * It exits with 0 when a read refuses nothing, with 1 when it refuses a document or a relation joins
 * different types, and with 2 when the check did not run or did not finish; it then prints what it
 * had found.
 *
 * `--extensions` is for an application whose client takes `extensions`: a module whose default
 * export, or whose export `extensions`, is that array. Node loads it as it is, without a bundler.
 *
 * It loads `@prisma/orm-mongo` and `mongodb` from the working directory, and `temporal-polyfill`,
 * which `@prisma/orm-mongo` requires, when Node has no global `Temporal`.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

type Document = Readonly<Record<string, unknown>>;

interface Relation {
  readonly to: { readonly namespace: string; readonly model: string };
  readonly on?: {
    readonly localFields: readonly string[];
    readonly targetFields: readonly string[];
  };
}

interface Field {
  readonly type: { readonly kind: string; readonly codecId?: string };
}

interface Model {
  readonly fields: Readonly<Record<string, Field>>;
  readonly relations?: Readonly<Record<string, Relation>>;
  readonly base?: { readonly model: string };
  readonly storage: {
    readonly collection?: string;
    readonly fields: Readonly<Record<string, { readonly field: string }>>;
  };
  readonly discriminator?: { readonly field: string };
  readonly variants?: Readonly<Record<string, { readonly model: string }>>;
}

interface ContractJson {
  readonly roots: Readonly<Record<string, { readonly namespace: string; readonly model: string }>>;
  readonly domain: {
    readonly namespaces: Readonly<
      Record<string, { readonly models: Readonly<Record<string, Model>> }>
    >;
  };
}

interface Shape {
  readonly kind: string;
  readonly fields?: Readonly<Record<string, Shape>>;
  readonly element?: Shape;
  readonly whenMissing?: { readonly kind: string };
}

interface Collection {
  readonly prepared: { all(): { readonly plan: { readonly resultShape?: Shape } } };
  variant(value: string): Collection;
  select(...fields: string[]): Collection;
  all(): PromiseLike<unknown>;
}

interface PrismaClient {
  readonly orm: Readonly<Record<string, Collection>>;
  readonly context: {
    readonly codecs: {
      get(
        id: string,
      ):
        | { readonly dataType: { readonly mongo?: { readonly bsonTypes: readonly string[] } } }
        | undefined;
    };
  };
}

export interface Tools {
  /** The default export of `@prisma/orm-mongo/runtime`. */
  readonly mongo: (options: {
    readonly contract: unknown;
    readonly mongoClient: unknown;
    readonly dbName: string;
    readonly extensions: readonly unknown[];
  }) => PrismaClient;
  /** `contractFromJson` of `@prisma/orm-mongo/static`. */
  readonly contractFromJson: (json: unknown) => unknown;
  /** The documents of a collection as the `mongodb` driver returns them, in batches. */
  readonly documentsOf: (collection: string) => AsyncIterable<readonly Document[]>;
  /** The extensions the application passes to its client. */
  readonly extensions?: readonly unknown[];
}

export interface Options {
  /** How many ids each finding lists. */
  readonly ids?: number;
  /** Whether a finding shows the message of its first refusal, which holds the stored value. */
  readonly values?: boolean;
  /** Reads only this collection. */
  readonly collection?: string;
  /** Called after each batch, and when a batch cannot be finished, with everything found so far. */
  readonly onProgress?: (result: Result) => void;
}

/** `refused`: a read fails on the documents. `missing-list`: a read gives `[]` for a list they lack. */
export interface FieldFinding {
  readonly kind: 'refused' | 'missing-list';
  /** The root the documents are read through. */
  readonly root: string;
  readonly collection: string;
  /** The path of the field, with `[]` for each list it goes through. */
  readonly field: string;
  /** Why a read refuses the documents. */
  readonly reason?: string;
  /** The BSON type of the refused values, which are counted apart from those of another type. */
  readonly stored?: string;
  /** The message of the first refusal. */
  readonly message?: string;
  readonly documents: number;
  readonly ids: readonly string[];
}

/** A relation that joins fields stored as different types, so an include over it finds nothing. */
export interface RelationFinding {
  readonly kind: 'relation-types';
  readonly model: string;
  readonly relation: string;
  readonly message: string;
}

export type Finding = FieldFinding | RelationFinding;

export interface Result {
  /** How many documents were read through each root. */
  readonly read: readonly {
    readonly root: string;
    readonly collection: string;
    readonly documents: number;
  }[];
  readonly findings: readonly Finding[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** MongoDB compares numbers of every type, and strings with symbols, by value, so a `$lookup` joins them. */
const JOINED_AS: Readonly<Record<string, string>> = {
  int: 'number',
  long: 'number',
  double: 'number',
  decimal: 'number',
  symbol: 'string',
};

/** The relations whose two fields are stored as types MongoDB never finds equal. It needs no documents. */
function relationsOfDifferentTypes(
  json: ContractJson,
  codecs: PrismaClient['context']['codecs'],
): readonly RelationFinding[] {
  const modelOf = (reference: { readonly namespace: string; readonly model: string }) =>
    own(json.domain.namespaces[reference.namespace]?.models, reference.model);
  const fieldOf = (namespace: string, name: string, field: string): Field | undefined => {
    const model = modelOf({ namespace, model: name });
    const base = model?.base?.model;
    return (
      own(model?.fields, field) ??
      (base && base !== name ? fieldOf(namespace, base, field) : undefined)
    );
  };
  const typesOf = (namespace: string, model: string, field: string): readonly string[] => {
    const codecId = fieldOf(namespace, model, field)?.type.codecId;
    const types = codecId === undefined ? [] : codecs.get(codecId)?.dataType.mongo?.bsonTypes;
    return (types ?? []).map((type) => JOINED_AS[type] ?? type);
  };
  return Object.entries(json.domain.namespaces).flatMap(([namespace, { models }]) =>
    Object.entries(models).flatMap(([name, model]) =>
      Object.entries(model.relations ?? {}).flatMap(([relation, { to, on }]) =>
        (on?.localFields ?? []).flatMap((local, index): RelationFinding[] => {
          const target = on?.targetFields[index];
          if (target === undefined) return [];
          const here = typesOf(namespace, name, local);
          const there = typesOf(to.namespace, to.model, target);
          // No types: the codec stores any BSON type, or the field has none.
          if (here.length === 0 || there.length === 0) return [];
          if (here.some((type) => there.includes(type))) return [];
          return [
            {
              kind: 'relation-types',
              model: name,
              relation,
              message: `${name}.${local} is stored as ${here.join(' or ')}, and ${to.model}.${target} as ${there.join(' or ')}. Give both fields the same type.`,
            },
          ];
        }),
      ),
    ),
  );
}

/** The paths of the lists `value` lacks and the shape fills, once each. */
function missingLists(value: unknown, shape: Shape | undefined, path = ''): ReadonlySet<string> {
  if (shape?.kind === 'array') {
    if (value === null || value === undefined) {
      return new Set(shape.whenMissing?.kind === 'empty-list' ? [path] : []);
    }
    if (!Array.isArray(value)) return new Set();
    return new Set(value.flatMap((entry) => [...missingLists(entry, shape.element, `${path}[]`)]));
  }
  if (shape?.kind !== 'document' || !isRecord(value)) return new Set();
  return new Set(
    Object.entries(shape.fields ?? {}).flatMap(([name, field]) => [
      ...missingLists(own(value, name), field, path === '' ? name : `${path}.${name}`),
    ]),
  );
}

/** The `_id` in the form a read's error gives it: an ObjectId as hex, anything else as JSON text. */
function idOf(document: Document): string {
  const id = document['_id'];
  if (id === undefined) return 'no _id';
  if (isRecord(id) && id['_bsontype'] === 'ObjectId') return String(id);
  return JSON.stringify(id, (_key, value) => (typeof value === 'bigint' ? `${value}n` : value));
}

const TYPE_OF_TAG: Readonly<Record<string, string>> = {
  ObjectId: 'objectId',
  Long: 'long',
  Decimal128: 'decimal',
  Binary: 'binData',
  Timestamp: 'timestamp',
  Code: 'javascript',
  MinKey: 'minKey',
  MaxKey: 'maxKey',
};

/** The BSON type of the value stored at `path`, as far as the driver tells: it reads `int` and `double` alike as a number. */
function storedTypeAt(document: Document, path: string): string {
  let value: unknown = document;
  for (const key of path.split('.')) value = isRecord(value) ? own(value, key) : undefined;
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  if (value instanceof RegExp) return 'regex';
  if (!isRecord(value)) return typeof value === 'boolean' ? 'bool' : typeof value;
  const tag = value['_bsontype'];
  return (typeof tag === 'string' ? TYPE_OF_TAG[tag] : undefined) ?? 'object';
}

function codeOf(error: unknown): unknown {
  return isRecord(error) ? error['code'] : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Refusal {
  readonly message: string;
  readonly path: string;
  readonly reason: string;
  readonly id: string | undefined;
}

/** The first refusal of a read, or `undefined` when the read succeeds. Any other error is thrown. */
async function refusalOf(read: () => PromiseLike<unknown>): Promise<Refusal | undefined> {
  try {
    await read();
    return undefined;
  } catch (error) {
    const details = isRecord(error) ? error['details'] : undefined;
    if (codeOf(error) !== 'RUNTIME.DECODE_FAILED' || !isRecord(details)) throw error;
    return {
      message: messageOf(error),
      path: String(details['path']),
      reason: String(details['reason']),
      id: typeof details['documentId'] === 'string' ? details['documentId'] : undefined,
    };
  }
}

export async function findUnreadableDocuments(
  json: ContractJson,
  tools: Tools,
  options: Options = {},
): Promise<Result> {
  const idCount = options.ids ?? 5;
  let given: readonly Document[] = [];
  // A MongoDB client whose every query returns `given`: the Prisma client decodes those documents exactly as it decodes a query's.
  const mongoClient = { db: () => ({ collection: () => ({ aggregate: () => given }) }) };
  const client = tools.mongo({
    contract: tools.contractFromJson(json),
    mongoClient,
    dbName: 'unused',
    extensions: tools.extensions ?? [],
  });

  const found = new Map<string, FieldFinding>();
  const read: { root: string; collection: string; documents: number }[] = [];
  const relations = relationsOfDifferentTypes(json, client.context.codecs);
  const result = (): Result => ({ read, findings: [...found.values(), ...relations] });

  const add = (
    place: Pick<FieldFinding, 'kind' | 'root' | 'collection' | 'field' | 'reason' | 'stored'>,
    id: string,
    message?: string,
  ): void => {
    const { kind, root, field, reason, stored } = place;
    const key = JSON.stringify([kind, root, field, reason, stored]);
    const earlier = found.get(key) ?? {
      ...place,
      ...(message === undefined ? {} : { message }),
      documents: 0,
      ids: [],
    };
    found.set(key, {
      ...earlier,
      documents: earlier.documents + 1,
      ids: earlier.ids.length < idCount ? [...earlier.ids, id] : earlier.ids,
    });
  };

  for (const [root, reference] of Object.entries(json.roots)) {
    const models = json.domain.namespaces[reference.namespace]?.models;
    const model = own(models, reference.model);
    const collection = model?.storage.collection;
    const reader = own(client.orm, root);
    if (model === undefined || collection === undefined || reader === undefined) continue;
    if (options.collection !== undefined && options.collection !== collection) continue;
    const discriminator =
      model.discriminator && own(model.storage.fields, model.discriminator.field)?.field;

    /** Finds the documents in which `field` is refused, by reading halves of a group that fails. */
    const checkField = async (
      documents: readonly Document[],
      reading: Collection,
    ): Promise<void> => {
      given = documents;
      const refusal = await refusalOf(() => reading.all());
      const [document] = documents;
      if (refusal === undefined || document === undefined) return;
      if (documents.length > 1) {
        const half = documents.length >> 1;
        await checkField(documents.slice(0, half), reading);
        await checkField(documents.slice(half), reading);
        return;
      }
      const field = refusal.path.replace(/\.\d+(?=\.|$)/g, '[]');
      const stored = storedTypeAt(document, refusal.path);
      add(
        { kind: 'refused', root, collection, field, reason: refusal.reason, stored },
        refusal.id ?? idOf(document),
        options.values ? refusal.message : undefined,
      );
    };

    const readerFor = (
      kind: string | undefined,
    ): {
      readonly reading: Collection;
      readonly fields: readonly string[];
      readonly shape: Shape | undefined;
    } => {
      const variant = kind === undefined ? undefined : own(model.variants, kind);
      const reading = variant === undefined || kind === undefined ? reader : reader.variant(kind);
      const variantFields = variant && own(models, variant.model)?.fields;
      return {
        reading,
        fields: [...new Set([...Object.keys(model.fields), ...Object.keys(variantFields ?? {})])],
        shape: reading.prepared.all().plan.resultShape,
      };
    };
    const readers = new Map<string | undefined, ReturnType<typeof readerFor>>();

    const checkGroup = async (
      kind: string | undefined,
      documents: readonly Document[],
    ): Promise<void> => {
      const { reading, fields, shape } = readers.get(kind) ?? readerFor(kind);
      readers.set(kind, { reading, fields, shape });
      for (const document of documents) {
        for (const field of missingLists(document, shape)) {
          add({ kind: 'missing-list', root, collection, field }, idOf(document));
        }
      }
      given = documents;
      if ((await refusalOf(() => reading.all())) === undefined) return;
      for (const field of fields) await checkField(documents, reading.select(field));
    };

    const count = { root, collection, documents: 0 };
    read.push(count);
    for await (const batch of tools.documentsOf(collection)) {
      const groups = Map.groupBy(batch, (document) => {
        const kind = discriminator === undefined ? undefined : document[discriminator];
        return typeof kind === 'string' && own(model.variants, kind) ? kind : undefined;
      });
      try {
        for (const [kind, documents] of groups) await checkGroup(kind, documents);
        count.documents += batch.length;
      } finally {
        options.onProgress?.(result());
      }
    }
  }
  return result();
}

function describe(finding: FieldFinding): string {
  const { kind, root, collection, field, reason, stored, message, documents, ids } = finding;
  const count = `${documents} document${documents === 1 ? '' : 's'}`;
  const lines = [
    `${root}: ${field} (collection ${collection}): ${reason ?? kind} in ${count}`,
    `  _id: ${ids.join(', ')}${documents > ids.length ? ', …' : ''}`,
    ...(stored === undefined || stored === 'missing' ? [] : [`  stored: ${stored}`]),
    ...(message === undefined ? [] : [`  first: ${message}`]),
  ];
  return lines.join('\n');
}

function section(title: string, entries: readonly string[]): readonly string[] {
  return entries.length === 0 ? [] : [title, ...entries];
}

function relationSection(findings: readonly Finding[]): readonly string[] {
  return section(
    'These relations join fields of different types, so an include over them finds nothing, without an error:',
    findings
      .filter((finding) => finding.kind === 'relation-types')
      .map(({ model, relation, message }) => `${model}: ${relation}\n  ${message}`),
  );
}

export function report({ read, findings }: Result, finished = true): string {
  const refused = findings.filter((finding) => finding.kind === 'refused');
  const filled = findings.filter((finding) => finding.kind === 'missing-list');
  return [
    [
      'Documents read:',
      ...read.map(({ root, collection, documents }) => {
        const none = finished
          ? 'none. Is the collection empty or misspelt?'
          : 'none, or it stopped in the first batch';
        const count = documents === 0 ? none : documents;
        return `  ${root} (collection ${collection}): ${count}`;
      }),
    ].join('\n'),
    ...(refused.length === 0
      ? ['A read with this contract refuses none of these documents.']
      : section('A read with this contract refuses these documents:', refused.map(describe))),
    ...section(
      'These lists are not stored. They read as [], and a filter such as where({ tags: [] }) does not find them:',
      filled.map(describe),
    ),
    ...relationSection(findings),
    'Not checked: embedded models, the length of a vector, and relations whose document is gone.',
  ].join('\n\n');
}

type Load = <Module = Record<string, unknown>>(name: string) => Promise<Module>;

/** Sets the global `Temporal` a contract's `Temporal` fields are read with, when Node has none. */
export async function provideTemporal(load: Load): Promise<void> {
  if (Reflect.get(globalThis, 'Temporal') === undefined) {
    const { Temporal } = await load('temporal-polyfill');
    Reflect.set(globalThis, 'Temporal', Temporal);
  }
}

const REFUSED = 1;
const DID_NOT_FINISH = 2;

const USAGE =
  'Usage: node [--env-file=.env] find-unreadable-documents.ts <contract.json> [--collection <name>] [--ids <count>] [--values] [--extensions <module>]\nDATABASE_URL holds the URL of the database: mongodb://host:27017/<database>';

const NEEDS_EXTENSIONS: ReadonlySet<unknown> = new Set([
  'RUNTIME.MISSING_EXTENSION_PACK',
  'RUNTIME.CODEC_DESCRIPTOR_MISSING',
]);

function isContract(json: unknown): json is ContractJson {
  return (
    isRecord(json) &&
    isRecord(json['roots']) &&
    isRecord(json['domain']) &&
    isRecord(json['domain']['namespaces'])
  );
}

/** The database a MongoDB URL names. Without a name the driver would read the database `test`. */
export function databaseOf(url: string): string | undefined {
  const name = /^mongodb(?:\+srv)?:\/\/[^/?]+\/([^/?]+)/.exec(url)?.[1];
  return name === undefined ? undefined : decodeURIComponent(name);
}

/** The extensions `path` exports, or `undefined` when it exports no array of them. */
async function extensionsOf(path: string | undefined): Promise<readonly unknown[] | undefined> {
  if (path === undefined) return [];
  const module = await import(pathToFileURL(resolve(path)).href);
  const extensions: unknown = module.extensions ?? module.default;
  return Array.isArray(extensions) ? extensions : undefined;
}

function resolveFrom(application: NodeJS.Require, name: string): string {
  try {
    return application.resolve(name);
  } catch (error) {
    throw new Error(
      `${name} is not installed in ${process.cwd()}. Run the script from the root of the application.`,
      { cause: error },
    );
  }
}

function stop(message: string): number {
  console.error(message);
  return DID_NOT_FINISH;
}

async function main(args: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      collection: { type: 'string' },
      ids: { type: 'string', default: '5' },
      values: { type: 'boolean', default: false },
      extensions: { type: 'string' },
    },
  });
  const [contractPath, ...others] = positionals;
  const url = process.env['DATABASE_URL'];
  const ids = Number(values.ids);
  if (
    contractPath === undefined ||
    others.length > 0 ||
    !url ||
    !Number.isInteger(ids) ||
    ids < 1
  ) {
    return stop(USAGE);
  }
  const database = databaseOf(url);
  if (database === undefined) {
    return stop(
      'DATABASE_URL names no database. Add it to the end of the URL, before any options: mongodb://host:27017/<database>. If the login then fails, add authSource=admin to the options: the driver looks for the user in the database the URL names.',
    );
  }
  const json: unknown = JSON.parse(readFileSync(resolve(contractPath), 'utf8'));
  if (!isContract(json)) {
    return stop(
      `${contractPath} is not a contract. Pass the contract.json that \`prisma contract emit\` writes.`,
    );
  }
  const collections = Object.values(json.roots).map(
    ({ namespace, model }) =>
      own(json.domain.namespaces[namespace]?.models, model)?.storage.collection,
  );
  if (values.collection !== undefined && !collections.includes(values.collection)) {
    return stop(`The contract has no collection "${values.collection}".`);
  }

  const application = createRequire(join(process.cwd(), 'package.json'));
  const runtime = resolveFrom(application, '@prisma/orm-mongo/runtime');
  const loadFrom =
    (from: NodeJS.Require): Load =>
    <Module>(name: string): Promise<Module> =>
      import(pathToFileURL(from.resolve(name)).href);
  const load = loadFrom(application);
  await provideTemporal(loadFrom(createRequire(runtime)));
  const [{ default: mongo }, { contractFromJson }, driver, extensions] = await Promise.all([
    import(pathToFileURL(runtime).href),
    load<Pick<Tools, 'contractFromJson'>>('@prisma/orm-mongo/static'),
    import(pathToFileURL(application.resolve('mongodb')).href),
    extensionsOf(values.extensions),
  ]);
  if (extensions === undefined) {
    return stop(
      `${values.extensions} exports no array of extensions, as its default or as "extensions".`,
    );
  }

  const MongoClient = driver.MongoClient ?? driver.default.MongoClient;
  const client = new MongoClient(url);
  let result: Result = { read: [], findings: [] };
  let reported = Date.now();
  try {
    await client.connect();
    const db = client.db(database);
    result = await findUnreadableDocuments(
      json,
      {
        mongo,
        contractFromJson,
        extensions,
        documentsOf: async function* (collection) {
          const cursor = db.collection(collection).find({}, { batchSize: 500 });
          while (await cursor.hasNext()) yield cursor.readBufferedDocuments();
        },
      },
      {
        ids,
        values: values.values,
        ...(values.collection === undefined ? {} : { collection: values.collection }),
        onProgress: (progress) => {
          result = progress;
          const current = progress.read.at(-1);
          if (current === undefined || Date.now() - reported < 5_000) return;
          reported = Date.now();
          console.error(`${current.root}: ${current.documents} documents read`);
        },
      },
    );
  } catch (error) {
    if (result.findings.length > 0 || result.read.some(({ documents }) => documents > 0)) {
      console.log(report(result, false));
    }
    const needsExtensions = NEEDS_EXTENSIONS.has(codeOf(error)) && values.extensions === undefined;
    return stop(
      `\nThe check did not finish: ${messageOf(error)}${
        needsExtensions
          ? '\n\nThis contract needs the extensions your application passes to its client. Pass a module that exports the same array: --extensions ./extensions.ts'
          : ''
      }`,
    );
  } finally {
    await client.close();
  }
  if (result.read.every(({ documents }) => documents === 0)) {
    const relations = relationSection(result.findings);
    if (relations.length > 0) console.log(relations.join('\n\n'));
    return stop(
      values.collection === undefined
        ? `No documents were found in the database "${database}". Check the name in DATABASE_URL, and that the contract is of this database.`
        : `No documents were found in the collection "${values.collection}" of the database "${database}".`,
    );
  }
  console.log(`Database: ${database}\n\n${report(result)}`);
  return result.findings.some(({ kind }) => kind !== 'missing-list') ? REFUSED : 0;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2)).catch((error: unknown) =>
    stop(`The check did not run: ${messageOf(error)}`),
  );
}
