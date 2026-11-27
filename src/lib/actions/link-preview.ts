'use server';

import ogs from 'open-graph-scraper';
import dns from 'dns';
import net from 'net';
import http from 'http';
import https from 'https';
import { isAuthorized } from '@/auth';
import { isUrlInPublishedMicroblog } from '@/lib/microblog';

export interface LinkPreviewData {
  title?: string;
  description?: string;
  image?: string;
  url: string;
  siteName?: string;
}

const PREVIEW_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 5000;

const previewCache = new Map<string, { data: LinkPreviewData | null; expiresAt: number }>();

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT & Tailscale!
  if (a === 127) return true; // 127.0.0.0/8 Loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 Link-local & Cloud Metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918 & Docker bridges
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 Multicast & Reserved
  if (ip === '87.106.129.218') return true; // Self public IP

  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  const version = net.isIP(normalized);
  if (version === 4) {
    return isPrivateOrReservedIpv4(normalized);
  }
  if (version !== 6) {
    return true;
  }

  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7);
    if (net.isIP(mapped) === 4) {
      return isPrivateOrReservedIpv4(mapped);
    }
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1], 16);
      const lo = Number.parseInt(hexMatch[2], 16);
      const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIpv4(v4);
    }
    return true;
  }

  // Unique Local (fc00::/7, incl. Tailscale fd7a:115c:a1e0::/48), Link-local (fe80::/10), Multicast (ff00::/8)
  if (/^(fc|fd|fe[89ab]|ff)/i.test(normalized)) return true;
  if (normalized.startsWith('64:ff9b:') || normalized.startsWith('100::') || normalized.startsWith('2001:db8:')) {
    return true;
  }

  return false;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  if (!lower || lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return true;
  }
  if (lower.endsWith('.vpn.valerioiacobucci.com')) {
    return true;
  }
  return false;
}

async function resolveSafeIp(hostname: string): Promise<{ address: string; family: 4 | 6 }> {
  const cleanHost = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (isBlockedHostname(cleanHost)) {
    throw new Error('Blocked hostname');
  }

  const literalVersion = net.isIP(cleanHost);
  if (literalVersion === 4 || literalVersion === 6) {
    if (isPrivateOrReservedIp(cleanHost)) {
      throw new Error('Blocked IP address');
    }
    return { address: cleanHost, family: literalVersion };
  }

  const records = await dns.promises.lookup(cleanHost, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error('DNS resolution returned no records');
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Hostname resolves to a private or reserved IP');
    }
  }

  const chosen = records[0];
  return { address: chosen.address, family: chosen.family === 6 ? 6 : 4 };
}

