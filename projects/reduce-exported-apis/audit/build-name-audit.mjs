// Decides each name of a GA platform package from the name census and writes ../audit-names/<package>.md.
// Run from the repository root, after name-census.mjs with the same --package: node projects/reduce-exported-apis/audit/build-name-audit.mjs [--package @prisma/orm-framework] [--check]
// With --check it writes nothing and fails when the committed table differs from what it would write, when the census is older than api.txt, or when api.txt publishes a name the table removes or drops one it keeps.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { APPLICATION_SCOPES } from './documents.mjs';
import {
  nameOverrides,
  siblingSubpathOfName,
  siblingSubpaths,
  wholesaleReexportKeeps,
} from './name-dispositions.mjs';

const args = process.argv.slice(2);
const check = args.includes('--check');
const packageName = args.includes('--package')
  ? args[args.indexOf('--package') + 1]
  : '@prisma/orm-framework';
const short = (shell) => shell.replace('@prisma/orm-', '');
const tableFile = `projects/reduce-exported-apis/audit-names/${short(packageName)}.md`;
const census = JSON.parse(readFileSync(`wip/ga5/name-census-${short(packageName)}.json`, 'utf8'));
const failures = [];

const apiFile = `packages/9-public/${packageName}/api.txt`;
const apiHash = createHash('sha256').update(readFileSync(apiFile)).digest('hex');
if (census.apiHashes[packageName] !== apiHash)
  failures.push(`${apiFile} changed since the census ran: run name-census.mjs again`);
if (census.missingRepos.length)
  failures.push(`the census read no clone of ${census.missingRepos.join(', ')} under wip/repos/`);

const rows = census.rows.filter((row) => row.package === packageName);
const keyOf = (row) => `${row.path}#${row.name}`;
const byKey = new Map(rows.map((row) => [keyOf(row), row]));
const byName = new Map();
for (const row of rows) byName.set(row.name, [...(byName.get(row.name) ?? []), row]);

const levelOf = (shell) => census.levels[shell] ?? 'unknown';
const outsideNames = {
  composer: 'Composer',
  'prisma-cli': 'the `prisma` tool',
  'pdp-control-plane': 'the control plane',
  'create-prisma': 'create-prisma',
};

/** The importers of a row, grouped by the test they bear on. */
function evidenceOf(row) {
  const found = {
    generated: [],
    generator: [],
    app: [],
    appTests: [],
    docs: [],
    changeRecords: [],
    docsSite: [],
    ours: new Map(),
    wholesale: new Map(),
    outside: new Map(),
    siblings: new Map(),
    self: [],
    tests: [],
    otherTests: [],
    other: [],
  };
  for (const [category, files] of Object.entries(row.importers)) {
    const [kind, detail] = category.split(/:(.*)/s);
    if (kind === 'generated') found.generated.push(...files);
    else if (kind === 'generator') found.generator.push(...files);
    else if (kind === 'app') found.app.push(...files);
    else if (kind === 'app-tests') found.appTests.push(...files);
    else if (kind === 'docs') found.docs.push(...files);
    else if (kind === 'change-record') found.changeRecords.push(...files);
    else if (kind === 'docs-site') found.docsSite.push(...files);
    else if (kind === 'ours') found.ours.set(detail, files);
    else if (kind === 'wholesale') found.wholesale.set(detail, files);
    else if (kind === 'outside') found.outside.set(detail, files);
    else if (kind === 'sibling') found.siblings.set(detail, files);
    else if (kind === 'self') found.self.push(...files);
    else if (kind === 'tests') found.tests.push(...files);
    else if (kind === 'other-tests') found.otherTests.push(...files);
    else found.other.push(...files);
  }
  if (wholesaleReexportKeeps)
    for (const [shell, files] of found.wholesale)
      found.ours.set(shell, [...(found.ours.get(shell) ?? []), ...files]);
  return found;
}

const gaOurs = (found) => [...found.ours.keys()].filter((shell) => levelOf(shell) === 'ga');

