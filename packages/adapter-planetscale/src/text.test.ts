import { expect, test } from 'vitest'

import { decodeUtf8 } from './text'

test('decodes multibyte JSON from a PlanetScale binary string', () => {
  const json = '{"text":"中文 ’ 🎉"}'
  const binary = String.fromCharCode(...new TextEncoder().encode(json))
  expect(decodeUtf8(binary)).toBe(json)
})
