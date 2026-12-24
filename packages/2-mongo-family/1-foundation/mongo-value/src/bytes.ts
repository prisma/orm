export function base64Of(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
}

/** The bytes of base64 text, or `undefined` for text `base64Of` does not write. */
export function bytesOfBase64(text: string): Uint8Array | undefined {
  try {
    const decoded = atob(text);
    if (btoa(decoded) !== text) return undefined;
    return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/** The bytes a `Binary` holds, whose buffer can be longer than its content. */
export function bytesOfBinary(value: object): Uint8Array | undefined {
  const buffer: unknown = Reflect.get(value, 'buffer');
  const length: unknown = Reflect.get(value, 'position');
  if (!(buffer instanceof Uint8Array)) return undefined;
  return typeof length === 'number' ? buffer.subarray(0, length) : buffer;
}
