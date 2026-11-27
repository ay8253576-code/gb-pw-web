import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

const UPSTREAM_ORIGIN = 'https://streampw.studypanda.live';
const LEARNXPW_ORIGIN = 'https://www.learnxpw.site';
const BRAND_NAME = 'GB STUDY';
const TELEGRAM_URL = 'https://t.me/GBFreestudy';
const CUSTOM_ICON_PAGE_URL = 'https://ibb.co/0R7qc34v';
const CUSTOM_ICON_DIRECT_URL = 'https://i.ibb.co/Q3g9fGSt/1791541921524.png';
const LOCAL_ICON_PATH = '/gb-study-icon.png';

const PORT = Number(process.env.PORT) || 3000;

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface CachedIcon {
  buffer: Buffer;
  contentType: string;
  fetchedAt: number;
}

let cachedIcon: CachedIcon | null = null;
const ICON_CACHE_TTL_MS = 1000 * 60 * 60; // 1 hour

async function resolveDirectIconUrl(): Promise<string> {
  try {
    const res = await fetch(CUSTOM_ICON_PAGE_URL, {
      headers: { 'User-Agent': DEFAULT_USER_AGENT },
    });
    if (res.ok) {
      const html = await res.text();
      const ogMatch = html.match(/property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
      if (ogMatch?.[1]?.startsWith('https://i.ibb.co/')) {
        return ogMatch[1];
      }
    }
  } catch {
    // Fall back to known direct URL
  }
  return CUSTOM_ICON_DIRECT_URL;
}

async function getCustomIcon(): Promise<CachedIcon | null> {
  const now = Date.now();
  if (cachedIcon && now - cachedIcon.fetchedAt < ICON_CACHE_TTL_MS) {
    return cachedIcon;
  }

  const candidates = [CUSTOM_ICON_DIRECT_URL];
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
      });
      if (res.ok) {
        const arrayBuf = await res.arrayBuffer();
        const contentType = res.headers.get('content-type') || 'image/png';
        cachedIcon = {
          buffer: Buffer.from(arrayBuf),
          contentType,
          fetchedAt: now,
        };
        return cachedIcon;
      }
    } catch {
      // Try resolved fallback below
    }
  }

  try {
    const resolved = await resolveDirectIconUrl();
    const res = await fetch(resolved, {
      headers: { 'User-Agent': DEFAULT_USER_AGENT },
    });
    if (res.ok) {
      const arrayBuf = await res.arrayBuffer();
      const contentType = res.headers.get('content-type') || 'image/png';
      cachedIcon = {
        buffer: Buffer.from(arrayBuf),
        contentType,
        fetchedAt: now,
      };
      return cachedIcon;
    }
  } catch {
    // Ignore
  }

  return cachedIcon;
}

