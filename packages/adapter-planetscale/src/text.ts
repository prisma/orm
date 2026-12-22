/** https://github.com/planetscale/database-js/blob/v1.19.0/src/text.ts */

const decoder = new TextDecoder('utf-8')

export function decodeUtf8(text): string {
  return text ? decoder.decode(uint8Array(text)) : ''
}

export function uint8Array(text): Uint8Array {
  const result = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    result[i] = text.charCodeAt(i)
  }
  return result
}
