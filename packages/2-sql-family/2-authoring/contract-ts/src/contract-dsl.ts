import type { ColumnDefault, ControlPolicy } from '@internal/contract/types';
import { isColumnDefault } from '@internal/contract/types';
import type {
  CodecInput,
  CodecTypeMap,
  ForeignKeyDefaultsState,
} from '@internal/contract-authoring';
import type {
  CodecLookupWithDescriptors,
  ColumnTypeDescriptor,
  DataTypeLookup,
  ScalarFieldDeclarationBuilder,
} from '@internal/framework-components/codec';
import type {
  ComponentMetadata,
  ExtensionPackRef,
  FamilyPackRef,
  GeneratorFunctionCall,
  GeneratorPhase,
  TargetPackRef,
} from '@internal/framework-components/components';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import { readSqlExpression } from '@internal/sql-contract/family-wiring';
import type { SqlExpression } from '@internal/sql-contract/sql-expression';
import type {
  AuthoredStorageTypeInstance,
  ReferentialAction,
  SqlNamespaceBase,
  SqlNamespaceInput,
} from '@internal/sql-contract/types';
import { checkSqlDefaultText, reservedSqlDefaultText } from '@internal/sql-contract/validators';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase, NonExhaustive } from '@internal/utils/types';
import type { NamedConstraintSpec } from './authoring-type-utils';
import type { AuthoredColumnDefault } from './contract-definition';
import { contractError } from './contract-errors';
import type { EnumTypeHandle } from './enum-type';
import { assertPlainNamedEntries, type NameSite, writeNamedEntry } from './named-entries';
import type { ViewRefusals } from './view-types';

export type NamingStrategy = 'identity' | 'snake_case';

export type NamingConfig = {
  readonly tables?: NamingStrategy;
  readonly columns?: NamingStrategy;
};

type NamedConstraintNameSpec<Name extends string = string> = {
  readonly name: Name;
};

export type ScalarFieldState<
  Descriptor extends ColumnTypeDescriptor = ColumnTypeDescriptor,
  EnumHandle extends EnumTypeHandle | undefined = undefined,
  Nullable extends boolean = boolean,
  ColumnName extends string | undefined = string | undefined,
  IdSpec extends NamedConstraintSpec | undefined = undefined,
  UniqueSpec extends NamedConstraintSpec | undefined = undefined,
  Many extends false | { readonly elementNullable: boolean } = false,
  Defaults extends FieldDefaultPresence = FieldDefaultPresence,
> = {
  readonly kind: 'scalar';
  /** Exists only in types: whether the column has a database default, and in which phases the client generates its value. */
  readonly __defaultPresence?: Defaults;
  readonly descriptor?: Descriptor | undefined;
  readonly enumHandle?: EnumHandle | undefined;
  readonly nullable: Nullable;
  readonly columnName?: ColumnName | undefined;
  readonly default?: AuthoredColumnDefault | undefined;
  readonly generatorCalls?: FieldGeneratorCalls | undefined;
  readonly many: Many;
} & (IdSpec extends NamedConstraintSpec ? { readonly id: IdSpec } : { readonly id?: undefined }) &
  (UniqueSpec extends NamedConstraintSpec
    ? { readonly unique: UniqueSpec }
    : { readonly unique?: undefined });

/** Whether a field's column has a database default, and whether the client generates its value on create and on update. */
export type FieldDefaultPresence = {
  readonly column: boolean;
  readonly onCreate: boolean;
  readonly onUpdate: boolean;
};

/** The generator function calls a field's `.onCreate(...)` and `.onUpdate(...)` give, resolved by the field's codec when the contract is built. */
export type FieldGeneratorCalls = {
  readonly onCreate?: GeneratorFunctionCall;
  readonly onUpdate?: GeneratorFunctionCall;
};

type WithGeneratedPhase<State extends AnyScalarFieldState, Phase extends GeneratorPhase> =
  State extends ScalarFieldState<
    infer Descriptor,
    infer EnumHandle,
    infer Nullable,
    infer ColumnName,
    infer IdSpec,
    infer UniqueSpec,
    infer Many,
    infer Defaults
  >
    ? ScalarFieldState<
        Descriptor,
        EnumHandle,
        Nullable,
        ColumnName,
        IdSpec,
        UniqueSpec,
        Many,
        {
          readonly column: Defaults['column'];
          readonly onCreate: Phase extends 'onCreate' ? true : Defaults['onCreate'];
          readonly onUpdate: Phase extends 'onUpdate' ? true : Defaults['onUpdate'];
        }
      >
    : State;

function withGeneratorCall<State extends AnyScalarFieldState>(
  state: State,
  phase: GeneratorPhase,
  call: GeneratorFunctionCall,
): State {
  if (state.generatorCalls?.[phase] !== undefined) {
    throw contractError(
      'CONTRACT.DEFAULT_INVALID',
      `.${phase}() is called on a field that already generates a value ${phase === 'onCreate' ? 'on create' : 'on update'}. Set each phase once, and do not combine .${phase}() with a type alias or alias constant that sets it.`,
      { meta: { reason: 'generator-phase-set-twice', phase } },
    );
  }
  return { ...state, generatorCalls: { ...state.generatorCalls, [phase]: call } };
}

function withColumnDefault<State extends AnyScalarFieldState>(
  state: State,
  columnDefault: AuthoredColumnDefault,
): State {
  if (state.default !== undefined) {
    throw contractError(
      'CONTRACT.DEFAULT_INVALID',
      '.default() is called on a field that already has a default. Set the default once, and do not combine .default() with an alias constant that sets one.',
      { meta: { reason: 'default-set-twice' } },
    );
  }
  return { ...state, default: columnDefault };
}

type WithColumnDefault<State extends AnyScalarFieldState> =
  State extends ScalarFieldState<
    infer Descriptor,
    infer EnumHandle,
    infer Nullable,
    infer ColumnName,
    infer IdSpec,
    infer UniqueSpec,
    infer Many,
    infer Defaults
  >
    ? ScalarFieldState<
        Descriptor,
        EnumHandle,
        Nullable,
        ColumnName,
        IdSpec,
        UniqueSpec,
        Many,
        {
          readonly column: true;
          readonly onCreate: Defaults['onCreate'];
          readonly onUpdate: Defaults['onUpdate'];
        }
      >
    : State;

type AnyScalarFieldState = {
  readonly kind: 'scalar';
  readonly descriptor?: ColumnTypeDescriptor | undefined;
  readonly enumHandle?: EnumTypeHandle | undefined;
  readonly nullable: boolean;
  readonly columnName?: string | undefined;
  readonly default?: AuthoredColumnDefault | undefined;
  readonly generatorCalls?: FieldGeneratorCalls | undefined;
  readonly many: false | { readonly elementNullable: boolean };
  readonly id?: NamedConstraintSpec | undefined;
  readonly unique?: NamedConstraintSpec | undefined;
};

type HasNamedConstraintId<State extends AnyScalarFieldState> =
  State extends ScalarFieldState<
    ColumnTypeDescriptor,
    EnumTypeHandle | undefined,
    boolean,
    string | undefined,
    infer IdSpec,
    NamedConstraintSpec | undefined,
    false | { readonly elementNullable: boolean }
  >
    ? IdSpec extends NamedConstraintSpec
      ? true
      : false
    : false;

type HasNamedConstraintUnique<State extends AnyScalarFieldState> =
  State extends ScalarFieldState<
    ColumnTypeDescriptor,
    EnumTypeHandle | undefined,
    boolean,
    string | undefined,
    NamedConstraintSpec | undefined,
    infer UniqueSpec,
    false | { readonly elementNullable: boolean }
  >
    ? UniqueSpec extends NamedConstraintSpec
      ? true
      : false
    : false;

type FieldSqlSpecForState<State extends AnyScalarFieldState> = {
  readonly column?: string;
} & (HasNamedConstraintId<State> extends true
  ? { readonly id?: NamedConstraintNameSpec }
  : Record<never, never>) &
  (HasNamedConstraintUnique<State> extends true
    ? { readonly unique?: NamedConstraintNameSpec }
    : Record<never, never>);

type ApplyFieldSqlSpec<
  State extends AnyScalarFieldState,
  Spec extends FieldSqlSpecForState<State>,
> =
  State extends ScalarFieldState<
    infer Descriptor,
    infer EnumHandle,
    infer Nullable,
    infer ColumnName,
    infer IdSpec,
    infer UniqueSpec,
    infer Many,
    infer Defaults
  >
    ? ScalarFieldState<
        Descriptor,
        EnumHandle,
        Nullable,
        Spec extends { readonly column: infer NextColumn extends string } ? NextColumn : ColumnName,
        Spec extends { readonly id: { readonly name: infer IdName extends string } }
          ? IdSpec extends NamedConstraintSpec
            ? NamedConstraintSpec<IdName>
            : IdSpec
          : IdSpec,
        Spec extends { readonly unique: { readonly name: infer UniqueName extends string } }
          ? UniqueSpec extends NamedConstraintSpec
            ? NamedConstraintSpec<UniqueName>
            : UniqueSpec
          : UniqueSpec,
        Many,
        Defaults
      >
    : AnyScalarFieldState;

export type CarriesCodecInput<Input> = {
  /** Exists only in types: carries the input type of the column's codec, which `.default()` takes. */
  __codecInput?(input: Input): void;
};

export type WithCodecInput<Descriptor, Input> = Descriptor & CarriesCodecInput<Input>;

type DefaultInputOf<State> = State extends { readonly descriptor?: infer Descriptor }
  ? NonNullable<Descriptor> extends CarriesCodecInput<infer Input>
    ? Input
    : unknown
  : unknown;

type IsList<State> = State extends { readonly many: { readonly elementNullable: boolean } }
  ? true
  : false;

type NullElementOf<State> = State extends { readonly many: { readonly elementNullable: true } }
  ? null
  : never;

type DefaultLiteralOf<State> =
  unknown extends DefaultInputOf<State>
    ? unknown
    : IsList<State> extends true
      ? readonly (DefaultInputOf<State> | NullElementOf<State>)[]
      : DefaultInputOf<State>;

type EnumHandleOf<State> = State extends { readonly enumHandle?: infer EnumHandle }
  ? string extends EnumHandle
    ? never
    : Extract<EnumHandle, EnumTypeHandle>
  : never;

type DefaultArgumentOf<State> =
  | ([EnumHandleOf<State>] extends [never]
      ? DefaultLiteralOf<State> | ColumnDefault | SqlExpression
      : IsList<State> extends true
        ? readonly (EnumHandleOf<State>['values'][number] | NullElementOf<State>)[]
        : EnumHandleOf<State>['values'][number])
  | (State extends { readonly nullable: true } ? null : never);

function toColumnDefault(value: unknown): AuthoredColumnDefault {
  const expression = readSqlExpression(value);
  if (expression !== undefined) {
    return sqlExpressionDefault(expression);
  }
  if (isColumnDefault(value)) {
    return value;
  }
  return { kind: 'literal', value };
}

function sqlExpressionDefault(value: SqlExpression): AuthoredColumnDefault {
  const reserved = reservedSqlDefaultText(value.text);
  if (reserved !== undefined) {
    throw contractError(
      'CONTRACT.DEFAULT_INVALID',
      `Write .default(${reserved}()) instead of sql\`${reserved}()\`; ${reserved}() is a Prisma default function, not raw SQL.`,
      { meta: { reason: 'reserved-function', expression: value.text } },
    );
  }
  const unsafe = checkSqlDefaultText(value.text);
  if (unsafe !== undefined) {
    throw contractError('CONTRACT.DEFAULT_INVALID', unsafe, {
      meta: { reason: 'unsafe-sql', expression: value.text },
    });
  }
  return { kind: 'function', expression: value.text };
}

type ApplyMany<State extends AnyScalarFieldState, ElementsNullable extends boolean> =
  State extends ScalarFieldState<
    infer Descriptor,
    infer EnumHandle,
    infer Nullable,
    infer ColumnName,
    infer IdSpec,
    infer UniqueSpec,
    false | { readonly elementNullable: boolean },
    infer Defaults
  >
    ? ScalarFieldState<
        Descriptor,
        EnumHandle,
        Nullable,
        ColumnName,
        IdSpec,
        UniqueSpec,
        { readonly elementNullable: ElementsNullable },
        Defaults
      >
    : AnyScalarFieldState;

export type ManyOptions =
  | { readonly elementsNullable: true }
  | { readonly elementsNullable: false };

