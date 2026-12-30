// The names below GA that keep working within a major version, because an extension of ours uses
// them and accepts later releases with a caret (ADR 330).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const KEPT_LEVEL_NAMES_FILE = 'packages/9-public/kept-level-names.json';

export const readKeptLevelNames = (root) =>
  JSON.parse(readFileSync(join(root, KEPT_LEVEL_NAMES_FILE), 'utf8')).names;

/** The kept exports of `packageName`, each with the import path that publishes it. */
export const keptExportsOf = (names, packageName) =>
  names
    .filter((each) => each.package === packageName)
    .flatMap(({ path, exports }) => exports.map((name) => ({ path, name })));
