// Internal helpers for JWS and WebCrypto. No index module re-exports this module.

import { decodeBytesFromBase64String, encodeBytesToBase64String } from '../utilities/base64.js';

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

// Returns the ES alg for an EC named curve, or undefined for other curves.
export function getEcAlgForCurve(curve: unknown): JwsAlg | undefined {
    return (Object.keys(EC_CURVES) as JwsAlg[]).find((alg) => EC_CURVES[alg] === curve);
}

export type ImportAlgorithm = { name: string, hash?: string, namedCurve?: string };

// Returns the parameters for crypto.subtle.importKey() for a JWS alg.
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

// Returns the parameters for crypto.subtle.sign() and crypto.subtle.verify() for a JWS alg.
// ECDSA signatures in WebCrypto are r || s, which is the JWS format.
export function getSignatureAlgorithm(alg: JwsAlg): { name: string, hash?: string, saltLength?: number } {
    switch (alg.slice(0, 2)) {
        case 'PS':
            return { name: 'RSA-PSS', saltLength: parseInt(alg.slice(-3), 10) >> 3 };
        case 'ES':
            return { name: 'ECDSA', hash: `SHA-${alg.slice(-3)}` };
    }
    return { name: getImportAlgorithm(alg).name };
}

// Throws if the CryptoKey cannot be used with the JWS alg.
// This compares the algorithm name, hash, and named curve of the key with the alg.
// An HS alg needs a secret key, and the other algs need a key that is not secret.
// An RSA key must have a modulus length of 2048 bits or more.
export function assertCryptoKeyMatchesAlg(key: CryptoKey, alg: JwsAlg) {
    const algorithm = key.algorithm as { name?: string, hash?: { name?: string }, namedCurve?: string, modulusLength?: number };
    const expected = getImportAlgorithm(alg);
    if (algorithm.name !== expected.name) {
        throw new TypeError(`A ${algorithm.name} key cannot be used with ${alg}`);
    }
    if (expected.hash != null && algorithm.hash?.name !== expected.hash) {
        throw new TypeError(`The hash of the key cannot be used with ${alg}`);
    }
    if (expected.namedCurve != null && algorithm.namedCurve !== expected.namedCurve) {
        throw new TypeError(`The curve of the key cannot be used with ${alg}`);
    }
    if (alg.startsWith('HS') ? key.type !== 'secret' : key.type === 'secret') {
        throw new TypeError(`A ${key.type} key cannot be used with ${alg}`);
    }
    if ((alg.startsWith('RS') || alg.startsWith('PS')) && !((algorithm.modulusLength ?? 0) >= 2048)) {
        throw new TypeError(`${alg} needs a key modulus length of 2048 bits or more`);
    }
}

// Decodes base64url with no padding. Throws a TypeError for any other character.
export function decodeBase64Url(str: string) {
    if (!/^[A-Za-z0-9_-]*$/.test(str)) {
        throw new TypeError('Invalid base64url sequence');
    }
    return decodeBytesFromBase64String(str);
}

// Encodes bytes as base64url with no padding.
export function encodeBase64Url(bytes: Uint8Array) {
    return encodeBytesToBase64String(bytes)
        .replace(/=+$/, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
}
