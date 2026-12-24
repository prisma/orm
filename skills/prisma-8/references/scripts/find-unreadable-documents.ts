#!/usr/bin/env node
/**
 * Finds the documents of a MongoDB database that a read with your contract refuses, before your
 * application meets them, and the documents that lack a list the read fills with `[]`.
 *
 * Usage, from the root of the application:
 *
 *   node find-unreadable-documents.ts <contract.json> <mongodb url with the database name>
 *     [--ids <count>] [--extensions <module>]
 *
 * An application that still uses its Prisma 6 schema runs it too: the contract is the one
 * `prisma contract emit` writes from that schema.
 *
 * It only reads. It passes every document of each collection in the contract through the Prisma
 * client of the application, so what it reports is what the installed version refuses. For each
 * field it prints how many documents are refused, why, and the first ids (5, or `--ids`). It counts
 * a field once per document, by the first problem in it. A relation's key that is not of the type
 * its field declares is such a field. It also reports a relation whose two fields the contract
 * stores as different types: every document can fit, and an include still finds nothing. It exits
 * with 1 when a read refuses a document or a relation joins different types, and with 0 when lists
 * are only missing.
 *
 * `--extensions` is for an application whose client takes `extensions`: a module whose default
 * export, or whose export `extensions`, is that array. Node loads it as it is, without a bundler.
 *
 * It loads `@prisma/orm-mongo` and `mongodb` from the working directory, and `temporal-polyfill`,
 * which `@prisma/orm-mongo` requires, when Node has no global `Temporal`. Reading a large database
 * takes a while, so point the URL at a copy or at a secondary (`readPreference=secondary`).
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
  /** The documents of a collection, as the `mongodb` driver returns them. */
  readonly documentsOf: (collection: string) => AsyncIterable<Document>;
  /** The extensions the application passes to its client. */
  readonly extensions?: readonly unknown[];
}

/**
 * `refused`: a read fails on the documents. `missing-list`: a read gives `[]` for a list they lack.
 * `relation-types`: a relation joins fields stored as different types, so an include finds nothing.
 */
export type FindingKind = 'refused' | 'missing-list' | 'relation-types';

export interface FieldFinding {
  readonly kind: FindingKind;
  /** The root the documents are read through; for `relation-types`, the model that has the relation. */
  readonly root: string;
  readonly collection: string;
  /** The path of the field; for `relation-types`, the name of the relation. */
  readonly field: string;
  /** Why a read refuses the documents. */
  readonly problem?: string;
  /** The message of the first refusal, or what is wrong with the relation. */
  readonly message?: string;
  readonly documents: number;
  readonly ids: readonly string[];
}

