import * as jose from 'jose';
import { decodeBytesFromBase64String } from './base64.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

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

  async getKeyLike(alg: string) {
    if (this.keyString.indexOf('-----BEGIN PRIVATE KEY-----') === 0) {
      return jose.importPKCS8(this.keyString, alg);
    }
    if (this.keyString.indexOf('-----BEGIN PUBLIC KEY-----') === 0) {
      return jose.importSPKI(this.keyString, alg);
    }
    throw new Error('PEM type not supported.');
  }
}

export class JwkKey {
  jwk: JsonWebKey
  constructor(jwk: JsonWebKey) {
    this.jwk = jwk;
  }

  async getSecretOrKeyLike(alg?: string) {
    if (this.jwk.kty == null) {
      throw new Error('JWK type not supported.');
    }
    return jose.importJWK(this.jwk as jose.JWK, alg);
  }
}

export function isSymmetricSecret(key: Uint8Array | jose.KeyLike | PemKey | JwkKey) {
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
export function loadKey(key: string | JsonWebKey | Uint8Array | jose.KeyLike): Uint8Array | jose.KeyLike | PemKey | JwkKey {

  let result: string | JsonWebKey | Uint8Array | jose.KeyLike = key;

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