/**
 * The first of the slice contract's tests 1 to 4 that holds, or undefined. Release notes and upgrade guides count for none: they are for upgrades between release candidates, and the guides are rewritten when a name they use stops being published.
 */
function testFor(found) {
  if (found.generated.length || found.generator.length) return 1;
  if (found.app.length || found.docs.length || found.docsSite.length) return 2;
  if (found.ours.size) return 3;
  if (found.outside.size) return 4;
  return undefined;
}
/** A keep whose only users are below-GA packages of ours. */
const weakKeep = (decided) => decided.test === 3 && gaOurs(decided.found).length === 0;

/** Evidence that keeps a re-export at its path: a generated file imports it there (test 1), or an outside product does (test 4). Other users can move to the owner's path. */
const keepsThePath = (found) =>
  found.generated.length > 0 || found.generator.length > 0 || found.outside.size > 0;

/** A name a later pull request renamed or removed: the table records it, but it is neither kept nor counted as this project's removal. */
const isRenamed = (decided) =>
  decided?.mechanism?.kind === 'renamed' || decided?.mechanism?.kind === 'removed-later';

/** How a removed name stops being published: the slice contract's four cases. */
function mechanismOf(row, found) {
  if (found.siblings.size) return { kind: 'sibling', workspaces: [...found.siblings.keys()] };
  if (found.otherTests.length) return { kind: 'test-subpath' };
  if (found.self.length || row.relativeUsers.length) return { kind: 'own-package' };
  return { kind: 'nothing' };
}
const mechanismText = {
  nothing: 'nothing imports it',
  'own-package': 'only its own workspace package uses it',
  sibling:
    siblingSubpaths[packageName] === undefined
      ? 'only other workspace packages of this package use it, so it moves to an unpublished subpath named for its module or for what it holds'
      : `only other workspace packages of this package use it, so it moves to its workspace package's unpublished \`${siblingSubpaths[packageName]}\` subpath`,
  'test-subpath':
    "only tests outside its workspace package use it, so it moves to the workspace package's unpublished `test` subpath",
  'sibling-published-elsewhere':
    'only other workspace packages of this package use it, and they import it from the path where the same declaration stays published',
  reexported:
    "that package still publishes it, and only a database's facade passes on another package's names",
  'published-elsewhere':
    'the same declaration stays published on another path, so this path need not publish it',
  'test-subpath-published-elsewhere':
    'only tests outside its workspace package use it, and they import it from the path where the same declaration stays published',
};
const shownMechanism = (row, decided) =>
  (decided.mechanism.kind === 'sibling' || decided.mechanism.kind === 'test-subpath') &&
  sameDeclarationOn(row).length
    ? `${decided.mechanism.kind}-published-elsewhere`
    : decided.mechanism.kind;

const apiLinesOf = new Map();

/** A row that re-exported another package's declaration and that api.txt no longer prints: only a facade passes on another package's names. */
const isDroppedReexport = (row) =>
  row.lines.length > 0 &&
  row.lines.every((line) => {
    const from = /^export (?:type )?[\w$]+(?: = [\w$]+)? from (@prisma\/[a-z0-9-]+)/.exec(
      line,
    )?.[1];
    return from !== undefined && from !== packageName;
  }) &&
  !row.lines.every((line) => stillPublished(row.path, line));

const decisions = new Map();
for (const row of rows) {
  if (row.aggregateOf) continue;
  const found = evidenceOf(row);
  if (isDroppedReexport(row) && !keepsThePath(found)) {
    decisions.set(keyOf(row), {
      decision: 'remove',
      test: 'override',
      reason: "it re-exports another package's declaration",
      found,
      mechanism: { kind: 'reexported' },
    });
    continue;
  }
  const override = nameOverrides[keyOf(row)];
  if (override) {
    decisions.set(keyOf(row), {
      ...override,
      test: 'override',
      found,
      mechanism:
        override.decision === 'remove'
          ? override.mechanism !== undefined
            ? { kind: override.mechanism }
            : mechanismOf(row, found)
          : undefined,
    });
    continue;
  }
  const test = testFor(found);
  decisions.set(
    keyOf(row),
    test === undefined
      ? { decision: 'remove', test: undefined, found, mechanism: mechanismOf(row, found) }
      : { decision: 'keep', test, found },
  );
}

