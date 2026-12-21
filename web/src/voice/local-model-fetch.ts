/** Restrict speech model requests to pinned, same-origin assets. */
export function createLocalSpeechModelFetch(options: {
  origin: string;
  basePath: string;
  revision: string;
  assets: readonly string[];
  token: () => string | null | undefined;
  fetch: typeof fetch;
}): typeof fetch {
  const base = options.basePath;
  const pinned = `${base}${options.revision}/`;
  const allowed = new Set(options.assets);
  return async (input, init) => {
    const token = options.token();
    if (typeof token !== 'string' || token.length < 32 || token.length > 512) throw new Error('VOICE_MODEL_REQUEST_DENIED');
    let url: URL;
    try { url = new URL(input instanceof Request ? input.url : String(input), options.origin); }
    catch { throw new Error('VOICE_MODEL_REQUEST_DENIED'); }
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (url.origin !== options.origin || url.username || url.password || url.search || url.hash || method !== 'GET')
      throw new Error('VOICE_MODEL_REQUEST_DENIED');
    const asset = url.pathname.startsWith(pinned) ? url.pathname.slice(pinned.length)
      : url.pathname.startsWith(base) ? url.pathname.slice(base.length) : '';
    if (!allowed.has(asset)) throw new Error('VOICE_MODEL_REQUEST_DENIED');
    url.pathname = pinned + asset;
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    headers.set('Authorization', `Bearer ${token}`);
    // Preserve Request options such as its cancellation signal when rewriting the URL.
    const request = input instanceof Request ? new Request(url, input) : url;
    return options.fetch(request, { ...init, method: 'GET', headers, redirect: 'error', credentials: 'same-origin' });
  };
}
