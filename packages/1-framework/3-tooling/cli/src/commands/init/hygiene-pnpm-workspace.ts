import { type Document, isMap, isScalar, parseDocument, type YAMLMap } from 'yaml';

const ALLOW_BUILDS = 'allowBuilds';
const ESBUILD = 'esbuild';

/** `pnpm-workspace.yaml` cannot be edited: it is not valid YAML, or a value has a shape pnpm refuses. */
export class PnpmWorkspaceParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PnpmWorkspaceParseError';
  }
}

/**
 * Sets `allowBuilds.esbuild` to `false` in the text of a `pnpm-workspace.yaml`, or in a new one when
 * `existing` is `undefined`. pnpm 11 and later fail an install that reaches a build script the project
 * has neither allowed nor skipped, and the `prisma` package brings esbuild, which works without its own.
 *
 * Returns `null` when the project has already decided: `esbuild`, or a version of it such as
 * `esbuild@0.28.2`, is `true` or `false`. A plain `esbuild: false` would override a version's `true`.
 * Any other value, such as the placeholder pnpm writes, is replaced.
 *
 * @throws PnpmWorkspaceParseError when the text cannot be edited.
 */
export function skipEsbuildBuildScript(existing: string | undefined): string | null {
  const text = existing ?? '';
  const document = parseWorkspace(text);
  const allowBuilds = allowBuildsOf(document);
  if (allowBuilds !== undefined && decidesEsbuild(allowBuilds)) {
    return null;
  }

  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const edited = editText(text, document, allowBuilds, eol);
  if (allowBuilds === undefined) {
    document.set(ALLOW_BUILDS, document.createNode({ [ESBUILD]: false }));
  } else {
    allowBuilds.set(ESBUILD, false);
  }
  return edited !== undefined && holdsSameValues(edited, document)
    ? edited
    : document.toString({ lineWidth: 0 }).replaceAll('\n', eol);
}

function parseWorkspace(text: string): Document {
  const document = parseDocument(text);
  const [error] = document.errors;
  if (error !== undefined) {
    throw new PnpmWorkspaceParseError(error.message);
  }
  if (document.contents !== null && !isMap(document.contents)) {
    throw new PnpmWorkspaceParseError('the top level is not a mapping');
  }
  return document;
}

function allowBuildsOf(document: Document): YAMLMap | undefined {
  const value = document.get(ALLOW_BUILDS, true);
  if (isMap(value)) {
    return value;
  }
  if (value === undefined || (isScalar(value) && value.value === null)) {
    return undefined;
  }
  throw new PnpmWorkspaceParseError(`\`${ALLOW_BUILDS}\` is not a mapping`);
}

function decidesEsbuild(allowBuilds: YAMLMap): boolean {
  return allowBuilds.items.some(({ key, value }) => {
    const name = String(key);
    return (
      (name === ESBUILD || name.startsWith(`${ESBUILD}@`)) &&
      isScalar(value) &&
      typeof value.value === 'boolean'
    );
  });
}

/**
 * The edit as a change to the text, which leaves every other line as it is. `undefined` for a layout
 * it does not handle, such as a `{ … }` mapping; the caller then writes the parsed document out.
 */
function editText(
  text: string,
  document: Document,
  allowBuilds: YAMLMap | undefined,
  eol: string,
): string | undefined {
  if (allowBuilds === undefined) {
    if (document.has(ALLOW_BUILDS)) return undefined;
    const separator = text === '' || text.endsWith('\n') ? '' : eol;
    return `${text}${separator}${ALLOW_BUILDS}:${eol}  ${ESBUILD}: false${eol}`;
  }
  const undecided = allowBuilds.get(ESBUILD, true);
  if (isScalar(undecided) && undecided.range) {
    const [start, end] = undecided.range;
    return start === end ? undefined : `${text.slice(0, start)}false${text.slice(end)}`;
  }
  const last = allowBuilds.items.at(-1);
  if (allowBuilds.flow || !isScalar(last?.key) || !last.key.range) return undefined;
  const [keyStart, keyEnd] = last.key.range;
  const lineStart = text.lastIndexOf('\n', keyStart) + 1;
  const indent = text.slice(lineStart, keyStart);
  const lastEnd = isScalar(last.value) && last.value.range ? last.value.range[1] : keyEnd;
  const lineEnd = text.indexOf('\n', lastEnd);
  const at = lineEnd === -1 ? text.length : lineEnd + 1;
  const separator = lineEnd === -1 ? eol : '';
  return `${text.slice(0, at)}${separator}${indent}${ESBUILD}: false${eol}${text.slice(at)}`;
}

function holdsSameValues(text: string, expected: Document): boolean {
  const written = parseDocument(text);
  return (
    written.errors.length === 0 &&
    JSON.stringify(written.toJS()) === JSON.stringify(expected.toJS())
  );
}
