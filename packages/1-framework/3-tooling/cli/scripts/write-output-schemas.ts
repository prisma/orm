#!/usr/bin/env tsx

/**
 * Writes each result command's JSON Schema to `output-schemas/`, from its arktype type. `@prisma/orm-toolchain`
 * publishes the files as `./cli/<command>-output.schema.json`.
 *
 * Usage: pnpm --filter @internal/cli schemas:write
 */

import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { outputSchemaDocuments } from '../src/orm/output/schema-documents';

const outDir = new URL('../output-schemas/', import.meta.url);
await mkdir(outDir, { recursive: true });
for (const stale of await readdir(outDir)) {
  await rm(new URL(stale, outDir));
}
for (const { file, document } of outputSchemaDocuments()) {
  await writeFile(new URL(file, outDir), `${JSON.stringify(document, null, 2)}\n`);
}
