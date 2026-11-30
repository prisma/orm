import { execa } from 'execa';

export async function signedHash(): Promise<string | undefined> {
  const { stdout } = await execa('prisma', ['db', 'verify', '--marker-only', '--json']);
  const result = JSON.parse(stdout);
  if (result.mode !== 'marker-only') throw new Error('unexpected mode');
  return result.marker?.storageHash;
}

export function expectMigrated(result: unknown, hash: string): void {
  expect(result).toMatchObject({ ok: true, markerHash: hash, perSpace: [{ marker: { storageHash: hash } }] });
}
