import { isDeepStrictEqual } from 'node:util';
import {
  type Document,
  isAlias,
  isMap,
  isNode,
  isScalar,
  type ParsedNode,
  parseDocument,
} from 'yaml';

const ALLOW_BUILDS = 'allowBuilds';
const ESBUILD = 'esbuild';

/** `pnpm-workspace.yaml` cannot be edited: it is not valid YAML, or a value has a shape pnpm refuses. */
export class PnpmWorkspaceParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PnpmWorkspaceParseError';
  }
}

export type EsbuildSkipPlan =
  /** The project already allows or skips the script, or turned pnpm's check off. */
  | { readonly kind: 'decided' }
  /** Only `entries`, such as `esbuild@0.25.11`, decide, so another version still fails the install. */
  | { readonly kind: 'decided-for-versions'; readonly entries: readonly string[] }
  /** The edit would change other values, which share `allowBuilds` through a YAML anchor or alias. */
  | { readonly kind: 'shared' }
  | { readonly kind: 'edit'; readonly content: string };

type Values = Readonly<Record<string, unknown>>;

/**
 * Skips esbuild's build script, the script it runs when it is installed, in the text of a
 * `pnpm-workspace.yaml`, or in a new one when `existing` is `undefined`: `allowBuilds.esbuild` becomes
 * `false`. pnpm 11 and later fail an install that reaches a build script the project has neither
 * allowed nor skipped, and the `prisma` package brings esbuild, which works without its own.
 *
 * What the project decided is read from the values pnpm sees, with aliases and merges resolved. An
 * entry for a version is kept, because a plain `esbuild: false` would override its `true`. A value
 * that is no decision, such as the placeholder pnpm writes, is replaced.
 *
 * @throws PnpmWorkspaceParseError when the text cannot be edited.
 */
export function planEsbuildSkip(existing: string | undefined): EsbuildSkipPlan {
  const text = existing ?? '';
  const document = parseWorkspace(text);
  const values = valuesOf(document);
  const allowBuilds = values[ALLOW_BUILDS] ?? {};
  if (!isRecord(allowBuilds)) {
    throw new PnpmWorkspaceParseError(`\`${ALLOW_BUILDS}\` is not a mapping`);
  }
  if (
    values['strictDepBuilds'] === false ||
    values['dangerouslyAllowAllBuilds'] === true ||
    typeof allowBuilds[ESBUILD] === 'boolean'
  ) {
    return { kind: 'decided' };
  }
  const entries = Object.keys(allowBuilds).filter(
    (name) => name.startsWith(`${ESBUILD}@`) && typeof allowBuilds[name] === 'boolean',
  );
  if (entries.length > 0) {
    return { kind: 'decided-for-versions', entries };
  }

  const allowBuildsNode = document.get(ALLOW_BUILDS, true);
  if (isAlias(allowBuildsNode)) {
    return { kind: 'shared' };
  }
  const skipped = { ...allowBuilds, [ESBUILD]: false };
  const expected = { ...values, [ALLOW_BUILDS]: skipped };
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const edited = editText(text, document, eol);
  if (edited !== undefined && holds(edited, expected)) {
    return { kind: 'edit', content: edited };
  }
  if (isMap(allowBuildsNode)) allowBuildsNode.set(ESBUILD, false);
  else document.set(ALLOW_BUILDS, document.createNode(skipped));
  const rewritten = writeOut(document, eol);
  return rewritten !== undefined && holds(rewritten, expected)
    ? { kind: 'edit', content: rewritten }
    : { kind: 'shared' };
}

function parseWorkspace(text: string): Document.Parsed<ParsedNode> {
  const document = parseDocument(text, { merge: true });
  const [error] = document.errors;
  if (error !== undefined) {
    throw new PnpmWorkspaceParseError(error.message);
  }
  return document;
}

function valuesOf(document: Document.Parsed<ParsedNode>): Values {
  let values: unknown;
  try {
    values = document.toJS();
  } catch (error) {
    throw new PnpmWorkspaceParseError(error instanceof Error ? error.message : String(error));
  }
  if (values === null) return {};
  if (!isRecord(values)) throw new PnpmWorkspaceParseError('the top level is not a mapping');
  return values;
}

function isRecord(value: unknown): value is Values {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The edit as a change to the text, which leaves every other line as it is. `undefined`, or a text
 * without the wanted values, for a layout it does not handle, such as a `{ … }` mapping; the caller
 * then writes the parsed document out.
 */
function editText(
  text: string,
  document: Document.Parsed<ParsedNode>,
  eol: string,
): string | undefined {
  const top = document.contents;
  const firstKey = isMap(top) ? top.items[0]?.key : undefined;
  const topIndent = isNode(firstKey) && firstKey.range ? indentAt(text, firstKey.range[0]) : '';
  const line = `${topIndent}  ${ESBUILD}: false`;
  const pair = isMap(top)
    ? top.items.find(({ key }) => isScalar(key) && key.value === ALLOW_BUILDS)
    : undefined;
  if (pair === undefined) {
    const separator = text === '' || text.endsWith('\n') ? '' : eol;
    return `${text}${separator}${topIndent}${ALLOW_BUILDS}:${eol}${line}${eol}`;
  }

  const { value } = pair;
  const isEmpty = isScalar(value) || (isMap(value) && value.flow && value.items.length === 0);
  if (isEmpty && value.range) {
    const [start, end] = value.range;
    const before = start === end ? text.slice(0, start) : text.slice(0, start).trimEnd();
    return insertLineAfter(`${before}${text.slice(end)}`, before.length, line, eol);
  }
  if (!isMap(value) || value.flow) return undefined;

  const undecided = value.items.find(({ key }) => isScalar(key) && key.value === ESBUILD);
  if (undecided !== undefined && isNode(undecided.key) && isNode(undecided.value)) {
    if (!undecided.key.range || !undecided.value.range) return undefined;
    const [start, end] = undecided.value.range;
    const colon = text.indexOf(':', undecided.key.range[1]);
    return start === end
      ? `${text.slice(0, colon + 1)} false${text.slice(colon + 1)}`
      : `${text.slice(0, start)}false${text.slice(end)}`;
  }
  const last = value.items.at(-1);
  if (!isNode(last?.key) || !last.key.range) return undefined;
  const lastEnd = isNode(last.value) && last.value.range ? last.value.range[1] : last.key.range[1];
  const indent = indentAt(text, last.key.range[0]);
  return insertLineAfter(text, lastEnd, `${indent}${ESBUILD}: false`, eol);
}

function indentAt(text: string, offset: number): string {
  return text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset).replace('\uFEFF', '');
}

/** Puts `line` below the line `offset` is on. */
function insertLineAfter(text: string, offset: number, line: string, eol: string): string {
  const lineEnd = text.indexOf('\n', offset);
  return lineEnd === -1
    ? `${text}${eol}${line}${eol}`
    : `${text.slice(0, lineEnd + 1)}${line}${eol}${text.slice(lineEnd + 1)}`;
}

/** `undefined` when the document cannot be written, as when an alias has lost its anchor. */
function writeOut(document: Document, eol: string): string | undefined {
  try {
    return document.toString({ lineWidth: 0 }).replaceAll('\n', eol);
  } catch {
    return undefined;
  }
}

function holds(text: string, expected: Values): boolean {
  try {
    return isDeepStrictEqual(valuesOf(parseWorkspace(text)), expected);
  } catch (error) {
    if (error instanceof PnpmWorkspaceParseError) return false;
    throw error;
  }
}
