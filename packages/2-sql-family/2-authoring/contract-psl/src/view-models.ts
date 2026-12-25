import type { ControlPolicy } from '@internal/contract/types';
import type { ParsedPslExtensionBlock } from '@internal/framework-components/authoring';
import type { ExtensionPackRef } from '@internal/framework-components/components';
import type { ContributedPslDiagnosticCode } from '@internal/framework-components/psl-ast';
import {
  type BlockSymbol,
  diagnosticSource,
  type FieldSymbol,
  type ModelSymbol,
  type PslDiagnostic,
  type ResolvedAttribute,
} from '@internal/psl-parser';
import { unsupportedBlockDiagnostic } from '@internal/psl-parser/interpret';
import type { FieldAttributeAst, ModelAttributeAst, PslSources } from '@internal/psl-parser/syntax';
import type { ViewModelNode } from '@internal/sql-contract-ts/contract-builder';
import { assertDefined } from '@internal/utils/assertions';
import { isStructuredError, type StructuredError } from '@internal/utils/structured-error';
import { getAttribute } from './psl-attribute-parsing';
import type { ResolvedField } from './psl-field-resolution';
import type { SqlRelationOutput, SqlUniqueOutput, sqlAttributeSpecs } from './sql-attribute-specs';
import { componentWithViewAttribute } from './view-attribute-owner';

export const PSL_NOT_ALLOWED_ON_VIEW: ContributedPslDiagnosticCode = 'PSL_NOT_ALLOWED_ON_VIEW';
export const PSL_VIEW_NAME_TAKEN: ContributedPslDiagnosticCode = 'PSL_VIEW_NAME_TAKEN';
export const PSL_VIEW_UNSUPPORTED_TARGET: ContributedPslDiagnosticCode =
  'PSL_VIEW_UNSUPPORTED_TARGET';

/** The models read from a view, each with the name of its view. */
export type ViewNames = ReadonlyMap<ModelSymbol, string>;

type Allowed = 'allowed' | { readonly refused: string };

const nothingCreated = 'Prisma creates nothing for a view. Remove it.';
const noInheritance = 'A view takes no part in inheritance. Remove it.';
const neverWritten = 'A view is never written. Remove it.';

const modelAttributes: Readonly<Record<keyof typeof sqlAttributeSpecs.model, Allowed>> = {
  map: 'allowed',
  unique: 'allowed',
  control: 'allowed',
  view: 'allowed',
  id: {
    refused:
      'A view has no primary key. If the fields identify a row, write @@unique([...]) instead.',
  },
  index: {
    refused: `${nothingCreated} To index a materialized view, write CREATE INDEX beside the SQL of the view in a migration. To say that rows are unique, write @unique on a field, or @@unique([...]).`,
  },
  check: { refused: nothingCreated },
  discriminator: { refused: noInheritance },
  base: { refused: noInheritance },
};

const fieldAttributes: Readonly<Record<keyof typeof sqlAttributeSpecs.field, Allowed>> = {
  map: 'allowed',
  unique: 'allowed',
  relation: 'allowed',
  id: {
    refused: 'A view has no primary key. If the field identifies a row, write @unique instead.',
  },
  default: { refused: neverWritten },
  onCreate: { refused: neverWritten },
  onUpdate: { refused: neverWritten },
};

const uniqueArguments: Readonly<Record<keyof SqlUniqueOutput, Allowed>> = {
  fields: 'allowed',
  map: { refused: 'A view has no constraint that could have a name. Remove it.' },
};

/** Whether each argument of `@relation` can be written when the relation has no foreign key. */
const relationArguments: Readonly<Record<keyof SqlRelationOutput, boolean>> = {
  name: true,
  fields: true,
  references: true,
  map: false,
  onDelete: false,
  onUpdate: false,
  index: false,
};

function ruleOf(rules: Readonly<Record<string, Allowed>>, name: string): Allowed | undefined {
  return Object.hasOwn(rules, name) ? rules[name] : undefined;
}

export function isAllowedOnViewModel(attributeName: string): boolean {
  return ruleOf(modelAttributes, attributeName) === 'allowed';
}

export function isAllowedOnViewField(attributeName: string): boolean {
  return ruleOf(fieldAttributes, attributeName) === 'allowed';
}

/** The view on one side of a relation, and the model read from it. */
export interface RelationView {
  readonly modelName: string;
  readonly viewName: string;
}

function attributeLocation(
  attribute: ResolvedAttribute<ModelAttributeAst | FieldAttributeAst>,
  sources: PslSources,
  span = attribute.span,
) {
  return diagnosticSource(sources, attribute.node.syntax).at(span);
}

