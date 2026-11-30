export function isPrismaBug(error: Error): boolean {
  return 'isPrismaInvariantError' in error || error.name === 'InvariantError';
}
