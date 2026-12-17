import type { ContractSignatureRecord as ContractMarkerRow } from '@prisma/orm-family-sql/family';

export const rowOf = (record: ContractMarkerRow) => record;
