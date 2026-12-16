import { decodeBytesFromBase64String } from './base64.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// The JWS algorithms that this library can sign and verify.
// PS256/384/512 and EdDSA work only on runtimes whose WebCrypto supports RSA-PSS and Ed25519.
const JWS_ALGS = [
  'HS256', 'HS384', 'HS512',
  'RS256', 'RS384', 'RS512',
  'PS256', 'PS384', 'PS512',
  'ES256', 'ES384', 'ES512',
  'EdDSA',
] as const;
export type JwsAlg = typeof JWS_ALGS[number];

export function isJwsAlg(alg: unknown): alg is JwsAlg {
  return (JWS_ALGS as readonly unknown[]).includes(alg);
}

const EC_CURVES: Record<string, string> = {
  ES256: 'P-256',
  ES384: 'P-384',
  ES512: 'P-521',
};

type ImportAlgorithm = { name: string, hash?: string, namedCurve?: string };

// Returns the WebCrypto import parameters for a JWS alg.
export function getImportAlgorithm(alg: JwsAlg): ImportAlgorithm {
  const hash = `SHA-${alg.slice(-3)}`;
  switch (alg.slice(0, 2)) {
    case 'HS':
      return { name: 'HMAC', hash };
    case 'RS':
      return { name: 'RSASSA-PKCS1-v1_5', hash };
    case 'PS':
      return { name: 'RSA-PSS', hash };
    case 'ES':
      return { name: 'ECDSA', namedCurve: EC_CURVES[alg] };
  }
  return { name: 'Ed25519' };
}

// Throws if the CryptoKey cannot be used with the JWS alg.
// This compares the algorithm name, hash, and named curve of the key with the alg.
// An RSA key must have a modulus length of 2048 bits or more.
export function assertCryptoKeyMatchesAlg(key: CryptoKey, alg: JwsAlg) {
  const algorithm = key.algorithm as { name?: string, hash?: { name?: string }, namedCurve?: string, modulusLength?: number };
  const expected = getImportAlgorithm(alg);
  if (algorithm.name !== expected.name) {
    throw new TypeError(`Key algorithm ${algorithm.name} cannot be used with ${alg}`);
  }
  if (expected.hash != null && algorithm.hash?.name !== expected.hash) {
    throw new TypeError(`Key hash cannot be used with ${alg}`);
  }
  if (expected.namedCurve != null && algorithm.namedCurve !== expected.namedCurve) {
    throw new TypeError(`Key curve cannot be used with ${alg}`);
  }
  if (alg.startsWith('HS') ? key.type !== 'secret' : key.type === 'secret') {
    throw new TypeError(`Key type ${key.type} cannot be used with ${alg}`);
  }
  if ((alg.startsWith('RS') || alg.startsWith('PS')) && !((algorithm.modulusLength ?? 0) >= 2048)) {
    throw new TypeError(`${alg} requires a key modulus length of 2048 bits or more`);
  }
}

export class PemKey {
  keyString: string;
  type: 'public' | 'private';
  constructor(keyString: string) {
    if (keyString.startsWith('-----BEGIN PUBLIC KEY-----')) {
      this.type = 'public';
    } else if (
      keyString.startsWith('-----BEGIN PRIVATE KEY-----')
    ) {
      this.type = 'private';
    } else {
      throw new TypeError('Attempt to construct PemKey with string that is evidently not a PEM');
    }
    this.keyString = keyString;
  }

