import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { nodePslSpan, type PslSpan } from '@internal/psl-parser';
import {
  type DocumentAst,
  NamespaceDeclarationAst,
  type PslSources,
  TypesBlockAst,
} from '@internal/psl-parser/syntax';

interface NamedBlock {
  readonly keyword: string;
  readonly name: string;
  readonly span: PslSpan;
}

/** A model, type or enum with the name of a generator or datasource. Prisma 6 accepts it; the parser keeps only the first of the two blocks. */
export interface BlockNameClash {
  readonly diagnostic: ContractSourceDiagnostic;
  /** The block the parser left out. */
  readonly dropped: NamedBlock;
}

const isConfigBlock = ({ keyword }: NamedBlock) =>
  keyword === 'generator' || keyword === 'datasource';

function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function clashMessage(first: NamedBlock, second: NamedBlock): string {
  const { name } = second;
  const refused = 'Prisma 6 accepts that, and Prisma 8 does not.';
  const generator = [first, second].find(({ keyword }) => keyword === 'generator');
  const other = first === generator ? second : first;
  if (generator !== undefined) {
    return `The generator "${name}" has the same name as the ${other.keyword} "${name}". ${refused} Rename the generator; nothing else changes.`;
  }
  const declared = isConfigBlock(first) ? second : first;
  const collection =
    declared.keyword === 'model'
      ? `, and keep its collection with @@map("${name}") if it has no @@map`
      : '';
  return `${capitalized(declared.keyword)} "${name}" has the same name as the datasource. ${refused} Rename the ${declared.keyword}${collection}. The Prisma 6 client then uses the new name too, so change the Prisma 6 code that uses it. Stored documents stay as they are.`;
}

export function blockNameClashes(
  document: DocumentAst,
  sources: PslSources,
  sourceId: string,
): readonly BlockNameClash[] {
  const firstByName = new Map<string, NamedBlock>();
  const clashes: BlockNameClash[] = [];
  for (const declaration of document.declarations()) {
    if (declaration instanceof TypesBlockAst || declaration instanceof NamespaceDeclarationAst) {
      continue;
    }
    const identifier = declaration.name();
    const name = identifier?.name();
    const keyword = declaration.keyword()?.text;
    if (identifier === undefined || name === undefined || keyword === undefined) continue;
    const block: NamedBlock = { keyword, name, span: nodePslSpan(identifier.syntax, sources) };
    const first = firstByName.get(name);
    if (first === undefined) {
      firstByName.set(name, block);
    } else if (first.keyword !== keyword && (isConfigBlock(first) || isConfigBlock(block))) {
      clashes.push({
        dropped: block,
        diagnostic: {
          code: 'PSL_DUPLICATE_DECLARATION',
          message: clashMessage(first, block),
          sourceId,
          span: block.span,
        },
      });
    }
  }
  return clashes;
}