const modelSubject = (model: ModelSymbol, viewName: string) =>
  `Model "${model.name}" is read from the view "${viewName}", so`;
const fieldSubject = (model: ModelSymbol, field: FieldSymbol, viewName: string) =>
  `Field "${model.name}.${field.name}" belongs to a model read from the view "${viewName}", so`;

function uniqueArgumentRefusals(
  attribute: ResolvedAttribute<ModelAttributeAst | FieldAttributeAst>,
  label: string,
  subject: string,
  sources: PslSources,
): readonly PslDiagnostic[] {
  if (attribute.name !== 'unique') return [];
  return attribute.args.flatMap((arg) => {
    const rule = arg.name === undefined ? undefined : ruleOf(uniqueArguments, arg.name);
    return rule === undefined || rule === 'allowed'
      ? []
      : [
          {
            code: PSL_NOT_ALLOWED_ON_VIEW,
            message: `${subject} its ${label} can't have \`${arg.name}\`. ${rule.refused}`,
            ...attributeLocation(attribute, sources, arg.span),
          },
        ];
  });
}

/** Refuses a policy under which Prisma would create or change the view. */
export function viewPolicyRefusal(
  model: ModelSymbol,
  viewName: string,
  policy: ControlPolicy,
  attribute: ResolvedAttribute<ModelAttributeAst>,
  sources: PslSources,
): PslDiagnostic | undefined {
  if (policy === 'external' || policy === 'observed') return undefined;
  return {
    code: PSL_NOT_ALLOWED_ON_VIEW,
    message: `${modelSubject(model, viewName)} it can't have the control policy "${policy}". Prisma never creates or changes a view. Write @@control(observed), or leave @@control out for "external".`,
    ...attributeLocation(attribute, sources),
  };
}

/** Refuses each block of a target or an extension, such as a row policy, that names a model read from a view. */
export function viewBlockTargetRefusals(
  parsedBlocks: ReadonlyMap<BlockSymbol, ParsedPslExtensionBlock>,
  viewNames: ViewNames,
  sources: PslSources,
): readonly PslDiagnostic[] {
  const viewOf = (value: unknown) =>
    [...viewNames].find(
      ([model]) =>
        typeof value === 'object' &&
        value !== null &&
        'declaration' in value &&
        value.declaration === model,
    );
  return [...parsedBlocks].flatMap(([block, envelope]) =>
    Object.entries(envelope.values).flatMap(([parameter, value]) =>
      (Array.isArray(value) ? value : [value]).flatMap((element: unknown) => {
        const view = viewOf(element);
        if (view === undefined) return [];
        const [model, viewName] = view;
        return [
          {
            code: PSL_NOT_ALLOWED_ON_VIEW,
            message: `\`${block.keyword}\` block "${envelope.name}" names model "${model.name}", which is read from the view "${viewName}". Only a table can have a \`${block.keyword}\`. Remove the block.`,
            ...diagnosticSource(sources, block.node.syntax).at(
              envelope.parameterSpans[parameter] ?? envelope.span,
            ),
          },
        ];
      }),
    ),
  );
}

/** Refuses the attributes a model read from a view may not have. `contributed` holds the names a target or an extension contributes; an attribute nobody registered is reported by the binder. */
export function viewAttributeRefusals(
  model: ModelSymbol,
  viewName: string,
  contributed: ReadonlySet<string>,
  sources: PslSources,
): readonly PslDiagnostic[] {
  const diagnostics: PslDiagnostic[] = [];
  const subject = modelSubject(model, viewName);
  for (const attribute of model.attributes) {
    const label = `@@${attribute.name}`;
    const rule =
      ruleOf(modelAttributes, attribute.name) ??
      (contributed.has(attribute.name) ? { refused: 'Only a table can. Remove it.' } : undefined);
    if (rule === undefined) continue;
    if (rule !== 'allowed') {
      diagnostics.push({
        code: PSL_NOT_ALLOWED_ON_VIEW,
        message: `${subject} it can't have ${label}. ${rule.refused}`,
        ...attributeLocation(attribute, sources),
      });
    } else if (attribute.name === 'view' && attribute.args.length > 0) {
      diagnostics.push({
        code: PSL_NOT_ALLOWED_ON_VIEW,
        message: `@@view on model "${model.name}" takes no arguments. Name the view in @@map, as in @@map("customer_totals").`,
        ...attributeLocation(attribute, sources),
      });
    }
    diagnostics.push(...uniqueArgumentRefusals(attribute, label, subject, sources));
  }
  for (const field of Object.values(model.fields)) {
    const fieldRefusal = fieldSubject(model, field, viewName);
    for (const attribute of field.attributes) {
      const label = `@${attribute.name}`;
      const rule = ruleOf(fieldAttributes, attribute.name);
      if (rule !== undefined && rule !== 'allowed') {
        diagnostics.push({
          code: PSL_NOT_ALLOWED_ON_VIEW,
          message: `${fieldRefusal} it can't have ${label}. ${rule.refused}`,
          ...attributeLocation(attribute, sources),
        });
      }
      diagnostics.push(...uniqueArgumentRefusals(attribute, label, fieldRefusal, sources));
    }
  }
  return diagnostics;
}