  // Imports the key as a CryptoKey for the JWS alg.
  // A public key (SPKI) gets the 'verify' usage. A private key (PKCS#8) gets the 'sign' usage.
  // Throws if the alg is not an asymmetric JWS alg, or if the key does not match the alg.
  async getKeyLike(alg: string): Promise<CryptoKey> {
    if (!isJwsAlg(alg) || alg.startsWith('HS')) {
      throw new TypeError(`alg ${alg} cannot be used with a PEM key`);
    }
    const body = this.keyString
      .replace(/-----(BEGIN|END) (PUBLIC|PRIVATE) KEY-----/g, '')
      .replace(/\s/g, '');
    const der = decodeBytesFromBase64String(body);
    const key = await crypto.subtle.importKey(
      this.type === 'public' ? 'spki' : 'pkcs8',
      der,
      getImportAlgorithm(alg),
      false,
      [ this.type === 'public' ? 'verify' : 'sign' ],
    );
    assertCryptoKeyMatchesAlg(key, alg);
    return key;
  }
}

// Returns the default JWS alg for a JWK that has no alg field.
function getDefaultJwkAlg(jwk: JsonWebKey): string | undefined {
  switch (jwk.kty) {
    case 'oct':
      return 'HS256';
    case 'RSA':
      return 'RS256';
    case 'EC':
      return Object.keys(EC_CURVES).find((alg) => EC_CURVES[alg] === jwk.crv);
    case 'OKP':
      return jwk.crv === 'Ed25519' ? 'EdDSA' : undefined;
  }
  return undefined;
}

export class JwkKey {
  jwk: JsonWebKey
  constructor(jwk: JsonWebKey) {
    this.jwk = jwk;
  }

  // For an 'oct' JWK, returns the bytes of the secret. Otherwise, imports the key
  // as a CryptoKey for the JWS alg. A key with a 'd' field gets the 'sign' usage,
  // and a key with no 'd' field gets the 'verify' usage.
  // If alg is not given, the alg field of the JWK is used. If the JWK has no alg field,
  // a default alg for the key type is used: HS256 for oct, RS256 for RSA,
  // the ES alg of the curve for EC, and EdDSA for Ed25519.
  // Throws Error('JWK type not supported.') if the JWK has no 'kty' value.
  // Throws if the alg is not supported, if the JWK has an alg field that is not equal to alg,
  // or if the key does not match the alg.
  async getSecretOrKeyLike(alg?: string): Promise<Uint8Array | CryptoKey> {
    if (this.jwk.kty == null) {
      throw new Error('JWK type not supported.');
    }
    const jwk = this.jwk;
    if (alg != null && jwk.alg != null && jwk.alg !== alg) {
      throw new TypeError(`JWK alg ${jwk.alg} does not match ${alg}`);
    }
    const keyAlg = alg ?? jwk.alg ?? getDefaultJwkAlg(jwk);
    if (!isJwsAlg(keyAlg)) {
      throw new TypeError(`alg ${keyAlg} is not supported`);
    }
    if (jwk.kty === 'oct') {
      if (!keyAlg.startsWith('HS')) {
        throw new TypeError(`alg ${keyAlg} cannot be used with an oct JWK`);
      }
      if (typeof jwk.k !== 'string' || jwk.k === '') {
        throw new TypeError('JWK has no "k" value');
      }
      if (!/^[A-Za-z0-9_-]*$/.test(jwk.k)) {
        throw new TypeError('JWK "k" value is not base64url');
      }
      return decodeBytesFromBase64String(jwk.k);
    }
    if (keyAlg.startsWith('HS')) {
      throw new TypeError(`alg ${keyAlg} cannot be used with a ${jwk.kty} JWK`);
    }
    const keyData: JsonWebKey = { ...jwk };
    delete keyData.alg;
    delete keyData.use;
    delete keyData.key_ops;
    const key = await crypto.subtle.importKey(
      'jwk',
      keyData,
      getImportAlgorithm(keyAlg),
      false,
      [ jwk.d != null ? 'sign' : 'verify' ],
    );
    assertCryptoKeyMatchesAlg(key, keyAlg);
    return key;
  }
}

export function isSymmetricSecret(key: Uint8Array | CryptoKey | PemKey | JwkKey) {
  if (key instanceof Uint8Array) {
    return true;
  } else if (key instanceof PemKey) {
    return false;
  } else if (key instanceof JwkKey) {
    return key.jwk.kty === 'oct';
  }

  return key.type === 'secret';
}

