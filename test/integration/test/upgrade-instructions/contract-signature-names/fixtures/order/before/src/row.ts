import { type ContractMarkerRow, parseContractMarkerRow } from '@prisma/orm-family-sql/family';

export const read = (row: unknown): ContractMarkerRow => parseContractMarkerRow(row);