function fetchOncePinned(target: URL, pinnedIp: { address: string; family: 4 | 6 }): Promise<{ statusCode: number; location?: string; contentType?: string; body: string }> {
  return new Promise((resolve, reject) => {
    const isHttps = target.protocol === 'https:';
    const client = isHttps ? https : http;
    const cleanHostname = target.hostname.startsWith('[') && target.hostname.endsWith(']')
      ? target.hostname.slice(1, -1)
      : target.hostname;

    const req = client.request(
      {
        protocol: target.protocol,
        hostname: cleanHostname,
        port: target.port || (isHttps ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        method: 'GET',
        timeout: REQUEST_TIMEOUT_MS,
        servername: net.isIP(cleanHostname) ? undefined : cleanHostname,
        headers: {
          'Host': target.host,
          'User-Agent': 'Mozilla/5.0 (compatible; LinkPreviewBot/1.0; +https://valerioiacobucci.com)',
          'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Encoding': 'identity',
        },
        lookup: (_host, opts, cb) => {
          if (typeof opts === 'object' && opts !== null && 'all' in opts && opts.all) {
            cb(null, [{ address: pinnedIp.address, family: pinnedIp.family }]);
          } else {
            cb(null, pinnedIp.address, pinnedIp.family);
          }
        },
      },
      (res) => {
        const statusCode = res.statusCode || 0;
        const location = typeof res.headers.location === 'string' ? res.headers.location : undefined;
        const contentType = typeof res.headers['content-type'] === 'string' ? res.headers['content-type'] : undefined;

        if (statusCode >= 300 && statusCode < 400 && location) {
          res.resume();
          resolve({ statusCode, location, contentType, body: '' });
          return;
        }

        if (statusCode < 200 || statusCode >= 300) {
          res.resume();
          reject(new Error(`Upstream status ${statusCode}`));
          return;
        }

        if (contentType && !contentType.toLowerCase().includes('text/html') && !contentType.toLowerCase().includes('application/xhtml+xml')) {
          res.resume();
          reject(new Error('Response is not HTML'));
          return;
        }

        const chunks: Buffer[] = [];
        let received = 0;

        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received <= MAX_HTML_BYTES) {
            chunks.push(chunk);
          } else {
            // Enough HTML collected for <head> OpenGraph tags
            res.destroy();
          }
        });

        const finish = () => {
          resolve({
            statusCode,
            contentType,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        };

        res.on('end', finish);
        res.on('close', finish);
        res.on('error', reject);
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Request timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function fetchSafeHtml(rawUrl: string): Promise<{ html: string; finalUrl: string }> {
  let current = new URL(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (current.protocol !== 'http:' && current.protocol !== 'https:') {
      throw new Error('Unsupported URL scheme');
    }
    if (current.username || current.password) {
      throw new Error('Credentials in URL are not allowed');
    }

    const pinned = await resolveSafeIp(current.hostname);
    const response = await fetchOncePinned(current, pinned);

    if (response.statusCode >= 300 && response.statusCode < 400 && response.location) {
      if (hop === MAX_REDIRECTS) {
        throw new Error('Too many redirects');
      }
      current = new URL(response.location, current);
      continue;
    }

    return { html: response.body, finalUrl: current.toString() };
  }

  throw new Error('Too many redirects');
}

function sanitizeHttpUrl(candidate: string | undefined, baseUrl: string): string | undefined {
  if (!candidate) return undefined;
  try {
    const resolved = new URL(candidate, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return undefined;
    }
    return resolved.toString();
  } catch {
    return undefined;
  }
}

export async function getLinkPreviewAction(url: string): Promise<LinkPreviewData | null> {
  try {
    if (typeof url !== 'string' || !url.trim() || url.length > 2048) {
      return null;
    }

    const trimmedUrl = url.trim();
    let parsedInitial: URL;
    try {
      parsedInitial = new URL(trimmedUrl);
    } catch {
      return null;
    }

    if (parsedInitial.protocol !== 'http:' && parsedInitial.protocol !== 'https:') {
      return null;
    }

    const now = Date.now();
    const cached = previewCache.get(trimmedUrl);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }

    const authorized = await isAuthorized();
    if (!authorized) {
      const allowedPublicUrl = await isUrlInPublishedMicroblog(trimmedUrl);
      if (!allowedPublicUrl) {
        return null;
      }
    }

    const { html, finalUrl } = await fetchSafeHtml(trimmedUrl);
    if (!html) {
      return null;
    }

    const { result } = await ogs({ html });
    if (!result.success) {
      return null;
    }

    let rawImageUrl: string | undefined;
    const ogImage = result.ogImage;
    if (Array.isArray(ogImage) && ogImage.length > 0) {
      const firstImage = ogImage[0] as unknown as { url?: string };
      rawImageUrl = firstImage?.url;
    } else if (ogImage && typeof ogImage === 'object') {
      const imageObj = ogImage as unknown as { url?: string };
      rawImageUrl = imageObj.url;
    }

    const data: LinkPreviewData = {
      title: result.ogTitle || result.twitterTitle,
      description: result.ogDescription || result.twitterDescription,
      image: sanitizeHttpUrl(rawImageUrl, finalUrl),
      url: sanitizeHttpUrl(result.ogUrl, finalUrl) || finalUrl,
      siteName: result.ogSiteName,
    };

    if (previewCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = previewCache.keys().next().value;
      if (oldestKey !== undefined) {
        previewCache.delete(oldestKey);
      }
    }
    previewCache.set(trimmedUrl, { data, expiresAt: now + PREVIEW_CACHE_TTL_MS });

    return data;
  } catch (error) {
    console.error(`Failed to fetch OG data for ${url}:`, error);
    return null;
  }
}
