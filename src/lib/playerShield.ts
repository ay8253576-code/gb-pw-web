const STREAM_SHIELD_PREFIX = 'StudyBeePlayerShield::v2';
const STREAM_HKDF_INFO_PREFIX = 'sb-vdo-v2';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): ArrayBuffer {
  let normalized = String(input || '')
    .trim()
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  while (normalized.length % 4) {
    normalized += '=';
  }
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}

export interface VideoStreamPayload {
  success?: boolean;
  status?: string;
  message?: string;
  vid?: string;
  topic?: string;
  signatureExpireAt?: number;
  signatureRefreshAt?: number;
  isPimaxer?: boolean;
  pimaxerProxyDomain?: string;
  data?: {
    url?: string;
    directUrl?: string;
    streamUrl?: string;
    signedUrl?: string;
    signedUrlQuery?: string;
    clearKeys?: Record<string, string> | null;
    drmToken?: string;
    vid?: string;
    topic?: string;
    signatureExpireAt?: number;
    signatureRefreshAt?: number;
    isPimaxer?: boolean;
    pimaxerProxyDomain?: string;
  };
}

export async function createPlayerShield(batchId: string, childId: string) {
  const subtle = window.crypto?.subtle;
  if (!subtle) {
    throw new Error('Secure WebCrypto engine is required to play protected streams.');
  }

  const bid = String(batchId || '').trim();
  const cid = String(childId || '').trim();
  const ts = String(Date.now());
  const nonceBytes = window.crypto.getRandomValues(new Uint8Array(16));
  const nonce = toBase64Url(nonceBytes);

  const keyPair = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );

  const exportedPub = new Uint8Array(await subtle.exportKey('raw', keyPair.publicKey));
  const rawPub = toBase64Url(exportedPub);
  const encoder = new TextEncoder();
  const proofInput = `${STREAM_SHIELD_PREFIX}|${bid}|${cid}|${ts}|${nonce}|${rawPub}`;
  const digest = new Uint8Array(
    await subtle.digest('SHA-256', toArrayBuffer(encoder.encode(proofInput)))
  );

  const headers: Record<string, string> = {
    'X-Player-Key': rawPub,
    'X-Player-Ts': ts,
    'X-Player-Nonce': nonce,
    'X-Player-Proof': toBase64Url(digest),
  };

  const decrypt = async (payload: any): Promise<VideoStreamPayload> => {
    if (!payload || !payload.encrypted) {
      return payload as VideoStreamPayload;
    }
    if (!payload.epk || !payload.salt || !payload.iv || !payload.payload) {
      throw new Error('Invalid encrypted stream payload');
    }

    const peerPublicKey = await subtle.importKey(
      'raw',
      fromBase64Url(payload.epk),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );

    const sharedBits = await subtle.deriveBits(
      { name: 'ECDH', public: peerPublicKey },
      keyPair.privateKey,
      256
    );

    const serverSalt = new Uint8Array(fromBase64Url(payload.salt));
    const combinedSalt = new Uint8Array(nonceBytes.length + serverSalt.length);
    combinedSalt.set(nonceBytes, 0);
    combinedSalt.set(serverSalt, nonceBytes.length);

    const info = toArrayBuffer(
      encoder.encode(`${STREAM_HKDF_INFO_PREFIX}|${bid}|${cid}|${ts}`)
    );
    const hkdfKey = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    const aesKey = await subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: toArrayBuffer(combinedSalt), info },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );

    const plaintext = await subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(payload.iv), additionalData: info },
      aesKey,
      fromBase64Url(payload.payload)
    );

    return JSON.parse(new TextDecoder().decode(plaintext)) as VideoStreamPayload;
  };

  return { headers, decrypt };
}

const LEGACY_PROXY_PREFIXES = [
  '/proxy.studypanda.study/',
  '/pw.studypanda.study/',
  '/physicswalla.studypanda.live/',
  '/proxy.studybeepro.site/',
  '/pw.studybeepro.site/',
  '/physicswallah.studybeepro.site/',
  '/proxy.studybeepro.in/',
  '/pw.studybeepro.in/',
  '/physicswallah.studybeepro.in/',
  '/pwakki.akkistudyx.in/',
  '/pw.akkistudyx.in/',
  '/akkistudyx.in/',
  '/pw.pwakki.in/',
  '/pwakki.in/',
  '/physicswallah.litestudys.site/',
  '/pw.litestudys.site/',
  '/litestudys.site/',
];

export function normalizeStreamUrl(rawUrl: string): string {
  let clean = String(rawUrl || '').trim();
  for (const prefix of LEGACY_PROXY_PREFIXES) {
    if (clean.includes(prefix)) {
      clean = clean.replace(prefix, '/');
    }
  }
  return clean;
}

export function extractSignedQuery(
  streamUrl: string,
  signedUrlQuery?: string,
  signedUrl?: string
): string {
  if (signedUrlQuery && signedUrlQuery.trim()) {
    return signedUrlQuery.startsWith('?') ? signedUrlQuery.trim() : `?${signedUrlQuery.trim()}`;
  }
  if (signedUrl && signedUrl.includes('?')) {
    return signedUrl.slice(signedUrl.indexOf('?'));
  }
  if (streamUrl && streamUrl.includes('?')) {
    return streamUrl.slice(streamUrl.indexOf('?'));
  }
  return '';
}

/**
 * Appends CloudFront signed query params (`Signature`, `Key-Pair-Id`, `Policy`, etc.)
 * to relative HLS playlists/segments and DASH segments without duplicating `Signature=`
 * or existing parameters like `start=`.
 */
export function appendSignedQuery(targetUrl: string, signedQuery: string): string {
  const cleanQuery = String(signedQuery || '').replace(/^\?/, '').trim();
  if (!cleanQuery) return targetUrl;
  if (targetUrl.includes('Signature=') || targetUrl.includes('Policy=')) {
    return targetUrl;
  }

  const qIdx = targetUrl.indexOf('?');
  const existingKeys = new Set<string>();
  if (qIdx >= 0) {
    const existingPart = targetUrl.slice(qIdx + 1);
    for (const pair of existingPart.split('&')) {
      const eq = pair.indexOf('=');
      const key = (eq >= 0 ? pair.slice(0, eq) : pair).trim();
      if (key) existingKeys.add(key);
    }
  }

  const extraPairs = cleanQuery
    .split('&')
    .filter((pair) => {
      if (!pair) return false;
      const eq = pair.indexOf('=');
      const key = (eq >= 0 ? pair.slice(0, eq) : pair).trim();
      return Boolean(key) && !existingKeys.has(key);
    });

  if (extraPairs.length === 0) return targetUrl;
  const separator = qIdx >= 0 ? '&' : '?';
  return `${targetUrl}${separator}${extraPairs.join('&')}`;
}
