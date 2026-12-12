function acceptsGzip(acceptEncoding) {
  let allowsWildcard = false;
  for (const entry of acceptEncoding.toLowerCase().split(',')) {
    const [encoding, quality] = entry.trim().split(/\s*;\s*/, 2);
    const acceptable = quality === undefined || /^q=(?:0\.\d*[1-9]\d*|1(?:\.0*)?)$/.test(quality);
    if (encoding === 'gzip') return acceptable;
    if (encoding === '*') allowsWildcard = acceptable;
  }
  return allowsWildcard;
}

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  if (url.hostname !== 'myaiphotoshoot.com' || url.pathname !== '/' ||
      !['GET', 'HEAD'].includes(request.method) || request.headers.has('range')) return next();

  // Cloudflare can normalize the forwarded header. Prefer what the visitor sent.
  const acceptEncoding = request.cf?.clientAcceptEncoding ?? request.headers.get('accept-encoding') ?? '';
  if (!acceptsGzip(acceptEncoding)) return next();

  const assetUrl = new URL('/landing-homepage.html.gz', url);
  const assetHeaders = new Headers(request.headers);
  assetHeaders.set('accept-encoding', 'identity');

  try {
    const asset = await env.ASSETS.fetch(new Request(assetUrl, { method: request.method, headers: assetHeaders }));
    if (asset.status === 304 ||
        (asset.status === 200 && asset.headers.get('content-type') === 'application/gzip' &&
         !asset.headers.has('content-encoding'))) {
      const headers = new Headers(asset.headers);
      headers.set('content-type', 'text/html; charset=utf-8');
      headers.set('vary', 'Accept-Encoding');
      headers.delete('x-robots-tag');
      // The homepage's static _headers rule does not match the compressed asset.
      headers.append('link', '</images/hero-ai-portrait-triptych.webp>; rel=preload; as=image');
      if (asset.status === 200) headers.set('content-encoding', 'gzip');
      // The build already compressed the body, so Workers must send these bytes as-is.
      return new Response(asset.body, { status: asset.status, headers, encodeBody: 'manual' });
    }

    console.error('Precompressed Landing homepage unavailable', { status: asset.status });
  } catch (error) {
    console.error('Precompressed Landing homepage fetch failed', error);
  }
  return next();
}
