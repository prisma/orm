import type { Contract } from '@prisma/orm-postgres/static';

export interface Overlay {
  readonly markerHash: string;
}

export function overlayOf(contract: Contract): Overlay {
  return { markerHash: contract.storage.storageHash };
}