export class ScalarFieldBuilder<State extends AnyScalarFieldState = AnyScalarFieldState>
  implements ScalarFieldDeclarationBuilder
{
  declare readonly __state: State;

  constructor(private readonly state: State) {}

  /**
   * Returns the physical column name when `.column(name)` was called, or
   * `undefined` when the field uses the default (logical field name) mapping.
   * Used by cross-space FK lowering to stamp the physical column name onto
   * `TargetFieldRef.columnName` so FK target columns are resolved correctly.
   */
  get physicalColumnName(): string | undefined {
    return this.state.columnName;
  }

  optional(): ScalarFieldBuilder<
    State extends ScalarFieldState<
      infer Descriptor,
      infer EnumHandle,
      boolean,
      infer ColumnName,
      infer IdSpec,
      infer UniqueSpec,
      infer Many,
      infer Defaults
    >
      ? ScalarFieldState<
          Descriptor,
          EnumHandle,
          true,
          ColumnName,
          IdSpec,
          UniqueSpec,
          Many,
          Defaults
        >
      : AnyScalarFieldState
  > {
    return new ScalarFieldBuilder(
      blindCast<
        State extends ScalarFieldState<
          infer Descriptor,
          infer EnumHandle,
          boolean,
          infer ColumnName,
          infer IdSpec,
          infer UniqueSpec,
          infer Many,
          infer Defaults
        >
          ? ScalarFieldState<
              Descriptor,
              EnumHandle,
              true,
              ColumnName,
              IdSpec,
              UniqueSpec,
              Many,
              Defaults
            >
          : AnyScalarFieldState,
        'object spread does not narrow the generic State conditional; runtime shape is correct'
      >({
        ...this.state,
        nullable: true,
      }),
    );
  }

  column<ColumnName extends string>(
    name: ColumnName,
  ): ScalarFieldBuilder<
    State extends ScalarFieldState<
      infer Descriptor,
      infer EnumHandle,
      infer Nullable,
      string | undefined,
      infer IdSpec,
      infer UniqueSpec,
      infer Many,
      infer Defaults
    >
      ? ScalarFieldState<
          Descriptor,
          EnumHandle,
          Nullable,
          ColumnName,
          IdSpec,
          UniqueSpec,
          Many,
          Defaults
        >
      : AnyScalarFieldState
  > {
    return new ScalarFieldBuilder(
      blindCast<
        State extends ScalarFieldState<
          infer Descriptor,
          infer EnumHandle,
          infer Nullable,
          string | undefined,
          infer IdSpec,
          infer UniqueSpec,
          infer Many,
          infer Defaults
        >
          ? ScalarFieldState<
              Descriptor,
              EnumHandle,
              Nullable,
              ColumnName,
              IdSpec,
              UniqueSpec,
              Many,
              Defaults
            >
          : AnyScalarFieldState,
        'object spread does not narrow the generic State conditional; runtime shape is correct'
      >({
        ...this.state,
        columnName: name,
      }),
    );
  }

  many(): ScalarFieldBuilder<ApplyMany<State, false>>;
  many(options: { readonly elementsNullable: true }): ScalarFieldBuilder<ApplyMany<State, true>>;
  many(options: { readonly elementsNullable: false }): ScalarFieldBuilder<ApplyMany<State, false>>;
  many(options?: ManyOptions): ScalarFieldBuilder<AnyScalarFieldState> {
    return new ScalarFieldBuilder(
      blindCast<
        AnyScalarFieldState,
        'object spread does not narrow the generic State conditional; runtime shape is correct'
      >({
        ...this.state,
        many: { elementNullable: options?.elementsNullable === true },
      }),
    );
  }

  default<Self extends { readonly __state: AnyScalarFieldState }>(
    this: Self,
    value: DefaultArgumentOf<Self['__state']>,
  ): ScalarFieldBuilder<WithColumnDefault<State>>;
  default(value: unknown): ScalarFieldBuilder<WithColumnDefault<State>> {
    return blindCast<
      ScalarFieldBuilder<WithColumnDefault<State>>,
      'object spread does not narrow the generic State conditional; runtime shape is correct'
    >(new ScalarFieldBuilder(withColumnDefault(this.state, toColumnDefault(value))));
  }

  /** Generates the field's value in the client when a row is created without one, with a call from `gen`, such as `gen.uuid()`. */
  onCreate(call: GeneratorFunctionCall): ScalarFieldBuilder<WithGeneratedPhase<State, 'onCreate'>> {
    return blindCast<
      ScalarFieldBuilder<WithGeneratedPhase<State, 'onCreate'>>,
      'the state gains a generator call; the presence it changes exists only in types'
    >(new ScalarFieldBuilder(withGeneratorCall(this.state, 'onCreate', call)));
  }

  /** Generates the field's value in the client every time a row is updated, with a call from `gen`, such as `gen.now()`. */
  onUpdate(call: GeneratorFunctionCall): ScalarFieldBuilder<WithGeneratedPhase<State, 'onUpdate'>> {
    return blindCast<
      ScalarFieldBuilder<WithGeneratedPhase<State, 'onUpdate'>>,
      'the state gains a generator call; the presence it changes exists only in types'
    >(new ScalarFieldBuilder(withGeneratorCall(this.state, 'onUpdate', call)));
  }

  id<const Name extends string | undefined = undefined>(
    options?: NamedConstraintSpec<Name>,
  ): ScalarFieldBuilder<
    State extends ScalarFieldState<
      infer Descriptor,
      infer EnumHandle,
      infer Nullable,
      infer ColumnName,
      NamedConstraintSpec | undefined,
      infer UniqueSpec,
      infer Many,
      infer Defaults
    >
      ? ScalarFieldState<
          Descriptor,
          EnumHandle,
          Nullable,
          ColumnName,
          NamedConstraintSpec<Name>,
          UniqueSpec,
          Many,
          Defaults
        >
      : AnyScalarFieldState
  > {
    return new ScalarFieldBuilder(
      blindCast<
        State extends ScalarFieldState<
          infer Descriptor,
          infer EnumHandle,
          infer Nullable,
          infer ColumnName,
          NamedConstraintSpec | undefined,
          infer UniqueSpec,
          infer Many,
          infer Defaults
        >
          ? ScalarFieldState<
              Descriptor,
              EnumHandle,
              Nullable,
              ColumnName,
              NamedConstraintSpec<Name>,
              UniqueSpec,
              Many,
              Defaults
            >
          : AnyScalarFieldState,
        'object spread does not narrow the generic State conditional; runtime shape is correct'
      >({
        ...this.state,
        id: options?.name ? { name: options.name } : {},
      }),
    );
  }

  unique<const Name extends string | undefined = undefined>(
    options?: NamedConstraintSpec<Name>,
  ): ScalarFieldBuilder<
    State extends ScalarFieldState<
      infer Descriptor,
      infer EnumHandle,
      infer Nullable,
      infer ColumnName,
      infer IdSpec,
      NamedConstraintSpec | undefined,
      infer Many,
      infer Defaults
    >
      ? ScalarFieldState<
          Descriptor,
          EnumHandle,
          Nullable,
          ColumnName,
          IdSpec,
          NamedConstraintSpec<Name>,
          Many,
          Defaults
        >
      : AnyScalarFieldState
  > {
    return new ScalarFieldBuilder(
      blindCast<
        State extends ScalarFieldState<
          infer Descriptor,
          infer EnumHandle,
          infer Nullable,
          infer ColumnName,
          infer IdSpec,
          NamedConstraintSpec | undefined,
          infer Many,
          infer Defaults
        >
          ? ScalarFieldState<
              Descriptor,
              EnumHandle,
              Nullable,
              ColumnName,
              IdSpec,
              NamedConstraintSpec<Name>,
              Many,
              Defaults
            >
          : AnyScalarFieldState,
        'object spread does not narrow the generic State conditional; runtime shape is correct'
      >({
        ...this.state,
        unique: options?.name ? { name: options.name } : {},
      }),
    );
  }

  sql<const Spec extends FieldSqlSpecForState<State>>(
    spec: Spec,
  ): ScalarFieldBuilder<ApplyFieldSqlSpec<State, Spec>> {
    const idSpec = 'id' in spec ? spec.id : undefined;
    const uniqueSpec = 'unique' in spec ? spec.unique : undefined;

    if (idSpec && !this.state.id) {
      throw contractError(
        'CONTRACT.ARGUMENT_INVALID',
        'field.sql({ id }) requires an existing inline .id(...) declaration.',
      );
    }
    if (uniqueSpec && !this.state.unique) {
      throw contractError(
        'CONTRACT.ARGUMENT_INVALID',
        'field.sql({ unique }) requires an existing inline .unique(...) declaration.',
      );
    }

    return new ScalarFieldBuilder(
      blindCast<
        ApplyFieldSqlSpec<State, Spec>,
        'conditional object spread does not narrow ApplyFieldSqlSpec; runtime shape is correct'
      >({
        ...this.state,
        ...(spec.column ? { columnName: spec.column } : {}),
        ...(idSpec ? { id: { name: idSpec.name } } : {}),
        ...(uniqueSpec ? { unique: { name: uniqueSpec.name } } : {}),
      }),
    );
  }

  build(): State {
    return this.state;
  }
}

export class EnumScalarFieldBuilder<
  Handle extends EnumTypeHandle,
  State extends AnyScalarFieldState = ScalarFieldState<
    ColumnTypeDescriptor,
    Handle,
    false,
    undefined
  >,
> extends ScalarFieldBuilder<State> {
  readonly #handle: Handle;

  constructor(state: State, handle: Handle) {
    super(state);
    this.#handle = handle;
  }

  override default<Self extends { readonly __state: AnyScalarFieldState }>(
    this: Self,
    value: DefaultArgumentOf<Self['__state']>,
  ): EnumScalarFieldBuilder<Handle, WithColumnDefault<State>>;
  override default(value: unknown): EnumScalarFieldBuilder<Handle, WithColumnDefault<State>> {
    return blindCast<
      EnumScalarFieldBuilder<Handle, WithColumnDefault<State>>,
      'object spread does not narrow the generic State conditional; runtime shape is correct'
    >(
      new EnumScalarFieldBuilder(
        withColumnDefault(this.build(), { kind: 'literal', value }),
        this.#handle,
      ),
    );
  }
}

type CodecTypesOfNoPacks = Record<never, never>;

/** What a contributed type alias's `type.*` helper returns: its column type, and the generator calls every field typed by it takes. */
export type TypeAliasColumnType = AuthoredStorageTypeInstance & {
  readonly generatorCalls?: FieldGeneratorCalls;
};

/** The defaults a field built from `Descriptor` starts with: the generators of a contributed type alias, or none. */
type ColumnDefaultPresence<Descriptor> = {
  readonly column: boolean;
  readonly onCreate: AliasGeneratesIn<Descriptor, 'onCreate'>;
  readonly onUpdate: AliasGeneratesIn<Descriptor, 'onUpdate'>;
};

type AliasGeneratesIn<Descriptor, Phase extends GeneratorPhase> = Descriptor extends {
  readonly generatorCalls: { readonly [K in Phase]: GeneratorFunctionCall };
}
  ? true
  : boolean;

export type ColumnFieldHelper<CodecTypes extends CodecTypeMap = CodecTypesOfNoPacks> = <
  const Descriptor extends ColumnTypeDescriptor,
>(
  descriptor: Descriptor,
) => ScalarFieldBuilder<
  ScalarFieldState<
    WithCodecInput<Descriptor, CodecInput<CodecTypes, Descriptor>>,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    false,
    ColumnDefaultPresence<Descriptor>
  >
>;

export type NamedTypeFieldHelper = <Handle extends EnumTypeHandle>(
  handle: Handle,
) => EnumScalarFieldBuilder<Handle>;

function isTypeAliasColumnType(
  descriptor: ColumnTypeDescriptor,
): descriptor is ColumnTypeDescriptor & TypeAliasColumnType {
  return 'generatorCalls' in descriptor;
}

const columnField: ColumnFieldHelper = (descriptor) => {
  if (!isTypeAliasColumnType(descriptor)) {
    return new ScalarFieldBuilder({ kind: 'scalar', descriptor, nullable: false, many: false });
  }
  const { generatorCalls, ...columnType } = descriptor;
  return new ScalarFieldBuilder({
    kind: 'scalar',
    descriptor: blindCast<
      typeof descriptor,
      'the column keeps the codec and params of the alias; its generator calls move to the field'
    >(columnType),
    nullable: false,
    many: false,
    ...ifDefined('generatorCalls', generatorCalls),
  });
};

const namedTypeField: NamedTypeFieldHelper = (handle) =>
  new EnumScalarFieldBuilder(
    blindCast<
      ScalarFieldState<ColumnTypeDescriptor, typeof handle, false, undefined>,
      'literal object lacks explicit many; cast to the full ScalarFieldState so optional() conditional resolves Many = false'
    >({
      kind: 'scalar',
      enumHandle: handle,
      nullable: false,
      many: false,
    }),
    handle,
  );

type TargetFieldRefSource = NonExhaustive<'string' | 'token'>;

type EagerRelationModelName<
  ModelName extends string = string,
  Source extends 'string' | 'token' = 'string' | 'token',
> = {
  readonly kind: 'relationModelName';
  readonly source: Source;
  readonly modelName: ModelName;
};

type LazyRelationModelName<ModelName extends string = string> = {
  readonly kind: 'lazyRelationModelName';
  readonly source: 'lazyToken';
  readonly resolve: () => ModelName;
};

type RelationModelSource<ModelName extends string = string> = NonExhaustive<
  EagerRelationModelName<ModelName> | LazyRelationModelName<ModelName>,
  'kind',
  never
>;

type BelongsToRelation<
  ToModel extends string = string,
  FromField extends string | readonly string[] = string | readonly string[],
  ToField extends string | readonly string[] = string | readonly string[],
  SqlSpec extends BelongsToRelationSqlSpec | undefined = undefined,
  TargetSpaceId extends string = string,
