import type { Contract } from '@internal/contract/types';
import { effectiveControlPolicy } from '@internal/contract/types';
import { elementCoordinates, entityAt } from '@internal/framework-components/ir';
import { blindCast } from '@internal/utils/casts';

/**
 * True when Prisma never writes to any storage element the contract declares: each one resolves to the `external` or `observed` control policy (ADR 224), from the element's own `control` first and the contract's `defaultControlPolicy` otherwise. A policy this release does not know is not one of the two. A contract with no storage elements is vacuously read-only.
 *
 * `planMigration` and the CLI's `planSpacePath` require this before they advance the signature of a contract space that ships no migrations: Prisma creates nothing in such a space, so its declared state needs no migration to be true. A space that declares an element Prisma does write to, but ships no migrations, is an authoring bug and must fail loudly.
 */
export function allStorageElementsReadOnly(contract: Contract): boolean {
  for (const coordinate of elementCoordinates(contract.storage)) {
    const entity = entityAt(contract.storage, coordinate);
    const declared =
      entity !== null && typeof entity === 'object'
        ? blindCast<
            { readonly control?: unknown },
            'structural read of the optional control field'
          >(entity).control
        : undefined;
    const policy = effectiveControlPolicy(
      typeof declared === 'string' ? declared : undefined,
      contract.defaultControlPolicy,
    );
    if (policy !== 'external' && policy !== 'observed') return false;
  }
  return true;
}
