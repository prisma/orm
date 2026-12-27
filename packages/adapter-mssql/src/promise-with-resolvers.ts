/**
 * Adds the standard `Promise.withResolvers` to the process if the runtime does not have it.
 */
// `mssql` installs `tedious` 20, which calls this function to connect. Node.js has it from version 22, and Prisma 7
// supports Node.js 20. Remove this when support for Node.js 20 ends.
export function ensurePromiseWithResolvers(): void {
  if ('withResolvers' in Promise) {
    return
  }

  // A method, so that it can't be called with `new`, like the built-in function.
  const source = {
    withResolvers<T>(this: PromiseConstructor) {
      let resolve!: (value: T | PromiseLike<T>) => void
      let reject!: (reason?: unknown) => void
      const promise = new this<T>((res, rej) => {
        resolve = res
        reject = rej
      })
      return { promise, resolve, reject }
    },
  }

  Object.defineProperty(Promise, 'withResolvers', {
    ...Object.getOwnPropertyDescriptor(source, 'withResolvers'),
    enumerable: false,
  })
}