> = {
  readonly kind: 'belongsTo';
  /** The contract space of the target model, `'<self>'` for this contract's own models. Type-only. */
  readonly __targetSpaceId?: TargetSpaceId;
  readonly toModel: RelationModelSource<ToModel>;
  readonly from: FromField;
  readonly to: ToField;
  readonly sql?: SqlSpec;
  /**
   * Whether the related row may be absent. Defaults to whether any `from`
   * field is nullable. `true` over required `from` fields is accepted only
   * without a foreign key, and `false` over a nullable one is rejected.
   * Write `true` itself, not a `boolean` variable, for the type of the
   * related row to include `null` over required fields.
   */
  readonly optional?: boolean;
  /**
   * Contract-space identity of the target model. Populated when
   * `belongsTo` receives a cross-space branded handle. Absent for
   * local (same-space) relations.
   */
  readonly spaceId?: string;
  /**
   * Physical table name of the cross-space target model. Only set
   * when `spaceId` is present; read from the handle's `tableName`.
   */
  readonly tableName?: string;
  /**
   * Namespace coordinate of the cross-space target model.
   * Only set when `spaceId` is present.
   */
  readonly namespaceId?: string;
};

// The marker is type-only and may be absent, so that a relation with it and one without it can be assigned to each other, as in 8.0.
type StatedOptional = { readonly __statedOptional?: true };

export type IsStatedOptional<State> = '__statedOptional' extends keyof State ? true : false;

type HasManyRelation<
  ToModel extends string = string,
  ByField extends string | readonly string[] = string | readonly string[],
> = {
  readonly kind: 'hasMany';
  readonly toModel: RelationModelSource<ToModel>;
  readonly by: ByField;
};

type HasOneRelation<
  ToModel extends string = string,
  ByField extends string | readonly string[] = string | readonly string[],
> = {
  readonly kind: 'hasOne';
  readonly toModel: RelationModelSource<ToModel>;
  readonly by: ByField;
};

type ManyToManyRelation<
  ToModel extends string = string,
  ThroughModel extends string = string,
  FromField extends string | readonly string[] = string | readonly string[],
  ToField extends string | readonly string[] = string | readonly string[],
> = {
  readonly kind: 'manyToMany';
  readonly toModel: RelationModelSource<ToModel>;
  readonly through: RelationModelSource<ThroughModel>;
  readonly from: FromField;
  readonly to: ToField;
};

/** The fields of its own model that a relation joins on. A relation's state has it only when `localFields` may be given, so that a relation without it has the type it had in 8.0. */
type JoinsLocalFields<LocalField = string | readonly string[]> = {
  readonly localFields?: LocalField;
};

/** The fields of the target model that a many-to-many relation joins on. */
type JoinsTargetFields<TargetField = string | readonly string[]> = {
  readonly targetFields?: TargetField;
};

export type RelationState = NonExhaustive<
  | BelongsToRelation<
      string,
      string | readonly string[],
      string | readonly string[],
      BelongsToRelationSqlSpec | undefined
    >
  | (HasManyRelation & JoinsLocalFields)
  | (HasOneRelation & JoinsLocalFields)
  | (ManyToManyRelation & JoinsLocalFields & JoinsTargetFields),
  'kind'
>;

export type AnyRelationBuilder = RelationBuilder<RelationState>;

type ApplyBelongsToRelationSqlSpec<
  State extends RelationState,
  SqlSpec extends BelongsToRelationSqlSpec,
> =
  State extends BelongsToRelation<
    infer ToModel,
    infer FromField,
    infer ToField,
    BelongsToRelationSqlSpec | undefined,
    infer TargetSpaceId
  >
    ? IsStatedOptional<State> extends true
      ? BelongsToRelation<ToModel, FromField, ToField, SqlSpec, TargetSpaceId> & StatedOptional
      : BelongsToRelation<ToModel, FromField, ToField, SqlSpec, TargetSpaceId>
    : never;

export class RelationBuilder<State extends RelationState = RelationState> {
  declare readonly __state: State;

  constructor(private readonly state: State) {}

  sql<const SqlSpec extends BelongsToRelationSqlSpec>(
    this: State extends BelongsToRelation<
      string,
      string | readonly string[],
      string | readonly string[],
      BelongsToRelationSqlSpec | undefined
    >
      ? RelationBuilder<State>
      : never,
    spec: SqlSpec,
  ): RelationBuilder<ApplyBelongsToRelationSqlSpec<State, SqlSpec>> {
    if (this.state.kind !== 'belongsTo') {
      throw contractError(
        'CONTRACT.RELATION_INVALID',
        'relation.sql(...) is only supported for belongsTo relations.',
        { meta: { relationKind: this.state.kind } },
      );
    }

    return new RelationBuilder({
      ...this.state,
      sql: spec,
    } as ApplyBelongsToRelationSqlSpec<State, SqlSpec>);
  }

  build(): State {
    return this.state;
  }
}

/**
 * Reference to a column on the current (local) model.
 *
 * Source columns are always local to the contract being authored. The
 * cross-space brand lives on `TargetFieldRef` (the target side of a foreign
 * key), not here.
 */
export type ColumnRef<FieldName extends string = string> = {
  readonly kind: 'columnRef';
  readonly fieldName: FieldName;
};

export type IndexColumnOrdering =
  | { readonly direction: 'asc' | 'desc'; readonly nulls?: 'first' | 'last' }
  | { readonly direction?: 'asc' | 'desc'; readonly nulls: 'first' | 'last' };

export type SortedColumnRef<
  FieldName extends string = string,
  Ordering extends IndexColumnOrdering = IndexColumnOrdering,
> = {
  readonly kind: 'sortedColumnRef';
  readonly column: ColumnRef<FieldName>;
  readonly ordering: Ordering;
};

export type IndexFieldRef<FieldName extends string = string> =
  | ColumnRef<FieldName>
  | SortedColumnRef<FieldName>;

export type SortedIndexField<FieldName extends string = string> = {
  readonly field: FieldName;
  readonly direction?: 'asc' | 'desc';
  readonly nulls?: 'first' | 'last';
};

export type IndexField<FieldName extends string = string> = FieldName | SortedIndexField<FieldName>;

type SortedIndexFieldOf<FieldName, Ordering> = Ordering extends unknown
  ? {
      readonly [Key in keyof ({ readonly field: FieldName } & Ordering)]: ({
        readonly field: FieldName;
      } & Ordering)[Key];
    }
  : never;

export type IndexFieldOf<Ref> =
  Ref extends SortedColumnRef<infer FieldName, infer Ordering>
    ? SortedIndexFieldOf<FieldName, Ordering>
    : Ref extends ColumnRef<infer FieldName>
      ? FieldName
      : never;

export type IndexFieldsOf<Refs extends readonly IndexFieldRef[]> = {
  readonly [K in keyof Refs]: IndexFieldOf<Refs[K]>;
};

export function indexFieldName(field: IndexField): string {
  return typeof field === 'string' ? field : field.field;
}

/**
 * Reference to a field on a target model, produced by model `.refs` and
 * `constraints.ref(modelName, fieldName)`.
 *
 * The `TSpaceId` phantom parameter carries the contract-space identity of the
 * target model. Local model handles produce `TSpaceId = '<self>'`; extension
 * handles carry the extension's `spaceId`. The brand is propagated from the
 * parent `ContractModelBuilder` via the `spaceId?` property: absent means local
 * (`'<self>'`), present means cross-space.
 */
export type TargetFieldRef<
  ModelName extends string = string,
  FieldName extends string = string,
  TSpaceId extends string = string,
> = {
  readonly kind: 'targetFieldRef';
  readonly source: TargetFieldRefSource;
  readonly modelName: ModelName;
  readonly fieldName: FieldName;
  /**
   * Cross-space discriminator. When present, the referenced model lives in a
   * different contract space identified by this value. Absent for local refs.
   */
  readonly spaceId?: TSpaceId extends '<self>' ? never : TSpaceId;
  /**
   * Namespace id of the cross-space target model (e.g. `'auth'` for
   * `supabase` `auth.User`). Only present for cross-space refs.
   */
  readonly namespaceId?: string;
  /**
   * Physical table name of the cross-space target model. Only present for
   * cross-space refs; allows the lowering path to bypass the local model
   * registry.
   */
  readonly tableName?: string;
  /**
   * Physical column name of the target field. Populated for cross-space refs
   * when the extension handle's field used `.column(name)` to rename the
   * physical column. When absent the logical `fieldName` is used as the column
   * name. Only relevant for cross-space FK lowering — local FKs resolve column
   * names via the local `fieldToColumn` map.
   */
  readonly columnName?: string;
};

export type ModelTokenRefs<
  ModelName extends string,
  Fields extends Record<string, ScalarFieldBuilder>,
  TSpaceId extends string = '<self>',
> = {
  readonly [K in keyof Fields]: TargetFieldRef<ModelName, K & string, TSpaceId>;
};

type ConstraintOptions<Name extends string | undefined = string | undefined> = {
  readonly name?: Name;
};

export type IndexTypeMap = Record<string, { readonly options: unknown }>;

type IndexOptionsBase<Name extends string | undefined> = {
  readonly name?: Name;
  /** Exact physical name — adopted verbatim, no wire hash. Xor `name`. */
  readonly map?: string;
  /** Opaque SQL: partial-index predicate (WHERE body, without the keyword). */
  readonly where?: SqlExpression;
  readonly unique?: boolean;
};

type IndexInput<
  Name extends string | undefined,
  IndexTypes extends IndexTypeMap,
> = keyof IndexTypes extends never
  ? IndexOptionsBase<Name>
  :
      | (IndexOptionsBase<Name> & { readonly type?: never; readonly options?: never })
      | {
          readonly [K in keyof IndexTypes & string]: IndexOptionsBase<Name> & {
            readonly type: K;
            readonly options: IndexOptionsInput<IndexTypes[K]['options']>;
          };
        }[keyof IndexTypes & string];

// Captures, for the index's type, what the caller wrote; `IndexInput` checks it. `type` is captured only where a pack registers index types, so an unregistered one is refused as an unknown property.
type IndexSpecCapture<Map, Type, Where, Unique, IndexTypes extends IndexTypeMap> = {
  readonly map?: Map;
  readonly where?: Where;
  readonly unique?: Unique;
} & (keyof IndexTypes extends never ? Record<never, never> : { readonly type?: Type });

// The options are typed as the index type declares them.
type IndexSpecFrom<Map, Type, Where, Unique, IndexTypes extends IndexTypeMap> = {
  readonly map: Map;
  readonly type: Type;
  readonly options: Type extends keyof IndexTypes
    ? IndexTypes[Type]['options'] extends infer Options extends Record<string, unknown>
      ? Options
      : Record<string, unknown>
    : undefined;
  readonly partial: [Where] extends [undefined] ? false : true;
  readonly unique: Unique;
};

/**
 * The expression overload's input: the whole CREATE INDEX element list as
 * one opaque `sql` value. `name` or `map` is required — enforced at lowering
 * with the same diagnostics as PSL.
 */
type ExpressionIndexInput<
  Name extends string | undefined,
  IndexTypes extends IndexTypeMap,
> = IndexInput<Name, IndexTypes> & { readonly expression: IndexExpressionInput };

type ForeignKeyOptions<Name extends string | undefined = string | undefined> =
  ConstraintOptions<Name> & {
    readonly onDelete?: ReferentialAction;
    readonly onUpdate?: ReferentialAction;
    readonly constraint?: boolean;
    /**
     * `false` for no backing index, or the name of an index, unique constraint or primary key the table declares, used instead of a derived backing index. The name is the `name` or `map` it was given, or an index's stored name, and its first columns must be the foreign key's columns in order.
     */
    readonly index?: boolean | string;
  };

type BelongsToRelationSqlSpec<Name extends string | undefined = string | undefined> = {
  readonly fk?: ForeignKeyOptions<Name>;
};

export type IdConstraint<
  FieldNames extends readonly string[] = readonly string[],
  Name extends string | undefined = string | undefined,
> = {
  readonly kind: 'id';
  readonly fields: FieldNames;
  readonly name?: Name;
};

export type UniqueConstraint<
  FieldNames extends readonly string[] = readonly string[],
  Name extends string | undefined = string | undefined,
> = {
  readonly kind: 'unique';
  readonly fields: FieldNames;
  readonly name?: Name;
};

/** A field the lowering resolved, as the renderer sees it. */
export type DeferredIndexColumn = {
  /** The storage column name, after `.column()` and the naming convention. */
  readonly name: string;
  /** The codec the column stores its values through. */
  readonly codecId: string;
};

/**
 * An index expression rendered at lowering, once the storage column names are
 * known. `fields` resolve exactly as the field-tuple form's do — a `.column()`
 * override first, then the contract's column naming convention — and `render`
 * receives the resolved names in the same order. Authoring code cannot know
 * either, so an expression over a column has to be written this way rather
 * than as a `sql` value, or it silently stops matching the column it names.
 */
export type DeferredIndexExpression = {
  readonly fields: readonly ColumnRef[];
  readonly render: (columns: readonly DeferredIndexColumn[]) => string;
};

/** Opaque SQL, either written out or rendered at lowering. */
export type IndexExpressionInput = SqlExpression | DeferredIndexExpression;

