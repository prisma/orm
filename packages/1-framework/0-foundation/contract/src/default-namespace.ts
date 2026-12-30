import { contractError } from './contract-errors';

/**
 * Reserved namespace id of the late-binding namespace, on both the storage and the domain plane:
 * the namespace whose binding the target resolves at connection time rather than at authoring
 * time, and the one a model lands in when it is authored without a namespace. Postgres uses it for
 * `search_path` late binding; SQLite uses it for the trivial singleton; Mongo uses it for the
 * connection's `db` binding.
 *
 * Materialised target-side as a singleton subclass of the target's `NamespaceBase` concretion that
 * overrides the namespace's qualifier-emission methods to elide the prefix entirely. Call sites stay
 * polymorphic and never branch on `id === UNBOUND_NAMESPACE_ID`.
 *
 * PSL writes the same name, `namespace unbound { … }`, so authoring, emitted contracts and the
 * runtime all use one name.
 */
export const UNBOUND_NAMESPACE_ID = 'unbound' as const;

/**
 * Resolve the single domain namespace of a single-namespace contract.
 *
 * Bare-name access (`db.User`) reads "the contract's one namespace". Every
 * contract in scope today declares exactly one domain namespace, so this is
 * exact — there is nothing to infer. A contract that declares more than one
 * namespace is ambiguous for a bare name, so rather than silently pick one this
 * throws; cross-namespace selection is made explicit (TML-2550).
 */
export function soleDomainNamespaceId(domain: {
  readonly namespaces: Readonly<Record<string, unknown>>;
}): string {
  const [soleNamespaceId, ...rest] = Object.keys(domain.namespaces);
  if (soleNamespaceId === undefined) {
    throw contractError('CONTRACT.NAMESPACE_INVALID', 'domain has no namespaces', {
      meta: { reason: 'no-domain-namespaces' },
    });
  }
  if (rest.length > 0) {
    const all = [soleNamespaceId, ...rest];
    throw contractError(
      'CONTRACT.NAMESPACE_INVALID',
      `bare-name resolution requires exactly one domain namespace, found ${all.length} (${all.join(', ')}); select a namespace explicitly`,
      { meta: { reason: 'multiple-domain-namespaces', namespaceIds: all } },
    );
  }
  return soleNamespaceId;
}