// One declaration has one destination: a name that would move to its workspace package's test subpath from one path, while another path of the same workspace package sends the same declaration to a sibling subpath, follows the sibling, since the tests import it from there.
for (const row of rows) {
  const decided = decisions.get(keyOf(row));
  if (decided?.mechanism?.kind !== 'test-subpath') continue;
  const twin = (byName.get(row.name) ?? []).find(
    (other) =>
      other !== row &&
      other.workspace === row.workspace &&
      JSON.stringify(other.lines) === JSON.stringify(row.lines) &&
      decisions.get(keyOf(other))?.mechanism?.kind === 'sibling',
  );
  if (twin) decided.mechanism = decisions.get(keyOf(twin)).mechanism;
}

// Test 5: a type a kept declaration's signature names stays, on the same path when it has one there.
const notExported = census.signatures[packageName].notExported;
const notExportedLines = census.signatures[packageName].notExportedLines;
/** Whether the current api.txt prints `name` as a declaration it does not export because the table removed it: its text is a removed row's own declaration. */
/** A declaration's text without the `_2`-style suffixes api.txt adds to a word another declaration also has, so a renumbered word does not hide a match. */
const unnumbered = (lines) =>
  JSON.stringify((lines ?? []).map((line) => line.replace(/([A-Za-z$][\w$]*)_\d+\b/g, '$1')));
const isRemovedDeclaration = (name) =>
  Object.hasOwn(notExportedLines, name) &&
  (byName.get(name) ?? []).some(
    (row) => !row.published && unnumbered(row.lines) === unnumbered(notExportedLines[name]),
  );
/** Whether a word in a kept signature names a declaration the package never exported, rather than a row: api.txt prints it as not exported, no published name has the word, and it is not a removed row's own declaration. */
const namesHiddenDeclaration = (name) =>
  Object.hasOwn(notExported, name) &&
  !(byName.get(name) ?? []).some((row) => row.published) &&
  !isRemovedDeclaration(name);
const namedByOthers = census.signatures[packageName].namedByOtherPackages;
/**
 * A signature names a type by its word, which can belong to several declarations of the package (two `UnionToIntersection` types, say). The census cannot tell which one a declaration file imports, so each declaration by that word keeps a path.
 */
function keepForSignature(name, path, because) {
  const candidates = (byName.get(name) ?? []).filter((row) => !row.aggregateOf);
  const declarations = new Map();
  for (const row of candidates) {
    const text = JSON.stringify(row.lines);
    declarations.set(text, [...(declarations.get(text) ?? []), row]);
  }
  return [...declarations.values()].flatMap((group) => {
    const same = group.find((row) => row.path === path);
    if (group.some((row) => decisions.get(keyOf(row)).decision !== 'remove'))
      return same === undefined || decisions.get(keyOf(same)).decision !== 'remove'
        ? []
        : keep(same, because);
    return (same ? [same] : group).flatMap((row) => keep(row, because));
  });
}
function keep(row, because) {
  const decided = decisions.get(keyOf(row));
  if (decided.test === 'override') return [];
  decisions.set(keyOf(row), { decision: 'keep', test: 5, namedBy: because, found: decided.found });
  return [row];
}
const queue = rows.filter(
  (row) => !row.aggregateOf && decisions.get(keyOf(row)).decision !== 'remove',
);
/** Another package's declaration files import the name from these paths; a package-level path stands for the modules it re-exports. */
function keepImportedFrom(name, paths, because) {
  const modules = paths.flatMap((path) => byKey.get(`${path}#${name}`)?.aggregateOf ?? [path]);
  return (byName.get(name) ?? [])
    .filter((row) => modules.includes(row.path) && decisions.get(keyOf(row)).decision === 'remove')
    .flatMap((row) => keep(row, because));
}
for (const [name, { packages, paths }] of Object.entries(namedByOthers)) {
  const because = packages.map((shell) => `\`${shell}\``).join(', ');
  queue.push(
    ...(paths.length
      ? keepImportedFrom(name, paths, because)
      : keepForSignature(name, undefined, because)),
  );
}
const seenHidden = new Set();
function referencesFrom(names, path, because) {
  const reached = [];
  for (const name of names) {
    if (namesHiddenDeclaration(name)) {
      if (seenHidden.has(`${path}|${name}`)) continue;
      seenHidden.add(`${path}|${name}`);
      reached.push(...referencesFrom(notExported[name], path, because));
    } else reached.push(...keepForSignature(name, path, because));
  }
  return reached;
}
while (queue.length) {
  const row = queue.shift();
  queue.push(...referencesFrom(row.references ?? [], row.path, `\`${row.name}\``));
}

