import {
  NEWEST_CONTRACT_FORMAT_VERSION,
  type NewestContractFormatVersion,
} from '@internal/contract/format-version';
import { CONTRACT_FORMAT, readStoredDocument } from '@internal/contract/stored-format';
import type { ContractModel } from '@internal/contract/types';
import {
  removedDomainKeyProblems,
  validateContractDomain,
} from '@internal/contract/validate-domain';
import { withDerivedToOneRelationNullability } from '@internal/contract-authoring';
import type { ContractSerializer } from '@internal/framework-components/control';
import {
  type AnyEntityKindDescriptor,
  hydrateNamespaceEntities,
} from '@internal/framework-components/ir';
import {
  createMongoContractSchema,
  type MongoContract,
  MongoContractSchema,
  type MongoModelStorage,
  type MongoNamespaceEntries,
  resolveMongoToOneRelationFields,
  validateMongoStorage,
} from '@internal/mongo-contract';
import { composeMongoEntityKinds } from '@internal/mongo-contract/entity-kinds';
import { normalizeMongoDomain, normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { blindCast } from '@internal/utils/casts';
import type { JsonObject, JsonValue } from '@internal/utils/json';
import { docsUrlFor, structuredError } from '@internal/utils/structured-error';
import { type as arktypeType, type Type } from 'arktype';

/** One version of the `contract.json` format: its parser and its printer. The in-memory contract is the same for every version. */
interface MongoContractFormat<TContract> {
  parse(document: unknown): TContract;
  print(contract: TContract): JsonObject;
}

/**
 * A `contract.json` written before to-one relations recorded `nullable` (rc.9 and earlier)
 * loads with the flag derived from the model: nullable when any local field is nullable or is
 * not declared.
 */
function withMongoToOneRelationNullability(contract: MongoContract): MongoContract {
  const domain = withDerivedToOneRelationNullability(contract.domain, ({ model, relation }) => {
    const { ownsForeignKey, fields } = resolveMongoToOneRelationFields(
      blindCast<
        ContractModel<MongoModelStorage>,
        'the contract schema validated every model of a MongoDB contract'
      >(model),
      relation,
    );
    return {
      ownsReference: ownsForeignKey,
      localFieldNullability: fields.map((field) => field.nullable),
    };
  });
  return { ...contract, domain };
}

const WRITTEN_BY_EARLIER_RELEASE = `This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: ${docsUrlFor('CONTRACT.VALIDATION_FAILED')}`;

const CAPABILITY_PROVIDERS: readonly string[] = ['db', 'conn'];

function namesAProvider(key: string): boolean {
  const dot = key.indexOf('.');
  return dot > 0 && dot < key.length - 1 && CAPABILITY_PROVIDERS.includes(key.slice(0, dot));
}

function keysNamingNoProvider(json: object): readonly string[] {
  const required: unknown = Reflect.get(json, 'requiredCapabilities');
  if (!Array.isArray(required)) return [];
  return required.filter((key): key is string => typeof key === 'string' && !namesAProvider(key));
}

function keysNamingNoProviderMessage(keys: readonly string[]): string {
  const listed = keys.map((key) => `\`${key}\``);
  const text =
    listed.length <= 1 ? listed.join('') : `${listed.slice(0, -1).join(', ')} and ${listed.at(-1)}`;
  const name = keys.length === 1 ? 'names' : 'name';
  return `This contract's required capabilities list ${text}, which ${name} no provider. A capability key starts with \`db.\` for a capability the database provides, or \`conn.\` for one the connection provides.`;
}

/** Whether `json` stores its required capabilities as an earlier release or a development build wrote them: under `capabilities`, or grouped by provider. */
function storesCapabilitiesInAnEarlierForm(json: object): boolean {
  const required: unknown = Reflect.get(json, 'requiredCapabilities');
  return (
    Object.hasOwn(json, 'capabilities') ||
    (typeof required === 'object' && required !== null && !Array.isArray(required))
  );
}

/** Refuses required capabilities this release cannot read: stored by an earlier release or a development build in an earlier form, or a key that names no provider. */
function assertRequiredCapabilitiesReadable(json: unknown): void {
  if (typeof json !== 'object' || json === null) return;
  if (storesCapabilitiesInAnEarlierForm(json)) {
    throw structuredError('CONTRACT.VALIDATION_FAILED', WRITTEN_BY_EARLIER_RELEASE);
  }
  const keysWithoutProvider = keysNamingNoProvider(json);
  if (keysWithoutProvider.length > 0) {
    throw structuredError(
      'CONTRACT.VALIDATION_FAILED',
      keysNamingNoProviderMessage(keysWithoutProvider),
    );
  }
}

/**
 * Mongo family `ContractSerializer` abstract base. Owns the family-shared
 * deserialization pipeline:
 *
 * 1. Structural validation against the Mongo contract arktype schema
 *    (`MongoContractSchema`).
 * 2. Framework-shared domain validation (`validateContractDomain`).
 * 3. Family-shared storage validation (`validateMongoStorage`).
 *
 * The validated value is handed to the target via the
 * `constructTargetContract` hook, which wraps the plain-JSON shape in
 * the family-layer `MongoStorage` class instance (carrying the
 * target-supplied `namespaces` map). Targets that need to add
 * structural checks beyond the family default can override
 * `parseMongoContractStructure`.
 *
 * `deserializeContract` reads the file's format version first and hands the
 * file to the unit for that version; `serializeContract` prints the
 * version this release writes. The version 1 printer is identity over the
 * contract — Mongo target classes carry JSON-clean fields by construction,
 * so the value can be `JSON.stringify`'d directly. Targets that need
 * on-the-way-out canonicalization override `printContractV1`.
 */
export abstract class MongoContractSerializerBase<TContract>
  implements ContractSerializer<TContract>
{
  private readonly contractSchema: Type<unknown> | undefined;
  private readonly entryKinds: ReadonlyMap<string, AnyEntityKindDescriptor>;

  constructor(
    validatorFragments?: ReadonlyMap<string, Type<unknown>>,
    packEntityKinds: readonly AnyEntityKindDescriptor[] = [],
  ) {
    this.entryKinds = composeMongoEntityKinds(packEntityKinds);
    this.contractSchema =
      validatorFragments !== undefined && validatorFragments.size > 0
        ? createMongoContractSchema(validatorFragments)
        : undefined;
  }

  private readonly contractFormats: Readonly<
    Record<NewestContractFormatVersion, MongoContractFormat<TContract>>
  > = {
    1: {
      parse: (document) => this.parseContractV1(document),
      print: (contract) => {
        const printed = this.printContractV1(contract);
        return {
          formatVersion: 1,
          ...printed,
          domain: blindCast<
            JsonValue,
            'the domain normal form only leaves fields out of the printed JSON domain'
          >(normalizeMongoDomain(printed['domain'])),
        };
      },
    },
  };

  deserializeContract<T extends TContract = TContract>(json: unknown): T {
    const { formatVersion, document } = readStoredDocument(json, CONTRACT_FORMAT);
    return blindCast<T, 'targets construct the contract subtype their callers request'>(
      this.contractFormats[formatVersion].parse(document),
    );
  }

  serializeContract(contract: TContract): JsonObject {
    return this.contractFormats[NEWEST_CONTRACT_FORMAT_VERSION].print(contract);
  }

  protected parseContractV1(document: unknown): TContract {
    const { formatVersion: _, ...contract } = blindCast<
      Record<string, unknown>,
      'readFormatVersion accepted the document, so it is a plain object'
    >(document);
    return this.constructTargetContract(this.parseMongoContractStructure(contract));
  }

  /** The contract in version 1 of the file format, without the `formatVersion` field. */
  protected printContractV1(contract: TContract): JsonObject {
    return blindCast<JsonObject, 'Mongo contract class fields are JSON-clean by construction'>(
      contract,
    );
  }

  readonly normalizeStorage = normalizeMongoStorage;

  /**
   * Family-shared structural validation: parse against the Mongo
   * contract arktype schema, then run framework-shared domain + Mongo
   * family storage checks, then hydrate the validated tree into Mongo
   * Contract IR class instances. Targets can override to add
   * target-specific structural checks; most targets accept the family
   * default.
   *
   * The returned `MongoContract` carries class instances under
   * `storage.namespaces[namespaceId].entries.collection[collectionName]` (each value is a
   * `MongoCollection`, with nested `MongoIndex` / `MongoValidator` /
   * `MongoCollectionOptions` constructed by the `MongoCollection` constructor).
   * The rest of the contract envelope (models, required capabilities, …)
   * remains in plain-JSON form; those IR layers are handled by sibling
   * subsystems and don't sit behind this SPI.
   */
  protected parseMongoContractStructure(json: unknown): MongoContract {
    const removedKeys = removedDomainKeyProblems(json);
    if (removedKeys.length > 0) {
      throw structuredError(
        'CONTRACT.VALIDATION_FAILED',
        `Contract structural validation failed: ${removedKeys.join('; ')}`,
      );
    }
    assertRequiredCapabilitiesReadable(json);
    const schema = this.contractSchema ?? MongoContractSchema;
    const parsed = schema(json);
    if (parsed instanceof arktypeType.errors) {
      throw structuredError(
        'CONTRACT.VALIDATION_FAILED',
        `Contract structural validation failed: ${parsed.summary}`,
      );
    }

    // arktype's `infer`d type for `MongoContractSchema` is structurally
    // equivalent to `MongoContract` (both describe the same on-disk JSON
    // envelope) but not nominally so: the arktype DSL produces a type whose
    // optional/readonly profile, narrowed string-literal positions, and
    // utility-type wrappings (`Type.infer`, `Out`, …) differ from the
    // hand-authored `MongoContract<S>` generic surface. The schema and
    // the type are kept in lockstep by the round-trip fixtures under
    // `test/validate.test.ts`. The hydration walk below additionally
    // re-shapes `storage.namespaces.*.collections` from plain data into IR-class
    // instances, so the `MongoContract` returned here carries class identity
    // under those collections maps (and transitively under `indexes` / `validator`
    // / `options`).
    const validatedShape = parsed as unknown as MongoContract;

    const hydratedContract = this.hydrateMongoContract(
      withMongoToOneRelationNullability(validatedShape),
    );

    validateContractDomain(hydratedContract);
    validateMongoStorage(hydratedContract);

    return hydratedContract;
  }

  /**
   * Walk a structurally-validated Mongo contract and hydrate each namespace's
   * entries via the registered entity-kind descriptors. Unknown kinds throw (fail-closed),
   * preserving the existing Mongo serializer semantics.
   */
  protected hydrateMongoContract(contract: MongoContract): MongoContract {
    const rawNamespaces = contract.storage.namespaces;
    const hydratedNamespaces = Object.fromEntries(
      Object.entries(rawNamespaces).map(([nsId, nsEnvelope]) => {
        const hydratedEntries = hydrateNamespaceEntities(
          blindCast<
            Readonly<Record<string, Readonly<Record<string, unknown>>>>,
            'nsEnvelope.entries has been validated by the Mongo contract schema before hydration'
          >(nsEnvelope.entries),
          this.entryKinds,
          'fail',
          nsId,
        );
        return [
          nsId,
          {
            ...nsEnvelope,
            id: nsEnvelope.id,
            entries: blindCast<
              MongoNamespaceEntries,
              'this.entryKinds (composeMongoEntityKinds plus any pack kinds) supplies the collection→MongoCollection descriptor, so this open-dict result holds the typed collection member MongoNamespaceEntries declares; the descriptor Map erases that per-kind Node type from the return.'
            >(hydratedEntries),
          },
        ];
      }),
    );
    return {
      ...contract,
      storage: {
        ...contract.storage,
        namespaces: hydratedNamespaces,
      },
    };
  }

  /**
   * Target-specific class construction from the validated structural
   * data. The target wraps the contract envelope in the family-layer
   * `MongoStorage` class instance, supplying the `namespaces` map
   * (target concretions like `MongoTargetUnboundDatabase`). The
   * leaf collection / index shapes are already family-layer IR-class
   * instances after the hydration walk above.
   */
  protected abstract constructTargetContract(validated: MongoContract): TContract;
}
