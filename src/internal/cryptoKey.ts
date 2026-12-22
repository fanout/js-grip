// Internal helper that gets a CryptoKey to sign or verify a JWS.
// No index module re-exports this module.

import { JwkKey, PemKey } from '../utilities/keys.js';
import { assertCryptoKeyMatchesAlg, getImportAlgorithm, type JwsAlg } from './jws.js';

// Returns true if the key is a Uint8Array of length 0, or an HMAC CryptoKey of length 0.
function isEmptySecret(key: Uint8Array | CryptoKey) {
    if (key instanceof Uint8Array) {
        return key.length === 0;
    }
    const algorithm = key.algorithm as { name?: string; length?: number };
    return algorithm.name === 'HMAC' && algorithm.length === 0;
}

// Returns true if the 'key_ops' and 'use' fields of the JWK allow the usage.
// If 'key_ops' is present, it must be an array that includes the usage.
// If 'use' is present, it must be 'sig'.
// If both fields are present, both must allow the usage.
function jwkAllowsUsage(jwk: JsonWebKey, usage: 'sign' | 'verify') {
    if (jwk.key_ops !== undefined && !(Array.isArray(jwk.key_ops) && jwk.key_ops.includes(usage))) {
        return false;
    }
    if (jwk.use !== undefined && jwk.use !== 'sig') {
        return false;
    }
    return true;
}

// Gets a CryptoKey that can sign or verify (as given by usage) a JWS that uses the alg.
// For a JwkKey, the 'key_ops' and 'use' fields of the JWK must allow the usage.
// Throws an Error if the key is an empty secret.
// Throws if the key cannot be used with the alg, or does not allow the usage.
export async function getJwsCryptoKey(
    key: Uint8Array | CryptoKey | PemKey | JwkKey,
    alg: JwsAlg,
    usage: 'sign' | 'verify',
): Promise<CryptoKey> {
    let cryptoKey: Uint8Array | CryptoKey;
    if (key instanceof PemKey) {
        cryptoKey = await key.getKeyLike(alg);
    } else if (key instanceof JwkKey) {
        if (!jwkAllowsUsage(key.jwk, usage)) {
            throw new TypeError(`The JWK does not allow the ${usage} operation`);
        }
        cryptoKey = await key.getSecretOrKeyLike(alg);
    } else {
        cryptoKey = key;
    }

    if (cryptoKey instanceof Uint8Array) {
        if (!alg.startsWith('HS')) {
            throw new TypeError(`A secret cannot be used with ${alg}`);
        }
        if (isEmptySecret(cryptoKey)) {
            throw new Error('The key is an empty secret');
        }
        return crypto.subtle.importKey('raw', cryptoKey as BufferSource, getImportAlgorithm(alg), false, [ usage ]);
    }

    if (typeof CryptoKey !== 'function' || !(cryptoKey instanceof CryptoKey)) {
        throw new TypeError('The key is not a Uint8Array, CryptoKey, PemKey, or JwkKey');
    }
    assertCryptoKeyMatchesAlg(cryptoKey, alg);
    if (isEmptySecret(cryptoKey)) {
        throw new Error('The key is an empty secret');
    }
    if (cryptoKey.type === (usage === 'verify' ? 'private' : 'public') || !cryptoKey.usages.includes(usage)) {
        throw new TypeError(`The key cannot be used to ${usage}`);
    }
    return cryptoKey;
}