const writtenTypeName = ({ typeNamespaceId, typeName }: FieldSymbol): string =>
  typeNamespaceId === undefined ? typeName : `${typeNamespaceId}.${typeName}`;

/** Refuses what only the resolved fields and keys show: a value that a field's type brings, two fields on one column, and one key written twice. */
export function resolvedViewRefusals(input: {
  readonly model: ModelSymbol;
  readonly viewName: string;
  readonly fields: readonly ResolvedField[];
  readonly uniqueKeys: readonly { readonly columns: readonly string[] }[];
  readonly attributeOfKey: (key: object) => ResolvedAttribute<ModelAttributeAst> | undefined;
  readonly sources: PslSources;
}): readonly PslDiagnostic[] {
  const { model, viewName, sources } = input;
  const diagnostics: PslDiagnostic[] = [];
  const fieldOfColumn = new Map<string, string>();
  for (const { field, columnName, defaultValue, executionDefaults } of input.fields) {
    const atField = diagnosticSource(sources, field.node.syntax).at(field.span);
    const brings =
      defaultValue !== undefined
        ? 'sets a default'
        : executionDefaults !== undefined
          ? 'generates a value'
          : undefined;
    if (brings !== undefined) {
      diagnostics.push({
        code: PSL_NOT_ALLOWED_ON_VIEW,
        message: `${fieldSubject(model, field, viewName)} it can't have the type "${writtenTypeName(field)}", which ${brings}. A view is never written. Give the field a type without one.`,
        ...atField,
      });
    }
    const other = fieldOfColumn.get(columnName);
    if (other === undefined) {
      fieldOfColumn.set(columnName, field.name);
      continue;
    }
    const map = getAttribute(field.attributes, 'map');
    diagnostics.push({
      code: 'PSL_DUPLICATE_STORED_NAME',
      message: `Fields "${model.name}.${other}" and "${model.name}.${field.name}" both read the column "${columnName}" of the view "${viewName}". Give each field its own column with @map, or remove one of them.`,
      ...(map === undefined ? atField : attributeLocation(map, sources)),
    });
  }
  const stated = new Set<string>();
  for (const key of input.uniqueKeys) {
    const columns = JSON.stringify([...key.columns].sort());
    const attribute = input.attributeOfKey(key);
    if (stated.has(columns) && attribute !== undefined) {
      const fields = key.columns.map((column) => fieldOfColumn.get(column) ?? column).join(', ');
      diagnostics.push({
        code: PSL_NOT_ALLOWED_ON_VIEW,
        message: `${modelSubject(model, viewName)} it can't state a unique key twice. The order of the fields means nothing. Remove @@unique([${fields}]).`,
        ...attributeLocation(attribute, sources),
      });
    }
    stated.add(columns);
  }
  return diagnostics;
}

/** Refuses the arguments of `@relation` that describe a foreign key, on a relation with a view on either side. */
export function viewRelationRefusals(input: {
  readonly model: ModelSymbol;
  readonly field: FieldSymbol;
  readonly relation: ResolvedAttribute<FieldAttributeAst>;
  readonly view: RelationView | undefined;
  readonly sources: PslSources;
}): readonly PslDiagnostic[] {
  const { model, field, relation, view, sources } = input;
  if (view === undefined) return [];
  const allowed: Readonly<Record<string, boolean>> = relationArguments;
  return relation.args.flatMap((arg) =>
    arg.name === undefined || !Object.hasOwn(allowed, arg.name) || allowed[arg.name] === true
      ? []
      : [
          {
            code: PSL_NOT_ALLOWED_ON_VIEW,
            message: `Relation field "${model.name}.${field.name}" can't have \`${arg.name}\`: model "${view.modelName}" is read from the view "${view.viewName}", so the relation has no foreign key. Remove it.`,
            ...attributeLocation(relation, sources, arg.span),
          },
        ],
  );
}

export function viewAsBaseRefusal(
  variant: ModelSymbol,
  base: RelationView,
  attribute: ResolvedAttribute<ModelAttributeAst>,
  sources: PslSources,
): PslDiagnostic {
  return {
    code: PSL_NOT_ALLOWED_ON_VIEW,
    message: `Model "${variant.name}" can't have the base "${base.modelName}", which is read from the view "${base.viewName}". A view takes no part in inheritance. Remove @@base.`,
    ...attributeLocation(attribute, sources),
  };
}

