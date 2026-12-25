import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan, ResolvedAttribute } from '@internal/psl-parser';
import {
  type DeclarationAst,
  DocumentAst,
  GenericBlockDeclarationAst,
  ModelDeclarationAst,
} from '@internal/psl-parser/syntax';
import type {
  FieldNode,
  RelationNode,
  ViewModelNode,
} from '@internal/sql-contract-ts/contract-builder';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError } from '@internal/utils/structured-error';
import { prisma7Diagnostic } from './diagnostics';
import type { IndexAttribute } from './indexes';

/** The document with each `view` block as a model declaration: the `prisma-7` grammar reads the same lines in both. */
export class ViewsAsModelsDocumentAst extends DocumentAst {
  override *declarations(): Iterable<DeclarationAst> {
    for (const declaration of super.declarations()) {
      yield declaration instanceof GenericBlockDeclarationAst &&
      declaration.keyword()?.text === 'view'
        ? new ModelDeclarationAst(declaration.syntax)
        : declaration;
    }
  }
}

export function isViewBlock(declaration: ModelDeclarationAst): boolean {
  return declaration.keyword()?.text === 'view';
}

const REFUSED_ATTRIBUTES: ReadonlyMap<string, string> = new Map([
  ['id', 'A view has no primary key. If the fields identify a row, write a unique key instead'],
  ['index', 'A view has no indexes. Remove it'],
]);

/** Refuses an attribute that Prisma 7 refuses on a view too; `undefined` for any other. */
export function viewAttributeRefusal(input: {
  readonly viewName: string;
  readonly attribute: ResolvedAttribute;
  readonly written: string;
  readonly sourceId: string;
}): ContractSourceDiagnostic | undefined {
  const why = REFUSED_ATTRIBUTES.get(input.attribute.name);
  return why === undefined
    ? undefined
    : prisma7Diagnostic(
        'PSL.PRISMA7_VIEW_UNSUPPORTED',
        `View "${input.viewName}" can't have ${input.written}. ${why}. Prisma 7 refuses this schema too.`,
        input.sourceId,
        input.attribute.span,
      );
}

/** Refuses what a unique key of a view says about an index, which no view has. */
export function viewKeyRefusal(input: {
  readonly viewName: string;
  readonly key: IndexAttribute;
  readonly sourceId: string;
}): ContractSourceDiagnostic | undefined {
  const { map, type, directions } = input.key;
  const argument =
    map !== undefined
      ? 'map'
      : type !== undefined
        ? 'type'
        : directions.some((direction) => direction !== undefined)
          ? 'sort'
          : undefined;
  return argument === undefined
    ? undefined
    : prisma7Diagnostic(
        'PSL.PRISMA7_VIEW_UNSUPPORTED',
        `View "${input.viewName}" can't have \`${argument}\` on a unique key, because no index is behind the key. Remove it. Prisma 7 refuses this schema too.`,
        input.sourceId,
        input.key.span,
      );
}

export function viewWithoutFields(
  viewName: string,
  sourceId: string,
  span: PslSpan,
): ContractSourceDiagnostic {
  return prisma7Diagnostic(
    'PSL.PRISMA7_VIEW_UNSUPPORTED',
    `View "${viewName}" has no field that Prisma can read, and Prisma 7 can't generate a client for such a view. Give it a field that is neither @ignore nor Unsupported(...), or add @@ignore to the view.`,
    sourceId,
    span,
  );
}

/** The refusal of a target that doesn't support views, which it raises when a namespace with one is created and which names the view alone. */
export function refusedViewName(error: unknown): string | undefined {
  if (!isStructuredError(error) || error.meta?.['modelName'] !== undefined) return undefined;
  const view = error.meta?.['view'];
  return typeof view === 'string' ? view : undefined;
}

/**
 * The model read from a view. Its `@ignore` and `Unsupported(...)` fields are left out, and so is every key that names one: Prisma changes nothing in a view, so nothing has to say that the column is there.
 */
export function viewModelNode(input: {
  readonly modelName: string;
  readonly viewName: string;
  readonly namespaceId: string;
  readonly fields: ReadonlyMap<string, FieldNode>;
  readonly keys: readonly IndexAttribute[];
  readonly relations: readonly RelationNode[] | undefined;
}): ViewModelNode {
  const { fields } = input;
  const uniqueKeys = new Map<string, { readonly columns: readonly string[] }>();
  for (const { fields: names = [] } of input.keys) {
    const columns = names.flatMap((name) => fields.get(name)?.columnName ?? []);
    if (columns.length < names.length) continue;
    const key = JSON.stringify([...columns].sort());
    if (!uniqueKeys.has(key)) uniqueKeys.set(key, { columns });
  }
  return {
    modelName: input.modelName,
    viewName: input.viewName,
    namespaceId: input.namespaceId,
    fields: [...fields.values()],
    ...(uniqueKeys.size > 0 ? { uniqueKeys: [...uniqueKeys.values()] } : {}),
    ...ifDefined('relations', input.relations),
  };
}
