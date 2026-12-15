import { ContractSignatureRecord, contractHashAtMarker } from '@prisma/orm-toolchain/migration-tools/aggregate';

export const hash = (record: ContractSignatureRecord) => contractHashAtMarker(record);
