#!/usr/bin/env node
/**
 * Finds the documents of a MongoDB database that a read with your contract refuses, before your
 * application meets them.
 *
 * Usage, from the root of the application:
 *
 *   node find-unreadable-documents.ts <contract.json> <mongodb url with the database name> [--ids <count>]
 *
 * It only reads. It passes every document of each collection in the contract through the Prisma
 * client of the application, so what it reports is what the installed version refuses. For each
 * field it prints how many documents are refused, why, and the first ids (5, or `--ids`). It counts
 * a field once per document, by the first problem in it. It exits with 1 when it finds any.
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

interface Collection {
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

export interface UnreadableField {
  readonly root: string;
  readonly collection: string;
  readonly field: string;
  readonly problem: string;
  readonly message: string;
  readonly documents: number;
  readonly ids: readonly string[];
}

const BATCH = 500;

function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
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
      details?: { path?: string; problem?: string; documentId?: string };
    };
    if (code !== 'RUNTIME.DECODE_FAILED' || details?.path === undefined) throw error;
    return { message, path: details.path, problem: details.problem, id: details.documentId };
  }
}

export async function findUnreadableDocuments(
  json: ContractJson,
  tools: Tools,
  idCount = 5,
): Promise<readonly UnreadableField[]> {
  let given: readonly Document[] = [];
  // A MongoDB client whose every query returns `given`: the Prisma client decodes those documents exactly as it decodes a query's.
  const mongoClient = { db: () => ({ collection: () => ({ aggregate: () => given }) }) };
  const client = tools.mongo({
    contract: tools.contractFromJson(json),
    mongoClient,
    dbName: 'unused',
  } as never) as PrismaClient;

  const found = new Map<string, UnreadableField>();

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
        const key = JSON.stringify([root, path, problem]);
        const earlier = found.get(key);
        const ids = earlier?.ids ?? [];
        found.set(key, {
          root,
          collection,
          field: path,
          problem,
          message: earlier?.message ?? refusal.message,
          documents: (earlier?.documents ?? 0) + 1,
          ids: ids.length < idCount ? [...ids, refusal.id ?? 'no _id'] : ids,
        });
      }
    };

    const checkBatch = async (batch: readonly Document[]): Promise<void> => {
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

export function report(fields: readonly UnreadableField[]): string {
  if (fields.length === 0) return 'Every document can be read with this contract.';
  return fields
    .map(
      ({ root, collection, field, problem, message, documents, ids }) =>
        `${root}: ${field} (collection ${collection}): ${problem} in ${documents} document${documents === 1 ? '' : 's'}\n  _id: ${ids.join(', ')}${documents > ids.length ? ', …' : ''}\n  first: ${message}`,
    )
    .join('\n\n');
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
    const fields = await findUnreadableDocuments(
      JSON.parse(readFileSync(resolve(contractPath), 'utf8')),
      { mongo, contractFromJson, documentsOf: (collection) => db.collection(collection).find() },
      idCount,
    );
    console.log(report(fields));
    return fields.length === 0 ? 0 : 1;
  } finally {
    await client.close();
  }
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
