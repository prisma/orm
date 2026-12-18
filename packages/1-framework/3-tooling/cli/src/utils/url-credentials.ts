const MASK = '****';
const URL_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const URL_USERINFO = /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/?#\s]+)@/g;
const PASSWORD_QUERY_PARAMETER = /([?&][^=&#\s]*password[^=&#\s]*=)([^&#\s]*)/gi;

interface UrlUserinfo {
  readonly username: string;
  readonly password: string;
}

export function hasUrlScheme(text: string): boolean {
  return URL_SCHEME.test(text);
}

/**
 * Masks the userinfo and any password query parameter of every URL in `text`, without parsing
 * hosts. The masked form matches what `new URL` gives when its username and password are set to
 * `****`.
 */
export function redactUrlCredentials(text: string): string {
  return text
    .replace(
      URL_USERINFO,
      (_match, scheme: string, userinfo: string) =>
        `${scheme}${maskUserinfo(splitUserinfo(userinfo))}@`,
    )
    .replace(PASSWORD_QUERY_PARAMETER, `$1${MASK}`);
}

function splitUserinfo(userinfo: string): UrlUserinfo {
  const colon = userinfo.indexOf(':');
  if (colon === -1) {
    return { username: userinfo, password: '' };
  }
  return { username: userinfo.slice(0, colon), password: userinfo.slice(colon + 1) };
}

function maskUserinfo({ username, password }: UrlUserinfo): string {
  return `${username ? MASK : ''}${password ? `:${MASK}` : ''}`;
}
