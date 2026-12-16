#!/usr/bin/env node
/**
 * Fails when a published package that is not a facade publishes a name another published package owns.
 *
 * Every published name is promised until the next major release. A name re-exported from another package is promised at a second path and hides which package owns it, so only a facade, which forwards the platform's paths to an application, may re-export. Each published package's `api.txt` prints such a re-export as `<path>: export <name> from <owner path>`; the check reads those lines, so it sees a re-export however the source writes it. A re-export that must stay is listed in `packages/9-public/re-export-exceptions.json` with its reason.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageKinds } from '../packages/0-shared/publish-surface/src/levels.ts';
import {
  entryTypeReexports,
  publicShells,
} from '../packages/0-shared/publish-surface/src/shells.ts';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const REEXPORT =
  /^(\.\/[^:]*|\.): export (?:type )?([A-Za-z_$][\w$]*)(?: = [\w$]+)? from (@prisma\/[a-z0-9-]+)(\S*)/;
const WHOLE_PATH = /^(\.\/[^:]*|\.): everything from (@prisma\/[a-z0-9-]+)([^\s,]*)/;

/** The re-exports of another package's names in one package's `api.txt` lines. A whole path re-exported is listed under the name `*`. */
export function reexportsOf(packageName, lines) {
  return lines.flatMap((line) => {
    const named = REEXPORT.exec(line);
    if (named) {
      return named[3] === packageName
        ? []
        : [{ path: named[1], name: named[2], from: `${named[3]}${named[4]}` }];
    }
    const whole = WHOLE_PATH.exec(line);
    if (!whole || whole[2] === packageName) return [];
    return [{ path: whole[1], name: '*', from: `${whole[2]}${whole[3]}` }];
  });
}

/** The re-exports no exception allows. `allowed` is the exceptions file's list; build-generated entry type re-exports are allowed by the package's kind. */
export function forbiddenReexports(packageName, kind, reexports, allowed) {
  const generated = new Set(
    entryTypeReexports
      .filter((entry) => entry.kinds.includes(kind))
      .flatMap((entry) => entry.names),
  );
  return reexports.filter(
    (reexport) =>
      !generated.has(reexport.name) &&
      !allowed.some(
        (exception) =>
          exception.package === packageName &&
          exception.path === reexport.path &&
          exception.names.includes(reexport.name),
      ),
  );
}

export function main(root = repoRoot) {
  const allowed = JSON.parse(
    readFileSync(join(root, 'packages/9-public/re-export-exceptions.json'), 'utf8'),
  ).exceptions;
  const problems = [];
  const used = new Set();
  const kinds = packageKinds(publicShells);
  for (const dir of readdirSync(join(root, 'packages/9-public/@prisma'))) {
    const packageName = `@prisma/${dir}`;
    const kind = kinds[packageName];
    const apiFile = join(root, 'packages/9-public/@prisma', dir, 'api.txt');
    if (kind === undefined) {
      problems.push(
        `${packageName} has no kind: add it to shells.ts, or to packageKinds in levels.ts`,
      );
      continue;
    }
    if (!existsSync(apiFile)) {
      problems.push(`${packageName} has no api.txt: run pnpm api:update`);
      continue;
    }
    if (kind === 'facade') continue;
    const reexports = reexportsOf(packageName, readFileSync(apiFile, 'utf8').split('\n'));
    for (const exception of allowed.filter((each) => each.package === packageName))
      for (const name of exception.names)
        if (reexports.some((each) => each.path === exception.path && each.name === name))
          used.add(`${packageName} ${exception.path} ${name}`);
    for (const reexport of forbiddenReexports(packageName, kind, reexports, allowed))
      problems.push(
        `${packageName} ${reexport.path} re-exports ${reexport.name} from ${reexport.from}`,
      );
  }
  for (const exception of allowed)
    for (const name of exception.names)
      if (!used.has(`${exception.package} ${exception.path} ${name}`))
        problems.push(
          `re-export-exceptions.json lists ${name} on ${exception.package} ${exception.path}, which no longer re-exports it`,
        );
  if (problems.length > 0) {
    console.error(
      `Only a facade may publish another package's names. Import the name from the package that owns it, or list the re-export with its reason in packages/9-public/re-export-exceptions.json:\n  ${problems.join('\n  ')}`,
    );
    return 1;
  }
  console.log(
    "No published package other than a facade publishes another package's names, except the listed ones.",
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