/**
 * Index options rendered at lowering from the storage columns the index covers, in order: its
 * `fields`, or the `fields` of a deferred expression. For options that name columns, which authoring
 * code cannot know.
 */
export type DeferredIndexOptions<Options = Record<string, unknown>> = (
  columns: readonly DeferredIndexColumn[],
) => Options;

/** Options, either written out or rendered at lowering. */
export type IndexOptionsInput<Options = Record<string, unknown>> =
  | Options
  | DeferredIndexOptions<Options>;

/** An authored index constraint's element structure — field tuple xor expression. */
export type IndexConstraintElements<Fields extends readonly IndexField[] = readonly IndexField[]> =
  | {
      /** Field tuple: a field name, or a sorted field with its ordering. */
      readonly fields: Fields;
      readonly expression?: never;
    }
  | {
      readonly fields?: never;
      /** Opaque SQL: the entire CREATE INDEX element list — never parsed. */
      readonly expression: IndexExpressionInput;
    };

/** Options only exist as options of a type, so the pair is one union. */
export type IndexConstraintMethod =
  | { readonly type?: undefined; readonly options?: undefined }
  | { readonly type: string; readonly options?: IndexOptionsInput };

/**
 * An index's options as a function of its model's columns: `options` reads `this['columnOf']`, which maps each field name of the model to its column name. A helper whose options name fields, such as a full-text index's weight groups, declares one so the contract's type states the options with column names, as the build writes them.
 */
export interface IndexOptionsFunction {
  readonly columnOf: Record<never, string>;
  readonly options: unknown;
}

/** What an index's type records beyond its fields and name: its exact `map` name, its type, and its options or a function that gives them. Exists only in types. */
export type IndexSpec = {
  readonly map?: string | undefined;
  readonly type?: string | undefined;
  readonly options?: unknown;
  readonly partial?: boolean;
  readonly unique?: boolean | undefined;
};

export type IndexConstraint<
  Fields extends readonly IndexField[] = readonly IndexField[],
  Name extends string | undefined = string | undefined,
  Spec extends IndexSpec = IndexSpec,
> = IndexConstraintElements<Fields> &
  IndexConstraintMethod & {
    readonly kind: 'index';
    readonly where?: SqlExpression;
    readonly unique?: boolean;
    readonly name?: Name;
    readonly map?: string;
    readonly __spec?: Spec;
  };

/**
 * An authored check constraint, as returned by {@link check}: `map` adopts an
 * exact physical name verbatim, `name` is a wire-name prefix. Unlike an
 * index there is no column tuple to derive a default name from, so exactly
 * one of `name` or `map` is required — enforced at lowering, same as PSL.
 */
export type AuthoredCheckConstraint = {
  readonly kind: 'check';
  readonly expression: SqlExpression;
  readonly name?: string;
  readonly map?: string;
};

export type ForeignKeyConstraint<
  SourceFieldNames extends readonly string[] = readonly string[],
  TargetModelName extends string = string,
  TargetFieldNames extends readonly string[] = readonly string[],
  Name extends string | undefined = string | undefined,
  Index extends boolean | string | undefined = boolean | string | undefined,
> = {
  readonly kind: 'fk';
  readonly fields: SourceFieldNames;
  readonly targetModel: TargetModelName;
  readonly targetFields: TargetFieldNames;
  readonly targetSource?: TargetFieldRefSource;
  /**
   * Cross-space discriminator. When present, the FK target lives in a
   * different contract space identified by this value. Absent for local FKs.
   */
  readonly targetSpaceId?: string;
  /**
   * Namespace coordinate of the cross-space target model. Populated when
   * the target model handle carries a `namespace` (e.g. `auth` for supabase
   * `auth.User`). Absent for local FKs.
   */
  readonly targetNamespaceId?: string;
  /**
   * Table name of the cross-space target. Populated for cross-space FKs
   * so the lowering path doesn't need a local model lookup.
   */
  readonly targetTableName?: string;
  readonly name?: Name;
  readonly onDelete?: ReferentialAction;
  readonly onUpdate?: ReferentialAction;
  readonly constraint?: boolean;
  readonly index?: Index;
};

type UnorderedConstraint = 'id' | 'unique' | 'foreignKey';

function isSortedColumnRef(ref: ColumnRef | SortedColumnRef): ref is SortedColumnRef {
  return ref.kind === 'sortedColumnRef';
}

function sortedColumnRefused(constraint: UnorderedConstraint, ref: SortedColumnRef) {
  const written = `\`sort(${ref.column.fieldName})\` cannot be written in constraints.${constraint}`;
  const meta = { constraint, fieldName: ref.column.fieldName };
  switch (constraint) {
    case 'id':
      return contractError(
        'CONTRACT.INDEX_INVALID',
        `${written}: a primary key has no column order. Write the primary key without sort, and if the order matters add constraints.index([...], { unique: true }) with the sorted columns.`,
        { meta },
      );
    case 'unique':
      return contractError(
        'CONTRACT.INDEX_INVALID',
        `${written}: a unique constraint has no column order. Write constraints.index([...], { unique: true }) for a unique index with ordered columns.`,
        { meta },
      );
    case 'foreignKey':
      return contractError(
        'CONTRACT.FOREIGN_KEY_INVALID',
        `${written}: a foreign key takes columns, not their order. Write the plain column.`,
        { meta },
      );
  }
}

function normalizeFieldRefInput(
  input: ColumnRef | readonly ColumnRef[],
  constraint: UnorderedConstraint,
): readonly string[] {
  const refs: readonly (ColumnRef | SortedColumnRef)[] = Array.isArray(input) ? input : [input];
  return refs.map((ref) => {
    if (isSortedColumnRef(ref)) throw sortedColumnRefused(constraint, ref);
    return ref.fieldName;
  });
}

function normalizeIndexFieldInput(
  input: IndexFieldRef | readonly IndexFieldRef[],
): readonly IndexField[] {
  const refs: readonly IndexFieldRef[] = Array.isArray(input) ? input : [input];
  return refs.map((ref) =>
    isSortedColumnRef(ref)
      ? {
          field: ref.column.fieldName,
          ...ifDefined('direction', ref.ordering.direction),
          ...ifDefined('nulls', ref.ordering.nulls),
        }
      : ref.fieldName,
  );
}

function normalizeTargetFieldRefInput(input: TargetFieldRef | readonly TargetFieldRef[]): {
  readonly modelName: string;
  readonly fieldNames: readonly string[];
  readonly source: TargetFieldRefSource;
  readonly spaceId: string | undefined;
  readonly namespaceId: string | undefined;
  readonly tableName: string | undefined;
} {
  const refs = Array.isArray(input) ? input : [input];
  const unread = refs.find((ref) => ref.source !== 'string' && ref.source !== 'token');
  if (unread !== undefined) {
    throw contractError(
      'CONTRACT.FOREIGN_KEY_INVALID',
      `The target ref to "${unread.modelName}.${unread.fieldName}" has the source "${unread.source}", which this version does not read. Make target refs with constraints.ref().`,
      { meta: { reason: 'target-ref-source-unknown', source: unread.source } },
    );
  }
  const [first] = refs;
  if (!first) {
    throw contractError('CONTRACT.FOREIGN_KEY_INVALID', 'Expected at least one target ref', {
      meta: { reason: 'empty-target-refs' },
    });
  }
  if (refs.some((ref) => ref.modelName !== first.modelName)) {
    throw contractError(
      'CONTRACT.FOREIGN_KEY_INVALID',
      'All target refs in a foreign key must point to the same model',
      { meta: { mismatch: 'modelName', models: refs.map((ref) => ref.modelName) } },
    );
  }
  // F-compound: all refs in a compound FK must share the same cross-space coordinate.
  // A mismatch in spaceId, namespaceId, or tableName means the refs come from
  // different spaces despite having the same modelName — an impossible FK.
  if (refs.some((ref) => ref.spaceId !== first.spaceId)) {
    throw contractError(
      'CONTRACT.FOREIGN_KEY_INVALID',
      `All target refs in a compound foreign key must share the same spaceId (found mismatch: "${first.spaceId ?? '<local>'}" vs "${refs.find((r) => r.spaceId !== first.spaceId)?.spaceId ?? '<local>'}")`,
      {
        meta: {
          mismatch: 'spaceId',
          first: first.spaceId,
          second: refs.find((r) => r.spaceId !== first.spaceId)?.spaceId,
        },
      },
    );
  }
  if (refs.some((ref) => ref.namespaceId !== first.namespaceId)) {
    throw contractError(
      'CONTRACT.FOREIGN_KEY_INVALID',
      'All target refs in a compound foreign key must share the same namespaceId (found mismatch)',
      { meta: { mismatch: 'namespaceId' } },
    );
  }
  if (refs.some((ref) => ref.tableName !== first.tableName)) {
    throw contractError(
      'CONTRACT.FOREIGN_KEY_INVALID',
      'All target refs in a compound foreign key must share the same tableName (found mismatch)',
      { meta: { mismatch: 'tableName' } },
    );
  }
  return {
    modelName: first.modelName,
    // F-col: for cross-space refs, prefer the physical column name (columnName) over
    // the logical field name. Local refs have no columnName and use fieldName directly.
    fieldNames: refs.map((ref) => ref.columnName ?? ref.fieldName),
    source: refs.some((ref) => ref.source === 'string') ? 'string' : 'token',
    spaceId: first.spaceId,
    namespaceId: first.namespaceId,
    tableName: first.tableName,
  };
}

