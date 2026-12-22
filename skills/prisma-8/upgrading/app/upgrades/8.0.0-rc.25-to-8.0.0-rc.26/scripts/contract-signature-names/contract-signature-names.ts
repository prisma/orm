#!/usr/bin/env node
/**
 * Renames what Prisma called the contract "marker" to its new name, the contract signature, in a project's code, scripts and CI files.
 *
 * Usage: node contract-signature-names.ts [project-root]
 *
 * The project root defaults to the working directory. The script walks it, skipping `node_modules`, `dist`, `build`, directories whose name starts with a dot other than the CI folders `.github`, `.circleci`, `.gitlab` and `.buildkite` and, in a git repository, the files and folders git ignores, unless git ignores the project root itself, and changes:
 *
 * - the flag `--marker-only` of `db verify` to `--signature-only`, wherever it is written as a whole word outside Markdown;
 * - each of the nine renamed error codes, wherever it is written outside Markdown, and the published path `@prisma/orm-target-mysql/target/marker-lock`;
 * - in code, the values `'orphanMarker'`, `'markerChanged'` and `'marker-verification'`, written as strings, which only Prisma's errors and logs carry;
 * - in a code file that imports a renamed name from an `@prisma/orm-*` package, that import and the file's uses of it; a name the file re-exports keeps the name the file exports, and an object written in shorthand keeps its key (`{ errorMarkerMissing: errorSignatureMissing }`);
 * - in a code file that imports from an `@prisma/orm-*` package, a renamed member of a published interface where the file reads it (`.readMarker`), writes it as a key (`{ verifyMarker: false }`) or declares it in a class or interface (`readMarker(…) {`);
 * - in a code file that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, the fields it reads from that output, `marker` and `markerHash`, as properties, as keys of an object, and in destructuring, where the project's own name is kept (`{ signature: marker }`); and the mode `'marker-only'`.
 *
 * Nine renamed exports have new names Prisma 8.0 does not publish (`UNPUBLISHED`): the script leaves an import of one as it is and lists it under `Not renamed:`, as `file:line: old -> new`, for you to remove.
 *
 * It changes no Markdown file (`.md`, `.mdx`), since Markdown can quote what an earlier release printed and its sentences name the marker in other words too. After the files it changed, it lists under `Not changed:` each line of Markdown that names the old flag, an old error code or, on a line that runs a command with `--json`, an old field, as `file:line: old -> new`, for you to change by hand where the text describes this release.
 *
 * A name of the project's own, declared, exported or passed as a parameter, is never renamed, nor a name inside a longer one. It works out every file's new text before it writes any, so a run that stops before writing changes no file. If a write fails, it stops, names the file it failed on, which may be partly written, and names the files it did not write. It prints each file it changed, and a second run changes nothing.
 *
 * To tell a local binding of a renamed name, or of a namespace an `@prisma/orm-*` package is imported as, such as a parameter, from the import, the script reads a file that uses a renamed name through an import with the TypeScript compiler of the project, so such a project needs its `typescript` package installed.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type * as TS from 'typescript';

type TypeScript = typeof TS;

/** Each renamed error code; two old codes for one condition share their new one. `CONTRACT.MARKER_REQUIRED` and `CONFIG.FAMILY_READ_MARKER_REQUIRED` are gone, with no replacement. */
export const CODES: Readonly<Record<string, string>> = {
  'CONTRACT.MARKER_MISMATCH': 'CONTRACT.SIGNATURE_MISMATCH',
  'CONTRACT.MARKER_MISSING': 'CONTRACT.SIGNATURE_MISSING',
  'CONTRACT.MARKER_READ_FAILED': 'CONTRACT.SIGNATURE_READ_FAILED',
  'CONTRACT.MARKER_ROW_CORRUPT': 'CONTRACT.SIGNATURE_ROW_CORRUPT',
  'MIGRATION.MARKER_CAS_FAILURE': 'MIGRATION.CONCURRENT_CHANGE',
  'MIGRATION.MARKER_LOCK_TIMEOUT': 'MIGRATION.SIGNATURE_LOCK_TIMEOUT',
  'MIGRATION.MARKER_MISMATCH': 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
  'MIGRATION.MARKER_NOT_IN_HISTORY': 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
  'MIGRATION.MARKER_ORIGIN_MISMATCH': 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
};

/** String values only Prisma's errors and logs carry: a violation's `kind`, a failure's `reason`, and the scope of the client's warnings. */
export const VALUES: Readonly<Record<string, string>> = {
  orphanMarker: 'orphanSignature',
  markerChanged: 'signatureChanged',
  'marker-verification': 'contract-signature-verification',
};

