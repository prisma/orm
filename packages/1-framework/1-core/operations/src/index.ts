import { contractError } from './contract-errors';

export interface ParamSpec {
  readonly codecId?: string;
  readonly traits?: readonly string[];
  readonly nullable: boolean;
}

export interface ReturnSpec {
  readonly codecId: string;
  readonly nullable: boolean;
}

/**
 * What an operation attaches to: a concrete codec identity, a set of codec
 * traits the field's codec must carry, or list-typed (`many`) fields.
 *
 * Families refine this structurally — a family self spec may add its own
 * members (for example element-level trait gating on the list variant) as
 * long as every variant stays assignable to one here.
 */
export type SelfSpec =
  | { readonly codecId: string; readonly traits?: never; readonly many?: never }
  | { readonly traits: readonly string[]; readonly codecId?: never; readonly many?: never }
  | { readonly many: true; readonly codecId?: never; readonly traits?: never };

export interface OperationEntry {
  readonly self?: SelfSpec;
  readonly impl: (...args: never[]) => unknown;
}

export type OperationDescriptor<T extends OperationEntry = OperationEntry> = T;

export type OperationDescriptors<T extends OperationEntry = OperationEntry> = Readonly<
  Record<string, OperationDescriptor<T>>
>;

/** What settling needs to know about a codec: its id, and the traits an operation can claim it by. */
export interface OperationCodecTraits {
  readonly codecId: string;
  readonly traits: readonly string[];
}

/**
 * The registered operations, keyed by name and by the codec each applies to.
 *
 * An operation attached by traits appears under every settled codec that carries them; one attached to a codec appears under that codec. An operation for list fields, or with no `self`, applies to no codec and appears only in `byName`.
 */
export interface SettledOperations<T extends OperationEntry = OperationEntry> {
  /** For each codec id, the operations that apply to a field of that codec, by name. */
  readonly byCodecId: ReadonlyMap<string, ReadonlyMap<string, T>>;
  /** For each name, every operation with that name, in the order they were registered. */
  readonly byName: ReadonlyMap<string, readonly T[]>;
}

/**
 * Collects the operations each component contributes and keys them by name and codec.
 *
 * Two components may each have an operation with one name when the two apply to different codecs. `settle` refuses, with `CONTRACT.PACK_CONTRIBUTION_INVALID`, two from different components that reach one codec.
 */
export interface OperationRegistry<T extends OperationEntry = OperationEntry> {
  register(name: string, descriptor: OperationDescriptor<T>, contributedBy: string): void;
  settle(codecs: Iterable<OperationCodecTraits>): SettledOperations<T>;
}

interface Registered<T> {
  readonly entry: T;
  readonly contributedBy: string;
}

function assertSelfShape(name: string, self: SelfSpec | undefined): void {
  if (!self) return;
  const hasCodecId = self.codecId !== undefined;
  const hasTraits = self.traits !== undefined && self.traits.length > 0;
  const targetsMany = self.many === true;
  if (!hasCodecId && !hasTraits && !targetsMany) {
    throw contractError(
      'CONTRACT.PACK_CONTRIBUTION_INVALID',
      `Operation "${name}" self has none of codecId, traits, or many`,
      { meta: { operation: name } },
    );
  }
  if (hasCodecId && hasTraits) {
    throw contractError(
      'CONTRACT.PACK_CONTRIBUTION_INVALID',
      `Operation "${name}" self has both codecId and traits`,
      { meta: { operation: name } },
    );
  }
}

function claimsCodec(self: SelfSpec | undefined, codec: OperationCodecTraits): boolean {
  if (self?.codecId !== undefined) return self.codecId === codec.codecId;
  if (self?.traits !== undefined) return self.traits.every((trait) => codec.traits.includes(trait));
  return false;
}

export function createOperationRegistry<
  T extends OperationEntry = OperationEntry,
>(): OperationRegistry<T> {
  const byName = new Map<string, Registered<T>[]>();

  return {
    register(name, descriptor, contributedBy) {
      assertSelfShape(name, descriptor.self);
      const registered = byName.get(name) ?? [];
      if (registered.some((existing) => existing.contributedBy === contributedBy)) {
        throw contractError(
          'CONTRACT.PACK_CONTRIBUTION_INVALID',
          `Package "${contributedBy}" provides the operation "${name}" twice.`,
          { meta: { operation: name, packIds: [contributedBy] } },
        );
      }
      registered.push({ entry: descriptor, contributedBy });
      byName.set(name, registered);
    },

    settle(codecs) {
      const codecList = [...codecs];
      const byCodecId = new Map<string, Map<string, T>>();
      const ownerByCodecAndName = new Map<string, string>();

      const claim = (codecId: string, name: string, { entry, contributedBy }: Registered<T>) => {
        const key = `${codecId}\u0000${name}`;
        const owner = ownerByCodecAndName.get(key);
        if (owner !== undefined) {
          throw contractError(
            'CONTRACT.PACK_CONTRIBUTION_INVALID',
            `Packages "${owner}" and "${contributedBy}" both provide the operation "${name}" for codec "${codecId}". A codec can have only one operation with a name. Compose only one of these packages, or rename the operation in one of them; an extension avoids this by giving its operations a prefix of its own.`,
            { meta: { operation: name, codecId, packIds: [owner, contributedBy] } },
          );
        }
        ownerByCodecAndName.set(key, contributedBy);
        const operations = byCodecId.get(codecId) ?? new Map<string, T>();
        operations.set(name, entry);
        byCodecId.set(codecId, operations);
      };

      for (const [name, registered] of byName) {
        for (const each of registered) {
          const self = each.entry.self;
          if (
            self?.codecId !== undefined &&
            !codecList.some((codec) => codec.codecId === self.codecId)
          ) {
            claim(self.codecId, name, each);
          }
        }
        for (const codec of codecList) {
          for (const each of registered) {
            if (claimsCodec(each.entry.self, codec)) claim(codec.codecId, name, each);
          }
        }
      }

      return {
        byCodecId,
        byName: new Map(
          [...byName].map(([name, registered]) => [name, registered.map(({ entry }) => entry)]),
        ),
      };
    },
  };
}