/** The names that signatures reach from `seeds`, through declarations that are not exported. */
function namesReachedFrom(seeds) {
  const reached = new Set(Object.keys(namedByOthers));
  const hidden = new Set();
  const pending = seeds.flatMap((row) => row.references ?? []);
  while (pending.length) {
    const name = pending.pop();
    if (!namesHiddenDeclaration(name)) {
      if (!(byName.get(name) ?? []).length) continue;
      if (reached.has(name)) continue;
      reached.add(name);
      for (const row of byName.get(name))
        if (decisions.get(keyOf(row))?.decision !== 'remove')
          pending.push(...(row.references ?? []));
    } else if (Object.hasOwn(notExported, name) && !hidden.has(name)) {
      hidden.add(name);
      pending.push(...notExported[name]);
    }
  }
  return reached;
}
// A weak keep that a strong keep's signature also names would stay whatever is decided about its weak reason.
const strongReach = namesReachedFrom(
  rows.filter((row) => {
    const decided = decisions.get(keyOf(row));
    return !row.aggregateOf && decided.decision !== 'remove' && !weakKeep(decided);
  }),
);
for (const row of rows) {
  const decided = decisions.get(keyOf(row));
  if (
    decided &&
    !row.aggregateOf &&
    decided.decision === 'keep' &&
    weakKeep(decided) &&
    strongReach.has(row.name)
  )
    decided.alsoTest5 = true;
}

// A package-level path the build makes re-exports whole modules: its names follow the modules it re-exports.
for (const row of rows) {
  if (!row.aggregateOf) continue;
  const kept = row.aggregateOf.filter(
    (member) => decisions.get(`${member}#${row.name}`)?.decision !== 'remove',
  );
  const memberDecisions = row.aggregateOf
    .map((member) => decisions.get(`${member}#${row.name}`))
    .filter((decided) => decided !== undefined);
  // A name its modules' rows mark as renamed or removed later is not this project's removal here either.
  const later =
    !kept.length && memberDecisions.length > 0 && memberDecisions.every(isRenamed)
      ? memberDecisions[0].mechanism
      : undefined;
  decisions.set(keyOf(row), {
    decision: kept.length ? decisions.get(`${kept[0]}#${row.name}`).decision : 'remove',
    test: 'aggregate',
    members: row.aggregateOf,
    found: evidenceOf(row),
    ...(later === undefined ? {} : { mechanism: later }),
  });
}

// ---------------------------------------------------------------- table

const pathLabel = (path) => (path === packageName ? '.' : path.slice(packageName.length + 1));
const consumerOf = (file) => {
  const scope = APPLICATION_SCOPES.find((each) => file.startsWith(`${each}/`)) ?? file;
  return scope === 'examples' || scope === 'apps' ? file.split('/').slice(0, 2).join('/') : scope;
};

const list = (items, limit = 3) =>
  items.length <= limit
    ? items.join(', ')
    : `${items.slice(0, limit).join(', ')} and ${items.length - limit} more`;
const levelNote = (shells) =>
  shells.map((shell) => `${short(shell)}${levelOf(shell) === 'ga' ? '' : ` (${levelOf(shell)})`}`);

