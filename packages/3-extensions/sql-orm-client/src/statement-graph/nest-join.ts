import type { KeyColumn } from '../key-list';
import { copyRow } from './copy-row';
import type { StorageRow } from './edge';
import { type Executed, Node, type OutputsOf, type Run } from './node';
import { numberKeys } from './number-keys';
import { rowsResult } from './run-statement';
import { stitchKey } from './stitch-key';
import type { WholeRows } from './whole-rows';

/** One include a `NestJoin` attaches: the name its rows go under, the parent columns its rows are matched by, and the child-row columns that hold the parent's key. */
export interface Nest {
  readonly name: string;
  /** The parent's identity, whose values a child row holds, or the columns of the relation, for which it holds the number {@link numberKeys} gives them. */
  readonly by:
    | { readonly identity: readonly string[] }
    | { readonly numbered: readonly KeyColumn[] };
  readonly parentKey: readonly string[];
}

type Inputs = { left: WholeRows; children: WholeRows[] };

/** Attaches to each parent row, under each include's name, the child rows whose parent key is the parent's. The rows of `children` are positionally those of `nests`. */
export class NestJoin extends Node<Inputs> {
  readonly slots = { left: 'one', children: 'list' } as const;
  readonly nests: readonly Nest[];

  constructor(nests: readonly Nest[]) {
    super();
    this.nests = Object.freeze([...nests]);
    Object.freeze(this);
  }

  override execute(inputs: OutputsOf<Inputs>, _run: Run): Executed {
    const children = inputs.children ?? [];
    const groups = this.nests.map((nest, index) =>
      groupByKey(children[index] ?? [], nest.parentKey),
    );
    const parentKeys = this.nests.map((nest) => keysOfParents(inputs.left, nest));
    const attached = this.nests.map(() => new Set<string>());
    return rowsResult(
      inputs.left.map((parent, position) => {
        const joined: StorageRow = { ...parent };
        this.nests.forEach((nest, index) => {
          const key = parentKeys[index]?.[position];
          joined[nest.name] =
            key === undefined ? [] : rowsOfKey(groups[index], attached[index], key);
        });
        return joined;
      }),
    );
  }
}

/** The rows of a key: the rows themselves for the first parent, and copies for the next, so that no two parents share a value. */
function rowsOfKey(
  group: ReadonlyMap<string, readonly StorageRow[]> | undefined,
  attached: Set<string> | undefined,
  key: string,
): readonly StorageRow[] {
  const rows = group?.get(key) ?? [];
  if (attached?.has(key)) {
    return rows.map(copyRow);
  }
  attached?.add(key);
  return rows;
}

function keysOfParents(
  parents: readonly StorageRow[],
  { by }: Nest,
): readonly (string | undefined)[] {
  return 'identity' in by
    ? parents.map((parent) => keyOf(parent, by.identity))
    : numberKeys(parents, by.numbered).numbers.map((number) => number?.toString());
}

function groupByKey(
  rows: readonly StorageRow[],
  columns: readonly string[],
): ReadonlyMap<string, readonly StorageRow[]> {
  const groups = new Map<string, StorageRow[]>();
  for (const row of rows) {
    const key = keyOf(row, columns);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [row]);
    } else {
      group.push(row);
    }
  }
  return groups;
}

function keyOf(row: StorageRow, columns: readonly string[]): string {
  return stitchKey(columns.map((column) => row[column]));
}
