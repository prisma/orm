import { type ContractMarkerRow } from '@prisma/orm-family-sql/family';
import { parseContractSignatureRow } from '@prisma/orm-family-sql/family/verify';

export const read = (row: unknown): ContractMarkerRow => parseContractSignatureRow(row);