/** Other paths of the package that publish the same declaration: same name, same api.txt lines. */
const samePackageDeclarationOn = (row) =>
  (byName.get(row.name) ?? [])
    .filter((other) => other !== row && !other.aggregateOf)
    .filter((other) => JSON.stringify(other.lines) === JSON.stringify(row.lines))
    .filter((other) => decisions.get(keyOf(other)).decision !== 'remove')
    .map((other) => `\`${pathLabel(other.path)}\``);

/** Whether another package's current api.txt still prints `line` on `path`. */
function stillPublished(path, line) {
  const shell = census.rows.find((each) => each.path === path).package;
  if (!apiLinesOf.has(shell))
    apiLinesOf.set(
      shell,
      new Set(readFileSync(`packages/9-public/${shell}/api.txt`, 'utf8').split('\n')),
    );
  const sub = path === shell ? '.' : `./${path.slice(shell.length + 1)}`;
  return apiLinesOf.get(shell).has(`${sub}: ${line}`);
}

/** Paths of our other platform packages that publish the declaration this package re-exports: api.txt prints the row as `export <name> from <path>` or `export type <name> from <path>`, or the row has the same text there and this package imports the name from it. */
const otherPackageDeclarationOn = (row) =>
  census.rows
    .filter(
      (other) => other.package !== packageName && other.name === row.name && !other.aggregateOf,
    )
    .filter(
      (other) =>
        row.lines.includes(`export ${row.name} from ${other.path}`) ||
        row.lines.includes(`export type ${row.name} from ${other.path}`) ||
        (JSON.stringify(other.lines) === JSON.stringify(row.lines) &&
          other.importers[`ours:${packageName}`] !== undefined),
    )
    .filter((other) => other.lines.every((line) => stillPublished(other.path, line)))
    .map((other) => `\`${other.path}\``);

const sameDeclarationOn = (row) => [
  ...samePackageDeclarationOn(row),
  ...otherPackageDeclarationOn(row),
];

function evidenceText(row, decided) {
  const { found } = decided;
  const parts = [];
  if (found.generated.length) parts.push(`generated files (${found.generated.length})`);
  if (found.generator.length) parts.push(`a generator's template (${list(found.generator, 1)})`);
  if (found.app.length)
    parts.push(`applications (${list([...new Set(found.app.map(consumerOf))], 2)})`);
  if (found.appTests.length)
    parts.push(`applications' tests (${list([...new Set(found.appTests.map(consumerOf))], 2)})`);
  if (found.docs.length) parts.push(`docs (${found.docs.length})`);
  if (found.docsSite.length) parts.push(`the docs site (${found.docsSite.length})`);
  if (found.changeRecords.length)
    parts.push(`upgrade guides and release notes (${found.changeRecords.length})`);
  if (found.ours.size) parts.push(`our packages: ${list(levelNote([...found.ours.keys()]), 4)}`);
  if (found.outside.size)
    parts.push([...found.outside.keys()].map((repo) => outsideNames[repo] ?? repo).join(', '));
  if (decided.decision === 'remove') {
    if (found.siblings.size)
      parts.push(`inside this package: ${list([...found.siblings.keys()], 3)}`);
    if (found.self.length || decided.mechanism?.kind === 'own-package')
      parts.push('its own workspace package');
    if (found.wholesale.size)
      parts.push(`passed on whole by ${list(levelNote([...found.wholesale.keys()]), 3)}`);
    if (found.tests.length) parts.push(`its own tests (${found.tests.length})`);
    if (found.otherTests.length) parts.push(`other packages' tests (${found.otherTests.length})`);
    const kept = sameDeclarationOn(row);
    if (kept.length) parts.push(`the same declaration stays on ${list(kept, 3)}`);
  }
  return parts.length ? parts.join('; ') : 'nobody';
}

