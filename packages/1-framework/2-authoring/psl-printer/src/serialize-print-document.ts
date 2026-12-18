import { compareCodeUnits } from '@internal/contract/hashing-utils';
import type {
  AuthoringPslBlockDescriptor,
  AuthoringPslBlockDescriptorNamespace,
} from '@internal/framework-components/authoring';
import { isAuthoringPslBlockDescriptor } from '@internal/framework-components/authoring';
import type { PslExtensionBlock } from '@internal/framework-components/psl-ast';
import { UNSPECIFIED_PSL_NAMESPACE_ID } from '@internal/framework-components/psl-ast';
import { isCapabilityKey } from '@internal/psl-parser';
import { contractError } from './contract-errors';
import type { PrintDocument, PrintNamespaceSection } from './print-document';
import type { PrinterField, PrinterNamedType } from './types';

/**
 * Indent unit used for PSL block bodies and namespace nesting.
 */
const PSL_INDENT_UNIT = '  ';

/**
 * Maps each block keyword to its descriptor, keyed by keyword rather than
 * discriminator because several keywords can share one discriminator but
 * each keyword resolves to exactly one descriptor.
 */
interface PslBlockDispatchMap {
  readonly byKeyword: ReadonlyMap<string, AuthoringPslBlockDescriptor>;
}

function buildPslBlockDispatchMap(
  namespace: AuthoringPslBlockDescriptorNamespace | undefined,
): PslBlockDispatchMap {
  const byKeyword = new Map<string, AuthoringPslBlockDescriptor>();
  if (namespace) {
    collectBlockDescriptors(namespace, byKeyword);
  }
  return { byKeyword };
}

function collectBlockDescriptors(
  namespace: AuthoringPslBlockDescriptorNamespace,
  byKeyword: Map<string, AuthoringPslBlockDescriptor>,
): void {
  for (const value of Object.values(namespace)) {
    if (isAuthoringPslBlockDescriptor(value)) {
      byKeyword.set(value.keyword, value);
      continue;
    }
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      collectBlockDescriptors(value, byKeyword);
    }
  }
}

export function escapePslString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

export interface SerializePrintDocumentOptions {
  readonly pslBlockDescriptors?: AuthoringPslBlockDescriptorNamespace;
}

export function serializePrintDocument(
  doc: PrintDocument,
  options: SerializePrintDocumentOptions = {},
): string {
  const sections: string[] = [];

  sections.push(doc.headerComment);

  if (doc.capabilityIncludes.length > 0 || doc.requiredCapabilities.length > 0) {
    sections.push(serializeCapabilitiesBlock(doc.capabilityIncludes, doc.requiredCapabilities));
  }

  const namedTypeEntries = [...doc.namedTypes].sort((a, b) => compareCodeUnits(a.name, b.name));
  if (namedTypeEntries.length > 0) {
    sections.push(serializeTypesBlock(namedTypeEntries));
  }

  const blockDispatchMap = buildPslBlockDispatchMap(options.pslBlockDescriptors);

  for (const namespace of doc.namespaces) {
    const namespaceSections = serializeNamespaceContents(namespace, blockDispatchMap);
    if (namespaceSections.length === 0) {
      continue;
    }
    if (namespace.name === UNSPECIFIED_PSL_NAMESPACE_ID) {
      // The parser-synthesised bucket exists for AST symmetry; printing it as
      // `namespace __unspecified__ { … }` would invent syntax the user never
      // wrote. Top-level declarations round-trip back to top-level output.
      sections.push(...namespaceSections);
    } else {
      sections.push(wrapNamespaceBlock(namespace.name, namespaceSections));
    }
  }

  return `${sections.join('\n\n')}\n`;
}

function serializeNamespaceContents(
  namespace: PrintNamespaceSection,
  blockDispatchMap: PslBlockDispatchMap,
): string[] {
  const sections: string[] = [];
  for (const compositeType of namespace.compositeTypes) {
    sections.push(serializeModel(compositeType, 'type'));
  }
  for (const model of namespace.models) {
    sections.push(serializeModel(model, 'model'));
  }
  for (const extensionBlock of namespace.extensionBlocks) {
    sections.push(serializeExtensionBlock(extensionBlock, blockDispatchMap));
  }
  return sections;
}

