import { loadKey, JwkKey, PemKey } from './keys.js';
import { decodeBase64Url, getSignatureAlgorithm, isJwsAlg } from '../internal/jws.js';
import { getJwsCryptoKey } from '../internal/cryptoKey.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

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
        throw new TypeError('The JWS part is not a JSON object');
    }
    return value;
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
    const verifyKey = await getJwsCryptoKey(key, alg, 'verify');

    const signature = decodeBase64Url(signaturePart);
    const data = textEncoder.encode(`${headerPart}.${payloadPart}`);
    if (!await crypto.subtle.verify(getSignatureAlgorithm(alg), verifyKey, signature, data)) {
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
// The header must not have a 'crit' parameter.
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