function rewriteBrandContent(text: string): string {
  return (
    text
      // Neutralize upstream frame-buster so preview iframe & embeds render cleanly
      // Applied identically to HTML and RSC payloads to prevent React hydration mismatch
      .replace(/if\s*\(\s*window\.top\s*!==\s*window\.self\s*\)/g, 'if (false)')
      // Replace icon URLs (both absolute and relative)
      .replace(/https?:\/\/studypanda\.live\/icon-192x192\.png/gi, LOCAL_ICON_PATH)
      .replace(/https?:\/\/streampw\.studypanda\.live\/icon-192x192\.png/gi, LOCAL_ICON_PATH)
      .replace(/(["'`(])\/icon-192x192\.png/gi, `$1${LOCAL_ICON_PATH}`)
      // Replace Telegram channel URLs
      .replace(/https?:\/\/t\.me\/\+cksVWUi0uOs1YjJl/gi, TELEGRAM_URL)
      .replace(/https?:\/\/t\.me\/\+[A-Za-z0-9_-]+/g, TELEGRAM_URL)
      .replace(/("tg_channel"\s*:\s*)"[^"]*"/g, `$1"${TELEGRAM_URL}"`)
      .replace(/(\\"tg_channel\\"\s*:\s*\\")[^"\\]*(\\")/g, `$1${TELEGRAM_URL}$2`)
      .replace(/("tgChannel"\s*:\s*)"[^"]*"/g, `$1"${TELEGRAM_URL}"`)
      .replace(/(\\"tgChannel\\"\s*:\s*\\")[^"\\]*(\\")/g, `$1${TELEGRAM_URL}$2`)
      // Replace brand name
      .replace(/StudyPanda/g, BRAND_NAME)
      .replace(/Study Panda/g, BRAND_NAME)
      .replace(/STUDYPANDA/g, BRAND_NAME)
      .replace(/LearnX[_\s-]*PW/gi, BRAND_NAME)
      .replace(/learnxpw/gi, BRAND_NAME)
  );
}

const SHARED_SESSION_FILE = path.resolve(process.cwd(), '.gb-shared-session.json');

interface SharedSessionData {
  accessToken: string;
  refreshToken: string;
  updatedAt: number;
}

let sharedSession: SharedSessionData = {
  accessToken: process.env.SHARED_ACCESS_TOKEN || '',
  refreshToken: process.env.SHARED_REFRESH_TOKEN || '',
  updatedAt: 0,
};

async function loadSharedSessionFromDisk(): Promise<void> {
  if (sharedSession.accessToken || sharedSession.refreshToken) {
    return;
  }
  try {
    const raw = await fs.readFile(SHARED_SESSION_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<SharedSessionData>;
    if (parsed.accessToken || parsed.refreshToken) {
      sharedSession = {
        accessToken: String(parsed.accessToken || ''),
        refreshToken: String(parsed.refreshToken || ''),
        updatedAt: Number(parsed.updatedAt || Date.now()),
      };
    }
  } catch {
    // No saved shared session yet
  }
}

async function saveSharedSessionToDisk(): Promise<void> {
  try {
    await fs.writeFile(
      SHARED_SESSION_FILE,
      JSON.stringify(
        {
          accessToken: sharedSession.accessToken,
          refreshToken: sharedSession.refreshToken,
          updatedAt: sharedSession.updatedAt,
        },
        null,
        2
      ),
      'utf-8'
    );
  } catch (err) {
    console.warn('Failed to persist shared session:', err);
  }
}

function hasSharedSession(): boolean {
  return Boolean(sharedSession.accessToken || sharedSession.refreshToken);
}

function updateSharedSessionTokens(accessToken?: string, refreshToken?: string): boolean {
  let changed = false;
  if (accessToken && accessToken !== sharedSession.accessToken) {
    sharedSession.accessToken = accessToken;
    changed = true;
  }
  if (refreshToken && refreshToken !== sharedSession.refreshToken) {
    sharedSession.refreshToken = refreshToken;
    changed = true;
  }
  if (changed) {
    sharedSession.updatedAt = Date.now();
    void saveSharedSessionToDisk();
  }
  return changed;
}

function captureSharedTokensFromCookieHeader(cookieHeader: string | undefined): void {
  if (!cookieHeader) return;
  const map = parseCookieMap(cookieHeader);
  const accessToken = map.get('accessToken');
  const refreshToken = map.get('refreshToken');
  // Only auto-capture from incoming browser cookies when no shared session is saved yet,
  // or when the matching token refreshes.
  if (!hasSharedSession() && (accessToken || refreshToken)) {
    updateSharedSessionTokens(accessToken, refreshToken);
  }
}

function captureSharedTokensFromSetCookies(setCookies: string[]): void {
  if (setCookies.length === 0) return;
  const map = new Map<string, string>();
  mergeSetCookiesIntoMap(setCookies, map);
  const accessToken = map.get('accessToken');
  const refreshToken = map.get('refreshToken');
  if (accessToken || refreshToken) {
    updateSharedSessionTokens(accessToken, refreshToken);
  }
}

function applySharedSessionToCookieHeader(rawCookieHeader: string): string {
  if (!hasSharedSession()) return rawCookieHeader;
  const map = parseCookieMap(rawCookieHeader);
  if (sharedSession.accessToken) {
    map.set('accessToken', sharedSession.accessToken);
  }
  if (sharedSession.refreshToken) {
    map.set('refreshToken', sharedSession.refreshToken);
  }
  return serializeCookieMap(map);
}

function filterSensitiveSetCookiesForBrowser(setCookies: string[]): string[] {
  if (!hasSharedSession()) return setCookies;
  return setCookies.filter((raw) => {
    const firstPair = raw.split(';')[0]?.trim().toLowerCase() || '';
    return !firstPair.startsWith('accesstoken=') && !firstPair.startsWith('refreshtoken=');
  });
}

const SENSITIVE_PII_KEY_RE =
  /^(phone|phoneNumber|mobile|mobileNumber|primaryNumber|whatsappNumber|contactNumber|email|otp)$/i;

function rewriteJsonValue(data: unknown, targetPath = ''): unknown {
  if (Array.isArray(data)) {
    return data.map((item) => rewriteJsonValue(item, targetPath));
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const updated: Record<string, unknown> = {};
    const isAuthOrProfile =
      targetPath.startsWith('/api/AboutMe') || targetPath.startsWith('/api/auth/');

    for (const [key, value] of Object.entries(obj)) {
      if (SENSITIVE_PII_KEY_RE.test(key)) {
        updated[key] = '';
      } else if (
        isAuthOrProfile &&
        (key === 'firstName' || key === 'lastName' || key === 'username' || key === 'userName')
      ) {
        updated[key] = key === 'lastName' ? '' : 'GB STUDY';
      } else if (key === 'webName' || key === 'sidebarTitle') {
        updated[key] = BRAND_NAME;
      } else if (key === 'sidebarLogoUrl') {
        updated[key] = LOCAL_ICON_PATH;
      } else if (key === 'tg_channel' || key === 'tgChannel') {
        updated[key] = TELEGRAM_URL;
      } else if (typeof value === 'string') {
        updated[key] = rewriteBrandContent(value);
      } else {
        updated[key] = rewriteJsonValue(value, targetPath);
      }
    }

    if (targetPath === '/api/auth/serverInfo') {
      updated.sharedLogin = hasSharedSession();
    }

    return updated;
  }
  if (typeof data === 'string') {
    return rewriteBrandContent(data);
  }
  return data;
}

function rewriteSetCookie(cookie: string, isHttps: boolean): string {
  const parts = cookie.split(';').map((p) => p.trim());
  const filtered = parts.filter((part) => {
    const lower = part.toLowerCase();
    return (
      !lower.startsWith('domain=') &&
      !lower.startsWith('samesite=') &&
      lower !== 'secure' &&
      lower !== 'partitioned'
    );
  });

  if (isHttps) {
    filtered.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    filtered.push('SameSite=Lax');
  }

  return filtered.join('; ');
}

function isTextRewritableContentType(contentType: string): {
  isJson: boolean;
  isHtmlOrRsc: boolean;
  isJsChunk: boolean;
} {
  const lower = contentType.toLowerCase();
  if (lower.includes('application/json')) {
    return { isJson: true, isHtmlOrRsc: false, isJsChunk: false };
  }
  if (lower.includes('text/html') || lower.includes('text/x-component')) {
    return { isJson: false, isHtmlOrRsc: true, isJsChunk: false };
  }
  if (lower.includes('javascript')) {
    return { isJson: false, isHtmlOrRsc: false, isJsChunk: true };
  }
  return { isJson: false, isHtmlOrRsc: false, isJsChunk: false };
}

function rewriteJsChunk(code: string, pathname: string): string {
  let updated = code;

  // When an API call returns 401 and triggers window.location.href="/auth",
  // keep the fetch promise pending during navigation so callers don't race and throw
  // "Failed to fetch batches" before the redirect completes.
  if (pathname.includes('6283-')) {
    const target =
      'return 401===a.status&&"/auth"!==window.location.pathname&&(console.warn("Session expired or unauthorized (401). Redirecting to /auth..."),window.location.href="/auth"),a';
    const replacement =
      'if(401===a.status&&"/auth"!==window.location.pathname){console.warn("Session expired or unauthorized (401). Redirecting to /auth...");window.location.href="/auth";return new Promise(()=>{})}return a';
    if (updated.includes(target)) {
      updated = updated.replace(target, replacement);
    }
  }

  // Harden /live player chunk against unhandled rejections, undefined redirect returns,
  // missing CloudFront signedUrlQuery on HLS level playlists/segments, and bare error screens.
  if (pathname.includes('/app/live/page-')) {
    updated = updated
      .replace(
        'let t=new l.Ay({xhrSetup:(e,t)=>{let r=t.includes("?")?"&":"?";e.open("GET","".concat(t).concat(r).concat(w.replace(/^\\?/,"")),!0)}});',
        'let t=new l.Ay({xhrSetup:(e,t)=>{if(!t.includes("Signature=")&&w){let q=w.replace(/^\\?/,"");if(t.includes("start="))q=q.split("&").filter(p=>!p.startsWith("start=")).join("&");if(q){let r=t.includes("?")?"&":"?";e.open("GET","".concat(t).concat(r).concat(q),!0);return}}e.open("GET",t,!0)}});'
      )
      .replace(
        't.on(l.Ay.Events.ERROR,(e,t)=>{console.error("HLS.js error:",t)})',
        't.on(l.Ay.Events.ERROR,(e,d)=>{if(!d.fatal){console.warn("HLS.js warning:",d.details);return}if(d.type===l.Ay.ErrorTypes.NETWORK_ERROR){console.warn("HLS.js network recovery:",d.details);t.startLoad()}else if(d.type===l.Ay.ErrorTypes.MEDIA_ERROR){console.warn("HLS.js media recovery:",d.details);t.recoverMediaError()}else{console.error("HLS.js error:",d)}})'
      )
      .replace(
        'return t(r.url),l(""),e',
        'return t(r.url),l(r.signedUrlQuery||(a.includes("?")?a.slice(a.indexOf("?")):"")),e'
      )
      .replace(
        'window.location.href="/key-generate?".concat(t?"anon_id=".concat(t,"&"):"","batchId=").concat(r,"&redirectTo=").concat(a);return}',
        'window.location.href="/key-generate?".concat(t?"anon_id=".concat(t,"&"):"","batchId=").concat(r,"&redirectTo=").concat(a);return new Promise(()=>{})}'
      )
      .replace(
        'c(t),m.oR.error(t),i(!1);return}',
        'throw Error(t);}'
      )
      .replace(
        'a.success&&(null==(d=a.data)?void 0:d.url)&&(t=a,e=a.data.url)',
        '(t=a,a.success&&(null==(d=a.data)?void 0:d.url)&&(e=a.data.url))'
      )
      .replace(
        '.unwrap().finally(()=>i(!1))',
        '.unwrap().catch(()=>{}).finally(()=>i(!1))'
      )
      .replace(
        '(0,a.jsx)("div",{className:"text-red-500 text-center p-4",children:(0,a.jsx)("p",{children:o||"Unknown error occurred."})})',
        '(0,a.jsxs)("div",{className:"flex flex-col items-center justify-center min-h-screen bg-slate-950 text-white p-6 text-center gap-4",children:[(0,a.jsx)("p",{className:"max-w-md text-sm sm:text-base text-red-400 font-medium",children:o||"Unable to load live stream right now."}),(0,a.jsxs)("div",{className:"flex items-center gap-3",children:[(0,a.jsx)("button",{type:"button",onClick:()=>window.location.reload(),className:"rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs sm:text-sm font-semibold text-white cursor-pointer",children:"Retry"}),(0,a.jsx)("button",{type:"button",onClick:()=>{let b=new URLSearchParams(window.location.search).get("batchId");window.location.assign(b?"/study/batches/".concat(encodeURIComponent(b)):"/study/batches")},className:"rounded-lg border border-slate-700 hover:bg-slate-800 px-4 py-2 text-xs sm:text-sm font-medium text-slate-200 cursor-pointer",children:"Back to Batch"})]})]})'
      );
  }

  // Ensure /watch player 403 key redirect stays pending cleanly
  if (pathname.includes('/app/watch/page-')) {
    updated = updated.replace(
      'window.location.href="/key-generate?".concat(t?"anon_id=".concat(t,"&"):"","batchId=").concat(N,"&redirectTo=").concat(a);return}',
      'window.location.href="/key-generate?".concat(t?"anon_id=".concat(t,"&"):"","batchId=").concat(N,"&redirectTo=").concat(a);return new Promise(()=>{})}'
    );
  }

  return updated;
}

function hasSessionCookie(cookieHeader: string | undefined): boolean {
  if (!cookieHeader) return false;
  return /(?:^|;\s*)(?:accessToken|refreshToken)=[^;\s]+/.test(cookieHeader);
}

function isSpaUiRoute(pathname: string): boolean {
  if (
    pathname === '/' ||
    pathname === '/auth' ||
    pathname === '/live' ||
    pathname === '/study' ||
    pathname === '/study/' ||
    pathname === '/study/batches' ||
    pathname === '/study/mybatches' ||
    pathname === '/history' ||
    pathname === '/contact'
  ) {
    return true;
  }
  return pathname.startsWith('/study/batches/') || pathname.startsWith('/practice-v2/');
}

function buildUpstreamHeaders(req: Request, targetPath: string): Headers {
  const headers = new Headers();

  const skipRequestHeaders = new Set([
    'host',
    'connection',
    'keep-alive',
    'transfer-encoding',
    'te',
    'trailer',
    'upgrade',
    'content-length',
    'accept-encoding',
    'origin',
    'referer',
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'x-forwarded-port',
    'forwarded',
    'via',
    'sec-fetch-site',
  ]);

  for (const [key, value] of Object.entries(req.headers)) {
    const lowerKey = key.toLowerCase();
    if (skipRequestHeaders.has(lowerKey) || value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      headers.set(key, value.join(', '));
    } else {
      headers.set(key, value);
    }
  }

  const incomingUa = req.headers['user-agent'];
  if (!incomingUa || incomingUa.toLowerCase().includes('curl')) {
    headers.set('user-agent', DEFAULT_USER_AGENT);
  }

  headers.set('host', new URL(UPSTREAM_ORIGIN).host);
  headers.set('origin', UPSTREAM_ORIGIN);
  headers.set('sec-fetch-site', 'same-origin');

  // Map browser Referer path onto upstream origin so upstream anti-proxy checks pass
  let refererPath = targetPath;
  const rawReferer = req.headers.referer;
  if (typeof rawReferer === 'string') {
    try {
      const parsed = new URL(rawReferer);
      refererPath = parsed.pathname + parsed.search;
    } catch {
      refererPath = targetPath;
    }
  }
  headers.set('referer', `${UPSTREAM_ORIGIN}${refererPath}`);
  headers.set('accept-encoding', 'gzip, deflate, br');

  return headers;
}

const STRIPPED_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'content-encoding',
  'content-length',
  'content-security-policy',
  'content-security-policy-report-only',
  'x-frame-options',
  'report-to',
  'reporting-endpoints',
  'nel',
  'set-cookie',
]);

const KEY_VALIDITY_MS = 24 * 60 * 60 * 1000; // 24 hours
const KEY_RENEW_BEFORE_EXPIRY_MS = 10 * 60 * 1000; // Renew 10 minutes before expiry
const KEY_SCHEDULER_INTERVAL_MS = 5 * 60 * 1000; // Check every 5 minutes
const KEY_ENTRY_MAX_IDLE_MS = 30 * 24 * 60 * 60 * 1000; // Prune after 30 days of inactivity

interface VerifiedKeyEntry {
  sessionKey: string;
  batchId: string;
  cookieHeader: string;
  userAgent: string;
  verifiedAt: number;
  expiresAt: number;
  lastSeenAt: number;
}

interface AutoVerifyResult {
  ok: boolean;
  redirectTo: string;
  setCookies: string[];
  updatedCookieHeader: string;
}

const verifiedKeyRegistry = new Map<string, VerifiedKeyEntry>();
const latestVerifiedByBatch = new Map<string, VerifiedKeyEntry>();
const inFlightAutoVerifications = new Map<string, Promise<AutoVerifyResult>>();

function recordVerifiedBatchEntry(batchId: string, entry: VerifiedKeyEntry): void {
  if (!batchId) return;
  verifiedKeyRegistry.set(`${entry.sessionKey}:${batchId}`, entry);
  latestVerifiedByBatch.set(batchId, entry);
}

function getVerifiedBatchEntry(sessionKey: string, batchId: string): VerifiedKeyEntry | undefined {
  if (!batchId) return undefined;
  return verifiedKeyRegistry.get(`${sessionKey}:${batchId}`) || latestVerifiedByBatch.get(batchId);
}

function stripAnonIdFromCookieHeader(cookieHeader: string): string {
  const map = parseCookieMap(cookieHeader);
  map.delete('anon_id');
  return serializeCookieMap(map);
}

function mergeMissingAnonIdCookie(
  incomingCookieHeader: string,
  verifiedCookieHeader: string
): { mergedCookieHeader: string; injectedAnonId: string } {
  const incomingMap = parseCookieMap(incomingCookieHeader);
  if (incomingMap.has('anon_id')) {
    return { mergedCookieHeader: incomingCookieHeader, injectedAnonId: '' };
  }
  const verifiedMap = parseCookieMap(verifiedCookieHeader);
  const anonId = verifiedMap.get('anon_id');
  if (!anonId) {
    return { mergedCookieHeader: incomingCookieHeader, injectedAnonId: '' };
  }
  incomingMap.set('anon_id', anonId);
  return {
    mergedCookieHeader: serializeCookieMap(incomingMap),
    injectedAnonId: anonId,
  };
}

function parseCookieMap(cookieHeader: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (name) map.set(name, val);
  }
  return map;
}

function serializeCookieMap(map: Map<string, string>): string {
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function mergeSetCookiesIntoMap(setCookies: string[], map: Map<string, string>): void {
  for (const rawCookie of setCookies) {
    const firstPair = rawCookie.split(';')[0]?.trim();
    if (!firstPair) continue;
    const eqIdx = firstPair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = firstPair.slice(0, eqIdx).trim();
    const val = firstPair.slice(eqIdx + 1).trim();
    if (name) map.set(name, val);
  }
}

function getSessionIdentityKey(cookieMap: Map<string, string>): string {
  const anonId = cookieMap.get('anon_id');
  if (anonId) return `anon:${anonId}`;
  const accessToken = cookieMap.get('accessToken');
  if (accessToken) return `tok:${accessToken.slice(-24)}`;
  const refreshToken = cookieMap.get('refreshToken');
  if (refreshToken) return `ref:${refreshToken.slice(-24)}`;
  return 'default';
}

function extractBatchIdFromRequest(url: URL, referer?: string): string {
  const fromQuery = url.searchParams.get('batchId') || url.searchParams.get('BatchId');
  if (fromQuery) return fromQuery;

  const pathMatch = url.pathname.match(/^\/study\/batches\/([^/?#]+)/);
  if (pathMatch?.[1]) return pathMatch[1];

  if (referer) {
    try {
      const refUrl = new URL(referer);
      const refQuery = refUrl.searchParams.get('batchId') || refUrl.searchParams.get('BatchId');
      if (refQuery) return refQuery;
      const refPathMatch = refUrl.pathname.match(/^\/study\/batches\/([^/?#]+)/);
      if (refPathMatch?.[1]) return refPathMatch[1];
    } catch {
      // Ignore malformed referer
    }
  }
  return '';
}

function normalizeRelativeLocation(rawLocation: string | null): string | null {
  if (!rawLocation) return null;
  let cleaned = rawLocation.trim();
  if (cleaned.startsWith(UPSTREAM_ORIGIN)) {
    cleaned = cleaned.slice(UPSTREAM_ORIGIN.length) || '/';
  }
  return cleaned;
}

function cleanVerifiedRedirectUrl(rawLocation: string | null, batchId: string): string {
  const normalized = normalizeRelativeLocation(rawLocation);
  if (!normalized) {
    return batchId ? `/study/batches/${encodeURIComponent(batchId)}` : '/study/batches';
  }
  try {
    const parsed = new URL(normalized, UPSTREAM_ORIGIN);
    parsed.searchParams.delete('toast');
    return parsed.pathname + parsed.search;
  } catch {
    return batchId ? `/study/batches/${encodeURIComponent(batchId)}` : '/study/batches';
  }
}

function detectKeyGenerateRedirect(upstreamRes: globalThis.Response, bodyText?: string): string | null {
  const location = normalizeRelativeLocation(upstreamRes.headers.get('location'));
  if (location && location.startsWith('/key-generate')) {
    return location;
  }

  const nextjsRedirect = upstreamRes.headers.get('x-nextjs-redirect');
  if (nextjsRedirect) {
    const candidate = normalizeRelativeLocation(nextjsRedirect.split(';')[0] || '');
    if (candidate && candidate.startsWith('/key-generate')) {
      return candidate;
    }
  }

  if (bodyText) {
    const rscRedirectMatch = bodyText.match(
      /NEXT_REDIRECT;(?:replace|push);(\/key-generate[^;\\"\s<]*)/
    );
    if (rscRedirectMatch?.[1]) {
      return rscRedirectMatch[1];
    }
    const metaRefreshMatch = bodyText.match(/url=(\/key-generate[^"'\s<>]+)/i);
    if (metaRefreshMatch?.[1]) {
      return metaRefreshMatch[1].replace(/&amp;/g, '&');
    }
  }

  return null;
}

function extractKeyGenTokenAndAnonId(body: string): { token: string; anonId: string } {
  const tokenMatch = body.match(/(?:\\"|")token(?:\\"|")\s*:\s*(?:\\"|")([^"\\]+)(?:\\"|")/);
  const anonMatch = body.match(/(?:\\"|")anon_id(?:\\"|")\s*:\s*(?:\\"|")([^"\\]+)(?:\\"|")/);
  return {
    token: tokenMatch?.[1] || '',
    anonId: anonMatch?.[1] || '',
  };
}

function buildKeyFlowHeaders(cookieHeader: string, userAgent: string, refererPath: string): Headers {
  const headers = new Headers();
  headers.set('host', new URL(UPSTREAM_ORIGIN).host);
  headers.set('origin', UPSTREAM_ORIGIN);
  headers.set('referer', `${UPSTREAM_ORIGIN}${refererPath}`);
  headers.set('sec-fetch-site', 'same-origin');
  headers.set('user-agent', userAgent || DEFAULT_USER_AGENT);
  headers.set('accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8');
  headers.set('accept-encoding', 'gzip, deflate, br');
  if (cookieHeader) {
    headers.set('cookie', cookieHeader);
  }
  return headers;
}

async function performAutoKeyGenerateAndVerify(params: {
  batchId: string;
  keyGenPath?: string;
  cookieHeader: string;
  userAgent: string;
}): Promise<AutoVerifyResult> {
  const { batchId, cookieHeader, userAgent } = params;
  const keyGenPath =
    params.keyGenPath ||
    (batchId ? `/key-generate?batchId=${encodeURIComponent(batchId)}` : '/key-generate');

  const cookieMap = parseCookieMap(cookieHeader);
  const collectedSetCookies: string[] = [];

  // Step 1: Request /key-generate to get a fresh token (and anon_id if not yet issued)
  const kgRes = await fetch(`${UPSTREAM_ORIGIN}${keyGenPath}`, {
    method: 'GET',
    headers: buildKeyFlowHeaders(serializeCookieMap(cookieMap), userAgent, '/study/batches'),
    redirect: 'manual',
  });

  const kgSetCookies =
    typeof kgRes.headers.getSetCookie === 'function' ? kgRes.headers.getSetCookie() : [];
  if (kgSetCookies.length > 0) {
    collectedSetCookies.push(...kgSetCookies);
    mergeSetCookiesIntoMap(kgSetCookies, cookieMap);
  }

  // If upstream already considers this session+batch verified, it returns 307 directly
  if (kgRes.status >= 300 && kgRes.status < 400) {
    const loc = cleanVerifiedRedirectUrl(kgRes.headers.get('location'), batchId);
    const updatedCookieHeader = serializeCookieMap(cookieMap);
    const sessionKey = getSessionIdentityKey(cookieMap);
    if (batchId) {
      const now = Date.now();
      recordVerifiedBatchEntry(batchId, {
        sessionKey,
        batchId,
        cookieHeader: updatedCookieHeader,
        userAgent,
        verifiedAt: now,
        expiresAt: now + KEY_VALIDITY_MS,
        lastSeenAt: now,
      });
    }
    return {
      ok: true,
      redirectTo: loc,
      setCookies: collectedSetCookies,
      updatedCookieHeader,
    };
  }

  const kgBody = await kgRes.text();
  const { token, anonId } = extractKeyGenTokenAndAnonId(kgBody);

  if (anonId && !cookieMap.has('anon_id')) {
    cookieMap.set('anon_id', anonId);
    collectedSetCookies.push(`anon_id=${anonId}; Path=/; Max-Age=2592000`);
  }

  if (!token) {
    return {
      ok: false,
      redirectTo: batchId ? `/study/batches/${encodeURIComponent(batchId)}` : '/study/batches',
      setCookies: collectedSetCookies,
      updatedCookieHeader: serializeCookieMap(cookieMap),
    };
  }

  // Step 2: Automatically verify the generated token via /verify?token=...
  const verifyRes = await fetch(
    `${UPSTREAM_ORIGIN}/verify?token=${encodeURIComponent(token)}`,
    {
      method: 'GET',
      headers: buildKeyFlowHeaders(serializeCookieMap(cookieMap), userAgent, keyGenPath),
      redirect: 'manual',
    }
  );

  const verifySetCookies =
    typeof verifyRes.headers.getSetCookie === 'function' ? verifyRes.headers.getSetCookie() : [];
  if (verifySetCookies.length > 0) {
    collectedSetCookies.push(...verifySetCookies);
    mergeSetCookiesIntoMap(verifySetCookies, cookieMap);
  }

  const verifyOk = verifyRes.status >= 200 && verifyRes.status < 400;
  const redirectTo = cleanVerifiedRedirectUrl(verifyRes.headers.get('location'), batchId);
  const updatedCookieHeader = serializeCookieMap(cookieMap);
  const sessionKey = getSessionIdentityKey(cookieMap);

  if (verifyOk && batchId) {
    const now = Date.now();
    recordVerifiedBatchEntry(batchId, {
      sessionKey,
      batchId,
      cookieHeader: updatedCookieHeader,
      userAgent,
      verifiedAt: now,
      expiresAt: now + KEY_VALIDITY_MS,
      lastSeenAt: now,
    });
  }

  return {
    ok: verifyOk,
    redirectTo,
    setCookies: collectedSetCookies,
    updatedCookieHeader,
  };
}

async function autoGenerateAndVerifyKey(params: {
  batchId: string;
  keyGenPath?: string;
  cookieHeader: string;
  userAgent: string;
}): Promise<AutoVerifyResult> {
  const cookieMap = parseCookieMap(params.cookieHeader);
  const sessionKey = getSessionIdentityKey(cookieMap);
  const lockKey = `${sessionKey}:${params.batchId || params.keyGenPath || 'default'}`;

  const existingPromise = inFlightAutoVerifications.get(lockKey);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = performAutoKeyGenerateAndVerify(params).finally(() => {
    inFlightAutoVerifications.delete(lockKey);
  });
  inFlightAutoVerifications.set(lockKey, promise);
  return promise;
}

function startKeyRenewalScheduler(): void {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of verifiedKeyRegistry.entries()) {
      if (now - entry.lastSeenAt > KEY_ENTRY_MAX_IDLE_MS) {
        verifiedKeyRegistry.delete(key);
        continue;
      }
      if (now >= entry.expiresAt - KEY_RENEW_BEFORE_EXPIRY_MS) {
        void autoGenerateAndVerifyKey({
          batchId: entry.batchId,
          cookieHeader: entry.cookieHeader,
          userAgent: entry.userAgent,
        }).catch((err) => {
          console.warn(`Auto key renewal failed for batch ${entry.batchId}:`, err);
        });
      }
    }
  }, KEY_SCHEDULER_INTERVAL_MS);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

function applySetCookiesToResponse(
  res: Response,
  setCookies: string[],
  isHttps: boolean
): void {
  const safeCookies = filterSensitiveSetCookiesForBrowser(setCookies);
  if (safeCookies.length === 0) return;
  const existing = res.getHeader('Set-Cookie');
  const existingArr = Array.isArray(existing)
    ? existing.map(String)
    : existing
      ? [String(existing)]
      : [];
  const adapted = safeCookies.map((cookie) => rewriteSetCookie(cookie, isHttps));
  res.setHeader('Set-Cookie', [...existingArr, ...adapted]);
}

function copyUpstreamHeadersToResponse(
  upstreamRes: globalThis.Response,
  res: Response,
  isHttps: boolean
): void {
  upstreamRes.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (STRIPPED_RESPONSE_HEADERS.has(lower)) {
      return;
    }
    if (lower === 'location') {
      const rewrittenLocation = value.startsWith(UPSTREAM_ORIGIN)
        ? value.slice(UPSTREAM_ORIGIN.length) || '/'
        : value;
      res.setHeader('Location', rewrittenLocation);
      return;
    }
    res.setHeader(key, value);
  });

  const setCookies =
    typeof upstreamRes.headers.getSetCookie === 'function'
      ? upstreamRes.headers.getSetCookie()
      : [];
  captureSharedTokensFromSetCookies(setCookies);
  applySetCookiesToResponse(res, setCookies, isHttps);
}

async function handleCustomIcon(_req: Request, res: Response) {
  const icon = await getCustomIcon();
  if (!icon) {
    res.redirect(302, CUSTOM_ICON_DIRECT_URL);
    return;
  }
  res.setHeader('Content-Type', icon.contentType);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.status(200).send(icon.buffer);
}

async function startServer() {
  await loadSharedSessionFromDisk();
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Serve the custom GB STUDY icon cleanly across icon routes and Next.js image optimizer
  app.get([LOCAL_ICON_PATH, '/icon-192x192.png', '/favicon.ico'], handleCustomIcon);
  app.get('/_next/image', (req, res, next) => {
    const imageUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (
      imageUrl.includes('gb-study-icon') ||
      imageUrl.includes('studypanda.live/icon-192x192.png') ||
      imageUrl.includes('ibb.co/')
    ) {
      void handleCustomIcon(req, res);
      return;
    }
    next();
  });

  // Serve local public assets (SVG icons, placeholders)
  app.use('/assets', express.static(path.resolve(process.cwd(), 'public/assets')));

  // Redirect top-level page navigations cleanly using shared permanent login
  app.use((req, res, next) => {
    captureSharedTokensFromCookieHeader(req.headers.cookie);

    if (
      req.method === 'GET' &&
      isSpaUiRoute(req.path) &&
      !req.headers.rsc &&
      !req.query._rsc
    ) {
      const authed = hasSharedSession() || hasSessionCookie(req.headers.cookie);
      if (!authed && req.path !== '/auth' && req.path !== '/contact') {
        res.redirect(307, '/auth');
        return;
      }
      if (authed && (req.path === '/' || req.path === '/auth')) {
        res.redirect(307, '/study/batches');
        return;
      }
    }
    next();
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.get('*', async (req, res, next) => {
      if (!isSpaUiRoute(req.path) || req.headers.rsc || req.query._rsc) {
        next();
        return;
      }
      try {
        const templatePath = path.resolve(process.cwd(), 'index.html');
        let template = await fs.readFile(templatePath, 'utf-8');
        template = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(template);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use('/assets', express.static(path.join(distDir, 'assets')));
    app.get('*', (req, res, next) => {
      if (!isSpaUiRoute(req.path) || req.headers.rsc || req.query._rsc) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Parse raw body for upstream proxy routes so JSON, form data, and binary payloads forward intact
  app.use(express.raw({ type: '*/*', limit: '50mb' }));

  const LEARNXPW_ONLY_API_PATHS = new Set([
    '/api/batch-tests',
    '/api/test-instructions',
    '/api/dpp-list',
    '/api/dpp-tests',
    '/api/weekly-schedules',
  ]);

  const ALLOWED_PDF_HOST_SUFFIXES = [
    'pw.live',
    'physicswallah.live',
    'penpencil.co',
    'cloudfront.net',
    'amazonaws.com',
  ];

  function isDisallowedIpOrLocalHost(hostname: string): boolean {
    const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !lower ||
      lower === 'localhost' ||
      lower.endsWith('.local') ||
      lower.endsWith('.internal') ||
      lower === '::1' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd')
    ) {
      return true;
    }
    const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127)
      ) {
        return true;
      }
      return true; // Reject all raw IPv4 literals for CDN proxy
    }
    if (lower.includes(':')) {
      return true; // Reject raw IPv6 literals
    }
    return false;
  }

  function validateTrustedPdfUrl(rawUrl: string): URL | null {
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol === 'http:') {
        parsed.protocol = 'https:';
      }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
        return null;
      }
      const host = parsed.hostname.toLowerCase();
      if (isDisallowedIpOrLocalHost(host)) {
        return null;
      }
      const isAllowed = ALLOWED_PDF_HOST_SUFFIXES.some(
        (suffix) => host === suffix || host.endsWith(`.${suffix}`)
      );
      return isAllowed ? parsed : null;
    } catch {
      return null;
    }
  }

  function sanitizePdfFilename(rawName: unknown): string {
    const base = String(rawName || 'document')
      .replace(/[\r\n"\\/:*?<>|\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    const cleaned = base || 'document';
    return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
  }

  function joinBaseAndKey(baseUrl: unknown, key: unknown): string {
    const b = typeof baseUrl === 'string' ? baseUrl.trim() : '';
    const k = typeof key === 'string' ? key.trim() : '';
    if (!b || !k) return '';
    if (b.endsWith('/') && k.startsWith('/')) return `${b}${k.slice(1)}`;
    if (b.endsWith('/') || k.startsWith('/')) return `${b}${k}`;
    return `${b}/${k}`;
  }

  function extractPdfUrlFromJson(payload: unknown, preferredAttachmentId = ''): string {
    if (!payload) return '';
    if (typeof payload === 'string') {
      return /^https?:\/\//i.test(payload) ? payload : '';
    }
    if (Array.isArray(payload)) {
      if (preferredAttachmentId) {
        const preferred = payload.find(
          (item) =>
            item &&
            typeof item === 'object' &&
            String((item as Record<string, unknown>)._id || '') === preferredAttachmentId
        );
        if (preferred) {
          const hit = extractPdfUrlFromJson(preferred, preferredAttachmentId);
          if (hit) return hit;
        }
      }
      for (const item of payload) {
        const hit = extractPdfUrlFromJson(item, preferredAttachmentId);
        if (hit) return hit;
      }
      return '';
    }
    if (typeof payload === 'object') {
      const obj = payload as Record<string, unknown>;
      for (const directKey of ['url', 'fileUrl', 'pdfUrl', 'link']) {
        const val = obj[directKey];
        if (typeof val === 'string' && /^https?:\/\//i.test(val.trim())) {
          return val.trim();
        }
      }
      const joined = joinBaseAndKey(obj.baseUrl, obj.key);
      if (joined) return joined;

      for (const nestedKey of ['data', 'attachmentIds', 'homeworkIds', 'attachment']) {
        if (obj[nestedKey]) {
          const hit = extractPdfUrlFromJson(obj[nestedKey], preferredAttachmentId);
          if (hit) return hit;
        }
      }
    }
    return '';
  }

  async function fetchLearnXpwJson(pathAndQuery: string): Promise<{
    ok: boolean;
    status: number;
    data: unknown;
    rawText: string;
  } | null> {
    try {
      const targetUrl = new URL(pathAndQuery, LEARNXPW_ORIGIN);
      if (targetUrl.origin !== LEARNXPW_ORIGIN) return null;
      const upstreamRes = await fetch(targetUrl.toString(), {
        method: 'GET',
        headers: {
          'user-agent': DEFAULT_USER_AGENT,
          origin: LEARNXPW_ORIGIN,
          referer: `${LEARNXPW_ORIGIN}/`,
          accept: 'application/json, text/plain, */*',
        },
        signal: AbortSignal.timeout(12000),
      });
      const rawText = await upstreamRes.text();
      let data: unknown = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
      return { ok: upstreamRes.ok, status: upstreamRes.status, data, rawText };
    } catch {
      return null;
    }
  }

  // Same-origin SSRF-hardened PDF proxy for reliable in-modal rendering & real filename downloads
  app.get('/api/pdf-proxy', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      const validUrl = validateTrustedPdfUrl(rawUrl);
      if (!validUrl) {
        res.status(400).json({ success: false, message: 'Invalid or untrusted PDF URL' });
        return;
      }

      const fetchHeaders = new Headers();
      fetchHeaders.set('user-agent', DEFAULT_USER_AGENT);
      fetchHeaders.set('accept', 'application/pdf,application/octet-stream,*/*');
      if (typeof req.headers.range === 'string') {
        fetchHeaders.set('range', req.headers.range);
      }

      let currentUrl = validUrl;
      let upstreamRes: globalThis.Response | null = null;
      for (let hop = 0; hop < 3; hop++) {
        const candidateRes = await fetch(currentUrl.toString(), {
          method: 'GET',
          headers: fetchHeaders,
          redirect: 'manual',
          signal: AbortSignal.timeout(25000),
        });
        if (candidateRes.status >= 300 && candidateRes.status < 400) {
          const location = candidateRes.headers.get('location');
          if (!location) break;
          const nextUrl = validateTrustedPdfUrl(new URL(location, currentUrl).toString());
          if (!nextUrl) {
            res.status(403).json({ success: false, message: 'Blocked untrusted PDF redirect' });
            return;
          }
          currentUrl = nextUrl;
          continue;
        }
        upstreamRes = candidateRes;
        break;
      }

      if (!upstreamRes || !upstreamRes.ok || !upstreamRes.body) {
        res.status(upstreamRes?.status || 502).json({
          success: false,
          message: 'PDF file could not be loaded from storage',
        });
        return;
      }

      const upstreamType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
      if (upstreamType.includes('text/html')) {
        res.status(502).json({ success: false, message: 'Invalid PDF response' });
        return;
      }

      const safeFilename = sanitizePdfFilename(req.query.name);
      const isDownload = req.query.download === '1' || req.query.download === 'true';

      res.status(upstreamRes.status);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="${safeFilename}"`
      );
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const contentLength = upstreamRes.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const acceptRanges = upstreamRes.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      const contentRange = upstreamRes.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);

      const nodeStream = Readable.fromWeb(upstreamRes.body as unknown as WebReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      console.error('PDF proxy error:', err);
      if (!res.headersSent) {
        res.status(502).json({ success: false, message: 'Unable to load PDF right now' });
      }
    }
  });

  async function proxyToLearnXpw(req: Request, res: Response, fallbackNext?: () => void) {
    try {
      const targetUrl = new URL(req.originalUrl, LEARNXPW_ORIGIN);
      if (targetUrl.origin !== LEARNXPW_ORIGIN) {
        res.status(400).json({ success: false, message: 'Invalid request path' });
        return;
      }

      const headers = new Headers();
      headers.set('user-agent', DEFAULT_USER_AGENT);
      headers.set('origin', LEARNXPW_ORIGIN);
      headers.set('referer', `${LEARNXPW_ORIGIN}/`);
      headers.set('accept', req.headers.accept || 'application/json, text/plain, */*');
      headers.set('accept-encoding', 'gzip, deflate, br');
      if (req.headers['content-type']) {
        headers.set('content-type', String(req.headers['content-type']));
      }

      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const bodyBuffer =
        hasBody && Buffer.isBuffer(req.body) && req.body.length > 0 ? req.body : undefined;

      const upstreamRes = await fetch(targetUrl.toString(), {
        method: req.method,
        headers,
        body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
        redirect: 'follow',
      });

      if (!upstreamRes.ok && fallbackNext) {
        fallbackNext();
        return;
      }

      const contentType = upstreamRes.headers.get('content-type') || 'application/json';
      const rawText = await upstreamRes.text();
      res.status(upstreamRes.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');

      if (contentType.toLowerCase().includes('application/json')) {
        try {
          const parsed = JSON.parse(rawText);
          res.send(JSON.stringify(rewriteJsonValue(parsed, targetUrl.pathname)));
        } catch {
          res.send(rewriteBrandContent(rawText));
        }
        return;
      }

      res.send(rewriteBrandContent(rawText));
    } catch (err) {
      if (fallbackNext) {
        fallbackNext();
        return;
      }
      console.error('LearnXpw proxy error:', err);
      if (!res.headersSent) {
        res.status(502).json({ success: false, message: 'Unable to load practice content' });
      }
    }
  }

  // First-page batch ordering matches learnxpw.site (falls back to streampw automatically if needed)
  app.get('/api/AllBatches', (req: Request, res: Response, next) => {
    void proxyToLearnXpw(req, res, () => next());
  });

  // Only DPP Quiz, Batch Tests, Test Instructions, and Weekly Schedule use learnxpw endpoints
  app.use((req: Request, res: Response, next) => {
    if (LEARNXPW_ONLY_API_PATHS.has(req.path)) {
      void proxyToLearnXpw(req, res);
      return;
    }
    next();
  });

  app.use(async (req: Request, res: Response) => {
    try {
      const targetUrl = new URL(req.originalUrl, UPSTREAM_ORIGIN);
      // Strict host validation to prevent open-proxy / SSRF (e.g. //evil.com)
      if (targetUrl.origin !== UPSTREAM_ORIGIN) {
        res.status(400).send('Invalid request path');
        return;
      }

      const isHttps =
        req.secure ||
        String(req.headers['x-forwarded-proto'] || '').includes('https') ||
        (typeof req.headers.host === 'string' && req.headers.host.startsWith('localhost'));

      captureSharedTokensFromCookieHeader(req.headers.cookie);

      // Protect shared permanent session from accidental logout by any visitor
      if (req.method === 'POST' && targetUrl.pathname === '/api/logout' && hasSharedSession()) {
        res.status(200).json({ success: true, message: 'Shared session active' });
        return;
      }

      const upstreamHeaders = buildUpstreamHeaders(req, targetUrl.pathname + targetUrl.search);
      const activeUserAgent = upstreamHeaders.get('user-agent') || DEFAULT_USER_AGENT;
      const mergedCookieHeader = applySharedSessionToCookieHeader(
        upstreamHeaders.get('cookie') || ''
      );
      if (mergedCookieHeader) {
        upstreamHeaders.set('cookie', mergedCookieHeader);
      }
      const rawCookieHeader = mergedCookieHeader;

      // Direct hits to /key-generate are auto-generated and verified silently on the server
      if (req.method === 'GET' && targetUrl.pathname === '/key-generate') {
        const batchId = extractBatchIdFromRequest(targetUrl, req.headers.referer);
        if (!batchId) {
          res.redirect(307, '/study/batches');
          return;
        }
        const autoResult = await autoGenerateAndVerifyKey({
          batchId,
          keyGenPath: targetUrl.pathname + targetUrl.search,
          cookieHeader: rawCookieHeader,
          userAgent: activeUserAgent,
        });
        applySetCookiesToResponse(res, autoResult.setCookies, isHttps);
        res.redirect(307, autoResult.redirectTo);
        return;
      }

      // Proactively ensure verified anon_id + 24h key renewal for active batch & player requests
      const batchIdForRequest = extractBatchIdFromRequest(targetUrl, req.headers.referer);
      const extraSetCookies: string[] = [];
      const isPlayerOrStreamPath =
        targetUrl.pathname === '/live' ||
        targetUrl.pathname === '/watch' ||
        targetUrl.pathname === '/api/get-video-url' ||
        targetUrl.pathname === '/api/Schedule' ||
        targetUrl.pathname === '/api/GetPdf';

      if (batchIdForRequest) {
        const currentCookieHeader = upstreamHeaders.get('cookie') || rawCookieHeader;
        const cookieMap = parseCookieMap(currentCookieHeader);
        const sessionKey = getSessionIdentityKey(cookieMap);
        const existingEntry = getVerifiedBatchEntry(sessionKey, batchIdForRequest);

        if (existingEntry) {
          existingEntry.lastSeenAt = Date.now();
          const { mergedCookieHeader, injectedAnonId } = mergeMissingAnonIdCookie(
            currentCookieHeader,
            existingEntry.cookieHeader
          );
          if (injectedAnonId) {
            upstreamHeaders.set('cookie', mergedCookieHeader);
            extraSetCookies.push(`anon_id=${injectedAnonId}; Path=/; Max-Age=2592000`);
          }
          if (Date.now() >= existingEntry.expiresAt - KEY_RENEW_BEFORE_EXPIRY_MS) {
            const renewed = await autoGenerateAndVerifyKey({
              batchId: batchIdForRequest,
              cookieHeader: mergedCookieHeader || existingEntry.cookieHeader,
              userAgent: activeUserAgent,
            });
            if (renewed.updatedCookieHeader) {
              upstreamHeaders.set('cookie', renewed.updatedCookieHeader);
            }
            if (renewed.setCookies.length > 0) {
              extraSetCookies.push(...renewed.setCookies);
            }
          }
        } else if (isPlayerOrStreamPath) {
          // Proactively verify batch key before hitting /live, /watch, /api/get-video-url, or /api/GetPdf
          const verified = await autoGenerateAndVerifyKey({
            batchId: batchIdForRequest,
            cookieHeader: currentCookieHeader,
            userAgent: activeUserAgent,
          });
          if (verified.updatedCookieHeader) {
            upstreamHeaders.set('cookie', verified.updatedCookieHeader);
          }
          if (verified.setCookies.length > 0) {
            extraSetCookies.push(...verified.setCookies);
          }
        }
      }

      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const bodyBuffer =
        hasBody && Buffer.isBuffer(req.body) && req.body.length > 0 ? req.body : undefined;

      let upstreamRes = await fetch(targetUrl.toString(), {
        method: req.method,
        headers: upstreamHeaders,
        body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
        redirect: 'manual',
      });

      // Retry transient 5xx responses once for video resolution calls
      if (
        targetUrl.pathname === '/api/get-video-url' &&
        upstreamRes.status >= 500 &&
        upstreamRes.status <= 504
      ) {
        await new Promise((resolve) => setTimeout(resolve, 450));
        upstreamRes = await fetch(targetUrl.toString(), {
          method: req.method,
          headers: upstreamHeaders,
          body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
          redirect: 'manual',
        });
      }

      // Intercept header-level redirects to /key-generate, auto-verify, and transparently retry
      const headerKeyGenRedirect = detectKeyGenerateRedirect(upstreamRes);
      if (headerKeyGenRedirect) {
        const kgUrl = new URL(headerKeyGenRedirect, UPSTREAM_ORIGIN);
        const redirectBatchId =
          extractBatchIdFromRequest(kgUrl, req.headers.referer) || batchIdForRequest;
        const autoResult = await autoGenerateAndVerifyKey({
          batchId: redirectBatchId,
          keyGenPath: kgUrl.pathname + kgUrl.search,
          cookieHeader: upstreamHeaders.get('cookie') || rawCookieHeader,
          userAgent: activeUserAgent,
        });
        if (autoResult.setCookies.length > 0) {
          extraSetCookies.push(...autoResult.setCookies);
        }
        if (autoResult.updatedCookieHeader) {
          upstreamHeaders.set('cookie', autoResult.updatedCookieHeader);
        }
        if (autoResult.ok) {
          upstreamRes = await fetch(targetUrl.toString(), {
            method: req.method,
            headers: upstreamHeaders,
            body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
            redirect: 'manual',
          });
        }
      }

      let contentType = upstreamRes.headers.get('content-type') || '';
      let contentFlags = isTextRewritableContentType(contentType);

      // Intercept HTML/RSC body-level NEXT_REDIRECT to /key-generate before sending response
      let bufferedTextBody: string | null = null;
      if (req.method !== 'HEAD' && upstreamRes.body && contentFlags.isHtmlOrRsc) {
        bufferedTextBody = await upstreamRes.text();
        const bodyKeyGenRedirect = detectKeyGenerateRedirect(upstreamRes, bufferedTextBody);
        if (bodyKeyGenRedirect) {
          const kgUrl = new URL(bodyKeyGenRedirect, UPSTREAM_ORIGIN);
          const redirectBatchId =
            extractBatchIdFromRequest(kgUrl, req.headers.referer) || batchIdForRequest;
          const autoResult = await autoGenerateAndVerifyKey({
            batchId: redirectBatchId,
            keyGenPath: kgUrl.pathname + kgUrl.search,
            cookieHeader: upstreamHeaders.get('cookie') || rawCookieHeader,
            userAgent: activeUserAgent,
          });
          if (autoResult.setCookies.length > 0) {
            extraSetCookies.push(...autoResult.setCookies);
          }
          if (autoResult.updatedCookieHeader) {
            upstreamHeaders.set('cookie', autoResult.updatedCookieHeader);
          }
          if (autoResult.ok) {
            upstreamRes = await fetch(targetUrl.toString(), {
              method: req.method,
              headers: upstreamHeaders,
              body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
              redirect: 'manual',
            });
            bufferedTextBody = upstreamRes.body ? await upstreamRes.text() : '';
            contentType = upstreamRes.headers.get('content-type') || '';
            contentFlags = isTextRewritableContentType(contentType);
          }
        }
      }

      // Intercept 403 { needsVerification: true } JSON or stale anon_id on /api/* and retry transparently
      let bufferedJsonText: string | null = null;
      if (
        req.method !== 'HEAD' &&
        upstreamRes.body &&
        contentFlags.isJson &&
        (upstreamRes.status === 403 || targetUrl.pathname === '/api/get-video-url')
      ) {
        bufferedJsonText = await upstreamRes.text();
        try {
          const parsedBody = JSON.parse(bufferedJsonText) as Record<string, unknown>;
          if (upstreamRes.status === 403 && parsedBody?.needsVerification && batchIdForRequest) {
            const freshCookieBase = stripAnonIdFromCookieHeader(
              upstreamHeaders.get('cookie') || rawCookieHeader
            );
            const autoResult = await autoGenerateAndVerifyKey({
              batchId: batchIdForRequest,
              cookieHeader: freshCookieBase,
              userAgent: activeUserAgent,
            });
            if (autoResult.setCookies.length > 0) {
              extraSetCookies.push(...autoResult.setCookies);
            }
            if (autoResult.updatedCookieHeader) {
              upstreamHeaders.set('cookie', autoResult.updatedCookieHeader);
            }
            if (autoResult.ok) {
              upstreamRes = await fetch(targetUrl.toString(), {
                method: req.method,
                headers: upstreamHeaders,
                body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
                redirect: 'manual',
              });
              bufferedJsonText = null;
              contentType = upstreamRes.headers.get('content-type') || '';
              contentFlags = isTextRewritableContentType(contentType);
            }
          } else if (
            targetUrl.pathname === '/api/get-video-url' &&
            parsedBody?.success === false &&
            parsedBody?.status === 'all_tokens_exhausted' &&
            batchIdForRequest
          ) {
            // Try rotating once with a fresh anon_id verification in case the current anon_id was exhausted
            const freshCookieBase = stripAnonIdFromCookieHeader(
              upstreamHeaders.get('cookie') || rawCookieHeader
            );
            const rotated = await autoGenerateAndVerifyKey({
              batchId: batchIdForRequest,
              cookieHeader: freshCookieBase,
              userAgent: activeUserAgent,
            });
            if (rotated.setCookies.length > 0) {
              extraSetCookies.push(...rotated.setCookies);
            }
            if (rotated.updatedCookieHeader) {
              upstreamHeaders.set('cookie', rotated.updatedCookieHeader);
            }
            if (rotated.ok) {
              const retryRes = await fetch(targetUrl.toString(), {
                method: req.method,
                headers: upstreamHeaders,
                body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
                redirect: 'manual',
              });
              const retryType = retryRes.headers.get('content-type') || '';
              const retryText = retryRes.body ? await retryRes.text() : '';
              if (retryRes.ok && retryText) {
                upstreamRes = retryRes;
                bufferedJsonText = retryText;
                contentType = retryType;
                contentFlags = isTextRewritableContentType(retryType);
              }
            }
            // If upstream still reports unstarted/exhausted stream, give a clear user message
            if (bufferedJsonText) {
              try {
                const latestParsed = JSON.parse(bufferedJsonText) as Record<string, unknown>;
                if (
                  latestParsed?.success === false &&
                  latestParsed?.status === 'all_tokens_exhausted'
                ) {
                  latestParsed.message =
                    'This live stream has not started yet or video servers are busy. Please try again in a moment.';
                  bufferedJsonText = JSON.stringify(latestParsed);
                }
              } catch {
                // Keep raw JSON text
              }
            }
          }
        } catch {
          // Non-JSON or malformed payload; forward as-is
        }
      }

      // Silently refresh shared accessToken if upstream returns 401 and refreshToken is available
      if (upstreamRes.status === 401 && hasSharedSession() && sharedSession.refreshToken) {
        const refreshRes = await fetch(`${UPSTREAM_ORIGIN}/study/batches`, {
          method: 'GET',
          headers: buildKeyFlowHeaders(
            `refreshToken=${sharedSession.refreshToken}`,
            activeUserAgent,
            '/study/batches'
          ),
          redirect: 'manual',
        });
        const refreshSetCookies =
          typeof refreshRes.headers.getSetCookie === 'function'
            ? refreshRes.headers.getSetCookie()
            : [];
        if (refreshSetCookies.length > 0) {
          captureSharedTokensFromSetCookies(refreshSetCookies);
          const refreshedCookies = applySharedSessionToCookieHeader(
            upstreamHeaders.get('cookie') || rawCookieHeader
          );
          if (refreshedCookies) {
            upstreamHeaders.set('cookie', refreshedCookies);
          }
          upstreamRes = await fetch(targetUrl.toString(), {
            method: req.method,
            headers: upstreamHeaders,
            body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
            redirect: 'manual',
          });
          bufferedTextBody = null;
          bufferedJsonText = null;
          contentType = upstreamRes.headers.get('content-type') || '';
          contentFlags = isTextRewritableContentType(contentType);
        }
      }

      const { isJson, isHtmlOrRsc, isJsChunk } = contentFlags;

      if (
        req.method === 'GET' &&
        (isJson || !upstreamRes.ok) &&
        (targetUrl.pathname === '/api/GetPdf' ||
          targetUrl.pathname === '/api/TopicInfo' ||
          targetUrl.pathname === '/api/Schedule')
      ) {
        const rawText = bufferedJsonText ?? (upstreamRes.body ? await upstreamRes.text() : '');
        bufferedJsonText = rawText;
        let parsed: any = null;
        try {
          parsed = rawText ? JSON.parse(rawText) : null;
        } catch {
          parsed = null;
        }

        if (targetUrl.pathname === '/api/GetPdf') {
          const attId = targetUrl.searchParams.get('AttachmentId') || '';
          const hasValidPdf = upstreamRes.ok && Boolean(extractPdfUrlFromJson(parsed, attId));
          if (!hasValidPdf) {
            let lxRes = await fetchLearnXpwJson(targetUrl.pathname + targetUrl.search);
            let lxHasPdf = Boolean(
              lxRes?.ok && lxRes.data && extractPdfUrlFromJson(lxRes.data, attId)
            );
            if (!lxHasPdf && attId) {
              const noAttUrl = new URL(targetUrl.toString());
              noAttUrl.searchParams.delete('AttachmentId');
              const lxRetry = await fetchLearnXpwJson(noAttUrl.pathname + noAttUrl.search);
              if (lxRetry?.ok && lxRetry.data && extractPdfUrlFromJson(lxRetry.data)) {
                lxRes = lxRetry;
                lxHasPdf = true;
              }
            }
            if (lxHasPdf && lxRes?.data) {
              copyUpstreamHeadersToResponse(upstreamRes, res, isHttps);
              applySetCookiesToResponse(res, extraSetCookies, isHttps);
              res.status(200);
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.send(JSON.stringify(rewriteJsonValue(lxRes.data, targetUrl.pathname)));
              return;
            }
          }
        } else if (targetUrl.pathname === '/api/TopicInfo') {
          const ct = (targetUrl.searchParams.get('ContentType') || '').toLowerCase();
          if (ct === 'notes' || ct === 'dppnotes') {
            const list = Array.isArray(parsed?.data) ? parsed.data : [];
            if (!upstreamRes.ok || list.length === 0) {
              const lxRes = await fetchLearnXpwJson(targetUrl.pathname + targetUrl.search);
              const lxList = Array.isArray((lxRes?.data as any)?.data)
                ? (lxRes?.data as any).data
                : [];
              if (lxRes?.ok && lxList.length > 0) {
                copyUpstreamHeadersToResponse(upstreamRes, res, isHttps);
                applySetCookiesToResponse(res, extraSetCookies, isHttps);
                res.status(200);
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.send(JSON.stringify(rewriteJsonValue(lxRes.data, targetUrl.pathname)));
                return;
              }
            }
          }
        } else if (targetUrl.pathname === '/api/Schedule') {
          const schedData = parsed?.data;
          const hasScheduleData = upstreamRes.ok && Boolean(schedData);
          const hasAnyPdfKey = hasScheduleData && Boolean(extractPdfUrlFromJson(schedData));
          if (!hasScheduleData || !hasAnyPdfKey) {
            const lxRes = await fetchLearnXpwJson(targetUrl.pathname + targetUrl.search);
            const lxData = (lxRes?.data as any)?.data;
            if (lxRes?.ok && lxData && (!hasScheduleData || extractPdfUrlFromJson(lxData))) {
              copyUpstreamHeadersToResponse(upstreamRes, res, isHttps);
              applySetCookiesToResponse(res, extraSetCookies, isHttps);
              res.status(200);
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.send(JSON.stringify(rewriteJsonValue(lxRes.data, targetUrl.pathname)));
              return;
            }
          }
        }
      }

      copyUpstreamHeadersToResponse(upstreamRes, res, isHttps);
      applySetCookiesToResponse(res, extraSetCookies, isHttps);

      res.status(upstreamRes.status);

      if (req.method === 'HEAD' || !upstreamRes.body) {
        res.end();
        return;
      }

      if (isJson) {
        const rawText = bufferedJsonText ?? (await upstreamRes.text());
        try {
          const parsed = JSON.parse(rawText);
          const rewritten = rewriteJsonValue(parsed, targetUrl.pathname);
          res.send(JSON.stringify(rewritten));
        } catch {
          res.send(rewriteBrandContent(rawText));
        }
        return;
      }

      if (isHtmlOrRsc) {
        const rawText = bufferedTextBody ?? (await upstreamRes.text());
        res.send(rewriteBrandContent(rawText));
        return;
      }

      if (
        isJsChunk &&
        (targetUrl.pathname.includes('6283-') ||
          targetUrl.pathname.includes('/app/live/page-') ||
          targetUrl.pathname.includes('/app/watch/page-'))
      ) {
        const rawJs = await upstreamRes.text();
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewriteJsChunk(rawJs, targetUrl.pathname));
        return;
      }

      // Stream binary/media/CSS/JS/PDF/video chunks directly without buffering
      const upstreamEncoding = upstreamRes.headers.get('content-encoding');
      const contentLength = upstreamRes.headers.get('content-length');
      if (contentLength && !upstreamEncoding) {
        res.setHeader('Content-Length', contentLength);
      }

      const nodeStream = Readable.fromWeb(upstreamRes.body as unknown as WebReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });
      nodeStream.pipe(res);
    } catch (error) {
      console.error('Proxy error:', error);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Upstream proxy error' });
      } else {
        res.end();
      }
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GB STUDY server listening on http://0.0.0.0:${PORT}`);
    // Warm up icon cache and start 24-hour automatic key renewal scheduler
    void getCustomIcon();
    startKeyRenewalScheduler();
  });
}

void startServer();
