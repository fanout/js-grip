import { isSymmetricSecret, JwkKey, PemKey } from '../utilities/index.js';
import { encodeBase64Url, getSignatureAlgorithm, isJwsAlg } from '../internal/jws.js';
import { getJwsCryptoKey } from '../internal/cryptoKey.js';
import { type IAuth } from './IAuth.js';

const textEncoder = new TextEncoder();

// The time from the creation of a token to its expiration, in seconds.
const EXPIRES_IN_SECONDS = 600;

// JWT authentication class used for building auth headers containing
// JSON web token information in the form of a claim and corresponding key.
export class Jwt implements IAuth {
    private readonly _claim: Record<string, string>;
    private readonly _key: Uint8Array | CryptoKey | PemKey | JwkKey;
    private readonly _alg?: string;

    constructor(claim: Record<string, string>, key: Uint8Array | CryptoKey | PemKey | JwkKey, alg?: string) {
        // Initialize with the specified claim and key.
        this._claim = claim;
        this._key = key;
        this._alg = alg;
    }

    // Returns the auth header containing the JWT token in Bearer format.
    // The token has the header { alg } and the claim with an 'exp' claim
    // that is 10 minutes after the current time.
    // If no alg is given, the alg is HS256 for a symmetric key, and RS256 for other keys.
    // Throws an Error if the key is an empty secret, if the alg is not supported,
    // or if the key cannot sign with the alg.
    async buildHeader() {

        const key = this._key;
        const alg = this._alg ?? (isSymmetricSecret(key) ? 'HS256' : 'RS256');
        if (!isJwsAlg(alg)) {
            throw new Error(`alg ${alg} is not supported`);
        }

        const signKey = await getJwsCryptoKey(key, alg, 'sign');

        const header = encodeBase64Url(textEncoder.encode(JSON.stringify({ alg })));
        const payload = encodeBase64Url(textEncoder.encode(JSON.stringify({
            ...this._claim,
            exp: Math.floor(Date.now() / 1000) + EXPIRES_IN_SECONDS,
        })));
        const signingInput = `${header}.${payload}`;
        const signature = await crypto.subtle.sign(getSignatureAlgorithm(alg), signKey, textEncoder.encode(signingInput));
        const token = `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`;

        return `Bearer ${token}`;
    }

    getClaim() {
        return this._claim;
    }

    getKey(): Uint8Array | CryptoKey | PemKey | JwkKey {
        return this._key;
    }
}
