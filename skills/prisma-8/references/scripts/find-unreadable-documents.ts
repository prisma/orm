#!/usr/bin/env node
/**
 * Finds the documents of a MongoDB database that a read with your contract refuses, before your
 * application meets them, and the documents that lack a list the read fills with `[]`.
 *
 * Usage, from the root of the application:
 *
 *   node find-unreadable-documents.ts <contract.json> <mongodb url with the database name> [--ids <count>]
 *
 * An application that still uses its Prisma 6 schema runs it too: the contract is the one
 * `prisma contract emit` writes from that schema.
 *
 * It only reads. It passes every document of each collection in the contract through the Prisma
 * client of the application, so what it reports is what the installed version refuses. For each
 * field it prints how many documents are refused, why, and the first ids (5, or `--ids`). It counts
 * a field once per document, by the first problem in it. A relation's key stored in another type
 * than the id it refers to is reported as such a field; an include over it finds nothing. It exits
 * with 1 when a read refuses a document, and with 0 when lists are only missing.
 *
 * It loads `@prisma/orm-mongo` and `mongodb` from the working directory. Reading a large database
 * takes a while, so point the URL at a copy or at a secondary (`readPreference=secondary`).
 */
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Document = Readonly<Record<string, unknown>>;

interface Model {
  readonly fields: Readonly<Record<string, unknown>>;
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
}

export interface Tools {
  /** The default export of `@prisma/orm-mongo/runtime`. */
  readonly mongo: (options: never) => unknown;
  /** `contractFromJson` of `@prisma/orm-mongo/static`. */
  readonly contractFromJson: (json: unknown) => unknown;
  /** The documents of a collection, as the `mongodb` driver returns them. */
  readonly documentsOf: (collection: string) => AsyncIterable<Document>;
}

/** `refused`: a read fails on the documents. `missing-list`: a read gives `[]` for a list they lack. */
export type FindingKind = 'refused' | 'missing-list';

export interface FieldFinding {
  readonly kind: FindingKind;
  readonly root: string;
  readonly collection: string;
  readonly field: string;
  /** Why a read refuses the documents. */
  readonly problem?: string;
  /** The message of the first refusal. */
  readonly message?: string;
  readonly documents: number;
  readonly ids: readonly string[];
}


const BATCH = 500;

function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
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
  if (shape?.kind !== 'document' || typeof value !== 'object' || value === null) return new Set();
  return new Set(
    Object.entries(shape.fields ?? {}).flatMap(([name, field]) => [
      ...missingLists(own(value as Document, name), field, path === '' ? name : `${path}.${name}`),
    ]),
  );
}

function idOf(document: Document): string {
  const id = document['_id'];
  return typeof id === 'string' ? JSON.stringify(id) : id === undefined ? 'no _id' : String(id);
}

/** The details of a read's refusal, or `undefined` when the read succeeds. Any other error is thrown. */
async function refusalOf(read: () => PromiseLike<unknown>) {
  try {
    await read();
    return undefined;
  } catch (error) {
    const { code, message, details } = error as {
      code?: string;
      message: string;
      details?: { path?: string; problem?: string };
    };
    if (code !== 'RUNTIME.DECODE_FAILED' || details?.path === undefined) throw error;
    return { message, path: details.path, problem: details.problem };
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
  } as never) as PrismaClient;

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
        const problem = refusal.problem ?? 'value-refused';
        add(
          { kind: 'refused', root, collection, field: path, problem },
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
  return [...found.values()];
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
  ].join('\n\n');
}

async function main(args: readonly string[]): Promise<number> {
  const idsAt = args.indexOf('--ids');
  const idCount = idsAt === -1 ? 5 : Number(args[idsAt + 1]);
  const [contractPath, url] = args.filter((_arg, i) => idsAt === -1 || (i !== idsAt && i !== idsAt + 1));
  if (contractPath === undefined || url === undefined || !Number.isInteger(idCount) || idCount < 1) {
    console.error(
      'Usage: node find-unreadable-documents.ts <contract.json> <mongodb url with the database name> [--ids <count>]',
    );
    return 2;
  }
  const { resolve: find } = createRequire(join(process.cwd(), 'package.json'));
  const load = (name: string) => import(pathToFileURL(find(name)).href);
  const [{ default: mongo }, { contractFromJson }, driver] = await Promise.all([
    load('@prisma/orm-mongo/runtime'),
    load('@prisma/orm-mongo/static'),
    load('mongodb'),
  ]);
  const MongoClient = driver.MongoClient ?? driver.default.MongoClient;
  const client = await new MongoClient(url).connect();
  try {
    const db = client.db();
    const findings = await findUnreadableDocuments(
      JSON.parse(readFileSync(resolve(contractPath), 'utf8')),
      { mongo, contractFromJson, documentsOf: (collection) => db.collection(collection).find() },
      idCount,
    );
    console.log(report(findings));
    return findings.some(isRefused) ? 1 : 0;
  } finally {
    await client.close();
  }
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