/** Each published path that was renamed. */
export const PATHS: Readonly<Record<string, string>> = {
  '@prisma/orm-target-mysql/target/marker-lock': '@prisma/orm-target-mysql/target/signature-lock',
};

/** Each name an `@prisma/orm-*` package exports that was renamed: renamed where a file imports it. */
export const EXPORTS: Readonly<Record<string, string>> = {
  acquireMarkerLock: 'acquireSignatureLock',
  buildSignMarkerBootstrapQueries: 'buildSignBootstrapQueries',
  contractHashAtMarker: 'contractHashAtSignature',
  ContractMarkerRecord: 'ContractSignatureRecord',
  ContractMarkerRecordLike: 'ContractSignatureRecordLike',
  ContractMarkerRow: 'ContractSignatureRow',
  errorHashMismatch: 'errorSignatureMismatch',
  errorMarkerMissing: 'errorSignatureMissing',
  errorMarkerReadFailed: 'errorSignatureReadFailed',
  errorMarkerRowCorrupt: 'errorSignatureRowCorrupt',
  MARKER_LOCK_TIMEOUT_SECONDS: 'SIGNATURE_LOCK_TIMEOUT_SECONDS',
  MarkerCheckResult: 'ContractSignatureCheckResult',
  MarkerCheckSection: 'ContractSignatureCheckSection',
  MarkerDestination: 'ContractSignatureDestination',
  MarkerHashes: 'ContractSignatureHashes',
  MarkerInsert: 'ContractSignatureInsert',
  MarkerOperations: 'ContractSignatureOperations',
  MarkerReader: 'ContractSignatureReader',
  MarkerReadResult: 'ContractSignatureReadResult',
  markerSwapFailure: 'signatureSwapFailure',
  MarkerSwapFailure: 'ContractSignatureSwapFailure',
  parseContractMarkerRow: 'parseContractSignatureRow',
  parseMarkerRowSafely: 'parseSignatureRowSafely',
  releaseMarkerLock: 'releaseSignatureLock',
  rethrowMarkerReadError: 'rethrowSignatureReadError',
  sameMarkerHashes: 'sameContractSignatureHashes',
  SpaceMarkerConflict: 'SpaceSignConflict',
  SpaceMarkerHashConflict: 'SpaceSignatureHashConflict',
  SpaceMarkerRecord: 'SpaceSignatureRecord',
  SpaceSignature: 'SpaceSignOutcome',
  VERIFY_CODE_HASH_MISMATCH: 'VERIFY_CODE_SIGNATURE_MISMATCH',
  VERIFY_CODE_MARKER_MISSING: 'VERIFY_CODE_SIGNATURE_MISSING',
  VerifyMarkerOption: 'VerifyContractSignatureOption',
  withMarkerLock: 'withSignatureLock',
  withMarkerReadErrorHandling: 'withSignatureReadErrorHandling',
};

/** The renamed exports whose new names Prisma 8.0 does not publish: the script leaves an import of one, and lists it for you to remove. */
export const UNPUBLISHED: ReadonlySet<string> = new Set([
  'buildSignMarkerBootstrapQueries',
  'contractHashAtMarker',
  'ContractMarkerRecordLike',
  'ContractMarkerRow',
  'MarkerCheckResult',
  'MarkerCheckSection',
  'MarkerOperations',
  'MarkerReader',
  'SpaceMarkerRecord',
]);

/** Each member of a published interface or options object that was renamed: a method, a property or a client option. */
export const MEMBERS: Readonly<Record<string, string>> = {
  bootstrapSignMarkerQueries: 'bootstrapSignQueries',
  currentMarker: 'currentSignature',
  currentMarkerHash: 'currentSignatureHash',
  currentMarkerInvariants: 'currentSignatureInvariants',
  currentMarkerStorageHash: 'currentSignatureStorageHash',
  databaseMarkerHashBySpace: 'databaseSignatureHashBySpace',
  holdMarkerLock: 'holdSignatureLock',
  initMarker: 'initSignature',
  insertMarker: 'insertSignature',
  lockMarker: 'lockSignature',
  markerCheck: 'signatureCheck',
  markerDrift: 'signatureDrift',
  markerHash: 'signatureHash',
  markerInvariants: 'signatureInvariants',
  markerLocation: 'signatureLocation',
  markerOps: 'signatureOps',
  markerReader: 'signatureReader',
  markerRowsBySpace: 'signatureRowsBySpace',
  markersBySpaceId: 'signaturesBySpaceId',
  orphanMarkers: 'orphanSignatures',
  readAllMarkers: 'readAllSignatures',
  readMarker: 'readSignature',
  readMarkerDiscriminated: 'readSignatureDiscriminated',
  skipMarker: 'skipSignature',
  updateMarker: 'updateSignature',
  verifyMarker: 'verifyContractSignature',
};

