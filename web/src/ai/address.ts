/** The address as it is stored, without what people copy along; null for one that cannot be used. */
export function readAddress(text: string): string | null {
  const trimmed = text.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  // The key must not go through the network in the open; a program on this very device is no network.
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLocal) ? trimmed : null;
}
