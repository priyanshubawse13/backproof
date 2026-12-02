// Shareable links: the strategy and settings live in the URL fragment, so they
// are never sent to any server. Data isn't embedded — Binance datasets are
// re-fetched by symbol/interval; uploaded CSVs stay on the author's device.

export interface ShareState {
  src: string;
  capital?: number;
  fee?: number;
  slip?: number;
  symbol?: string;
  interval?: string;
}

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeShare(state: ShareState): string {
  return `#s=${toBase64Url(JSON.stringify(state))}`;
}

export function decodeShare(hash: string): ShareState | null {
  const m = /[#&]s=([A-Za-z0-9_-]+)/.exec(hash);
  if (!m) return null;
  try {
    const obj = JSON.parse(fromBase64Url(m[1]));
    if (typeof obj?.src !== 'string' || obj.src.length > 20000) return null;
    return obj as ShareState;
  } catch {
    return null;
  }
}

export const storage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private mode / quota — non-essential */
    }
  },
};