/** The fields of `--json` output that were renamed. */
export const JSON_FIELDS: Readonly<Record<string, string>> = {
  marker: 'signature',
  markerHash: 'signatureHash',
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alternation = (names: readonly string[]): string =>
  [...names]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
const IDENTIFIER = '[A-Za-z_$][\\w$]*';

const CODE = new RegExp(`(?<![\\w.])(?:${alternation(Object.keys(CODES))})(?![\\w])`, 'g');
const QUOTED_VALUE = new RegExp(`(['"\`])(${alternation(Object.keys(VALUES))})\\1`, 'g');
const PATH = new RegExp(`${alternation(Object.keys(PATHS))}(?![\\w/-])`, 'g');
const FLAG = /(?<![\w-])--marker-only(?![\w-])/g;
const PRISMA_MODULE = /^@prisma\/orm-[a-z0-9-]+(?:\/[\w./-]*)?$/;
const IMPORTS_PRISMA =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"`]@prisma\/orm-[a-z0-9-]+/;
const RUNS_JSON =
  /(?:\bdb\s+(?:verify|init|update|migrate)\b|['"`]db['"`]\s*,\s*['"`](?:verify|init|update|migrate)['"`])[\s\S]*--json|--json[\s\S]*(?:\bdb\s+(?:verify|init|update|migrate)\b|['"`]db['"`]\s*,\s*['"`](?:verify|init|update|migrate)['"`])/;

interface Edit {
  readonly at: number;
  readonly length: number;
  readonly text: string;
}

function applyEdits(source: string, edits: readonly Edit[]): string {
  const sorted = [...edits].sort((a, b) => b.at - a.at);
  let text = source;
  let limit = Number.POSITIVE_INFINITY;
  for (const edit of sorted) {
    if (edit.at + edit.length > limit) continue;
    text = `${text.slice(0, edit.at)}${edit.text}${text.slice(edit.at + edit.length)}`;
    limit = edit.at;
  }
  return text;
}

/** The source with each comment and the inside of each string replaced by spaces, so positions stay the same and only code is searched. */
function codeOnly(source: string): string {
  const out = source.split('');
  let i = 0;
  const blank = (from: number, to: number) => {
    for (let j = from; j < to; j++) if (out[j] !== '\n') out[j] = ' ';
  };
  while (i < source.length) {
    const char = source[i];
    if (char === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? source.length : end;
      blank(i, stop);
      i = stop;
    } else if (char === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (char === "'" || char === '"') {
      let j = i + 1;
      while (j < source.length && source[j] !== char) j += source[j] === '\\' ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
    } else if (char === '`') {
      // A template's text is blanked; each `${…}` in it is code.
      let j = i + 1;
      let from = j;
      while (j < source.length && source[j] !== '`') {
        if (source[j] === '\\') {
          j += 2;
        } else if (source[j] === '$' && source[j + 1] === '{') {
          blank(from, j);
          const end = interpolationEnd(source, j + 2);
          const inner = codeOnly(source.slice(j + 2, end));
          for (let k = 0; k < inner.length; k++) out[j + 2 + k] = inner[k] ?? ' ';
          j = end + 1;
          from = j;
        } else {
          j++;
        }
      }
      blank(from, j);
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

/** The position of the `}` that closes a template interpolation whose expression starts at `from`. */
function interpolationEnd(source: string, from: number): number {
  let depth = 0;
  for (let i = from; i < source.length; i++) {
    const char = source[i];
    if (char === "'" || char === '"' || char === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== char) j += source[j] === '\\' ? 2 : 1;
      i = j;
    } else if (char === '{') depth++;
    else if (char === '}') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return source.length;
}

/** The innermost bracket open at `at` in `code`, and its position. */
function enclosing(
  code: string,
  at: number,
): { readonly bracket: string; readonly at: number } | undefined {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const char = code[i];
    if (char === ')' || char === ']' || char === '}') depth++;
    else if (char === '(' || char === '[' || char === '{') {
      if (depth === 0) return { bracket: char, at: i };
      depth--;
    }
  }
  return undefined;
}

/** The position just after the bracket that closes the one at `open`. */
function closing(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const char = code[i];
    if (char === '(' || char === '[' || char === '{') depth++;
    else if (char === ')' || char === ']' || char === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return code.length;
}

const before = (code: string, at: number): string => code.slice(0, at).replace(/\s+$/, '');
const MODIFIERS =
  /(?:^|[\s;{},])(?:(?:public|private|protected|static|readonly|override|declare|abstract|async|get|set)\s+)+$/;

/** Whether the name at `at` is a key of an object written in braces: after `{` or `,`, inside braces. */
function isObjectKey(code: string, at: number): boolean {
  return /[{,]$/.test(before(code, at)) && enclosing(code, at)?.bracket === '{';
}

/** Whether the brace at `open` opens the body of a class: the heading before it may hold brackets of its own, as in `class A extends Base<{ x: 1 }> {`. */
function opensClassBody(code: string, open: number): boolean {
  const heading = /\bclass\b(?![\s\S]*\bclass\b)([\s\S]*)$/.exec(code.slice(0, open));
  if (heading === null) return false;
  const text = heading[1] ?? '';
  let depth = 0;
  let angles = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '<') angles++;
    else if (char === '>' && text[i - 1] !== '=') angles--;
    else if (char === '{' && depth === 0 && angles === 0) return false;
    if (char === '(' || char === '[' || char === '{') depth++;
    else if (char === ')' || char === ']' || char === '}') depth--;
    else if (depth === 0 && char === ';') return false;
    if (depth < 0 || angles < 0) return false;
  }
  return depth === 0 && angles === 0;
}

/** Whether the name at `at` declares a member of a class, an interface or an object: a field, a property or a method. In a class body, `name = …` is a field; elsewhere it is an assignment, and only a modifier makes it a declaration. */
function isMemberDeclaration(code: string, at: number, length: number): boolean {
  const body = enclosing(code, at);
  if (body?.bracket !== '{') return false;
  const prefix = before(code, at);
  const startsMember =
    /(?:^|[{;},])$/.test(prefix) ||
    /\n$/.test(code.slice(0, at).replace(/[ \t]+$/, '')) ||
    MODIFIERS.test(code.slice(0, at));
  if (!startsMember) return false;
  const rest = code.slice(at + length);
  if (/^\s*\??\s*:/.test(rest)) return true;
  if (/^\s*=(?![=>])/.test(rest))
    return MODIFIERS.test(code.slice(0, at)) || opensClassBody(code, body.at);
  const call = /^\s*(?:<[^>]*>)?\s*\(/.exec(rest);
  if (call === null) return false;
  const open = at + length + call[0].length - 1;
  return /^\s*(?::|\{)/.test(code.slice(closing(code, open)));
}

interface ImportUses {
  /** The start of each use that refers to a binding of the file's own, such as a parameter, and not to the import of that name. */
  readonly shadowed: ReadonlySet<number>;
  /** The start of each use of the import written as a shorthand property, `{ name }`, whose key must keep the old name. */
  readonly shorthand: ReadonlySet<number>;
}

function importUses(
  ts: TypeScript,
  fileName: string,
  source: string,
  names: ReadonlySet<string>,
): ImportUses {
  const kind = /\.(tsx|jsx)$/.test(fileName)
    ? ts.ScriptKind.TSX
    : /\.(js|mjs|cjs)$/.test(fileName)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const host = ts.createCompilerHost({});
  host.getSourceFile = (name) => (name === file.fileName ? file : undefined);
  host.fileExists = (name) => name === file.fileName;
  const program = ts.createProgram({
    rootNames: [file.fileName],
    options: { noLib: true, noResolve: true, allowJs: true },
    host,
  });
  if (program.getSourceFile(file.fileName) !== file)
    throw new ScriptStop(
      `TypeScript did not take in ${fileName}, so the script cannot tell a local binding from an import there.`,
    );
  const checker = program.getTypeChecker();
  const imported = new Set<TS.Symbol | undefined>();
  const uses: TS.Identifier[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isIdentifier(node) && names.has(node.text)) {
      if (ts.isImportSpecifier(node.parent) || ts.isNamespaceImport(node.parent))
        imported.add(checker.getSymbolAtLocation(node));
      else uses.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const shadowed = new Set<number>();
  const shorthand = new Set<number>();
  for (const node of uses) {
    const parent = node.parent;
    const isShorthand = ts.isShorthandPropertyAssignment(parent) && parent.name === node;
    const symbol = isShorthand
      ? checker.getShorthandAssignmentValueSymbol(parent)
      : ts.isExportSpecifier(parent)
        ? checker.getExportSpecifierLocalTargetSymbol(parent)
        : checker.getSymbolAtLocation(node);
    if (symbol !== undefined && !imported.has(symbol)) shadowed.add(node.getStart(file));
    else if (isShorthand) shorthand.add(node.getStart(file));
  }
  return { shadowed, shorthand };
}

function renamedImports(
  source: string,
  code: string,
  usesOf: (names: ReadonlySet<string>) => ImportUses,
): Edit[] {
  const edits: Edit[] = [];
  const locals = new Map<string, string>();
  const declarations: Array<readonly [number, number]> = [];
  const statement =
    /\b(import|export)(\s+type)?\s+(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])([^'"]+)\4/g;
  for (const match of source.matchAll(statement)) {
    if (!PRISMA_MODULE.test(match[5] ?? '')) continue;
    const listAt = (match.index ?? 0) + match[0].indexOf('{') + 1;
    declarations.push([match.index ?? 0, (match.index ?? 0) + match[0].length]);
    const reexport = match[1] === 'export';
    const specifier = new RegExp(
      `(?<![\\w$])(?:type\\s+)?(${IDENTIFIER})(\\s+as\\s+${IDENTIFIER})?`,
      'g',
    );
    for (const entry of (match[3] ?? '').matchAll(specifier)) {
      const name = entry[1] ?? '';
      const now = EXPORTS[name];
      if (now === undefined || UNPUBLISHED.has(name)) continue;
      const at =
        listAt +
        (entry.index ?? 0) +
        entry[0].lastIndexOf(name, entry[0].length - (entry[2]?.length ?? 0));
      const aliased = entry[2] !== undefined;
      edits.push({
        at,
        length: name.length,
        text: reexport && !aliased ? `${now} as ${name}` : now,
      });
      if (!reexport && !aliased) locals.set(name, now);
    }
  }
  const namespaces = /\bimport\s+(?:type\s+)?\*\s+as\s+([\w$]+)\s+from\s*(['"])([^'"]+)\2/g;
  const spaces = [...source.matchAll(namespaces)]
    .filter((match) => PRISMA_MODULE.test(match[3] ?? ''))
    .map((match) => match[1] ?? '');
  if (spaces.length > 0) {
    const qualified = new RegExp(
      `(?<![\\w$.])(?:${spaces.map(escapeRegExp).join('|')})\\s*\\.\\s*(${alternation(Object.keys(EXPORTS))})(?![\\w$])`,
      'g',
    );
    const matches = [...code.matchAll(qualified)];
    const { shadowed } =
      matches.length > 0 ? usesOf(new Set(spaces)) : { shadowed: new Set<number>() };
    for (const match of matches) {
      if (shadowed.has(match.index ?? 0)) continue;
      const name = match[1] ?? '';
      if (UNPUBLISHED.has(name)) continue;
      edits.push({
        at: (match.index ?? 0) + match[0].length - name.length,
        length: name.length,
        text: EXPORTS[name] ?? name,
      });
    }
  }
  if (locals.size > 0) {
    const localExports = [...code.matchAll(/\bexport(?:\s+type)?\s*\{[^}]*\}(?!\s*from\b)/g)].map(
      (match) => [match.index ?? 0, (match.index ?? 0) + match[0].length] as const,
    );
    const uses = new RegExp(`(?<![\\w$.])(?:${alternation([...locals.keys()])})(?![\\w$])`, 'g');
    const { shadowed, shorthand } = usesOf(new Set(locals.keys()));
    for (const match of code.matchAll(uses)) {
      const at = match.index ?? 0;
      if (declarations.some(([from, to]) => at >= from && at < to)) continue;
      if (shadowed.has(at)) continue;
      const now = locals.get(match[0]) ?? match[0];
      // `export { name }` keeps the name other files import; `export { name as other }` keeps its alias.
      if (localExports.some(([from, to]) => at >= from && at < to)) {
        // After `as` the name is the one the module exports, not a local.
        if (/\bas\s+$/.test(code.slice(0, at))) continue;
        const aliased = /^\s+as\s/.test(code.slice(at + match[0].length));
        edits.push({ at, length: match[0].length, text: aliased ? now : `${now} as ${match[0]}` });
        continue;
      }
      if (isObjectKey(code, at) && /^\s*:/.test(code.slice(at + match[0].length))) continue;
      edits.push({
        at,
        length: match[0].length,
        text: shorthand.has(at) ? `${match[0]}: ${now}` : now,
      });
    }
  }
  return edits;
}

const MEMBER_IN_TYPE = /(?:\b(?:Pick|Omit)\s*<[^;{}()]*|\[\s*)$/;

function renamedMembers(source: string, code: string): Edit[] {
  const edits: Edit[] = [];
  const quoted = new RegExp(`(['"])(${alternation(Object.keys(MEMBERS))})\\1`, 'g');
  for (const match of source.matchAll(quoted)) {
    const at = match.index ?? 0;
    if (code[at] !== match[1] || !MEMBER_IN_TYPE.test(code.slice(0, at))) continue;
    const name = match[2] ?? '';
    edits.push({ at: at + 1, length: name.length, text: MEMBERS[name] ?? name });
  }
  const names = new RegExp(`(?<![\\w$])(${alternation(Object.keys(MEMBERS))})(?![\\w$])`, 'g');
  for (const match of code.matchAll(names)) {
    const at = match.index ?? 0;
    const name = match[1] ?? '';
    const read = /(?:\?\.|\.)\s*$/.test(code.slice(0, at)) && !/\.\.\.\s*$/.test(code.slice(0, at));
    const key = isObjectKey(code, at) && /^\s*\??\s*:/.test(code.slice(at + name.length));
    if (read || key || isMemberDeclaration(code, at, name.length))
      edits.push({ at, length: name.length, text: MEMBERS[name] ?? name });
  }
  return edits;
}

/** Whether the name at `at`, followed by `rest`, is a key: of an object, a type literal or an interface (`{ marker: …`, `; markerHash?: string`, or a member on a line of its own). */
function isKey(code: string, at: number, rest: string): boolean {
  if (enclosing(code, at)?.bracket !== '{') return false;
  if (/[{,;]$/.test(before(code, at))) return /^\s*\??\s*:/.test(rest);
  return (
    /\n[ \t]*$/.test(code.slice(0, at)) &&
    /[\w$)\]}>'"`]$/.test(before(code, at)) &&
    /^[ \t]*\??[ \t]*:/.test(rest)
  );
}

/** Whether `text` is a type annotation, `: T`, followed by `=`: the type may hold brackets of its own. */
function assignedAfterType(text: string): boolean {
  const colon = /^\s*:/.exec(text);
  if (colon === null) return false;
  let depth = 0;
  for (let i = colon[0].length; i < text.length; i++) {
    const char = text[i];
    if (char === '(' || char === '[' || char === '{' || char === '<') depth++;
    else if (
      char === ')' ||
      char === ']' ||
      char === '}' ||
      (char === '>' && text[i - 1] !== '=')
    ) {
      if (depth === 0) return false;
      depth--;
    } else if (depth === 0 && (char === ';' || char === ',')) return false;
    else if (depth === 0 && char === '=' && !/[=>]/.test(text[i + 1] ?? '')) return true;
  }
  return false;
}

/** Whether the braces at `open` destructure: `{ … } = …`, `{ … }: T = …`, or a parameter of an arrow function, a function or a method, `({ … }) =>` or `({ … }: T) {`. */
function isDestructuring(code: string, open: number): boolean {
  const after = code.slice(closing(code, open));
  if (/^\s*=(?![=>])/.test(after) || assignedAfterType(after)) return true;
  const parameters = enclosing(code, open);
  if (parameters?.bracket !== '(' || /=$/.test(before(code, open))) return false;
  const afterParameters = code.slice(closing(code, parameters.at));
  return /^\s*(?::[^=;{}]*)?=>/.test(afterParameters) || /^\s*(?::[^;{]*)?\{/.test(afterParameters);
}

function renamedJsonFields(source: string, code: string): Edit[] {
  const edits: Edit[] = [];
  const fields = new RegExp(`(?<![\\w$])(${alternation(Object.keys(JSON_FIELDS))})(?![\\w$])`, 'g');
  for (const match of code.matchAll(fields)) {
    const at = match.index ?? 0;
    const name = match[1] ?? '';
    const now = JSON_FIELDS[name] ?? name;
    const prefix = code.slice(0, at);
    const rest = code.slice(at + name.length);
    if (/(?:\?\.|\.)\s*$/.test(prefix) && !/\.\.\.\s*$/.test(prefix)) {
      edits.push({ at, length: name.length, text: now });
    } else if (isKey(code, at, rest)) {
      edits.push({ at, length: name.length, text: now });
    } else if (isObjectKey(code, at) && /^\s*(?:[,}]|=(?![=>]))/.test(rest)) {
      if (isDestructuring(code, enclosing(code, at)?.at ?? 0))
        edits.push({ at, length: name.length, text: `${now}: ${name}` });
    }
  }
  const quoted = /(['"])(marker(?:Hash)?|marker-only)\1/g;
  for (const match of source.matchAll(quoted)) {
    const value = match[2] ?? '';
    const now = value === 'marker-only' ? 'signature-only' : (JSON_FIELDS[value] ?? value);
    edits.push({ at: (match.index ?? 0) + 1, length: value.length, text: now });
  }
  return edits;
}

export function rewriteCode(ts: () => TypeScript, fileName: string, source: string): string {
  const text = source
    .replace(FLAG, '--signature-only')
    .replace(CODE, (code) => CODES[code] ?? code)
    .replace(PATH, (path) => PATHS[path] ?? path)
    .replace(
      QUOTED_VALUE,
      (_, quote: string, value: string) => `${quote}${VALUES[value] ?? value}${quote}`,
    );
  const code = codeOnly(text);
  const edits: Edit[] = [];
  if (IMPORTS_PRISMA.test(text))
    edits.push(
      ...renamedImports(text, code, (names) => importUses(ts(), fileName, text, names)),
      ...renamedMembers(text, code),
    );
  if (RUNS_JSON.test(text)) edits.push(...renamedJsonFields(text, code));
  return applyEdits(text, edits);
}

/** Each line of a code file that imports, from an `@prisma/orm-*` package, a name whose new name Prisma 8.0 does not publish. */
export function unpublishedImports(
  source: string,
): Array<{ readonly line: number; readonly name: string }> {
  const statement =
    /\b(?:import|export)(?:\s+type)?\s+(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2/g;
  const found: Array<{ readonly line: number; readonly name: string }> = [];
  for (const match of source.matchAll(statement)) {
    if (!PRISMA_MODULE.test(match[3] ?? '')) continue;
    for (const entry of (match[1] ?? '').matchAll(
      /(?<![\w$])(?:type\s+)?([A-Za-z_$][\w$]*)(?:\s+as\s+[A-Za-z_$][\w$]*)?/g,
    )) {
      const name = entry[1] ?? '';
      if (!UNPUBLISHED.has(name)) continue;
      const at = (match.index ?? 0) + match[0].indexOf('{') + 1 + (entry.index ?? 0);
      found.push({ line: source.slice(0, at).split('\n').length, name });
    }
  }
  return found;
}

const JSON_FIELD = /\.marker(Hash)?(?![\w$])/g;

const runsDbWithJson = (line: string): boolean =>
  /--json/.test(line) && /\bdb\s+(?:verify|init|update|migrate)\b/.test(line);

/** Scripts and CI files: the flag, the codes, and on a line that runs a command with `--json`, the fields a `jq` filter reads. */
export function rewriteScript(source: string): string {
  return source
    .replace(FLAG, '--signature-only')
    .replace(CODE, (code) => CODES[code] ?? code)
    .split('\n')
    .map((line) =>
      runsDbWithJson(line) ? line.replace(JSON_FIELD, (_, hash = '') => `.signature${hash}`) : line,
    )
    .join('\n');
}

/** Each line of Markdown that names what `rewriteScript` renames, with the renames. */
export function markdownRenames(
  source: string,
): Array<{ readonly line: number; readonly renames: readonly string[] }> {
  return source.split('\n').flatMap((text, index) => {
    const renames = [
      ...[...text.matchAll(FLAG)].map(() => '--marker-only -> --signature-only'),
      ...[...text.matchAll(CODE)].map(([code]) => `${code} -> ${CODES[code] ?? code}`),
      ...(runsDbWithJson(text)
        ? [...text.matchAll(JSON_FIELD)].map(
            ([field]) => `${field} -> .signature${field.slice('.marker'.length)}`,
          )
        : []),
    ];
    return renames.length === 0 ? [] : [{ line: index + 1, renames: [...new Set(renames)] }];
  });
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build']);
const CI_DIRECTORIES = new Set(['.github', '.circleci', '.gitlab', '.buildkite']);
const CODE_FILE = /\.(ts|mts|cts|tsx|js|mjs|cjs|jsx)$/;
const MARKDOWN_FILE = /\.mdx?$/;
const SCRIPT_FILE =
  /(^package\.json$|^Makefile$|^Dockerfile$|^justfile$|\.(sh|bash|zsh|ya?ml|toml|md|mdx)$)/;

/** A test of whether git ignores a file or folder under `root`. Outside a git repository it ignores nothing, and so it does when git ignores `root` itself, which the user then named on purpose. */
function gitIgnores(root: string): (path: string) => boolean {
  const listed = spawnSync(
    'git',
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 30 },
  );
  if (listed.status !== 0) return () => false;
  const ignored = new Set(
    listed.stdout
      .split('\0')
      .filter((path) => path !== '')
      .map((path) => path.replace(/\/$/, '')),
  );
  if (ignored.has('.')) return () => false;
  const bases = [root, realpathSync(root)];
  return (path) => bases.some((base) => ignored.has(relative(base, path).split(sep).join('/')));
}

function* files(dir: string, ignored: (path: string) => boolean): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (ignored(path)) continue;
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
      if (entry.name.startsWith('.') && !CI_DIRECTORIES.has(entry.name)) continue;
      yield* files(path, ignored);
    } else if (entry.isFile() && (CODE_FILE.test(entry.name) || SCRIPT_FILE.test(entry.name))) {
      yield path;
    }
  }
}

/** A stop the script expects, such as a missing `typescript`, as against a fault in the script. */
class ScriptStop extends Error {}

function hasCompilerApi(module: unknown): module is TypeScript {
  return (
    typeof module === 'object' &&
    module !== null &&
    'createProgram' in module &&
    typeof module.createProgram === 'function'
  );
}

function versionOf(module: unknown): string {
  return typeof module === 'object' &&
    module !== null &&
    'version' in module &&
    typeof module.version === 'string'
    ? module.version
    : 'unknown';
}

/** TypeScript's compiler, from the project the script works on, or else from beside the script. */
export function loadTypeScript(root: string): TypeScript {
  const withoutCompiler = new Set<string>();
  for (const from of [join(root, 'package.json'), fileURLToPath(import.meta.url)]) {
    let found: unknown;
    try {
      found = createRequire(from)('typescript');
    } catch {
      continue;
    }
    if (hasCompilerApi(found)) return found;
    withoutCompiler.add(versionOf(found));
  }
  if (withoutCompiler.size > 0)
    throw new ScriptStop(
      `This script reads code with the TypeScript compiler, and the \`typescript\` package it found, version ${[...withoutCompiler].join(' and ')}, has no compiler: the \`typescript\` package of TypeScript 7 exports only its version. The script needs TypeScript 5 or 6. There are two ways to give it one. The first changes nothing in the project: make an empty folder outside the project, write a \`package.json\` in it that holds \`{"type": "module"}\`, run \`pnpm add typescript@5\` in that folder, copy this script into it, and run the copy with the project folder as its argument: \`node <folder>/${basename(fileURLToPath(import.meta.url))} <project folder>\`. Without that \`package.json\`, Node prints a \`MODULE_TYPELESS_PACKAGE_JSON\` warning, which is harmless. The second installs TypeScript 5 in the project for the run: \`pnpm add -D typescript@5\`, with \`-w\` added at the root of a pnpm workspace. It changes \`package.json\` and the lockfile, so after the run put back the \`typescript\` version you had, with \`pnpm add -D typescript@<your version>\` (with \`-w\` again where you used it), or \`pnpm remove typescript\` if the project had none; do not use \`git checkout\` on those files, which would also undo the other uncommitted changes the upgrade made to them.`,
    );
  throw new ScriptStop(
    'This script reads code that imports a renamed name with TypeScript, and found no `typescript` package in the project or beside the script. Prisma lists `typescript` as an optional peer dependency, so the project may not have it: install it in the project, for example as a development dependency, then run the script again.',
  );
}

function stopMessage(error: unknown): string {
  if (error instanceof ScriptStop) return `${error.message}\nThe script changed no file.`;
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  return `The script failed on an unexpected error, before it changed any file. This is a fault in the script; report it to Prisma with this output:\n${detail}`;
}

function main(): void {
  const root = resolve(process.argv[2] ?? process.cwd());
  let typescript: TypeScript | undefined;
  const ts = () => {
    typescript ??= loadTypeScript(root);
    return typescript;
  };
  const changes: Array<readonly [string, string]> = [];
  const markdown: string[] = [];
  const unpublished: string[] = [];
  try {
    for (const file of files(root, gitIgnores(root))) {
      const source = readFileSync(file, 'utf8');
      if (MARKDOWN_FILE.test(file)) {
        for (const { line, renames } of markdownRenames(source))
          markdown.push(`${relative(root, file)}:${line}: ${renames.join(', ')}`);
        continue;
      }
      if (CODE_FILE.test(file))
        for (const { line, name } of unpublishedImports(source))
          unpublished.push(`${relative(root, file)}:${line}: ${name} -> ${EXPORTS[name]}`);
      const rewritten = CODE_FILE.test(file)
        ? rewriteCode(ts, file, source)
        : rewriteScript(source);
      if (rewritten !== source) changes.push([file, rewritten]);
    }
  } catch (error) {
    console.error(stopMessage(error));
    process.exitCode = 1;
    return;
  }
  let written = 0;
  try {
    for (const [file, rewritten] of changes) {
      writeFileSync(file, rewritten);
      written++;
      console.log(relative(root, file));
    }
  } catch (error) {
    console.error(
      [
        error instanceof Error ? error.message : String(error),
        `The write to ${relative(root, changes[written]?.[0] ?? root)} failed, so that file may be partly written.`,
        'The script changed the files listed above, and none of these:',
        ...changes.slice(written + 1).map(([file]) => `  ${relative(root, file)}`),
        'Fix the cause and run the script again, or restore the changed files from version control.',
      ].join('\n'),
    );
    process.exitCode = 1;
    return;
  }
  if (unpublished.length > 0) {
    console.log(
      'Not renamed: these lines import a name whose new name Prisma 8.0 does not publish. Remove the import and what uses it, as the guide says:',
    );
    for (const entry of unpublished) console.log(`  ${entry}`);
  }
  if (markdown.length === 0) return;
  console.log(
    'Not changed: these lines of Markdown name an old flag, error code or JSON field. Markdown can quote what an earlier release printed, so change by hand only the ones that describe this release, with the words around them, such as "marker":',
  );
  for (const entry of markdown) console.log(`  ${entry}`);
}

// Node names the module by its real path, so a script reached through a symbolic link compares that.
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
)
  main();
