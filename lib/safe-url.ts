import { isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';
import { Agent } from 'undici';

type AddressRecord = { address: string; family: number };
type SafeFetchOptions = {
  signal?: AbortSignal;
  lookup?: (hostname: string) => Promise<AddressRecord[]>;
  fetchImpl?: typeof fetch;
  maxRedirects?: number;
  timeoutMs?: number;
};

const publicAgent = new Agent({
  connect: {
    lookup: (hostname, options, callback) => {
      void dnsLookup(hostname, { all: true, verbatim: true }).then((records) => {
        if (!records.length || records.some((record) => !isPublicIp(record.address))) {
          callback(Object.assign(new Error('Website host must resolve only to public addresses.'), { code: 'EACCES' }), '');
          return;
        }
        if (options.all) callback(null, records);
        else callback(null, records[0].address, records[0].family);
      }).catch(() => callback(Object.assign(new Error('Website host could not be safely resolved.'), { code: 'EACCES' }), ''));
    },
  },
});

function ipv4IsPublic(address: string): boolean {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0)
    || (a === 192 && b === 0 && c === 2)
    || (a === 192 && b === 88 && c === 99)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
    || (a === 255 && b === 255 && c === 255));
}

function ipv6Parts(address: string): number[] | null {
  const noZone = address.split('%')[0];
  if (!noZone.includes(':')) return null;
  const [leftRaw, rightRaw = ''] = noZone.split('::');
  const parse = (section: string) => section ? section.split(':').map((part) => parseInt(part || '0', 16)) : [];
  const left = parse(leftRaw);
  const right = parse(rightRaw);
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (!noZone.includes('::') && missing !== 0)) return null;
  return [...left, ...Array(missing).fill(0), ...right];
}

function isPublicIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return ipv4IsPublic(address);
  if (family !== 6) return false;
  const parts = ipv6Parts(address);
  if (!parts) return false;
  if (parts.slice(0, 5).every((part) => part === 0) && parts[5] === 0xffff) {
    return ipv4IsPublic(`${parts[6] >> 8}.${parts[6] & 255}.${parts[7] >> 8}.${parts[7] & 255}`);
  }
  // Accept global unicast (2000::/3), excluding documentation and transition ranges.
  return (parts[0] & 0xe000) === 0x2000
    && !(parts[0] === 0x2001 && parts[1] === 0x0db8)
    && !(parts[0] === 0x2001 && parts[1] === 0x0000)
    && !(parts[0] === 0x2002);
}

async function validatePublicUrl(value: string, lookup: NonNullable<SafeFetchOptions['lookup']>): Promise<URL> {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error('Only a public website URL can be fetched.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Only a public HTTP or HTTPS website URL can be fetched.');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Only a public website URL can be fetched.');
  }

  const family = isIP(hostname);
  let records: AddressRecord[];
  try {
    records = family ? [{ address: hostname, family }] : await lookup(hostname);
  } catch {
    throw new Error('The website host could not be safely resolved.');
  }
  if (!records.length || records.some((record) => !isPublicIp(record.address))) {
    throw new Error('The website host must resolve only to public addresses.');
  }
  return url;
}

export async function fetchPublicUrl(value: string, options: SafeFetchOptions = {}): Promise<Response> {
  const lookup = options.lookup ?? (async (hostname) => dnsLookup(hostname, { all: true, verbatim: true }));
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxRedirects = options.maxRedirects ?? 5;
  const timeoutMs = options.timeoutMs ?? 10000;
  const signal=AbortSignal.any([AbortSignal.timeout(timeoutMs),...(options.signal ? [options.signal] : [])]);
  let url = await validatePublicUrl(value, lookup);

  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    const init: RequestInit & { dispatcher?: Agent } = {
      redirect: 'manual',
      signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; LeadHunter/1.0)',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
    };
    if (fetchImpl === fetch) init.dispatcher = publicAgent;
    const response = await fetchImpl(url.toString(), init);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location || redirects === maxRedirects) throw new Error('Website redirected too many times.');
    url = await validatePublicUrl(new URL(location, url).toString(), lookup);
  }
  throw new Error('Website redirected too many times.');
}

export async function readBoundedText(response: Response, maxBytes = 2 * 1024 * 1024): Promise<string> {
  const announcedLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(announcedLength) && announcedLength > maxBytes) throw new Error('Website response is too large to inspect.');
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('Website response is too large to inspect.');
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(joined);
}
