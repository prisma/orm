import type { DataTypeSupport } from '@internal/framework-components/authoring';
import type {
  BindingResolution,
  GeneratorFunctionBinding,
  MutationDefaultGeneratorDescriptor,
} from '@internal/framework-components/components';
import { singleGeneratorBinding } from '@internal/framework-components/components';
import { builtinGeneratorIds, CUID_VERSION, NANOID_SIZE, UUID_VERSIONS } from '@internal/ids';
import {
  type ArgType,
  type AttributeCtx,
  type DataTypeValueOptions,
  dataTypeValue,
  type FuncCallSig,
  leafDiagnostic,
  optional,
  refineArg,
} from '@internal/psl-parser';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok } from '@internal/utils/result';
import { MONGO_STRING_CODEC_ID } from './codec-ids';
import { mongoInt32 } from './data-types';

const NANOID_DEFAULT_SIZE = 21;
const UUID_VERSION_LIST = [UUID_VERSIONS.v4, UUID_VERSIONS.v7] as const;
const textCodecIds = [MONGO_STRING_CODEC_ID];

function refused(message: string): BindingResolution {
  return { ok: false, message };
}

function generated(id: string, params?: Readonly<Record<string, unknown>>): BindingResolution {
  return {
    ok: true,
    generator: params === undefined ? { kind: 'generator', id } : { kind: 'generator', id, params },
  };
}

function isNanoidSize(size: unknown): size is number {
  return (
    typeof size === 'number' &&
    Number.isInteger(size) &&
    size >= NANOID_SIZE.min &&
    size <= NANOID_SIZE.max
  );
}

const uuidBinding: GeneratorFunctionBinding = {
  codecIds: textCodecIds,
  generatorIds: ['uuidv4', 'uuidv7'],
  resolve: ({ args }) => {
    const version = args['version'];
    if (version === undefined || version === UUID_VERSIONS.v4) return generated('uuidv4');
    if (version === UUID_VERSIONS.v7) return generated('uuidv7');
    return refused(
      `uuid: version must be ${UUID_VERSIONS.v4} or ${UUID_VERSIONS.v7}, got ${String(version)}`,
    );
  },
  printArguments: (generator) => {
    if (generator.id === 'uuidv4') return { args: {}, text: '' };
    if (generator.id === 'uuidv7') {
      return { args: { version: UUID_VERSIONS.v7 }, text: String(UUID_VERSIONS.v7) };
    }
    return undefined;
  },
};

const cuidBinding: GeneratorFunctionBinding = {
  codecIds: textCodecIds,
  generatorIds: ['cuid2'],
  resolve: ({ args }) => {
    const version = args['version'];
    return version === CUID_VERSION
      ? generated('cuid2')
      : refused(`cuid: version must be ${CUID_VERSION}, got ${String(version)}`);
  },
  printArguments: (generator) =>
    generator.id === 'cuid2'
      ? { args: { version: CUID_VERSION }, text: String(CUID_VERSION) }
      : undefined,
};

const nanoidBinding: GeneratorFunctionBinding = {
  codecIds: textCodecIds,
  generatorIds: ['nanoid'],
  resolve: ({ args }) => {
    const size = args['size'];
    if (size === undefined) return generated('nanoid');
    return isNanoidSize(size)
      ? generated('nanoid', { size })
      : refused(
          `nanoid: size must be between ${NANOID_SIZE.min} and ${NANOID_SIZE.max}, got ${String(size)}`,
        );
  },
  printArguments: (generator) => {
    if (generator.id !== 'nanoid') return undefined;
    const size = generator.params?.['size'];
    return typeof size === 'number'
      ? { args: { size }, text: String(size) }
      : { args: {}, text: '' };
  },
};