function testText(decided, row) {
  if (isRenamed(decided)) return decided.reason;
  if (decided.test === 'override')
    return decided.mechanism
      ? `${decided.reason}; ${mechanismText[decided.mechanism.kind]}`
      : decided.reason;
  if (decided.test === 5) return `5: ${decided.namedBy} names it`;
  const also = decided.alsoTest5 ? '; 5 also holds' : '';
  if (decided.test === 3 && weakKeep(decided)) return `3 (below-GA packages only${also})`;
  if (decided.decision === 'remove') {
    const own = siblingSubpathOfName[keyOf(row)];
    return own !== undefined && decided.mechanism.kind === 'sibling'
      ? `only other workspace packages of this package use it, so it moves to its workspace package's unpublished \`${own}\` subpath, named for its module or for what it holds`
      : mechanismText[shownMechanism(row, decided)];
  }
  return String(decided.test);
}

const paths = [...new Set(rows.map((row) => row.path))].sort((a, b) =>
  pathLabel(a).localeCompare(pathLabel(b)),
);
const sections = [];
const totals = { keep: 0, ea: 0, remove: 0 };
for (const path of paths) {
  const pathRows = rows
    .filter((row) => row.path === path)
    .sort((a, b) => a.name.localeCompare(b.name));
  const count = (decision) =>
    pathRows.filter(
      (row) =>
        decisions.get(keyOf(row)).decision === decision && !isRenamed(decisions.get(keyOf(row))),
    ).length;
  const summary = `keep ${count('keep')}, ea ${count('ea')}, remove ${count('remove')}`;
  const aggregated = pathRows.filter((row) => row.aggregateOf);
  const own = pathRows.filter((row) => !row.aggregateOf);
  const parts = [];
  if (aggregated.length) {
    const members = [...new Set(aggregated.flatMap((row) => row.aggregateOf))].map(pathLabel);
    const removed = aggregated.filter(
      (row) =>
        decisions.get(keyOf(row)).decision === 'remove' && !isRenamed(decisions.get(keyOf(row))),
    );
    parts.push(
      `This path re-exports ${list(
        members.map((member) => `\`${member}\``),
        30,
      )} whole, so each of those names follows its module's row. ${removed.length ? `Removed: ${removed.map((row) => `\`${row.name}\``).join(', ')}.` : 'No name is removed.'}`,
    );
  }
  if (own.length) {
    for (const decision of Object.keys(totals))
      totals[decision] += own.filter(
        (row) =>
          decisions.get(keyOf(row)).decision === decision && !isRenamed(decisions.get(keyOf(row))),
      ).length;
    const lines = own.map((row) => {
      const decided = decisions.get(keyOf(row));
      return `| \`${row.name}\` | ${isRenamed(decided) ? (decided.mechanism.kind === 'renamed' ? 'renamed' : 'removed later') : decided.decision} | ${testText(decided, row)} | ${evidenceText(row, decided)} |`;
    });
    parts.push(
      `${aggregated.length ? 'Its other names come from a module the package does not publish:\n\n' : ''}| Name | Decision | Test | Who uses it |\n| --- | --- | --- | --- |\n${lines.join('\n')}`,
    );
  }
  sections.push(`### \`${pathLabel(path)}\` (${summary})\n\n${parts.join('\n\n')}`);
}

const table = `# The names of \`${packageName}\`

Generated by \`projects/reduce-exported-apis/audit/build-name-audit.mjs\` from the name census (\`name-census.mjs\`) and the decisions in \`name-dispositions.mjs\`. Do not edit by hand.

Each name is kept by the first test of [the slice contract](../slices/5-framework-names.md) that holds: 1, a generator writes it; 2, an application, the user documentation or the docs site uses it (upgrade guides and release notes do not count: they are for upgrades between release candidates, and a guide that uses a removed name is rewritten); 3, another published package of ours imports it; 4, an outside product imports it; 5, a kept declaration's signature names it. A name with none is removed, and the "Test" column then says how: nothing imports it; only its own workspace package uses it; other workspace packages of this package use it, so it moves to an unpublished subpath (${siblingSubpaths[packageName] === undefined ? 'named for its module or for what it holds' : `the workspace package's \`${siblingSubpaths[packageName]}\` subpath`}), unless they import it from another path where the same declaration stays published; or only tests outside its workspace package use it, so it moves to that package's unpublished \`test\` subpath. Imports are followed through re-exports, so a name an application imports from its facade counts here. Documents count where they name a path and, in the same paragraph or the code block after it, the name.

The census read this repository at \`${census.baseline}\` and the outside repositories at: ${Object.entries(
  census.outsideCommits,
)
  .map(([repo, commit]) => `${repo} \`${commit}\``)
  .join(', ')}.

