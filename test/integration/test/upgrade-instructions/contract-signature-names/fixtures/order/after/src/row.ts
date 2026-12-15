import { type ContractSignatureRow } from '@prisma/orm-family-sql/family';
import { parseContractSignatureRow } from '@prisma/orm-family-sql/family/verify';

export const read = (row: unknown): ContractSignatureRow => parseContractSignatureRow(row);