/** The identifier generator functions, bound to String. Mongo's integer data type reads their arguments. */
export const mongoIdGeneratorFunctions = [
  {
    name: 'uuid',
    signature: (dataTypes: DataTypeSupport) => uuidSignature(dataTypes),
    bindings: [uuidBinding],
  },
  {
    name: 'cuid',
    signature: (dataTypes: DataTypeSupport) => cuidSignature(dataTypes),
    bindings: [cuidBinding],
  },
  {
    name: 'ulid',
    signature: { documentation: 'Generates a ULID when a value is not supplied.' },
    bindings: [singleGeneratorBinding({ codecIds: textCodecIds, generatorId: 'ulid' })],
  },
  {
    name: 'ksuid',
    signature: { documentation: 'Generates a KSUID when a value is not supplied.' },
    bindings: [singleGeneratorBinding({ codecIds: textCodecIds, generatorId: 'ksuid' })],
  },
  {
    name: 'nanoid',
    signature: (dataTypes: DataTypeSupport) => nanoidSignature(dataTypes),
    bindings: [nanoidBinding],
  },
] as const;

export const mongoIdGeneratorDescriptors: readonly MutationDefaultGeneratorDescriptor[] =
  builtinGeneratorIds.map((id) => ({ id }));

function uuidSignature(dataTypes: DataTypeSupport) {
  return {
    documentation: 'Generates a UUID when a value is not supplied.',
    positional: [
      {
        key: 'version',
        type: optional(
          checkedInteger<(typeof UUID_VERSION_LIST)[number]>(
            dataTypes,
            listed(UUID_VERSION_LIST),
            (version, written) =>
              UUID_VERSION_LIST.some((allowed) => allowed === version)
                ? undefined
                : `uuid: version must be ${UUID_VERSIONS.v4} or ${UUID_VERSIONS.v7}, got ${written}`,
          ),
        ),
        documentation: `The UUID version: \`${UUID_VERSIONS.v4}\` or \`${UUID_VERSIONS.v7}\`. Defaults to \`${UUID_VERSIONS.v4}\`.`,
      },
    ],
  } as const satisfies FuncCallSig;
}

function cuidSignature(dataTypes: DataTypeSupport) {
  return {
    documentation: 'Generates a CUID2 identifier when a value is not supplied.',
    positional: [
      {
        key: 'version',
        type: checkedInteger<typeof CUID_VERSION>(
          dataTypes,
          listed([CUID_VERSION]),
          (version, written) =>
            version === CUID_VERSION
              ? undefined
              : `cuid: version must be ${CUID_VERSION}, got ${written}`,
        ),
        documentation: `The CUID version. Only \`${CUID_VERSION}\` is supported.`,
      },
    ],
  } as const satisfies FuncCallSig;
}

function nanoidSignature(dataTypes: DataTypeSupport) {
  return {
    documentation: 'Generates a Nano ID when a value is not supplied.',
    positional: [
      {
        key: 'size',
        type: optional(
          checkedInteger<number>(
            dataTypes,
            { label: `integer from ${NANOID_SIZE.min} to ${NANOID_SIZE.max}`, suggestions: [] },
            (size, written) =>
              isNanoidSize(size)
                ? undefined
                : `nanoid: size must be between ${NANOID_SIZE.min} and ${NANOID_SIZE.max}, got ${written}`,
          ),
        ),
        documentation: `The identifier length, from \`${NANOID_SIZE.min}\` through \`${NANOID_SIZE.max}\`. Defaults to ${NANOID_DEFAULT_SIZE}.`,
      },
    ],
  } as const satisfies FuncCallSig;
}

function listed(values: readonly number[]): DataTypeValueOptions {
  return { suggestions: values.map(String), labelIsUnion: true };
}

/** One Int value, refused at the argument with the function's message when `refusal` returns one. */
function checkedInteger<Allowed extends number>(
  dataTypes: DataTypeSupport,
  allowed: DataTypeValueOptions,
  refusal: (value: number, written: string) => string | undefined,
): ArgType<Allowed, AttributeCtx> {
  return refineArg(dataTypeValue(mongoInt32.id, dataTypes, allowed), ({ value }, arg, ctx) => {
    const stored = value.value;
    if (typeof stored !== 'number') {
      throw new InvariantError(
        `Data type "${mongoInt32.id}" stores an integer as ${typeof stored}, not a number.`,
      );
    }
    const message = refusal(stored, String(stored));
    return message === undefined
      ? ok(blindCast<Allowed, 'refusal accepts only the values the function takes'>(stored))
      : notOk([leafDiagnostic(ctx, arg, message, 'PSL_INVALID_GENERATOR_ARGUMENT')]);
  });
}