Names on paths that re-export a package's subpaths whole, whether the build makes the path or a root module does, are summarised per path; their rows are the modules'.

Totals, without those paths: keep ${totals.keep}, ea ${totals.ea}, remove ${totals.remove}.

${sections.join('\n\n')}
`;

// ---------------------------------------------------------------- checks

for (const row of rows) {
  const { decision } = decisions.get(keyOf(row));
  if (decision === 'remove' && row.published)
    failures.push(`${keyOf(row)}: the table removes it, but api.txt still publishes it`);
  if (decision !== 'remove' && !row.published)
    failures.push(`${keyOf(row)}: the table keeps it, but api.txt no longer publishes it`);
}
for (const row of rows) {
  if (row.aggregateOf || decisions.get(keyOf(row)).decision !== 'remove') continue;
  if (isRemovedDeclaration(row.name))
    failures.push(
      `${keyOf(row)}: the table removes it, but a kept signature still names its declaration, which api.txt prints as not exported`,
    );
}
for (const key of Object.keys(nameOverrides))
  if (key.startsWith(`${packageName}/`) && !byKey.has(key))
    failures.push(`${key}: name-dispositions.mjs decides a name the census does not have`);

if (check) {
  const committed = existsSync(tableFile) ? readFileSync(tableFile, 'utf8') : '';
  if (committed !== table)
    failures.unshift(`${tableFile} is out of date: run build-name-audit.mjs`);
} else {
  mkdirSync('projects/reduce-exported-apis/audit-names', { recursive: true });
  writeFileSync(tableFile, table);
  // The work list for whoever stops publishing the removed names.
  const removals = rows
    .filter(
      (row) =>
        !row.aggregateOf &&
        decisions.get(keyOf(row)).decision === 'remove' &&
        !isRenamed(decisions.get(keyOf(row))),
    )
    .map((row) => {
      const decided = decisions.get(keyOf(row));
      return {
        path: row.path,
        name: row.name,
        workspace: row.workspace,
        published: row.published,
        mechanism: shownMechanism(row, decided),
        siblings: Object.fromEntries(decided.found.siblings),
        otherTests: decided.found.otherTests,
        sameDeclarationOn: sameDeclarationOn(row),
      };
    });
  writeFileSync(`wip/ga5/removals-${short(packageName)}.json`, JSON.stringify(removals, null, 1));
}

// ---------------------------------------------------------------- report

const own = rows.filter((row) => !row.aggregateOf).map((row) => [row, decisions.get(keyOf(row))]);
const byTest = {};
for (const [row, decided] of own) {
  const label = isRenamed(decided)
    ? `${decided.mechanism.kind === 'renamed' ? 'renamed' : 'removed later'} (override)`
    : decided.decision === 'remove'
      ? `remove: ${shownMechanism(row, decided)}`
      : decided.test === 'override'
        ? `${decided.decision}: ${decided.reason.split(/[:(]/)[0].trim()} (override)`
        : `${decided.decision}: ${testText(decided, row)}`;
  const key = label.replace(/^keep: 5: .*/, 'keep: 5');
  byTest[key] = (byTest[key] ?? 0) + 1;
}
console.log(
  `${packageName}: ${own.length} names on ${paths.filter((path) => !rows.find((row) => row.path === path).aggregateOf).length} paths, plus ${rows.length - own.length} on package-level paths`,
);
for (const [label, count] of Object.entries(byTest).sort()) console.log(`  ${label}: ${count}`);
if (failures.length) {
  const shown = failures.slice(0, 20);
  for (const failure of shown) console.error(failure);
  if (failures.length > shown.length) console.error(`… and ${failures.length - shown.length} more`);
  if (check) process.exitCode = 1;
}