const BATCH = 500;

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
): readonly FieldFinding[] {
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
        (on?.localFields ?? []).flatMap((local, index): FieldFinding[] => {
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
              root: name,
              collection: model.storage.collection ?? '',
              field: relation,
              message: `${name}.${local} is stored as ${here.join(' or ')}, and ${to.model}.${target} as ${there.join(' or ')}. Give both fields the same type.`,
              documents: 0,
              ids: [],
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

function idOf(document: Document): string {
  const id = document['_id'];
  return typeof id === 'string' ? JSON.stringify(id) : id === undefined ? 'no _id' : String(id);
}

function codeOf(error: unknown): unknown {
  return isRecord(error) ? error['code'] : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The details of a read's refusal, or `undefined` when the read succeeds. Any other error is thrown. */
async function refusalOf(read: () => PromiseLike<unknown>) {
  try {
    await read();
    return undefined;
  } catch (error) {
    const details = isRecord(error) ? error['details'] : undefined;
    if (codeOf(error) !== 'RUNTIME.DECODE_FAILED' || !isRecord(details)) throw error;
    return {
      message: messageOf(error),
      path: String(details['path']),
      problem: String(details['problem']),
    };
  }
}

export async function findUnreadableDocuments(
  json: ContractJson,
  tools: Tools,
  idCount = 5,
): Promise<readonly FieldFinding[]> {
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
  const add = (
    place: Pick<FieldFinding, 'kind' | 'root' | 'collection' | 'field' | 'problem'>,
    id: string,
    message?: string,
  ): void => {
    const key = JSON.stringify([place.kind, place.root, place.field, place.problem]);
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
    const discriminator =
      model.discriminator && own(model.storage.fields, model.discriminator.field)?.field;

    const readerOf = (document: Document): { read: Collection; fields: readonly string[] } => {
      const value = discriminator === undefined ? undefined : document[discriminator];
      const variant = typeof value === 'string' ? own(model.variants, value) : undefined;
      if (variant === undefined || typeof value !== 'string') {
        return { read: reader, fields: Object.keys(model.fields) };
      }
      const variantFields = Object.keys(own(models, variant.model)?.fields ?? {});
      return {
        read: reader.variant(value),
        fields: [...new Set([...Object.keys(model.fields), ...variantFields])],
      };
    };

    const checkDocument = async (document: Document): Promise<void> => {
      given = [document];
      const { read, fields } = readerOf(document);
      if ((await refusalOf(() => read.all())) === undefined) return;
      for (const field of fields) {
        const refusal = await refusalOf(() => read.select(field).all());
        if (refusal === undefined) continue;
        const path = refusal.path.replace(/\.\d+(?=\.|$)/g, '[]');
        add(
          { kind: 'refused', root, collection, field: path, problem: refusal.problem },
          idOf(document),
          refusal.message,
        );
      }
    };

    const shapes = new Map<unknown, Shape | undefined>();
    const shapeOf = (document: Document): Shape | undefined => {
      const kind = discriminator === undefined ? undefined : document[discriminator];
      if (!shapes.has(kind)) {
        shapes.set(kind, readerOf(document).read.prepared.all().plan.resultShape);
      }
      return shapes.get(kind);
    };

    const checkBatch = async (batch: readonly Document[]): Promise<void> => {
      for (const document of batch) {
        for (const field of missingLists(document, shapeOf(document))) {
          add({ kind: 'missing-list', root, collection, field }, idOf(document));
        }
      }
      if (discriminator === undefined) {
        given = batch;
        if ((await refusalOf(() => reader.all())) === undefined) return;
      }
      for (const document of batch) await checkDocument(document);
    };

    let batch: Document[] = [];
    for await (const document of tools.documentsOf(collection)) {
      batch.push(document);
      if (batch.length === BATCH) {
        await checkBatch(batch);
        batch = [];
      }
    }
    await checkBatch(batch);
  }
  return [...found.values(), ...relationsOfDifferentTypes(json, client.context.codecs)];
}

function isRefused({ kind }: FieldFinding): boolean {
  return kind === 'refused';
}

function describe(finding: FieldFinding): string {
  const { kind, root, collection, field, problem, message, documents, ids } = finding;
  const count = `${documents} document${documents === 1 ? '' : 's'}`;
  const lines = [
    `${root}: ${field} (collection ${collection}): ${problem ?? kind} in ${count}`,
    `  _id: ${ids.join(', ')}${documents > ids.length ? ', …' : ''}`,
    ...(message === undefined ? [] : [`  first: ${message}`]),
  ];
  return lines.join('\n');
}

export function report(findings: readonly FieldFinding[]): string {
  const refused = findings.filter(isRefused);
  const filled = findings.filter(({ kind }) => kind === 'missing-list');
  const joined = findings.filter(({ kind }) => kind === 'relation-types');
  return [
    refused.length === 0
      ? 'Every document can be read with this contract.'
      : 'A read with this contract refuses these documents:',
    ...refused.map(describe),
    ...(filled.length === 0
      ? []
      : [
          'These lists are not stored. They read as [], and a filter such as where({ tags: [] }) does not find them:',
          ...filled.map(describe),
        ]),
    ...(joined.length === 0
      ? []
      : [
          'These relations join fields of different types, so an include over them finds nothing, without an error:',
          ...joined.map(({ root, field, message }) => `${root}: ${field}\n  ${message}`),
        ]),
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

const USAGE =
  'Usage: node find-unreadable-documents.ts <contract.json> <mongodb url with the database name> [--ids <count>] [--extensions <module>]';

const NEEDS_EXTENSIONS: ReadonlySet<unknown> = new Set([
  'RUNTIME.MISSING_EXTENSION_PACK',
  'RUNTIME.CODEC_DESCRIPTOR_MISSING',
]);

/** The extensions `path` exports, or `undefined` when it exports no array of them. */
async function extensionsOf(path: string | undefined): Promise<readonly unknown[] | undefined> {
  if (path === undefined) return [];
  const module = await import(pathToFileURL(resolve(path)).href);
  const extensions: unknown = module.extensions ?? module.default;
  return Array.isArray(extensions) ? extensions : undefined;
}

async function main(args: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { ids: { type: 'string', default: '5' }, extensions: { type: 'string' } },
  });
  const [contractPath, url] = positionals;
  const idCount = Number(values.ids);
  if (
    contractPath === undefined ||
    url === undefined ||
    !Number.isInteger(idCount) ||
    idCount < 1
  ) {
    console.error(USAGE);
    return 2;
  }
  const application = createRequire(join(process.cwd(), 'package.json'));
  const runtime = application.resolve('@prisma/orm-mongo/runtime');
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
    console.error(
      `${values.extensions} exports no array of extensions, as its default or as "extensions".`,
    );
    return 2;
  }
  const MongoClient = driver.MongoClient ?? driver.default.MongoClient;
  const client = await new MongoClient(url).connect();
  try {
    const db = client.db();
    const findings = await findUnreadableDocuments(
      JSON.parse(readFileSync(resolve(contractPath), 'utf8')),
      {
        mongo,
        contractFromJson,
        documentsOf: (collection) => db.collection(collection).find(),
        extensions,
      },
      idCount,
    );
    console.log(report(findings));
    return findings.some(({ kind }) => kind !== 'missing-list') ? 1 : 0;
  } catch (error) {
    if (!NEEDS_EXTENSIONS.has(codeOf(error))) throw error;
    console.error(
      `${messageOf(error)}\n\nThis contract needs the extensions your application passes to its client. Pass a module that exports the same array: --extensions ./extensions.ts`,
    );
    return 2;
  } finally {
    await client.close();
  }
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
