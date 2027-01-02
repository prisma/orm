import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { blindCast } from '@internal/utils/casts';

/** What is stored under a key, and below it under the longer keys that begin with it. */
interface CacheNode {
  readonly next: Map<string | null, CacheNode>;
  built: { readonly value: unknown } | undefined;
}

const contractCache = new WeakMap<object, CacheNode>();

function nodeAt<Key>(
  nodes: { get(key: Key): CacheNode | undefined; set(key: Key, node: CacheNode): unknown },
  key: Key,
): CacheNode {
  let node = nodes.get(key);
  if (node === undefined) {
    node = { next: new Map(), built: undefined };
    nodes.set(key, node);
  }
  return node;
}

/** Builds a value derived from `contract` once per contract and key. Every key starts with a name that only one function uses, and that function stores its own result type under it. */
export function cachedFor<T>(
  contract: Contract<SqlStorage>,
  key: readonly (string | null)[],
  build: () => T,
): T {
  let node = nodeAt(contractCache, contract);
  for (const part of key) node = nodeAt(node.next, part);
  node.built ??= { value: build() };
  return blindCast<T, 'each cache key is built by one function, which stores its own result type'>(
    node.built.value,
  );
}
