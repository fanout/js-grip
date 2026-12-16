import * as jose from 'jose';
import { isSymmetricSecret, loadKey, JwkKey, PemKey } from './keys.js';

// An empty HMAC secret gives a signature that anyone can create.
function isEmptySecret(key: Uint8Array | jose.KeyLike) {
    if (key instanceof Uint8Array) {
        return key.length === 0;
    }
    if ((key as { symmetricKeySize?: number }).symmetricKeySize === 0) {
        return true;
    }
    const algorithm = (key as { algorithm?: { name?: string; length?: number } }).algorithm;
    return algorithm?.name === 'HMAC' && algorithm.length === 0;
}

// Validate the specified JWT token and key. This method is used to validate
// the GRIP-SIG header coming from GRIP proxies such as Pushpin or Fastly Fanout.
// The token must have an expiration ('exp') claim, and the token must not be expired.
// Returns false if the token is not valid for the key.
// Returns false if the key is an empty secret.
export async function validateSig(token: string, key: string | Uint8Array | jose.KeyLike | PemKey | JwkKey, iss?: string) {

    if (typeof key === 'string' || key instanceof Uint8Array) {
        key = loadKey(key);
    }

    try {
        let verifyKey: Uint8Array | jose.KeyLike;

        if (key instanceof JwkKey || key instanceof PemKey) {
            const header = jose.decodeProtectedHeader(token);
            const alg = header.alg ?? (isSymmetricSecret(key) ? 'HS256' : 'RS256');
            if (key instanceof JwkKey) {
                verifyKey = await key.getSecretOrKeyLike(alg);
            } else {
                verifyKey = await key.getKeyLike(alg);
            }
        } else {
            verifyKey = key;
        }

        if (isEmptySecret(verifyKey)) {
            return false;
        }

        const claim = await jose.jwtVerify(token, verifyKey, { requiredClaims: ['exp'] });

        if (iss != null) {
            if (claim.payload.iss !== iss) {
                return false;
            }
        }
    } catch {
        return false;
    }

    return true;
}
