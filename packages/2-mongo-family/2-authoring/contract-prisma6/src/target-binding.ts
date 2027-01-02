import type { TargetPackRef } from '@internal/framework-components/components';

/** Everything the Mongo target supplies to the Prisma 6 schema reader. */
export interface Prisma6TargetBinding {
  readonly target: TargetPackRef<'mongo', string>;
  /** The datasource `provider` values the target reads; messages name the first. */
  readonly providers: readonly [string, ...string[]];
  /** The codec each Prisma 6 scalar type maps to. `String` and `Int` also type enums. */
  readonly scalarCodecIds: Readonly<Record<string, string>> & {
    readonly String: string;
    readonly Int: string;
    readonly DateTime: string;
  };
  /** The codec each native type selects, keyed by scalar type and then by native type (`db.Int`). A native type missing here is not supported. */
  readonly nativeTypeCodecIds: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** The codec for any stored value, which an `Unsupported("...")` field gets. */
  readonly unsupportedTypeCodecId: string;
}
