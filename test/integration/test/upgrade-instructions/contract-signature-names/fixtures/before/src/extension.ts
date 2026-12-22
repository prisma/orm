import type { MarkerDestination, SpaceSignature } from '@prisma/orm-framework/components/control';
import { VERIFY_CODE_HASH_MISMATCH } from '@prisma/orm-framework/components/control';
import type { ContractMarkerRecord } from '@prisma/orm-framework/contract';
import { errorHashMismatch } from '@prisma/orm-framework/errors';
import type { SqlControlAdapter } from '@prisma/orm-family-sql/control';
import { withMarkerLock } from '@prisma/orm-target-mysql/target/marker-lock';

export class Adapter {
  readonly markerLocation = 'my_signatures';

  async readMarker(space: string): Promise<ContractMarkerRecord | null> {
    return withMarkerLock(this.driver, async () => this.read(space));
  }

  async initMarker(destination: MarkerDestination): Promise<SpaceSignature[]> {
    return this.write(destination);
  }
}

export class PlainAdapter {
  markerLocation = 'my_signatures';

  readAllMarkers = async (): Promise<ReadonlyMap<string, ContractMarkerRecord>> => new Map();
}

export type Reader = Pick<SqlControlAdapter<'postgres'>, 'readMarker' | 'readAllMarkers'>;
export type ReadOne = SqlControlAdapter<'postgres'>['readMarker'];

export function mismatch(code: string): Error | undefined {
  return code === VERIFY_CODE_HASH_MISMATCH ? errorHashMismatch() : undefined;
}

export class TypedAdapter extends Map<string, { readonly hash: string }> {
  markerLocation = 'typed_signatures';
}