function isPem(keyString: string) {
  return (
    keyString.startsWith('-----BEGIN PUBLIC KEY-----') ||
    keyString.startsWith('-----BEGIN PRIVATE KEY-----')
  );
}

function isJsonWebKey(obj: unknown): obj is JsonWebKey {
  if (obj == null) { return false; }
  return (obj as JsonWebKey).kty != null;
}

// Key text that starts with '-----BEGIN', but is not a SPKI public key or a PKCS#8 private key.
// loadKey() returns it so that the text is not used as a secret.
// The text is neither of the two PEM types that PemKey.getKeyLike() imports,
// so getKeyLike() throws.
class UnsupportedPemKey extends PemKey {
  constructor(keyString: string) {
    super('-----BEGIN PUBLIC KEY-----');
    this.keyString = keyString;
    this.type = /^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(keyString) ? 'private' : 'public';
  }
}

// Key text that is a JSON object with a missing or null 'kty', for example a JWK Set.
// loadKey() returns it so that the text is not used as a secret.
// JwkKey.getSecretOrKeyLike() throws for a JWK with a missing or null 'kty', so the key cannot be imported.
class UnsupportedJwkKey extends JwkKey {
}

function isPlainObject(obj: unknown): obj is Record<string, unknown> {
  return obj != null && typeof obj === 'object' && !Array.isArray(obj);
}

// Returns a PemKey or JwkKey if the text, without the whitespace before and after it,
// is a PEM, a JWK, or a JSON object with a missing or null 'kty'. Otherwise, returns null.
// Text that starts with '-----BEGIN' always gives a PemKey.
// Text that is a JSON object with a missing or null 'kty' gives an UnsupportedJwkKey.
function parseKeyText(text: string): PemKey | JwkKey | null {
  const keyText = text.trim();
  if (keyText.startsWith('-----BEGIN')) {
    return isPem(keyText) ? new PemKey(keyText) : new UnsupportedPemKey(keyText);
  }
  if (keyText.startsWith('{')) {
    let jsonObj: unknown = null;
    try {
      jsonObj = JSON.parse(keyText);
    } catch {
    }
    if (isJsonWebKey(jsonObj)) {
      return new JwkKey(jsonObj);
    }
    if (isPlainObject(jsonObj)) {
      return new UnsupportedJwkKey(jsonObj as JsonWebKey);
    }
  }
  return null;
}

// Loads a key from a GRIP configuration value.
// - A string that starts with 'base64:' is decoded to a Uint8Array first.
// - A string or Uint8Array whose text is a PEM (SPKI or PKCS#8) or a JWK gives a PemKey or JwkKey.
//   Whitespace before and after the text is ignored.
// - Text that starts with '-----BEGIN' but is not a SPKI or PKCS#8 PEM gives a PemKey
//   that cannot be imported. It is not used as a secret.
// - Text that is a JSON object with a missing or null 'kty' (for example a JWK Set) gives a JwkKey
//   that cannot be imported. It is not used as a secret.
// - Any other string gives the Uint8Array of its UTF-8 bytes, with no change to whitespace.
//   Any other Uint8Array is returned as it is.
// - A JsonWebKey object gives a JwkKey.
export function loadKey(key: string | JsonWebKey | Uint8Array | CryptoKey): Uint8Array | CryptoKey | PemKey | JwkKey {

  let result: string | JsonWebKey | Uint8Array | CryptoKey = key;

  if (typeof result === 'string' && result.startsWith('base64:')) {
    result = decodeBytesFromBase64String(result.slice(7));
  }

  if (typeof result === 'string') {
    return parseKeyText(result) ?? textEncoder.encode(result);
  }

  if (result instanceof Uint8Array) {
    return parseKeyText(textDecoder.decode(result)) ?? result;
  }

  if (isJsonWebKey(result)) {
    return new JwkKey(result);
  }

  return result;

}
