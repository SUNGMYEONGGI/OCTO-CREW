// Both the renderer and the network boundary accept only HTTPS DNS names.
export function previewUrl(raw: string): URL | null {
  if (typeof raw !== 'string' || raw.length > 2048 || !/^https:\/\//i.test(raw) || /[\s\\\x00-\x1f]/.test(raw)) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.username || url.password || url.port || url.hostname.length > 253) return null;
  const parts = url.hostname.split('.');
  if (parts.length < 2 || parts.some(p => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p))) return null;
  if (/^(?:\d+|localhost|local|localdomain|lan|home|internal|intranet|arpa|onion|invalid|test|example)$/.test(parts.at(-1)!)) return null;
  url.hash = '';
  return url;
}
