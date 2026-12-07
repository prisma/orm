import type { Contract } from '@prisma/orm-postgres/static';

export interface Overlay {
  readonly signatureHash: string;
}

export function overlayOf(contract: Contract): Overlay {
  return { signatureHash: contract.storage.storageHash };
}
