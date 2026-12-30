import { postgres } from '@prisma/orm-postgres/runtime';
import { supabase } from '@prisma/orm-extension-supabase/runtime';
import type { VerifyMarkerOption } from '@prisma/orm-family-sql/runtime';
import { contract } from './contract';

const check: VerifyMarkerOption = false;

export const db = postgres({ contract, url: process.env['DATABASE_URL'], verifyMarker: check });
export const admin = supabase({ contract, url: process.env['SUPABASE_URL'], jwtSecret: 'secret', verifyMarker: false });

export const isSignatureWarning = (event: { scope: string }): boolean =>
  event.scope === 'marker-verification';
