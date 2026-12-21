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

// Gets a CryptoKey that can sign or verify (as given by usage) a JWS that uses the alg.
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
        return crypto.subtle.importKey('raw', cryptoKey, getImportAlgorithm(alg), false, [ usage ]);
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
