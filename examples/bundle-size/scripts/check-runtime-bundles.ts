#!/usr/bin/env tsx
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Metafile } from 'esbuild';
import { controlPlaneCodeIn } from './control-plane-code';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const bundles = (await readdir(dist))
  .filter((name) => name.endsWith('.bundle.mjs') || name.endsWith('.worker.mjs'))
  .sort();

if (bundles.length === 0) {
  console.error(`no runtime bundles in ${dist}: run \`pnpm bundle\` first`);
  process.exit(1);
}

let failed = false;
for (const name of bundles) {
  const code = await readFile(resolve(dist, name), 'utf8');
  const metafile: Metafile = JSON.parse(await readFile(resolve(dist, `${name}.meta.json`), 'utf8'));
  const found = controlPlaneCodeIn({ code, metafile });
  if (found.controlAdapterClasses.length === 0 && found.controlEntries.length === 0) {
    console.log(`ok    ${name}`);
    continue;
  }
  failed = true;
  console.error(`FAIL  ${name} carries control-plane code:`);
  for (const className of found.controlAdapterClasses) console.error(`        class ${className}`);
  for (const entry of found.controlEntries) console.error(`        ${entry}`);
}

if (failed) {
  console.error(
    '\nA runtime bundle must not carry a control adapter or a control entry. Trace the import with `pnpm exec tsx scripts/why.ts dist/<bundle>.meta.json <input>`.',
  );
  process.exit(1);
}
