import { isDeepStrictEqual } from 'node:util';
import { blindCast } from '@internal/utils/casts';
import type { ParserOptions } from 'prettier';

/** Fields of the syntax tree that hold positions, comments or spelling, not what the program does. */
const IGNORED_FIELDS: ReadonlySet<string> = new Set([
  '__contentEnd',
  'comments',
  'directive',
  'end',
  'extra',
  'loc',
  'parent',
  'range',
  'raw',
  'start',
  'tokens',
]);

type TreeNode = Readonly<Record<string, unknown>>;

interface Program {
  /** Every name an import binds. Their order does not change what runs. */
  readonly bindingImports: ReadonlySet<string>;
  /** The imports that bind no name, whose order decides what runs first. */
  readonly bareImports: readonly unknown[];
  readonly statements: readonly unknown[];
}

/**
 * Whether two versions of a `migration.ts` differ at most in formatting, comments, and the order and grouping of imports. A `stored` that does not parse says nothing, so it counts as the same; a `current` that does not parse was edited. The parser is loaded only when the texts differ.
 */
export async function isSameProgram(source: {
  readonly stored: string;
  readonly current: string;
}): Promise<boolean> {
  if (source.stored === source.current) return true;
  const { parsers } = await import('prettier/plugins/typescript');
  const parse = async (text: string): Promise<Program | undefined> => {
    let tree: { readonly body: readonly TreeNode[] };
    try {
      tree = await parsers.typescript.parse(
        text.replace(/^\uFEFF/, ''),
        blindCast<ParserOptions, 'the TypeScript parser reads no other option'>({
          filepath: 'migration.ts',
        }),
      );
    } catch {
      return undefined;
    }
    return programOf(tree.body);
  };
  const stored = await parse(source.stored);
  if (stored === undefined) return true;
  return isDeepStrictEqual(stored, await parse(source.current));
}

function programOf(body: readonly TreeNode[]): Program {
  const bindingImports = new Set<string>();
  const bareImports: unknown[] = [];
  const statements: TreeNode[] = [];
  for (const statement of body) {
    if (statement['type'] !== 'ImportDeclaration') {
      statements.push(statement);
      continue;
    }
    const { specifiers, importKind, ...module } = statement;
    const names = Array.isArray(specifiers) ? specifiers.filter(isTreeNode) : [];
    if (names.length === 0) bareImports.push(meaningOf(statement));
    for (const { importKind: nameKind, ...binding } of names) {
      const typeOnly = importKind === 'type' || nameKind === 'type';
      bindingImports.add(JSON.stringify([meaningOf(module), meaningOf(binding), typeOnly]));
    }
  }
  return { bindingImports, bareImports, statements: meaningOfAll(statements) };
}

function meaningOfAll(nodes: readonly unknown[]): readonly unknown[] {
  return nodes.filter((node) => !isNode(node, 'EmptyStatement')).map(meaningOf);
}

/** `value` of the syntax tree without the fields that hold its formatting. */
function meaningOf(value: unknown): unknown {
  if (Array.isArray(value)) return meaningOfAll(value);
  if (!isTreeNode(value)) return value;
  if (isNode(value, 'TemplateElement')) return templateText(value);
  const meaning = Object.fromEntries(
    Object.entries(value)
      .filter(([field]) => !IGNORED_FIELDS.has(field))
      .map(([field, child]) => [field, meaningOf(child)]),
  );
  const nameField = isNode(value, 'TSEnumMember') ? 'id' : 'key';
  const name = value['computed'] === true ? undefined : plainName(value[nameField]);
  return name === undefined ? meaning : { ...meaning, [nameField]: name };
}

/** The text of a template between its expressions, with a line end as JavaScript reads it. */
function templateText(node: TreeNode): unknown {
  const text = isTreeNode(node['value']) ? node['value']['raw'] : undefined;
  return typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : text;
}

/** The name of a property, which formatters write with or without quotes. */
function plainName(key: unknown): string | undefined {
  if (isNode(key, 'Identifier')) return String(key['name']);
  if (isNode(key, 'Literal')) return String(key['value']);
  return undefined;
}

function isTreeNode(value: unknown): value is TreeNode {
  return typeof value === 'object' && value !== null && !(value instanceof RegExp);
}

function isNode(value: unknown, type: string): value is TreeNode {
  return isTreeNode(value) && value['type'] === type;
}
