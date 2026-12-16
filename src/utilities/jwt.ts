import { decodeBytesFromBase64String } from './base64.js';
import {
    assertCryptoKeyMatchesAlg,
    getImportAlgorithm,
    isJwsAlg,
    loadKey,
    JwkKey,
    PemKey,
    type JwsAlg,
} from './keys.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// An empty HMAC secret gives a signature that anyone can create.
function isEmptySecret(key: Uint8Array | CryptoKey) {
    if (key instanceof Uint8Array) {
        return key.length === 0;
    }
    const algorithm = key.algorithm as { name?: string; length?: number };
    return algorithm.name === 'HMAC' && algorithm.length === 0;
}

function decodeBase64Url(str: string) {
    if (!/^[A-Za-z0-9_-]*$/.test(str)) {
        throw new TypeError('Invalid base64url sequence');
    }
    return decodeBytesFromBase64String(str);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function decodeJsonObject(part: string) {
    const value: unknown = JSON.parse(textDecoder.decode(decodeBase64Url(part)));
    if (!isPlainObject(value)) {
        throw new TypeError('JWS part is not a JSON object');
    }
    return value;
}

// Returns the parameters for crypto.subtle.verify() for a JWS alg.
function getVerifyAlgorithm(alg: JwsAlg) {
    const hash = `SHA-${alg.slice(-3)}`;
    switch (alg.slice(0, 2)) {
        case 'PS':
            return { name: 'RSA-PSS', saltLength: parseInt(alg.slice(-3), 10) >> 3 };
        case 'ES':
            return { name: 'ECDSA', hash };
    }
    return { name: getImportAlgorithm(alg).name };
}

// Gets a CryptoKey that can verify a signature of the JWS alg.
// Returns null if the key is an empty secret.
// Throws if the key cannot be used with the alg.
async function getVerifyKey(key: Uint8Array | CryptoKey | PemKey | JwkKey, alg: JwsAlg): Promise<CryptoKey | null> {
    let verifyKey: Uint8Array | CryptoKey;
    if (key instanceof PemKey) {
        verifyKey = await key.getKeyLike(alg);
    } else if (key instanceof JwkKey) {
        verifyKey = await key.getSecretOrKeyLike(alg);
    } else {
        verifyKey = key;
    }

    if (verifyKey instanceof Uint8Array) {
        if (!alg.startsWith('HS')) {
            throw new TypeError(`alg ${alg} cannot be used with a secret`);
        }
        if (isEmptySecret(verifyKey)) {
            return null;
        }
        return crypto.subtle.importKey('raw', verifyKey, getImportAlgorithm(alg), false, [ 'verify' ]);
    }

    if (typeof CryptoKey !== 'function' || !(verifyKey instanceof CryptoKey)) {
        throw new TypeError('Key is not a CryptoKey');
    }
    assertCryptoKeyMatchesAlg(verifyKey, alg);
    if (isEmptySecret(verifyKey)) {
        return null;
    }
    if (verifyKey.type === 'private' || !verifyKey.usages.includes('verify')) {
        throw new TypeError('Key cannot be used to verify');
    }
    return verifyKey;
}

async function verifyJwt(token: string, key: string | Uint8Array | CryptoKey | PemKey | JwkKey, iss?: string) {
    if (typeof token !== 'string') {
        return false;
    }
    const parts = token.split('.');
    if (parts.length !== 3) {
        return false;
    }
    const [ headerPart, payloadPart, signaturePart ] = parts;

    const header = decodeJsonObject(headerPart);
    const alg = header.alg;
    if (!isJwsAlg(alg) || header.crit !== undefined) {
        return false;
    }

    if (typeof key === 'string' || key instanceof Uint8Array) {
        key = loadKey(key);
    }
    const verifyKey = await getVerifyKey(key, alg);
    if (verifyKey == null) {
        return false;
    }

    const signature = decodeBase64Url(signaturePart);
    const data = textEncoder.encode(`${headerPart}.${payloadPart}`);
    if (!await crypto.subtle.verify(getVerifyAlgorithm(alg), verifyKey, signature, data)) {
        return false;
    }

    const payload = decodeJsonObject(payloadPart);
    const now = Math.floor(Date.now() / 1000);
    const { exp, nbf, iat } = payload;
    if (typeof exp !== 'number' || exp <= now) {
        return false;
    }
    if (nbf !== undefined && (typeof nbf !== 'number' || nbf > now)) {
        return false;
    }
    if (iat !== undefined && typeof iat !== 'number') {
        return false;
    }

    if (iss != null) {
        if (payload.iss !== iss) {
            return false;
        }
    }

    return true;
}

// Validate the specified JWT token and key. This method is used to validate
// the GRIP-SIG header coming from GRIP proxies such as Pushpin or Fastly Fanout.
// The token must be a JWS in compact form, signed with HS256/384/512, RS256/384/512,
// PS256/384/512, ES256/384/512, or EdDSA (Ed25519). The alg of the token must match the key.
// The token must have an expiration ('exp') claim, and the token must not be expired.
// If the token has a 'nbf' claim, the time must not be before it.
// Returns false if the token is not valid for the key.
// Returns false if the key is an empty secret.
// This function does not throw.
export async function validateSig(token: string, key: string | Uint8Array | CryptoKey | PemKey | JwkKey, iss?: string) {
    try {
        return await verifyJwt(token, key, iss);
    } catch {
        return false;
    }
}
