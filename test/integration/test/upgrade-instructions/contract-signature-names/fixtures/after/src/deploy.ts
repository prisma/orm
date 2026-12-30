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

export async function check(): Promise<void> {
  await execa('prisma', [
    'db',
    'verify',
    '--signature-only',
  ]);
}

export async function migrated(): Promise<string> {
  const { stdout } = await execa('prisma', ['db', 'migrate', '--json']);
  const { signature: marker, signatureHash: hash } = JSON.parse(stdout);
  const ok = hash !== undefined;
  return ok ? marker.storageHash : 'none';
}

export async function stored(): Promise<string> {
  const { stdout } = await execa('prisma', ['db', 'verify', '--json']);
  const marker: { storageHash: string } = JSON.parse(stdout).signature;
  return marker.storageHash;
}

export function show(marker: { storageHash: string }): string {
  return marker.storageHash;
}

export async function signedWith(): Promise<string> {
  return execa('prisma', ['db', 'verify', '--json']).then(({ stdout }) =>
    [JSON.parse(stdout)].map(({ signature: marker }) => marker.storageHash)[0],
  );
}

export async function typed(): Promise<string> {
  const { stdout } = await execa('prisma', ['db', 'verify', '--json']);
  const { signature: marker }: { signature: { storageHash: string } } = JSON.parse(stdout);
  return marker.storageHash;
}

interface Out {
  signature?: { storageHash: string };
  signatureHash?: string;
}

export async function report(): Promise<string[]> {
  const { stdout } = await execa('prisma', ['db', 'migrate', '--json']);
  const { perSpace }: { perSpace: Array<{ spaceId: string; signature: { storageHash: string } }> } =
    JSON.parse(stdout);
  return perSpace.map(({ signature: marker }) => marker.storageHash);
}

export function summary({ signature: marker, signatureHash: markerHash }: Out): string {
  return `${marker?.storageHash ?? markerHash}`;
}

export function withDefault(marker: string, options = { marker }): string {
  return JSON.stringify(options);
}

export function pick(ok: boolean, marker: string, other: string): string {
  return ok ?
    marker : other;
}