function createConstraintsDsl<IndexTypes extends IndexTypeMap = Record<never, never>>() {
  function ref<ModelName extends string, FieldName extends string>(
    modelName: ModelName,
    fieldName: FieldName,
  ): TargetFieldRef<ModelName, FieldName> {
    return {
      kind: 'targetFieldRef',
      source: 'string',
      modelName,
      fieldName,
    };
  }

  function id<FieldName extends string, const Name extends string | undefined = undefined>(
    field: ColumnRef<FieldName>,
    options?: NamedConstraintSpec<Name>,
  ): IdConstraint<readonly [FieldName], Name>;
  function id<
    FieldNames extends readonly string[],
    const Name extends string | undefined = undefined,
  >(
    fields: { readonly [K in keyof FieldNames]: ColumnRef<FieldNames[K] & string> },
    options?: NamedConstraintSpec<Name>,
  ): IdConstraint<FieldNames, Name>;
  function id(
    fieldOrFields: ColumnRef | readonly ColumnRef[],
    options?: NamedConstraintSpec,
  ): IdConstraint {
    return {
      kind: 'id',
      fields: normalizeFieldRefInput(fieldOrFields, 'id'),
      ...(options?.name ? { name: options.name } : {}),
    };
  }

  function unique<FieldName extends string, const Name extends string | undefined = undefined>(
    field: ColumnRef<FieldName>,
    options?: ConstraintOptions<Name>,
  ): UniqueConstraint<readonly [FieldName], Name>;
  function unique<
    FieldNames extends readonly string[],
    const Name extends string | undefined = undefined,
  >(
    fields: { readonly [K in keyof FieldNames]: ColumnRef<FieldNames[K] & string> },
    options?: ConstraintOptions<Name>,
  ): UniqueConstraint<FieldNames, Name>;
  function unique(
    fieldOrFields: ColumnRef | readonly ColumnRef[],
    options?: ConstraintOptions,
  ): UniqueConstraint {
    return {
      kind: 'unique',
      fields: normalizeFieldRefInput(fieldOrFields, 'unique'),
      ...(options?.name ? { name: options.name } : {}),
    };
  }

  function index<
    const Refs extends readonly IndexFieldRef[],
    const Name extends string | undefined = undefined,
    const Map extends string | undefined = undefined,
    const Type extends (keyof IndexTypes & string) | undefined = undefined,
    const Where extends SqlExpression | undefined = undefined,
    const Unique extends boolean | undefined = undefined,
  >(
    fields: Refs,
    options?: IndexInput<Name, IndexTypes> & IndexSpecCapture<Map, Type, Where, Unique, IndexTypes>,
  ): IndexConstraint<
    Extract<IndexFieldsOf<Refs>, readonly IndexField[]>,
    NoInfer<Name>,
    IndexSpecFrom<NoInfer<Map>, NoInfer<Type>, NoInfer<Where>, NoInfer<Unique>, IndexTypes>
  >;
  function index<
    const Name extends string | undefined = undefined,
    const Map extends string | undefined = undefined,
    const Type extends (keyof IndexTypes & string) | undefined = undefined,
    const Where extends SqlExpression | undefined = undefined,
    const Unique extends boolean | undefined = undefined,
  >(
    options: ExpressionIndexInput<Name, IndexTypes> &
      IndexSpecCapture<Map, Type, Where, Unique, IndexTypes>,
  ): IndexConstraint<
    never,
    NoInfer<Name>,
    IndexSpecFrom<NoInfer<Map>, NoInfer<Type>, NoInfer<Where>, NoInfer<Unique>, IndexTypes>
  >;
  function index(
    fieldsOrOptions:
      | IndexFieldRef
      | readonly IndexFieldRef[]
      | {
          readonly expression: IndexExpressionInput;
          readonly name?: string;
          readonly map?: string;
          readonly where?: SqlExpression;
          readonly unique?: boolean;
          readonly type?: string;
          readonly options?: unknown;
        },
    options?: {
      readonly name?: string;
      readonly map?: string;
      readonly where?: SqlExpression;
      readonly unique?: boolean;
      readonly type?: string;
      readonly options?: unknown;
    },
  ): IndexConstraint {
    const isExpressionForm =
      !Array.isArray(fieldsOrOptions) &&
      typeof fieldsOrOptions === 'object' &&
      'expression' in fieldsOrOptions;
    const opts = isExpressionForm ? fieldsOrOptions : options;
    const carried = {
      kind: 'index' as const,
      ...(opts?.name !== undefined ? { name: opts.name } : {}),
      ...(opts?.map !== undefined ? { map: opts.map } : {}),
      ...(opts?.where !== undefined ? { where: opts.where } : {}),
      ...(opts?.unique !== undefined ? { unique: opts.unique } : {}),
      ...(opts?.type !== undefined ? { type: opts.type } : {}),
      ...(opts?.options !== undefined
        ? {
            options: blindCast<
              IndexOptionsInput,
              'the public overloads type options as the pack-declared options object or a function of the covered columns that returns it; the loose implementation signature erases it to unknown'
            >(opts.options),
          }
        : {}),
    };
    return isExpressionForm
      ? { ...carried, expression: fieldsOrOptions.expression }
      : { ...carried, fields: normalizeIndexFieldInput(fieldsOrOptions) };
  }

  function foreignKey<
    SourceFieldName extends string,
    TargetModelName extends string,
    TargetFieldName extends string,
    const Name extends string | undefined = undefined,
    const Index extends boolean | string | undefined = undefined,
  >(
    field: ColumnRef<SourceFieldName>,
    target: TargetFieldRef<TargetModelName, TargetFieldName>,
    options?: ForeignKeyOptions<Name> & { readonly index?: Index },
  ): ForeignKeyConstraint<
    readonly [SourceFieldName],
    TargetModelName,
    readonly [TargetFieldName],
    Name,
    Index
  >;
  function foreignKey<
    SourceFieldNames extends readonly string[],
    TargetModelName extends string,
    TargetFieldNames extends readonly string[],
    const Name extends string | undefined = undefined,
    const Index extends boolean | string | undefined = undefined,
  >(
    fields: { readonly [K in keyof SourceFieldNames]: ColumnRef<SourceFieldNames[K] & string> },
    target: {
      readonly [K in keyof TargetFieldNames]: TargetFieldRef<
        TargetModelName,
        TargetFieldNames[K] & string
      >;
    },
    options?: ForeignKeyOptions<Name> & { readonly index?: Index },
  ): ForeignKeyConstraint<SourceFieldNames, TargetModelName, TargetFieldNames, Name, Index>;
  function foreignKey(
    fieldOrFields: ColumnRef | readonly ColumnRef[],
    target: TargetFieldRef | readonly TargetFieldRef[],
    options?: ForeignKeyOptions,
  ): ForeignKeyConstraint {
    const normalizedTarget = normalizeTargetFieldRefInput(target);
    return {
      kind: 'fk',
      fields: normalizeFieldRefInput(fieldOrFields, 'foreignKey'),
      targetModel: normalizedTarget.modelName,
      targetFields: normalizedTarget.fieldNames,
      targetSource: normalizedTarget.source,
      ...(normalizedTarget.spaceId !== undefined
        ? { targetSpaceId: normalizedTarget.spaceId }
        : {}),
      ...(normalizedTarget.namespaceId !== undefined
        ? { targetNamespaceId: normalizedTarget.namespaceId }
        : {}),
      ...(normalizedTarget.tableName !== undefined
        ? { targetTableName: normalizedTarget.tableName }
        : {}),
      ...(options?.name ? { name: options.name } : {}),
      ...(options?.onDelete ? { onDelete: options.onDelete } : {}),
      ...(options?.onUpdate ? { onUpdate: options.onUpdate } : {}),
      ...(options?.constraint !== undefined ? { constraint: options.constraint } : {}),
      ...(options?.index !== undefined ? { index: options.index } : {}),
    };
  }

  return {
    ref,
    id,
    unique,
    index,
    foreignKey,
  };
}

export type ConstraintsDsl = ReturnType<typeof createConstraintsDsl>;

/**
 * Declares an authored CHECK constraint for a model's `.sql({ checks: [...] })`.
 * Unlike `index()`, `check()` names no column tuple — the predicate is opaque
 * SQL — so it needs no field-ref context and is a plain top-level function
 * rather than a method on `constraints`.
 */
export function check(input: {
  readonly expression: SqlExpression;
  readonly name?: string;
  readonly map?: string;
}): AuthoredCheckConstraint {
  return {
    kind: 'check',
    expression: input.expression,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.map !== undefined ? { map: input.map } : {}),
  };
}

export function sort<FieldName extends string, Ordering extends IndexColumnOrdering>(
  column: ColumnRef<FieldName>,
  ordering: Ordering & {
    readonly [Key in Exclude<keyof Ordering, keyof IndexColumnOrdering>]: never;
  },
): SortedColumnRef<FieldName, Ordering> {
  if (ordering.direction === undefined && ordering.nulls === undefined) {
    throw contractError(
      'CONTRACT.INDEX_INVALID',
      `\`sort(${column.fieldName})\` needs a direction or a nulls placement; write the plain column for an index column without ordering.`,
      { meta: { fieldName: column.fieldName } },
    );
  }
  return { kind: 'sortedColumnRef', column, ordering };
}

export type ModelAttributesSpec = {
  readonly id?: IdConstraint;
  readonly uniques?: readonly UniqueConstraint[];
};

export type SqlStageSpec = {
  readonly table?: string;
  /**
   * The database view the model is read from, plain or materialized, instead of a table. Prisma never creates, changes or writes it: the view's SQL goes into a migration that you write. Beside `view`, only `control` is allowed here, as `'external'` or `'observed'`.
   */
  readonly view?: string;
  readonly control?: ControlPolicy;
  readonly indexes?: readonly IndexConstraint[];
  readonly checks?: readonly AuthoredCheckConstraint[];
  readonly foreignKeys?: readonly ForeignKeyConstraint[];
};

type FieldRefs<Fields extends Record<string, ScalarFieldBuilder>> = {
  readonly [K in keyof Fields]: ColumnRef<K & string>;
};

type AttributeContext<Fields extends Record<string, ScalarFieldBuilder>> = {
  readonly fields: FieldRefs<Fields>;
  readonly constraints: Pick<ConstraintsDsl, 'id' | 'unique'>;
};

type PackAwareIndex<IndexTypes extends IndexTypeMap> = {
  <
    const Refs extends readonly IndexFieldRef[],
    const Name extends string | undefined = undefined,
    const Map extends string | undefined = undefined,
    const Type extends (keyof IndexTypes & string) | undefined = undefined,
    const Where extends SqlExpression | undefined = undefined,
    const Unique extends boolean | undefined = undefined,
  >(
    fields: Refs,
    options?: IndexInput<Name, IndexTypes> & IndexSpecCapture<Map, Type, Where, Unique, IndexTypes>,
  ): IndexConstraint<
    Extract<IndexFieldsOf<Refs>, readonly IndexField[]>,
    NoInfer<Name>,
    IndexSpecFrom<NoInfer<Map>, NoInfer<Type>, NoInfer<Where>, NoInfer<Unique>, IndexTypes>
  >;
  <
    const Name extends string | undefined = undefined,
    const Map extends string | undefined = undefined,
    const Type extends (keyof IndexTypes & string) | undefined = undefined,
    const Where extends SqlExpression | undefined = undefined,
    const Unique extends boolean | undefined = undefined,
  >(
    options: ExpressionIndexInput<Name, IndexTypes> &
      IndexSpecCapture<Map, Type, Where, Unique, IndexTypes>,
  ): IndexConstraint<
    never,
    NoInfer<Name>,
    IndexSpecFrom<NoInfer<Map>, NoInfer<Type>, NoInfer<Where>, NoInfer<Unique>, IndexTypes>
  >;
};

type PackAwareSqlConstraints<IndexTypes extends IndexTypeMap> = {
  readonly foreignKey: ConstraintsDsl['foreignKey'];
  readonly ref: ConstraintsDsl['ref'];
  readonly index: PackAwareIndex<IndexTypes>;
};

export type SqlContext<
  Fields extends Record<string, ScalarFieldBuilder>,
  IndexTypes extends IndexTypeMap = Record<never, never>,
> = {
  readonly cols: FieldRefs<Fields>;
  readonly constraints: PackAwareSqlConstraints<IndexTypes>;
};

function fieldNameSite(modelName: string | undefined): NameSite {
  return { kind: 'field', modelName };
}

function createFieldRefs<Fields extends Record<string, ScalarFieldBuilder>>(
  fields: Fields,
  modelName: string | undefined,
): FieldRefs<Fields> {
  const refs = {} as Record<string, ColumnRef>;
  for (const fieldName of Object.keys(fields)) {
    writeNamedEntry(refs, fieldName, { kind: 'columnRef', fieldName }, fieldNameSite(modelName));
  }
  return refs as FieldRefs<Fields>;
}

function createModelTokenRefs<
  ModelName extends string,
  Fields extends Record<string, ScalarFieldBuilder>,
  TSpaceId extends string = '<self>',
>(
  modelName: ModelName,
  fields: Fields,
  crossSpaceCoordinate?: {
    readonly spaceId: TSpaceId;
    readonly namespaceId?: string;
    readonly tableName?: string;
  },
): ModelTokenRefs<ModelName, Fields, TSpaceId> {
  const refs = {} as Record<string, TargetFieldRef>;
  for (const [fieldName, fieldBuilder] of Object.entries(fields)) {
    const physicalColumn =
      crossSpaceCoordinate !== undefined ? fieldBuilder.physicalColumnName : undefined;
    writeNamedEntry(
      refs,
      fieldName,
      {
        kind: 'targetFieldRef',
        source: 'token',
        modelName,
        fieldName,
        ...(crossSpaceCoordinate !== undefined
          ? {
              spaceId: crossSpaceCoordinate.spaceId,
              ...(crossSpaceCoordinate.namespaceId !== undefined
                ? { namespaceId: crossSpaceCoordinate.namespaceId }
                : {}),
              ...(crossSpaceCoordinate.tableName !== undefined
                ? { tableName: crossSpaceCoordinate.tableName }
                : {}),
              ...(physicalColumn !== undefined ? { columnName: physicalColumn } : {}),
            }
          : {}),
      },
      fieldNameSite(modelName),
    );
  }
  return refs as ModelTokenRefs<ModelName, Fields, TSpaceId>;
}

type StageInput<Context, Spec> = Spec | ((context: Context) => Spec);

function buildStageSpec<Context, Spec>(
  stageInput: StageInput<Context, Spec>,
  context: Context,
): Spec {
  if (typeof stageInput === 'function') {
    return (stageInput as (context: Context) => Spec)(context);
  }
  return stageInput;
}

function createAttributeConstraintsDsl(): AttributeContext<
  Record<string, ScalarFieldBuilder>
>['constraints'] {
  const constraints = createConstraintsDsl();
  return {
    id: constraints.id,
    unique: constraints.unique,
  };
}

function createSqlConstraintsDsl<
  IndexTypes extends IndexTypeMap = Record<never, never>,
>(): SqlContext<Record<string, ScalarFieldBuilder>, IndexTypes>['constraints'] {
  const constraints = createConstraintsDsl<IndexTypes>();
  return {
    index: constraints.index,
    foreignKey: constraints.foreignKey,
    ref: constraints.ref,
  };
}

function createColumnRefs<Fields extends Record<string, ScalarFieldBuilder>>(
  fields: Fields,
  modelName: string | undefined,
): SqlContext<Fields>['cols'] {
  return createFieldRefs(fields, modelName);
}

type StaticLiteralName<Name> = Name extends string ? (string extends Name ? never : Name) : never;

type NamedConstraintLiteralName<Constraint> = Constraint extends { readonly name?: infer Name }
  ? StaticLiteralName<Name>
  : never;

type DuplicateLiteralNames<
  Items extends readonly unknown[],
  Seen extends string = never,
  Duplicates extends string = never,
> = Items extends readonly [infer First, ...infer Rest extends readonly unknown[]]
  ? NamedConstraintLiteralName<First> extends infer Name extends string
    ? Name extends Seen
      ? DuplicateLiteralNames<Rest, Seen, Duplicates | Name>
      : DuplicateLiteralNames<Rest, Seen | Name, Duplicates>
    : DuplicateLiteralNames<Rest, Seen, Duplicates>
  : Duplicates;

type InlineIdLiteralName<Fields extends Record<string, ScalarFieldBuilder>> = {
  readonly [FieldName in keyof Fields]: FieldStateOf<Fields[FieldName]> extends {
    readonly id: { readonly name?: infer Name };
  }
    ? StaticLiteralName<Name>
    : never;
}[keyof Fields];

type AttributeIdLiteralName<AttributesSpec extends ModelAttributesSpec | undefined> =
  AttributesSpec extends {
    readonly id?: { readonly name?: infer Name };
  }
    ? StaticLiteralName<Name>
    : never;

type ModelIdLiteralName<
  Fields extends Record<string, ScalarFieldBuilder>,
  AttributesSpec extends ModelAttributesSpec | undefined,
