import * as jose from 'jose';
import { isSymmetricSecret, loadKey, JwkKey, PemKey } from './keys.js';

// Validate the specified JWT token and key. This method is used to validate
// the GRIP-SIG header coming from GRIP proxies such as Pushpin or Fastly Fanout.
// The token must have an expiration ('exp') claim, and the token must not be expired.
// Returns false if the token is not valid for the key.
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
