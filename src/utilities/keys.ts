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
  // Throws if the alg is not supported, if the JWK has an alg field that is not equal to alg,
  // or if the key does not match the alg.
  async getSecretOrKeyLike(alg?: string): Promise<Uint8Array | CryptoKey> {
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

export function loadKey(key: string | JsonWebKey | Uint8Array | CryptoKey): Uint8Array | CryptoKey | PemKey | JwkKey {

  let result: string | JsonWebKey | Uint8Array | CryptoKey | PemKey | JwkKey = key;

  if (typeof result === 'string' && result.startsWith('base64:')) {
    result = result.slice(7);
    result = decodeBytesFromBase64String(result);
  }

  // If the array starts with five hyphens,
  // it might be a PEM-encoded SPKI or PKCS#8 key
  if (result instanceof Uint8Array && result.at(0) === 45 &&
    result.at(1) === 45 &&
    result.at(2) === 45 &&
    result.at(3) === 45 &&
    result.at(4) === 45
  ) {
    let keyString: string | null = null;
    try {
      keyString = textDecoder.decode(result);
    } catch {
    }

    if (keyString != null) {
      if (isPem(keyString)) {
        result = new PemKey(keyString);
      }
    }
  }

  if (typeof result === 'string') {
    if (isPem(result)) {
      result = new PemKey(result);
    }
  }

  // '{'
  if (result instanceof Uint8Array && result.at(0) === 123) {
    let keyString: string | null = null;
    try {
      keyString = textDecoder.decode(result);
    } catch {
    }

    if (keyString != null) {
      let jsonObj: unknown = null;
      try {
        jsonObj = JSON.parse(keyString);
      } catch {
      }

      if (jsonObj != null && isJsonWebKey(jsonObj)) {
        result = new JwkKey(jsonObj);
      }
    }
  }

  if (typeof result === 'string') {
    if (result.startsWith('{')) {
      let jsonObj: unknown = null;
      try {
        jsonObj = JSON.parse(result);
      } catch {
      }

      if (jsonObj != null && isJsonWebKey(jsonObj)) {
        result = new JwkKey(jsonObj);
      }
    }
  }

  if (isJsonWebKey(result)) {
    result = new JwkKey(result);
  }

  if (typeof result === 'string') {
    result = textEncoder.encode(result);
  }

  return result;

}
