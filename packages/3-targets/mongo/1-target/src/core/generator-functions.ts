import type { DataTypeSupport } from '@internal/framework-components/authoring';
import {
  type BindingResolution,
  type GeneratorFunctionBinding,
  type GeneratorFunctionContribution,
  singleGeneratorBinding,
} from '@internal/framework-components/components';
import { CUID_VERSION, NANOID_SIZE, UUID_VERSIONS } from '@internal/ids';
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
import { MONGO_STRING_CODEC_ID, MONGO_UUID_CODEC_ID } from './codec-ids';
import { mongoInt32 } from './data-types';
import { mongoNowGeneratorIds } from './date-time-now-generators';

const NANOID_DEFAULT_SIZE = 21;

/** The codecs of plain text fields, which each identifier function (`uuid`, `cuid`, `ulid`, `nanoid`, `ksuid`) fills. */
const TEXT_CODEC_IDS = [MONGO_STRING_CODEC_ID];
/** The codecs `uuid` fills. Each takes a UUID as text. */
const UUID_CODEC_IDS = [...TEXT_CODEC_IDS, MONGO_UUID_CODEC_ID];

function uuidVersionRefusal(version: unknown): string | undefined {
  return version === UUID_VERSIONS.v4 || version === UUID_VERSIONS.v7
    ? undefined
    : `uuid: version must be ${UUID_VERSIONS.v4} or ${UUID_VERSIONS.v7}, got ${String(version)}`;
}

function cuidVersionRefusal(version: unknown): string | undefined {
  return version === CUID_VERSION
    ? undefined
    : `cuid: version must be ${CUID_VERSION}, got ${String(version)}`;
}

function nanoidSizeRefusal(size: unknown): string | undefined {
  if (typeof size === 'number' && !Number.isInteger(size)) {
    return `nanoid: size must be a whole number between ${NANOID_SIZE.min} and ${NANOID_SIZE.max}, got ${size}`;
  }
  return typeof size === 'number' && size >= NANOID_SIZE.min && size <= NANOID_SIZE.max
    ? undefined
    : `nanoid: size must be between ${NANOID_SIZE.min} and ${NANOID_SIZE.max}, got ${String(size)}`;
}

function refused(message: string): BindingResolution {
  return { ok: false, message };
}

function generated(id: string, params?: Readonly<Record<string, unknown>>): BindingResolution {
  return {
    ok: true,
    generator: params === undefined ? { kind: 'generator', id } : { kind: 'generator', id, params },
  };
}

const uuidBinding: GeneratorFunctionBinding = {
  codecIds: UUID_CODEC_IDS,
  generatorIds: ['uuidv4', 'uuidv7'],
  resolve: ({ args }) => {
    const version = args['version'];
    if (version === undefined) return generated('uuidv4');
    const refusal = uuidVersionRefusal(version);
    if (refusal !== undefined) return refused(refusal);
    return generated(version === UUID_VERSIONS.v7 ? 'uuidv7' : 'uuidv4');
  },
  printArguments: ({ id }) => {
    if (id === 'uuidv4') return { args: {}, text: '' };
    if (id !== 'uuidv7') return undefined;
    return { args: { version: UUID_VERSIONS.v7 }, text: String(UUID_VERSIONS.v7) };
  },
};

const cuidBinding: GeneratorFunctionBinding = {
  codecIds: TEXT_CODEC_IDS,
  generatorIds: ['cuid2'],
  resolve: ({ args }) => {
    const refusal = cuidVersionRefusal(args['version']);
    return refusal === undefined ? generated('cuid2') : refused(refusal);
  },
  printArguments: ({ id }) =>
    id === 'cuid2' ? { args: { version: CUID_VERSION }, text: String(CUID_VERSION) } : undefined,
};

const nanoidBinding: GeneratorFunctionBinding = {
  codecIds: TEXT_CODEC_IDS,
  generatorIds: ['nanoid'],
  resolve: ({ args }) => {
    const size = args['size'];
    if (size === undefined) return generated('nanoid');
    const refusal = nanoidSizeRefusal(size);
    return refusal === undefined ? generated('nanoid', { size }) : refused(refusal);
  },
  printArguments: ({ id, params }) => {
    if (id !== 'nanoid') return undefined;
    const size = params?.['size'];
    return typeof size === 'number'
      ? { args: { size }, text: String(size) }
      : { args: {}, text: '' };
  },
};

function uuidSignature(dataTypes: DataTypeSupport) {
  return {
    documentation: 'Generates a UUID when a value is not supplied.',
    positional: [
      {
        key: 'version',
        type: optional(
          checkedInteger<(typeof UUID_VERSIONS)[keyof typeof UUID_VERSIONS]>(
            dataTypes,
            listed([UUID_VERSIONS.v4, UUID_VERSIONS.v7]),
            uuidVersionRefusal,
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
          cuidVersionRefusal,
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
            nanoidSizeRefusal,
          ),
        ),
        documentation: `The identifier length, from \`${NANOID_SIZE.min}\` through \`${NANOID_SIZE.max}\`. Defaults to ${NANOID_DEFAULT_SIZE}.`,
      },
    ],
  } as const satisfies FuncCallSig;
}

/** Options for an argument that takes only `values`: the editor suggests them, and the argument's label lists them. */
function listed(values: readonly number[]): DataTypeValueOptions {
  return { suggestions: values.map(String), labelIsUnion: true };
}

/** An argument type for an `Int32` that `refusal` also checks. A message `refusal` returns is reported at the argument's place in the schema. */
function checkedInteger<Allowed extends number>(
  dataTypes: DataTypeSupport,
  allowed: DataTypeValueOptions,
  refusal: (value: number) => string | undefined,
): ArgType<Allowed, AttributeCtx> {
  return refineArg(dataTypeValue(mongoInt32.id, dataTypes, allowed), ({ value }, arg, ctx) => {
    const stored = value.value;
    if (typeof stored !== 'number') {
      throw new InvariantError(
        `Data type "${mongoInt32.id}" stores an integer as ${typeof stored}, not a number.`,
      );
    }
    const message = refusal(stored);
    return message === undefined
      ? ok(blindCast<Allowed, 'refusal passes only the values the function takes'>(stored))
      : notOk([leafDiagnostic(ctx, arg, message, 'PSL_INVALID_GENERATOR_ARGUMENT')]);
  });
}

/** The generator functions `@onCreate` and `@onUpdate` take on MongoDB. The identifier functions have the names, arguments and refusals of the SQL family's, and resolve to the same generators. */
export const mongoGeneratorFunctions = [
  {
    name: 'now',
    signature: { documentation: 'Writes the current time.' },
    bindings: Object.entries(mongoNowGeneratorIds).map(([codecId, generatorId]) =>
      singleGeneratorBinding({ codecIds: [codecId], generatorId }),
    ),
  },
  { name: 'uuid', signature: uuidSignature, bindings: [uuidBinding] },
  { name: 'cuid', signature: cuidSignature, bindings: [cuidBinding] },
  {
    name: 'ulid',
    signature: { documentation: 'Generates a ULID when a value is not supplied.' },
    bindings: [singleGeneratorBinding({ codecIds: TEXT_CODEC_IDS, generatorId: 'ulid' })],
  },
  { name: 'nanoid', signature: nanoidSignature, bindings: [nanoidBinding] },
  {
    name: 'ksuid',
    signature: { documentation: 'Generates a KSUID when a value is not supplied.' },
    bindings: [singleGeneratorBinding({ codecIds: TEXT_CODEC_IDS, generatorId: 'ksuid' })],
  },
] as const satisfies readonly GeneratorFunctionContribution[];
