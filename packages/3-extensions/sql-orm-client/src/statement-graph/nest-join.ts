import type { StorageRow } from './edge';
import { type Executed, Node, type OutputsOf, type Run } from './node';
import { numberKeys } from './number-keys';
import { rowsResult } from './run-statement';
import { stitchKey } from './stitch-key';
import type { WholeRows } from './whole-rows';

/** One include a `NestJoin` attaches: the name its rows go under, the parent columns its rows are matched by, and the child-row columns that hold the parent's key. */
export interface Nest {
  readonly name: string;
  /** Whether a child row holds the values of `columns`, which identify the parent, or the number {@link numberKeys} gives them. */
  readonly by: 'identity' | 'number';
  readonly columns: readonly string[];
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
    return rowsResult(
      inputs.left.map((parent, position) => {
        const joined: StorageRow = { ...parent };
        this.nests.forEach((nest, index) => {
          const key = parentKeys[index]?.[position];
          joined[nest.name] = (key === undefined ? undefined : groups[index]?.get(key)) ?? [];
        });
        return joined;
      }),
    );
  }
}

function keysOfParents(
  parents: readonly StorageRow[],
  { by, columns }: Nest,
): readonly (string | undefined)[] {
  return by === 'identity'
    ? parents.map((parent) => keyOf(parent, columns))
    : numberKeys(parents, columns).numbers.map((number) => number?.toString());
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