> = [AttributeIdLiteralName<AttributesSpec>] extends [never]
  ? InlineIdLiteralName<Fields>
  : AttributeIdLiteralName<AttributesSpec>;

type AttributeUniques<AttributesSpec extends ModelAttributesSpec | undefined> =
  AttributesSpec extends {
    readonly uniques?: infer Uniques extends readonly unknown[];
  }
    ? Uniques
    : readonly [];

type SqlIndexes<SqlSpec extends SqlStageSpec | undefined> = SqlSpec extends {
  readonly indexes?: infer Indexes extends readonly unknown[];
}
  ? Indexes
  : readonly [];

type SqlForeignKeys<SqlSpec extends SqlStageSpec | undefined> = SqlSpec extends {
  readonly foreignKeys?: infer ForeignKeys extends readonly unknown[];
}
  ? ForeignKeys
  : readonly [];

type ModelNamedObjects<
  AttributesSpec extends ModelAttributesSpec | undefined,
  SqlSpec extends SqlStageSpec | undefined,
> = [...AttributeUniques<AttributesSpec>, ...SqlIndexes<SqlSpec>, ...SqlForeignKeys<SqlSpec>];

type InlineUniqueLiteralName<Field> =
  FieldStateOf<Field> extends {
    readonly unique: { readonly name?: infer Name };
  }
    ? StaticLiteralName<Name>
    : never;

type RelationForeignKeyLiteralName<Relation> =
  RelationStateOf<Relation> extends {
    readonly sql?: infer Spec;
  }
    ? Spec extends { readonly fk?: { readonly name?: infer Name } }
      ? StaticLiteralName<Name>
      : never
    : never;

type ModelLiteralNamesBySource<
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder>,
  AttributesSpec extends ModelAttributesSpec | undefined,
  SqlSpec extends SqlStageSpec | undefined,
> = {
  readonly [FieldName in keyof Fields & string as `field:${FieldName}`]: InlineUniqueLiteralName<
    Fields[FieldName]
  >;
} & {
  readonly [RelationName in keyof Relations &
    string as `relation:${RelationName}`]: RelationForeignKeyLiteralName<Relations[RelationName]>;
} & {
  readonly id: ModelIdLiteralName<Fields, AttributesSpec>;
  readonly stages: NamedConstraintLiteralName<ModelNamedObjects<AttributesSpec, SqlSpec>[number]>;
};

type LiteralNamesInMoreThanOneSource<NamesBySource> = {
  readonly [Source in keyof NamesBySource]: NamesBySource[Source] &
    NamesBySource[Exclude<keyof NamesBySource, Source>];
}[keyof NamesBySource];

type HasDuplicateModelNames<
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder>,
  AttributesSpec extends ModelAttributesSpec | undefined,
  SqlSpec extends SqlStageSpec | undefined,
> = [
  | DuplicateLiteralNames<ModelNamedObjects<AttributesSpec, SqlSpec>>
  | LiteralNamesInMoreThanOneSource<
      ModelLiteralNamesBySource<Fields, Relations, AttributesSpec, SqlSpec>
    >,
] extends [never]
  ? false
  : true;

type ValidateSqlStageSpec<
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder>,
  AttributesSpec extends ModelAttributesSpec | undefined,
  SqlSpec extends SqlStageSpec,
> =
  HasDuplicateModelNames<Fields, Relations, AttributesSpec, SqlSpec> extends true ? never : SqlSpec;

type ValidateAttributesStageSpec<
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder>,
  SqlSpec extends SqlStageSpec | undefined,
  AttributesSpec extends ModelAttributesSpec,
> =
  HasDuplicateModelNames<Fields, Relations, AttributesSpec, SqlSpec> extends true
    ? never
    : AttributesSpec;

type DuplicateModelNamesError =
  'Error: two ids, uniques, indexes or foreign keys on this model have the same name';

type ModelDuplicateNames<
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder>,
  AttributesSpec extends ModelAttributesSpec | undefined,
  SqlSpec extends SqlStageSpec | undefined,
> = [AttributesSpec] extends [never]
  ? DuplicateModelNamesError
  : [SqlSpec] extends [never]
    ? DuplicateModelNamesError
    : HasDuplicateModelNames<Fields, Relations, AttributesSpec, SqlSpec> extends true
      ? DuplicateModelNamesError
      : undefined;

function findDuplicateRelationName(
  existingRelations: Record<string, AnyRelationBuilder>,
  nextRelations: Record<string, AnyRelationBuilder>,
): string | undefined {
  return Object.keys(nextRelations).find((relationName) =>
    Object.hasOwn(existingRelations, relationName),
  );
}

export class ContractModelBuilder<
  ModelName extends string | undefined,
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder> = Record<never, never>,
  AttributesSpec extends ModelAttributesSpec | undefined = undefined,
  SqlSpec extends SqlStageSpec | undefined = undefined,
  IndexTypes extends IndexTypeMap = Record<never, never>,
  TSpaceId extends string = '<self>',
  Namespace extends string | undefined = string | undefined,
> {
  declare readonly __name: ModelName;
  declare readonly __namespace: Namespace;
  declare readonly __fields: Fields;
  declare readonly __relations: Relations;
  declare readonly __attributes: AttributesSpec;
  declare readonly __sql: SqlSpec;
  declare readonly __indexTypes: IndexTypes;
  declare readonly __spaceId: TSpaceId;
  declare readonly __duplicateNames: ModelDuplicateNames<
    Fields,
    Relations,
    AttributesSpec,
    SqlSpec
  >;
  // `NoInfer` keeps TypeScript from inferring a model from this message when `models` is written inline, which is costly in a large contract.
  declare readonly __viewRefusals: NoInfer<
    ViewRefusals<Fields, Relations, AttributesSpec, SqlSpec>
  >;
  readonly refs: ModelName extends string ? ModelTokenRefs<ModelName, Fields, TSpaceId> : never;

  constructor(
    readonly stageOne: {
      readonly modelName?: ModelName;
      readonly namespace?: Namespace;
      readonly fields: Fields;
      readonly relations: Relations;
    },
    readonly attributesFactory?: StageInput<AttributeContext<Fields>, AttributesSpec>,
    readonly sqlFactory?: StageInput<SqlContext<Fields, IndexTypes>, SqlSpec>,
    readonly spaceId?: TSpaceId,
    readonly tableName?: string,
  ) {
    assertPlainNamedEntries(stageOne.fields, { kind: 'field', modelName: stageOne.modelName });
    assertPlainNamedEntries(stageOne.relations, {
      kind: 'relation',
      modelName: stageOne.modelName,
    });
    const crossSpaceCoordinate =
      spaceId !== undefined
        ? {
            spaceId,
            ...(stageOne.namespace !== undefined ? { namespaceId: stageOne.namespace } : {}),
            ...(tableName !== undefined ? { tableName } : {}),
          }
        : undefined;
    this.refs = blindCast<
      ModelName extends string ? ModelTokenRefs<ModelName, Fields, TSpaceId> : never,
      'conditional generic: stageOne.modelName presence matches ModelName extends string'
    >(
      stageOne.modelName
        ? createModelTokenRefs(stageOne.modelName, stageOne.fields, crossSpaceCoordinate)
        : undefined,
    );
  }

  ref<FieldName extends keyof Fields & string>(
    this: ModelName extends string
      ? ContractModelBuilder<
          ModelName,
          Fields,
          Relations,
          AttributesSpec,
          SqlSpec,
          IndexTypes,
          TSpaceId,
          Namespace
        >
      : never,
    fieldName: FieldName,
  ): TargetFieldRef<ModelName & string, FieldName> {
    const modelName = this.stageOne.modelName;
    if (!modelName) {
      throw contractError(
        'CONTRACT.MODEL_TOKEN_INVALID',
        'Model tokens require model("ModelName", ...) before calling .ref(...)',
      );
    }

    return {
      kind: 'targetFieldRef',
      source: 'token',
      modelName,
      fieldName,
    } as TargetFieldRef<ModelName & string, FieldName>;
  }

  relations<const NextRelations extends Record<string, AnyRelationBuilder>>(
    relations: NextRelations,
  ): ContractModelBuilder<
    ModelName,
    Fields,
    Relations & NextRelations,
    AttributesSpec,
    SqlSpec,
    IndexTypes,
    TSpaceId,
    Namespace
  > {
    assertPlainNamedEntries(relations, { kind: 'relation', modelName: this.stageOne.modelName });
    const duplicateRelationName = findDuplicateRelationName(this.stageOne.relations, relations);
    if (duplicateRelationName) {
      throw contractError(
        'CONTRACT.NAME_DUPLICATE',
        `Model "${this.stageOne.modelName ?? '<anonymous>'}" already defines relation "${duplicateRelationName}".`,
        {
          meta: {
            kind: 'relation',
            name: duplicateRelationName,
            modelName: this.stageOne.modelName,
          },
        },
      );
    }

    return new ContractModelBuilder(
      {
        ...this.stageOne,
        relations: {
          ...this.stageOne.relations,
          ...relations,
        } as Relations & NextRelations,
      },
      this.attributesFactory,
      this.sqlFactory,
      this.spaceId,
      this.tableName,
    );
  }

  attributes<const NextAttributesSpec extends ModelAttributesSpec>(
    specOrFactory: StageInput<AttributeContext<Fields>, NextAttributesSpec>,
  ): [ValidateAttributesStageSpec<Fields, Relations, SqlSpec, NextAttributesSpec>] extends [never]
    ? ContractModelBuilder<
        ModelName,
        Fields,
        Relations,
        never,
        SqlSpec,
        IndexTypes,
        TSpaceId,
        Namespace
      >
    : ContractModelBuilder<
        ModelName,
        Fields,
        Relations,
        NextAttributesSpec,
        SqlSpec,
        IndexTypes,
        TSpaceId,
        Namespace
      > {
    return blindCast<
      never,
      'conditional return type; runtime value is always a valid ContractModelBuilder'
    >(
      new ContractModelBuilder(
        this.stageOne,
        specOrFactory,
        this.sqlFactory,
        this.spaceId,
        this.tableName,
      ),
    );
  }

  sql<const NextSqlSpec extends SqlStageSpec>(
    specOrFactory: StageInput<SqlContext<Fields, IndexTypes>, NextSqlSpec>,
  ): [ValidateSqlStageSpec<Fields, Relations, AttributesSpec, NextSqlSpec>] extends [never]
    ? ContractModelBuilder<
        ModelName,
        Fields,
        Relations,
        AttributesSpec,
        never,
        IndexTypes,
        TSpaceId,
        Namespace
      >
    : ContractModelBuilder<
        ModelName,
        Fields,
        Relations,
        AttributesSpec,
        NextSqlSpec,
        IndexTypes,
        TSpaceId,
        Namespace
      > {
    // Conditional return type cannot be verified by the implementation; the runtime value is always a valid ContractModelBuilder regardless of the validation outcome (validation is type-level only).
    // When specOrFactory is a static object (not a function), extract tableName for the cross-space coordinate.
    const nextTableName =
      typeof specOrFactory !== 'function' ? specOrFactory.table : this.tableName;
    return blindCast<
      never,
      'conditional return type; runtime value is always a valid ContractModelBuilder'
    >(
      new ContractModelBuilder(
        this.stageOne,
        this.attributesFactory,
        specOrFactory,
        this.spaceId,
        nextTableName,
      ),
    );
  }

  buildAttributesSpec(): AttributesSpec {
    if (!this.attributesFactory) {
      return undefined as AttributesSpec;
    }

    return buildStageSpec(this.attributesFactory, {
      fields: createFieldRefs(this.stageOne.fields, this.stageOne.modelName),
      constraints: createAttributeConstraintsDsl() as AttributeContext<Fields>['constraints'],
    });
  }

  buildSqlSpec(): SqlSpec {
    if (!this.sqlFactory) {
      return undefined as SqlSpec;
    }
    return buildStageSpec(this.sqlFactory, {
      cols: createColumnRefs(this.stageOne.fields, this.stageOne.modelName),
      constraints: createSqlConstraintsDsl<IndexTypes>(),
    });
  }
}

type NamedModelTokenShape<
  ModelName extends string = string,
  Fields extends Record<string, ScalarFieldBuilder> = Record<string, ScalarFieldBuilder>,
> = {
  readonly stageOne: {
    readonly modelName?: ModelName;
    readonly fields: Fields;
  };
};

type AnyNamedModelToken = NamedModelTokenShape<string, Record<string, ScalarFieldBuilder>>;

type LazyNamedModelToken<Token extends AnyNamedModelToken = AnyNamedModelToken> = () => Token;

type RelationFieldSelection<FieldName extends string> = FieldName | readonly FieldName[];

type RelationModelName<Target> =
  Target extends NamedModelTokenShape<
    infer ModelName extends string,
    Record<string, ScalarFieldBuilder>
  >
    ? ModelName
    : Target extends () => infer Token
      ? RelationModelName<Token>
      : never;

type RelationSpaceId<Target> = Target extends { readonly __spaceId: infer SpaceId extends string }
  ? SpaceId
  : Target extends () => infer Token
    ? RelationSpaceId<Token>
    : '<self>';

