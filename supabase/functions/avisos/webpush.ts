/**
 * Web Push sin dependencias (solo WebCrypto):
 *  - cifrado del mensaje: RFC 8291 (aes128gcm, RFC 8188)
 *  - identificación del servidor: VAPID, RFC 8292
 */
export interface Subscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidKeys {
  /** Punto P-256 sin comprimir (65 bytes) en base64url. */
  publicKey: string;
  /** Escalar de 32 bytes en base64url. */
  privateKey: string;
  /** URL o mailto: de contacto para el servicio de notificaciones. */
  subject: string;
}

type Bytes = Uint8Array<ArrayBuffer>;
const text = new TextEncoder();

export function b64urlDecode(s: string): Bytes {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function b64urlEncode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Clave privada como JWK: las coordenadas salen de la clave pública. */
function jwk(publicKey: string, privateKey: string): JsonWebKey {
  const pub = b64urlDecode(publicKey);
  return { kty: 'EC', crv: 'P-256', x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)), d: privateKey };
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** `fixed` solo se usa en las pruebas, para comparar con el ejemplo del RFC. */
export async function encrypt(
  sub: Pick<Subscription, 'p256dh' | 'auth'>,
  payload: string,
  fixed?: { salt: string; publicKey: string; privateKey: string },
): Promise<Bytes> {
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' } as const;
  const clientPublic = b64urlDecode(sub.p256dh);
  const clientKey = await crypto.subtle.importKey('raw', clientPublic, ecdh, false, []);

  let serverPrivate: CryptoKey;
  let serverPublic: Bytes;
  if (fixed) {
    serverPrivate = await crypto.subtle.importKey('jwk', jwk(fixed.publicKey, fixed.privateKey), ecdh, false, ['deriveBits']);
    serverPublic = b64urlDecode(fixed.publicKey);
  } else {
    const pair = (await crypto.subtle.generateKey(ecdh, true, ['deriveBits'])) as CryptoKeyPair;
    serverPrivate = pair.privateKey;
    serverPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }

  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: clientKey }, serverPrivate, 256));
  const ikm = await hkdf(b64urlDecode(sub.auth), shared, concat(text.encode('WebPush: info\0'), clientPublic, serverPublic), 32);
  const salt = fixed ? b64urlDecode(fixed.salt) : crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0') as Bytes, 16);
  const nonce = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0') as Bytes, 12);

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // 0x02 marca el último (y único) registro.
  const plain = concat(text.encode(payload), new Uint8Array([2]));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));

  const recordSize = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, recordSize, new Uint8Array([serverPublic.length]), serverPublic, cipher);
}

export async function vapidHeader(endpoint: string, keys: VapidKeys, now = Date.now()): Promise<string> {
  const part = (o: object) => b64urlEncode(text.encode(JSON.stringify(o)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject };
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`;
  const key = await crypto.subtle.importKey('jwk', jwk(keys.publicKey, keys.privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(unsigned)));
  return `vapid t=${unsigned}.${b64urlEncode(signature)}, k=${keys.publicKey}`;
}

/** Devuelve el código HTTP del servicio de notificaciones (0 = no se pudo conectar). */
export async function sendPush(sub: Subscription, payload: string, keys: VapidKeys): Promise<number> {
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidHeader(sub.endpoint, keys),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '43200',
        Urgency: 'high',
      },
      body: await encrypt(sub, payload),
      signal: AbortSignal.timeout(10_000),
    });
    await res.body?.cancel();
    return res.status;
  } catch (e) {
    console.error('No se pudo enviar:', (e as Error).message);
    return 0;
  }
}
