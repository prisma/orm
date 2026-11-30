import { execa } from 'execa';

export async function signedHash(): Promise<string | undefined> {
  const { stdout } = await execa('prisma', ['db', 'verify', '--signature-only', '--json']);
  const result = JSON.parse(stdout);
  if (result.mode !== 'signature-only') throw new Error('unexpected mode');
  return result.signature?.storageHash;
}

export function expectMigrated(result: unknown, hash: string): void {
  expect(result).toMatchObject({ ok: true, signatureHash: hash, perSpace: [{ signature: { storageHash: hash } }] });
}
