export function isPrismaBug(error: Error): boolean {
  return 'isPrismaInternalError' in error || error.name === 'InternalError';
}
