import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { ensurePromiseWithResolvers } from './promise-with-resolvers'

type Resolvers = {
  promise: Promise<unknown>
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

const builtIn = Object.getOwnPropertyDescriptor(Promise, 'withResolvers')

function getWithResolvers(): (this: unknown) => Resolvers {
  return Object.getOwnPropertyDescriptor(Promise, 'withResolvers')!.value
}

afterEach(() => {
  Reflect.deleteProperty(Promise, 'withResolvers')
  if (builtIn) {
    Object.defineProperty(Promise, 'withResolvers', builtIn)
  }
})

test('keeps a function that is already there', () => {
  const existing = () => {}
  Object.defineProperty(Promise, 'withResolvers', { value: existing, configurable: true })

  ensurePromiseWithResolvers()

  expect(getWithResolvers()).toBe(existing)
})

describe('when the runtime has no Promise.withResolvers', () => {
  beforeEach(() => {
    Reflect.deleteProperty(Promise, 'withResolvers')
    ensurePromiseWithResolvers()
  })

  test('returns a promise with the functions that settle it', async () => {
    const withResolvers = getWithResolvers()

    const resolved = withResolvers.call(Promise)
    resolved.resolve('value')
    await expect(resolved.promise).resolves.toBe('value')

    const rejected = withResolvers.call(Promise)
    rejected.reject(new Error('reason'))
    await expect(rejected.promise).rejects.toThrow('reason')
  })

  test('has the property attributes, name and length of the built-in function', () => {
    expect(Object.getOwnPropertyDescriptor(Promise, 'withResolvers')).toMatchObject({
      configurable: true,
      enumerable: false,
      writable: true,
    })
    expect(getWithResolvers().name).toBe('withResolvers')
    expect(getWithResolvers().length).toBe(0)
  })

  test('uses the constructor it is called on, and cannot be a constructor itself', () => {
    class CustomPromise<T> extends Promise<T> {}
    const withResolvers = getWithResolvers()

    expect(withResolvers.call(CustomPromise).promise).toBeInstanceOf(CustomPromise)
    expect(() => withResolvers.call(undefined)).toThrow(TypeError)
    expect(() => Reflect.construct(withResolvers, [])).toThrow(TypeError)
  })
})
