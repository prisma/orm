import { ContractMarkerRecord, contractHashAtMarker } from '@prisma/orm-toolchain/migration-tools/aggregate';

export const hash = (record: ContractMarkerRecord) => contractHashAtMarker(record);
