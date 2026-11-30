export class InternalError extends Error {
  override name = 'InternalError';
}

export function status(error: Error): number {
  return error.name === 'InternalError' ? 500 : 400;
}
