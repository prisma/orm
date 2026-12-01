import { ifDefined } from '@internal/utils/defined';
import { structuredError } from '@internal/utils/structured-error';

/** The capability keys in `lists`, each once, in the order they first appear. `contract.json` and the profile hash sort them; nothing else needs an order. */
export function unionCapabilityKeys<Key extends string>(
  ...lists: ReadonlyArray<readonly Key[]>
): readonly Key[] {
  return [...new Set(lists.flat())];
}

/**
 * The capability keys `component` declares, or none when it declares no `capabilities`. A component whose `capabilities` is not a list of keys, such as one written for a development build that grouped them by provider (`{ db: { returning: true } }`), is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`, naming it by its `id`, or by `name` for a component that has no id, such as a driver instance: its type no longer allows that, and a list read past the type would provide nothing without a word. The mistake is the component author's, so it is reported as theirs, not as a fault in Prisma.
 */
export function capabilityKeysDeclaredBy(
  component: ({ readonly id: string } | { readonly name: string }) & {
    readonly capabilities?: readonly string[] | undefined;
  },
): readonly string[] {
  const declared: unknown = component.capabilities;
  if (declared === undefined) return [];
  if (Array.isArray(declared) && declared.every((key) => typeof key === 'string')) {
    return declared;
  }
  const id = 'id' in component ? component.id : undefined;
  const name = 'id' in component ? component.id : component.name;
  throw structuredError(
    'CONTRACT.PACK_CONTRIBUTION_INVALID',
    `The component "${name}" declares capabilities that are not a list of capability keys, such as ['db.returning']. Capabilities are declared as a list of keys from this release on; update the component.`,
    { meta: { ...ifDefined('packId', id), reason: 'capabilities-not-a-list' } },
  );
}
