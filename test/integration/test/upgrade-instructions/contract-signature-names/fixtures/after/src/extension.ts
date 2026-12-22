import type { ContractSignatureDestination, SpaceSignOutcome } from '@prisma/orm-framework/components/control';
import { VERIFY_CODE_SIGNATURE_MISMATCH } from '@prisma/orm-framework/components/control';
import type { ContractSignatureRecord } from '@prisma/orm-framework/contract';
import { errorSignatureMismatch } from '@prisma/orm-framework/errors';
import type { SqlControlAdapter } from '@prisma/orm-family-sql/control';
import { withSignatureLock } from '@prisma/orm-target-mysql/target/signature-lock';

export class Adapter {
  readonly signatureLocation = 'my_signatures';

  async readSignature(space: string): Promise<ContractSignatureRecord | null> {
    return withSignatureLock(this.driver, async () => this.read(space));
  }

  async initSignature(destination: ContractSignatureDestination): Promise<SpaceSignOutcome[]> {
    return this.write(destination);
  }
}

export class PlainAdapter {
  signatureLocation = 'my_signatures';

  readAllSignatures = async (): Promise<ReadonlyMap<string, ContractSignatureRecord>> => new Map();
}

export type Reader = Pick<SqlControlAdapter<'postgres'>, 'readSignature' | 'readAllSignatures'>;
export type ReadOne = SqlControlAdapter<'postgres'>['readSignature'];

export function mismatch(code: string): Error | undefined {
  return code === VERIFY_CODE_SIGNATURE_MISMATCH ? errorSignatureMismatch() : undefined;
}

export class TypedAdapter extends Map<string, { readonly hash: string }> {
  signatureLocation = 'typed_signatures';
}
