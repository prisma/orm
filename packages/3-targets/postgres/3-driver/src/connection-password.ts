export type PostgresPassword = string | (() => string | Promise<string>);

export function whatwgUrlOf(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    const withHost = url.replace(/^([^:/?#]+:\/\/[^/?#]*@)(\/|$|\?|#)/, '$1localhost$2');
    try {
      return new URL(withHost);
    } catch {
      return undefined;
    }
  }
}

export function urlHasPassword(url: string): boolean {
  const parsed = whatwgUrlOf(url);
  return (
    parsed !== undefined &&
    (parsed.password !== '' || (parsed.searchParams.get('password') ?? '') !== '')
  );
}