type RelationModelFieldNames<Target> =
  Target extends NamedModelTokenShape<string, infer Fields>
    ? keyof Fields & string
    : Target extends () => infer Token
      ? RelationModelFieldNames<Token>
      : never;

function resolveNamedModelTokenName(token: {
  readonly stageOne: {
    readonly modelName?: string | undefined;
  };
}): string {
  const modelName = token.stageOne.modelName;
  if (!modelName) {
    throw contractError(
      'CONTRACT.MODEL_TOKEN_INVALID',
      'Relation targets require named model tokens. Use model("ModelName", ...) before passing a token to rel.*(...).',
    );
  }
  return modelName;
}

function normalizeRelationModelSource<Token extends AnyNamedModelToken>(
  target: Token | LazyNamedModelToken<Token>,
): RelationModelSource<RelationModelName<Token>>;
function normalizeRelationModelSource<ToModel extends string>(
  target: ToModel,
): RelationModelSource<ToModel>;
function normalizeRelationModelSource(
  target: string | AnyNamedModelToken | LazyNamedModelToken,
): RelationModelSource<string>;
function normalizeRelationModelSource(
  target: string | AnyNamedModelToken | LazyNamedModelToken,
): RelationModelSource<string> {
  if (typeof target === 'string') {
    return {
      kind: 'relationModelName',
      source: 'string',
      modelName: target,
    };
  }

  if (typeof target === 'function') {
    return {
      kind: 'lazyRelationModelName',
      source: 'lazyToken',
      resolve: () => resolveNamedModelTokenName(target()),
    };
  }

  return {
    kind: 'relationModelName',
    source: 'token',
    modelName: resolveNamedModelTokenName(target),
  };
}

/** The adapter's contract contributions: the aggregate overloads it lists. */
export type AdapterContractContributions = { readonly types?: ComponentMetadata['types'] };

export type ContractInput<
  Family extends FamilyPackRef<string> = FamilyPackRef<string>,
  Target extends TargetPackRef<'sql', string> = TargetPackRef<'sql', string>,
  DatabaseTypes extends Record<string, AuthoredStorageTypeInstance> = Record<never, never>,
  Models extends Record<
    string,
    ContractModelBuilder<
      string | undefined,
      Record<string, ScalarFieldBuilder>,
      Record<string, AnyRelationBuilder>,
      ModelAttributesSpec | undefined,
      SqlStageSpec | undefined
    >
  > = Record<never, never>,
  Extensions extends Record<string, ExtensionPackRef<'sql', string>> | undefined = undefined,
> = {
  readonly family: Family;
  readonly target: Target;
  readonly extensions?: Extensions;
  readonly adapter?: AdapterContractContributions;
  /** The capabilities the contract requires: the author's list alone, such as `[...postgres17, ...postgresDriver]`. No component adds to it. */
  readonly requiredCapabilities?: RequiredCapabilities;
  readonly naming?: NamingConfig;
  readonly storageHash?: string;
  readonly foreignKeyDefaults?: ForeignKeyDefaultsState;
  readonly defaultControlPolicy?: ControlPolicy;
  /**
   * Declared namespace coordinates the contract recognises. Per-model
   * `namespace` references must reference an entry in this list (or the
   * Postgres-specific late-binding keyword `unbound`). Reserved values:
   *
   * - `unbound` — the late-binding namespace (the PSL surface uses
   *   `namespace unbound { … }` to opt into it).
   * - `__unspecified__` — parser-synthesised AST bucket for top-level
   *   declarations (not a real namespace).
   *
   * SQLite contracts must declare an empty list (or omit the field) —
   * SQLite has no schema concept and emits unqualified DDL.
   *
   * Populates `SqlStorage.namespaces` together with the
   * {@link ContractInput.createNamespace} factory: each declared name
   * (plus the framework-reserved `UNBOUND_NAMESPACE_ID` sentinel) is
   * resolved through `createNamespace` and stored as the matching slot
   * value. Models reference declared namespaces via their per-model
   * `namespace` coordinate; entries that go unreferenced still occupy a
   * slot so contracts that pre-declare schemas surface them on the live
   * storage walk.
   */
  readonly namespaces?: readonly string[];
  /**
   * Target-supplied factory that materialises a `SqlNamespaceBase` concretion
   * for a declared namespace coordinate. The SQL family layer is
   * target-agnostic and cannot import concretions like
   * `PostgresSchema` or `SqliteUnboundDatabase`; the factory is the
   * seam by which target packs hand the family the right runtime
   * representation.
   *
   * Called once per distinct namespace id discovered in the contract:
   * each entry of {@link ContractInput.namespaces}, every
   * `StorageTable.namespaceId` referenced by a model, and the
   * framework `UNBOUND_NAMESPACE_ID` sentinel (always present so the
   * late-bound slot stays available regardless of authoring choices).
   */
  readonly createNamespace: (input: SqlNamespaceInput) => SqlNamespaceBase;
  /** The database types this contract space registers in `storage.types`, such as an extension's base type. No column references them. */
  readonly databaseTypes?: DatabaseTypes;
  readonly models?: Models;
  /** The codecs of the packs the contract is authored with; a column's database type is its codec's data type's. */
  readonly codecLookup: CodecLookupWithDescriptors;
  /** The data types of the packs the contract is authored with. */
  readonly dataTypeLookup: DataTypeLookup;
  /**
   * Domain enum handles authored via `enumType()`. Each handle lowers to a
   * domain `enum` entry and a storage `valueSet` entry in the target's
   * default namespace. Fields reference the enum via `field.namedType(handle)`.
   */
  readonly enums?: Record<string, import('./enum-type').EnumTypeHandle>;
  /**
   * Author-declared pack-entity handles, lowered by the pack that registered
   * each handle's `entityKind` (through the SQL-family batch lowering hook)
   * into namespace-scoped entry attachments at build time. Generic on
   * purpose — neither this type nor the walk names a specific kind; a handle
   * whose kind no composed pack registers is a build error. This is the only
   * public channel for attaching pack entities.
   */
  readonly entities?: readonly import('@internal/sql-contract/entity-handle-lowering-hook').PackEntityHandle[];
};

export function model<
  const ModelName extends string,
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder> = Record<never, never>,
  const Namespace extends string | undefined = undefined,
>(
  modelName: ModelName,
  input: {
    readonly fields: Fields;
    readonly relations?: Relations;
    readonly namespace?: Namespace;
  },
): ContractModelBuilder<
  ModelName,
  Fields,
  Relations,
  undefined,
  undefined,
  Record<never, never>,
  '<self>',
  NoInfer<Namespace>
>;

export function model<
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder> = Record<never, never>,
  const Namespace extends string | undefined = undefined,
>(input: {
  readonly fields: Fields;
  readonly relations?: Relations;
  readonly namespace?: Namespace;
}): ContractModelBuilder<
  undefined,
  Fields,
  Relations,
  undefined,
  undefined,
  Record<never, never>,
  '<self>',
  NoInfer<Namespace>
>;

export function model<
  const ModelName extends string,
  Fields extends Record<string, ScalarFieldBuilder>,
  Relations extends Record<string, AnyRelationBuilder> = Record<never, never>,
>(
  modelNameOrInput:
    | ModelName
    | {
        readonly fields: Fields;
        readonly relations?: Relations;
        readonly namespace?: string;
      },
  maybeInput?: {
    readonly fields: Fields;
    readonly relations?: Relations;
    readonly namespace?: string;
  },
): ContractModelBuilder<ModelName | undefined, Fields, Relations> {
  const input = typeof modelNameOrInput === 'string' ? maybeInput : modelNameOrInput;

  if (!input) {
    throw contractError(
      'CONTRACT.ARGUMENT_INVALID',
      'model("ModelName", ...) requires a model definition.',
    );
  }

  refusePolymorphismKeys(
    input,
    typeof modelNameOrInput === 'string' ? modelNameOrInput : undefined,
  );

  return new ContractModelBuilder({
    ...(typeof modelNameOrInput === 'string' ? { modelName: modelNameOrInput } : {}),
    ...(input.namespace !== undefined ? { namespace: input.namespace } : {}),
    fields: input.fields,
    relations: (input.relations ?? {}) as Relations,
  });
}

const polymorphismKeys = ['discriminator', 'variants', 'base'] as const;

/** A JavaScript or cast caller can pass the keys a PSL model's polymorphism lowers to; the SQL builder would ignore them and give each variant a table of its own. */
function refusePolymorphismKeys(input: object, modelName: string | undefined): void {
  const key = polymorphismKeys.find((candidate) => Object.hasOwn(input, candidate));
  if (key === undefined) return;
  const call = modelName === undefined ? 'model(...)' : `model("${modelName}")`;
  throw contractError(
    'CONTRACT.VALIDATION_FAILED',
    `${call} was given "${key}", but the SQL TypeScript contract builder cannot declare polymorphism. Declare the model's variants in a PSL schema instead.`,
    { meta: { ...(modelName === undefined ? {} : { modelName }), key } },
  );
}

/**
 * Factory for building a standalone branded extension model handle.
 *
 * Use this instead of `new ContractModelBuilder(…)` when constructing handles
 * for models that live in a foreign contract space (e.g. a Supabase extension
 * model referenced by a user's contract). The `spaceId` brands the returned
 * handle so `refs.<field>.spaceId` carries the foreign space identifier.
 *
 * @param name - The domain model name as declared in the foreign contract
 *   (e.g. `'AuthUser'`, not a bare table alias like `'User'`).
 * @param input.namespace - The namespace within the foreign space (e.g. `'auth'`).
 * @param input.fields - Field definitions (use `field.column(…)`).
 * @param input.table - The physical table name in the foreign schema.
 * @param spaceId - The extension space identifier (e.g. `'supabase'`).
 */
export function extensionModel<
  const ModelName extends string,
  Fields extends Record<string, ScalarFieldBuilder>,
  const TSpaceId extends string,
>(
  name: ModelName,
  input: {
    readonly namespace: string;
    readonly fields: Fields;
    readonly table: string;
  },
  spaceId: TSpaceId,
): ContractModelBuilder<
  ModelName,
  Fields,
  Record<never, never>,
  undefined,
  undefined,
  Record<never, never>,
  TSpaceId
> {
  const builder = new ContractModelBuilder<
    ModelName,
    Fields,
    Record<never, never>,
    undefined,
    undefined,
    Record<never, never>,
    TSpaceId
  >(
    { modelName: name, namespace: input.namespace, fields: input.fields, relations: {} },
    undefined,
    undefined,
    spaceId,
    input.table,
  );
  return builder;
}

/**
 * Narrow shape for detecting a cross-space branded model handle at runtime.
 * `ContractModelBuilder` exposes these fields but `AnyNamedModelToken` does
 * not declare them; this guard bridges the gap without a bare cast.
 */
type CrossSpaceHandle = {
  readonly spaceId: string;
  readonly tableName?: string;
  readonly stageOne: { readonly namespace?: string };
};

export function isCrossSpaceHandle(value: unknown): value is CrossSpaceHandle {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const rec = blindCast<
    Record<PropertyKey, unknown>,
    'object null-check above; property access needed for runtime shape detection'
  >(value);
  return (
    typeof rec['spaceId'] === 'string' &&
    typeof rec['stageOne'] === 'object' &&
    rec['stageOne'] !== null
  );
}

function belongsTo<
  Token extends AnyNamedModelToken,
  const FromField extends string | readonly string[],
  const ToField extends RelationFieldSelection<RelationModelFieldNames<Token>>,
>(
  toModel: Token | LazyNamedModelToken<Token>,
  options: { readonly from: FromField; readonly to: ToField; readonly optional: true },
): RelationBuilder<
  BelongsToRelation<
    RelationModelName<Token>,
    FromField,
    ToField,
    undefined,
    RelationSpaceId<Token>
  > &
    StatedOptional
>;
function belongsTo<
  Token extends AnyNamedModelToken,
  const FromField extends string | readonly string[],
  const ToField extends RelationFieldSelection<RelationModelFieldNames<Token>>,
>(
  toModel: Token | LazyNamedModelToken<Token>,
  options: { readonly from: FromField; readonly to: ToField; readonly optional?: boolean },
): RelationBuilder<
  BelongsToRelation<RelationModelName<Token>, FromField, ToField, undefined, RelationSpaceId<Token>>
>;
function belongsTo<
  ToModel extends string,
  const FromField extends string | readonly string[],
  const ToField extends string | readonly string[],
>(
  toModel: ToModel,
  options: { readonly from: FromField; readonly to: ToField; readonly optional: true },
): RelationBuilder<
  BelongsToRelation<ToModel, FromField, ToField, undefined, '<self>'> & StatedOptional
>;
function belongsTo<
  ToModel extends string,
  const FromField extends string | readonly string[],
  const ToField extends string | readonly string[],
