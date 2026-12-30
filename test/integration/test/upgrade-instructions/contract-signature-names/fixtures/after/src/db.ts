import { postgres } from '@prisma/orm-postgres/runtime';
import { supabase } from '@prisma/orm-extension-supabase/runtime';
import type { VerifyContractSignatureOption } from '@prisma/orm-family-sql/runtime';
import { contract } from './contract';

const check: VerifyContractSignatureOption = false;

export const db = postgres({ contract, url: process.env['DATABASE_URL'], verifyContractSignature: check });
export const admin = supabase({ contract, url: process.env['SUPABASE_URL'], jwtSecret: 'secret', verifyContractSignature: false });

export const isSignatureWarning = (event: { scope: string }): boolean =>
  event.scope === 'contract-signature-verification';