function serializeExtensionBlock(
  extensionBlock: PslExtensionBlock,
  blockDispatchMap: PslBlockDispatchMap,
): string {
  const descriptor = blockDispatchMap.byKeyword.get(extensionBlock.keyword);
  if (!descriptor) {
    throw contractError(
      'CONTRACT.PACK_CONTRIBUTION_INVALID',
      `No pslBlockDescriptors contribution registered for extension-contributed block keyword "${extensionBlock.keyword}". Provide a matching pslBlockDescriptors contribution to serializePrintDocument, or remove the block from the input AST.`,
      { meta: { reason: 'block-descriptor-missing', keyword: extensionBlock.keyword } },
    );
  }
  if (descriptor.discriminator !== extensionBlock.kind) {
    throw contractError(
      'CONTRACT.PACK_CONTRIBUTION_INVALID',
      `The pslBlockDescriptors contribution for keyword "${extensionBlock.keyword}" owns discriminator "${descriptor.discriminator}", but the block carries kind "${extensionBlock.kind}". Provide a matching pslBlockDescriptors contribution to serializePrintDocument, or remove the block from the input AST.`,
      {
        meta: {
          reason: 'block-descriptor-kind-mismatch',
          keyword: extensionBlock.keyword,
          descriptorDiscriminator: descriptor.discriminator,
          blockKind: extensionBlock.kind,
        },
      },
    );
  }
  const lines: string[] = [`${extensionBlock.keyword} ${extensionBlock.name} {`];
  for (const [entryKey, entry] of Object.entries(extensionBlock.parameters)) {
    lines.push(
      entry.expression === undefined
        ? `${PSL_INDENT_UNIT}${entryKey}`
        : `${PSL_INDENT_UNIT}${entryKey} = ${entry.expression}`,
    );
  }
  for (const attr of extensionBlock.blockAttributes ?? []) {
    const args = attr.args.map((arg) => arg.value).join(', ');
    lines.push(`${PSL_INDENT_UNIT}@@${attr.name}${args.length > 0 ? `(${args})` : ''}`);
  }
  lines.push('}');
  return lines.join('\n');
}

function wrapNamespaceBlock(name: string, innerSections: readonly string[]): string {
  const indented = innerSections
    .map((section) =>
      section
        .split('\n')
        .map((line) => (line.length > 0 ? `  ${line}` : line))
        .join('\n'),
    )
    .join('\n\n');
  return `namespace ${name} {\n${indented}\n}`;
}

const LIST_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function serializeCapabilitiesBlock(includes: readonly string[], keys: readonly string[]): string {
  const lines = ['capabilities {'];
  for (const name of includes) {
    if (!LIST_NAME.test(name)) {
      throw contractError(
        'CONTRACT.PRINT_UNSUPPORTED',
        `The capabilities block includes the list "${name}", which a capabilities block cannot write: an included list is named by an identifier, as in "+postgres15"`,
        { meta: { reason: 'capability-list-unwritable', name } },
      );
    }
    lines.push(`${PSL_INDENT_UNIT}+${name}`);
  }
  for (const key of keys) {
    if (!isCapabilityKey(key)) {
      throw contractError(
        'CONTRACT.PRINT_UNSUPPORTED',
        `The contract requires the capability "${key}", which a capabilities block cannot write: a key there is a prefix and a name joined by a dot, as in "db.returning"`,
        { meta: { reason: 'capability-key-unwritable', key } },
      );
    }
    lines.push(`${PSL_INDENT_UNIT}${key}`);
  }
  lines.push('}');
  return lines.join('\n');
}

function serializeTypesBlock(namedTypes: readonly PrinterNamedType[]): string {
  const lines = ['types {'];
  for (const nt of namedTypes) {
    const attrStr = nt.attributes.length > 0 ? ` ${nt.attributes.join(' ')}` : '';
    lines.push(`  ${nt.name} = ${nt.baseType}${attrStr}`);
  }
  lines.push('}');
  return lines.join('\n');
}

function serializeModel(model: import('./types').PrinterModel, keyword: 'model' | 'type'): string {
  const lines: string[] = [];

  if (model.comment) {
    lines.push(model.comment);
  }
  lines.push(`${keyword} ${model.name} {`);

  const idFields = model.fields.filter((f) => f.isId);
  const scalarFields = model.fields.filter((f) => !f.isId && !f.isRelation);
  const relationFields = model.fields.filter((f) => f.isRelation);

  const allOrderedFields = [...idFields, ...scalarFields, ...relationFields];

  if (allOrderedFields.length > 0) {
    const maxNameLen = Math.max(...allOrderedFields.map((f) => f.name.length));
    const maxTypeLen = Math.max(...allOrderedFields.map((f) => formatFieldType(f).length));

    for (const field of allOrderedFields) {
      const typePart = formatFieldType(field);
      const paddedName = field.name.padEnd(maxNameLen);
      const paddedType = typePart.padEnd(maxTypeLen);

      if (field.comment) {
        lines.push(`  ${field.comment}`);
      }

      const attrStr = field.attributes.length > 0 ? ` ${field.attributes.join(' ')}` : '';
      lines.push(`  ${paddedName} ${paddedType}${attrStr}`.trimEnd());
    }
  }

  if (model.modelAttributes.length > 0) {
    if (allOrderedFields.length > 0) {
      lines.push('');
    }
    for (const attr of model.modelAttributes) {
      lines.push(`  ${attr}`);
    }
  }

  lines.push('}');
  return lines.join('\n');
}

function formatFieldType(field: PrinterField): string {
  let type = field.typeName;
  if (field.list) {
    if (field.elementOptional) type += '?';
    type += '[]';
  }
  if (field.optional) {
    type += '?';
  }
  return type;
}
