const DEFAULT_SYSTEM_IMAGES_ORIGIN = 'https://system-images.b-cdn.net';

function presetVideoOrigins() {
  const configuredCdn = process.env.BUNNY_SYSTEM_IMAGES_CDN_URL?.trim();
  if (!configuredCdn) return [DEFAULT_SYSTEM_IMAGES_ORIGIN];

  const url = URL.parse(configuredCdn);
  if (!url || url.protocol !== 'https:' || url.username || url.password
    || !/^[a-z0-9.-]+$/.test(url.hostname)) {
    throw new Error('BUNNY_SYSTEM_IMAGES_CDN_URL must be an HTTPS CDN URL without credentials');
  }

  return url.origin === DEFAULT_SYSTEM_IMAGES_ORIGIN
    ? [DEFAULT_SYSTEM_IMAGES_ORIGIN]
    : [DEFAULT_SYSTEM_IMAGES_ORIGIN, url.origin];
}

module.exports = { presetVideoOrigins };