>(
  toModel: ToModel,
  options: { readonly from: FromField; readonly to: ToField; readonly optional?: boolean },
): RelationBuilder<BelongsToRelation<ToModel, FromField, ToField, undefined, '<self>'>>;
function belongsTo(
  toModel: string | AnyNamedModelToken | LazyNamedModelToken,
  options: {
    readonly from: string | readonly string[];
    readonly to: string | readonly string[];
    readonly optional?: boolean;
  },
): RelationBuilder<BelongsToRelation> {
  // F-lazy: when the model is a lazy thunk (() => handle), resolve it before
  // the brand check so cross-space handles passed as lazy tokens are detected.
  // normalizeRelationModelSource still receives the original toModel (which
  // handles both lazy and non-lazy forms correctly for model-name resolution).
  const resolvedModel = typeof toModel === 'function' ? toModel() : toModel;

  // Extract cross-space brand from the handle when it carries a spaceId.
  // ContractModelBuilder exposes spaceId/tableName at runtime even though
  // the AnyNamedModelToken interface does not declare them.
  const crossSpaceCoordinate = isCrossSpaceHandle(resolvedModel)
    ? {
        spaceId: resolvedModel.spaceId,
        ...(resolvedModel.tableName !== undefined ? { tableName: resolvedModel.tableName } : {}),
        ...(resolvedModel.stageOne.namespace !== undefined
          ? { namespaceId: resolvedModel.stageOne.namespace }
          : {}),
      }
    : undefined;

  return new RelationBuilder({
    kind: 'belongsTo',
    toModel: normalizeRelationModelSource(toModel),
    from: options.from,
    to: options.to,
    ...ifDefined('optional', options.optional),
    ...(crossSpaceCoordinate !== undefined ? crossSpaceCoordinate : {}),
  });
}

type ReverseRelationOptions<
  ByField = string | readonly string[],
  LocalField = string | readonly string[],
> = {
  /** The fields of the other model that hold the reference to this one. */
  readonly by: ByField;
  /**
   * The fields of this model that `by` refers to, in the order of `by`. Without it a model stored in a table joins on its primary key, and one read from a view on its unique key, if it has exactly one, on one field.
   */
  readonly localFields?: LocalField;
};

function hasMany<
  Token extends AnyNamedModelToken,
  const ByField extends RelationFieldSelection<RelationModelFieldNames<Token>>,
>(
  toModel: Token | LazyNamedModelToken<Token>,
  options: { readonly by: ByField; readonly localFields?: never },
): RelationBuilder<HasManyRelation<RelationModelName<Token>, ByField>>;
function hasMany<ToModel extends string, const ByField extends string | readonly string[]>(
  toModel: ToModel,
  options: { readonly by: ByField; readonly localFields?: never },
): RelationBuilder<HasManyRelation<ToModel, ByField>>;
function hasMany<
  Token extends AnyNamedModelToken,
  const ByField extends RelationFieldSelection<RelationModelFieldNames<Token>>,
  const LocalField extends string | readonly string[] = never,
>(
  toModel: Token | LazyNamedModelToken<Token>,
  options: ReverseRelationOptions<ByField, LocalField>,
): RelationBuilder<
  HasManyRelation<RelationModelName<Token>, ByField> & JoinsLocalFields<NoInfer<LocalField>>
>;
function hasMany<
  ToModel extends string,
  const ByField extends string | readonly string[],
  const LocalField extends string | readonly string[] = never,
>(
  toModel: ToModel,
  options: ReverseRelationOptions<ByField, LocalField>,
): RelationBuilder<HasManyRelation<ToModel, ByField> & JoinsLocalFields<NoInfer<LocalField>>>;
function hasMany(
  toModel: string | AnyNamedModelToken | LazyNamedModelToken,
  options: ReverseRelationOptions,
): RelationBuilder<HasManyRelation & JoinsLocalFields> {
  return new RelationBuilder({
    kind: 'hasMany',
    toModel: normalizeRelationModelSource(toModel),
    by: options.by,
    ...ifDefined('localFields', options.localFields),
  });
}

function hasOne<
  Token extends AnyNamedModelToken,
  const ByField extends RelationFieldSelection<RelationModelFieldNames<Token>>,
>(
  toModel: Token | LazyNamedModelToken<Token>,
  options: { readonly by: ByField; readonly localFields?: never },
): RelationBuilder<HasOneRelation<RelationModelName<Token>, ByField>>;
function hasOne<ToModel extends string, const ByField extends string | readonly string[]>(
  toModel: ToModel,
  options: { readonly by: ByField; readonly localFields?: never },
): RelationBuilder<HasOneRelation<ToModel, ByField>>;
function hasOne<
  Token extends AnyNamedModelToken,
  const ByField extends RelationFieldSelection<RelationModelFieldNames<Token>>,
  const LocalField extends string | readonly string[] = never,
>(
  toModel: Token | LazyNamedModelToken<Token>,
  options: ReverseRelationOptions<ByField, LocalField>,
): RelationBuilder<
  HasOneRelation<RelationModelName<Token>, ByField> & JoinsLocalFields<NoInfer<LocalField>>
>;
function hasOne<
  ToModel extends string,
  const ByField extends string | readonly string[],
  const LocalField extends string | readonly string[] = never,
>(
  toModel: ToModel,
  options: ReverseRelationOptions<ByField, LocalField>,
): RelationBuilder<HasOneRelation<ToModel, ByField> & JoinsLocalFields<NoInfer<LocalField>>>;
function hasOne(
  toModel: string | AnyNamedModelToken | LazyNamedModelToken,
  options: ReverseRelationOptions,
): RelationBuilder<HasOneRelation & JoinsLocalFields> {
  return new RelationBuilder({
    kind: 'hasOne',
    toModel: normalizeRelationModelSource(toModel),
    by: options.by,
    ...ifDefined('localFields', options.localFields),
  });
}

type ManyToManyOptions<
  Through,
  FromField = string | readonly string[],
  ToField = string | readonly string[],
  LocalField = string | readonly string[],
  TargetField = string | readonly string[],
> = {
  /** The junction: the model whose rows link the two others. */
  readonly through: Through;
  /** The fields of the junction that refer to this model. */
  readonly from: FromField;
  /** The fields of the junction that refer to the target model. */
  readonly to: ToField;
  /**
   * The fields of this model that `from` refers to, in the order of `from`. Without it a model stored in a table joins on its primary key, and one read from a view on its unique key, if it has exactly one, on one field.
   */
  readonly localFields?: LocalField;
  /**
   * The fields of the target model that `to` refers to, in the order of `to`, with the same default as `localFields`. The contract stores their columns in `through.targetColumns`; what it calls `on.targetFields` are the columns of the junction.
   */
  readonly targetFields?: TargetField;
};

function manyToMany<
  ToToken extends AnyNamedModelToken,
  ThroughToken extends AnyNamedModelToken,
  const FromField extends RelationFieldSelection<RelationModelFieldNames<ThroughToken>>,
  const ToField extends RelationFieldSelection<RelationModelFieldNames<ThroughToken>>,
>(
  toModel: ToToken | LazyNamedModelToken<ToToken>,
  options: {
    readonly through: ThroughToken | LazyNamedModelToken<ThroughToken>;
    readonly from: FromField;
    readonly to: ToField;
    readonly localFields?: never;
    readonly targetFields?: never;
  },
): RelationBuilder<
  ManyToManyRelation<
    RelationModelName<ToToken>,
    RelationModelName<ThroughToken>,
    FromField,
    ToField
  >
>;
function manyToMany<
  ToModel extends string,
  ThroughModel extends string,
  const FromField extends string | readonly string[],
  const ToField extends string | readonly string[],
>(
  toModel: ToModel,
  options: {
    readonly through: ThroughModel;
    readonly from: FromField;
    readonly to: ToField;
    readonly localFields?: never;
    readonly targetFields?: never;
  },
): RelationBuilder<ManyToManyRelation<ToModel, ThroughModel, FromField, ToField>>;
function manyToMany<
  ToToken extends AnyNamedModelToken,
  ThroughToken extends AnyNamedModelToken,
  const FromField extends RelationFieldSelection<RelationModelFieldNames<ThroughToken>>,
  const ToField extends RelationFieldSelection<RelationModelFieldNames<ThroughToken>>,
  const LocalField extends string | readonly string[] = never,
  const TargetField extends RelationFieldSelection<RelationModelFieldNames<ToToken>> = never,
>(
  toModel: ToToken | LazyNamedModelToken<ToToken>,
  options: ManyToManyOptions<
    ThroughToken | LazyNamedModelToken<ThroughToken>,
    FromField,
    ToField,
    LocalField,
    TargetField
  >,
): RelationBuilder<
  ManyToManyRelation<
    RelationModelName<ToToken>,
    RelationModelName<ThroughToken>,
    FromField,
    ToField
  > &
    JoinsLocalFields<NoInfer<LocalField>> &
    JoinsTargetFields<NoInfer<TargetField>>
>;
function manyToMany<
  ToModel extends string,
  ThroughModel extends string,
  const FromField extends string | readonly string[],
  const ToField extends string | readonly string[],
  const LocalField extends string | readonly string[] = never,
  const TargetField extends string | readonly string[] = never,
>(
  toModel: ToModel,
  options: ManyToManyOptions<ThroughModel, FromField, ToField, LocalField, TargetField>,
): RelationBuilder<
  ManyToManyRelation<ToModel, ThroughModel, FromField, ToField> &
    JoinsLocalFields<NoInfer<LocalField>> &
    JoinsTargetFields<NoInfer<TargetField>>
>;
function manyToMany(
  toModel: string | AnyNamedModelToken | LazyNamedModelToken,
  options: ManyToManyOptions<string | AnyNamedModelToken | LazyNamedModelToken>,
): RelationBuilder<ManyToManyRelation & JoinsLocalFields & JoinsTargetFields> {
  return new RelationBuilder({
    kind: 'manyToMany',
    toModel: normalizeRelationModelSource(toModel),
    through: normalizeRelationModelSource(options.through),
    from: options.from,
    to: options.to,
    ...ifDefined('localFields', options.localFields),
    ...ifDefined('targetFields', options.targetFields),
  });
}

export const rel = {
  belongsTo,
  hasMany,
  hasOne,
  manyToMany,
};

export const field = {
  column: columnField,
  namedType: namedTypeField,
};

export function isContractInput(value: unknown): value is ContractInput {
  if (typeof value !== 'object' || value === null || !('target' in value) || !('family' in value)) {
    return false;
  }
  const target = (value as { target: unknown }).target;
  const family = (value as { family: unknown }).family;
  return (
    typeof target === 'object' &&
    target !== null &&
    'kind' in target &&
    target.kind === 'target' &&
    typeof family === 'object' &&
    family !== null &&
    'kind' in family &&
    family.kind === 'family'
  );
}

function isRelationFieldArray(value: string | readonly string[]): value is readonly string[] {
  return Array.isArray(value);
}

export function normalizeRelationFieldNames(value: string | readonly string[]): readonly string[] {
  if (isRelationFieldArray(value)) {
    return value;
  }
  return [value];
}

export function resolveRelationModelName(value: RelationModelSource<string>): string {
  switch (value.kind) {
    case 'lazyRelationModelName':
      return value.resolve();
    case 'relationModelName':
      return value.modelName;
    default: {
      const later: FutureCase = value.kind;
      throw new InvariantError(`A relation names its model in a form of kind "${later}".`);
    }
  }
}

export function applyNaming(name: string, strategy: NamingStrategy | undefined): string {
  if (!strategy || strategy === 'identity') {
    return name;
  }

  let result = '';
  for (let index = 0; index < name.length; index += 1) {
    const char = name[index];
    if (!char) continue;
    const lower = char.toLowerCase();
    const isUpper = char !== lower;
    if (isUpper && index > 0) {
      const prev = name[index - 1];
      const next = name[index + 1];
      const prevIsLower = !!prev && prev === prev.toLowerCase();
      const nextIsLower = !!next && next === next.toLowerCase();
      if (prevIsLower || nextIsLower) {
        result += '_';
      }
    }
    result += lower;
  }
  return result;
}

export type FieldStateOf<T> = T extends ScalarFieldBuilder<infer State> ? State : never;
export type RelationStateOf<T> = T extends RelationBuilder<infer State> ? State : never;

export type ModelFieldsOf<T> =
  T extends ContractModelBuilder<
    string | undefined,
    infer Fields,
    Record<string, AnyRelationBuilder>,
    ModelAttributesSpec | undefined,
    SqlStageSpec | undefined
  >
    ? Fields
    : never;

export type ModelRelationsOf<T> =
  T extends ContractModelBuilder<
    string | undefined,
    Record<string, ScalarFieldBuilder>,
    infer Relations,
    ModelAttributesSpec | undefined,
    SqlStageSpec | undefined
  >
    ? Relations
    : never;

export type ModelAttributesOf<T> =
  T extends ContractModelBuilder<
    string | undefined,
    Record<string, ScalarFieldBuilder>,
    Record<string, AnyRelationBuilder>,
    infer AttributesSpec,
    SqlStageSpec | undefined
  >
    ? AttributesSpec
    : undefined;

export type ModelSqlOf<T> =
  T extends ContractModelBuilder<
    string | undefined,
    Record<string, ScalarFieldBuilder>,
    Record<string, AnyRelationBuilder>,
    ModelAttributesSpec | undefined,
    infer SqlSpec
  >
    ? SqlSpec
    : undefined;

export type IdFieldNames<T> =
  T extends IdConstraint<infer FieldNames> ? FieldNames : readonly string[];

export type AttributeStageIdFieldNames<T> = T extends { readonly id?: infer I }
  ? I extends IdConstraint
    ? IdFieldNames<I>
    : undefined
  : undefined;