/** Where the schema says that a model is read from a view, or names the view. */
function viewSite(model: ModelSymbol, attributeName: 'map' | 'view', sources: PslSources) {
  const attribute =
    getAttribute(model.attributes, attributeName) ?? getAttribute(model.attributes, 'view');
  assertDefined(attribute, `Model "${model.name}" is read from a view, so it has @@view`);
  return attributeLocation(attribute, sources);
}

/** Refuses each view whose name another model of its namespace already gives to its table or view. */
export function viewNameRefusals(
  models: readonly { readonly model: ModelSymbol; readonly namespaceId: string }[],
  viewNames: ViewNames,
  /** The table a model has of its own; none for a variant that shares its base's. */
  ownTableOf: (model: ModelSymbol) => string | undefined,
  sources: PslSources,
): readonly PslDiagnostic[] {
  const key = (namespaceId: string, name: string) => JSON.stringify([namespaceId, name]);
  const taken = new Map<string, string>();
  for (const { model, namespaceId } of models) {
    const table = viewNames.has(model) ? undefined : ownTableOf(model);
    if (table !== undefined) {
      taken.set(key(namespaceId, table), `model "${model.name}" is stored in a table`);
    }
  }
  const diagnostics: PslDiagnostic[] = [];
  for (const { model, namespaceId } of models) {
    const viewName = viewNames.get(model);
    if (viewName === undefined) continue;
    const owner = taken.get(key(namespaceId, viewName));
    if (owner === undefined) {
      taken.set(key(namespaceId, viewName), `model "${model.name}" is read from a view`);
      continue;
    }
    diagnostics.push({
      code: PSL_VIEW_NAME_TAKEN,
      message: `Model "${model.name}" is read from the view "${viewName}", but ${owner} of that name in the same namespace. Give one of them another name with @@map.`,
      ...viewSite(model, 'map', sources),
    });
  }
  return diagnostics;
}

/** The refusal of a target that doesn't support views, which it raises when a namespace with one is created and which names the view alone. */
export function targetViewRefusal(
  error: unknown,
  viewNames: ViewNames,
  sources: PslSources,
): PslDiagnostic | undefined {
  if (!isStructuredError(error) || error.meta?.['modelName'] !== undefined) return undefined;
  const refused = [...viewNames].find(([, viewName]) => viewName === error.meta?.['view']);
  return refused === undefined
    ? undefined
    : {
        code: PSL_VIEW_UNSUPPORTED_TARGET,
        message: withFix(error),
        ...viewSite(refused[0], 'view', sources),
      };
}

const withFix = ({ message, fix }: StructuredError): string =>
  fix === undefined ? message : `${message} ${fix}`;

/** The model node of a view, from its resolved fields, which carry no default once the refusals above have passed. */
export function viewModelNodeOf(input: {
  readonly model: ModelSymbol;
  readonly viewName: string;
  readonly namespaceId: string;
  readonly fields: ViewModelNode['fields'];
  readonly uniqueKeys: readonly { readonly columns: readonly string[] }[];
  readonly control: ViewModelNode['control'];
}): ViewModelNode {
  const { control, uniqueKeys } = input;
  return {
    modelName: input.model.name,
    viewName: input.viewName,
    namespaceId: input.namespaceId,
    fields: input.fields,
    ...(uniqueKeys.length === 0
      ? {}
      : { uniqueKeys: uniqueKeys.map(({ columns }) => ({ columns })) }),
    ...(control === undefined ? {} : { control }),
  };
}

/** The refusal of a `view` block, as Prisma 7 writes one, with the form to write instead. */
export function viewBlockDiagnostic(block: BlockSymbol, sources: PslSources): PslDiagnostic {
  const diagnostic = unsupportedBlockDiagnostic(block, sources);
  return {
    ...diagnostic,
    message: `${diagnostic.message}. Write the view as a model: \`model ${block.name} { … @@view }\`, with the same fields, and with @@map if the view has another name.`,
  };
}

/** Added to a refusal of an extension's own `@@view`, for an author who meant to declare a database view. */
export function describeContributedView(
  extensions: readonly ExtensionPackRef<'sql', string>[],
): string {
  const extension = componentWithViewAttribute(extensions);
  const owner = extension === undefined ? 'an extension' : `the extension "${extension.id}"`;
  return `"@@view" is an attribute of ${owner} here, so this schema can't declare a database view. Declare it in a TypeScript contract.`;
}
