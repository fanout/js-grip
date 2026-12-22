import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import * as jose from 'jose';
import {
    constants as cryptoConstants,
    createPrivateKey,
    createPublicKey,
    createSecretKey,
    generateKeyPairSync,
    sign as cryptoSign,
    verify as cryptoVerify,
} from 'node:crypto';
import { HttpStreamFormat, Item, JwkKey, PemKey, Publisher, PublishError, PublisherClient, validateSig } from '../../../src/index.js';
import {
    SAMPLEKEY_EC_PUBLIC_JWK,
    SAMPLEKEY_EC_PUBLIC_PEM,
    SAMPLEKEY_HMAC_JWK,
    SAMPLEKEY_RSA_PRIVATE_PEM,
    SAMPLEKEY_RSA_PUBLIC_JWK,
    SAMPLEKEY_RSA_PUBLIC_PEM,
} from '../sampleKeys.js';

const textEncoder = new TextEncoder();

describe('utilities/jwt', () => {
    describe('#validateSig', () => {
        describe('Using HS256', () => {
            it('check that a signature can be validated', async () => {

                const signJwt = new jose.SignJWT({ 'claim': 'hello' })
                  .setProtectedHeader({ alg: 'HS256' })
                  .setExpirationTime('1h');
                const token = await signJwt.sign(textEncoder.encode('key=='));

                assert.ok(await validateSig(token, 'key=='));
            });
            it('check that a signature can\'t be validated if it\'s expired', async () => {

                const signJwt = new jose.SignJWT({ 'claim': 'hello' })
                  .setProtectedHeader({ alg: 'HS256' })
                  .setExpirationTime('-1h');
                const token = await signJwt.sign(textEncoder.encode('key=='));

                assert.ok(!await validateSig(token, 'key=='));
            });
            it('check that a signature can\'t be validated if the key doesn\'t match', async () => {

                const signJwt = new jose.SignJWT({ 'claim': 'hello' })
                  .setProtectedHeader({ alg: 'HS256' })
                  .setExpirationTime('1h');
                const token = await signJwt.sign(textEncoder.encode('key=='));

                assert.ok(!await validateSig(token, 'key==='));
            });
            it('check the ISS of a claim', async () => {

                const signJwt = new jose.SignJWT({
                    'claim': 'hello',
                    'iss': 'foo',
                  })
                  .setProtectedHeader({ alg: 'HS256' })
                  .setExpirationTime('1h');
                const token = await signJwt.sign(textEncoder.encode('key=='));

                assert.ok(await validateSig(token, 'key==', 'foo'));
            });
            it('check claim with missing ISS won\'t validate', async () => {

                const signJwt = new jose.SignJWT({ 'claim': 'hello' })
                  .setProtectedHeader({ alg: 'HS256' })
                  .setExpirationTime('1h');
                const token = await signJwt.sign(textEncoder.encode('key=='));

                assert.ok(!await validateSig(token, 'key==', 'foo'));
            });
            it('check claim with mismatched ISS won\'t validate', async () => {

                const signJwt = new jose.SignJWT({
                    'claim': 'hello',
                    'iss': 'bar',
                  })
                  .setProtectedHeader({ alg: 'HS256' })
                  .setExpirationTime('1h');
                const token = await signJwt.sign(textEncoder.encode('key=='));

                assert.ok(!await validateSig(token, 'key==', 'foo'));
            });
            describe('with an empty key', () => {
                let token: string;
                before(async () => {
                    token = await new jose.SignJWT({ 'claim': 'hello' })
                      .setProtectedHeader({ alg: 'HS256' })
                      .setExpirationTime('1h')
                      .sign(new Uint8Array(0));
                });
                it('returns false for an empty string', async () => {
                    assert.strictEqual(await validateSig(token, ''), false);
                });
                it('returns false for a base64: prefix with no data', async () => {
                    assert.strictEqual(await validateSig(token, 'base64:'), false);
                });
                it('returns false for an empty Uint8Array', async () => {
                    assert.strictEqual(await validateSig(token, new Uint8Array(0)), false);
                });
                it('returns false for an empty KeyObject secret', async () => {
                    assert.strictEqual(await validateSig(token, createSecretKey(new Uint8Array(0)) as unknown as CryptoKey), false);
                });
                it('returns false for an HMAC CryptoKey that reports length 0', async () => {
                    const secret = new TextEncoder().encode('grip-key');
                    const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, [ 'verify' ]);
                    Object.defineProperty(key, 'algorithm', { value: { ...key.algorithm, length: 0 } });
                    const keyToken = await new jose.SignJWT({ 'claim': 'hello' })
                      .setProtectedHeader({ alg: 'HS256' })
                      .setExpirationTime('1h')
                      .sign(secret);
                    assert.strictEqual(await validateSig(keyToken, key), false);
                });
                it('returns true for an HMAC CryptoKey that is not empty', async () => {
                    const secret = new TextEncoder().encode('grip-key');
                    const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, [ 'verify' ]);
                    const goodToken = await new jose.SignJWT({ 'claim': 'hello' })
                      .setProtectedHeader({ alg: 'HS256' })
                      .setExpirationTime('1h')
                      .sign(secret);
                    assert.strictEqual(await validateSig(goodToken, key), true);
                });
                it('returns false for an oct JWK with an empty k, as a JSON string', async () => {
                    assert.strictEqual(await validateSig(token, JSON.stringify({ kty: 'oct', k: '' })), false);
                });
                it('returns false for an oct JWK with an empty k, as a JwkKey', async () => {
                    assert.strictEqual(await validateSig(token, new JwkKey({ kty: 'oct', k: '' })), false);
                });
                it('returns false for an oct JWK with no k, as a JwkKey', async () => {
                    assert.strictEqual(await validateSig(token, new JwkKey({ kty: 'oct' })), false);
                });
            });
        });
        describe('Using RS256', () => {
            let privateKey1: jose.KeyLike;
            before(async () => {
                privateKey1 = await jose.importPKCS8(SAMPLEKEY_RSA_PRIVATE_PEM, 'RS256');
            });
            it('check that a signature can be validated', async () => {

                const signJwt = new jose.SignJWT({ 'claim': 'hello' })
                  .setProtectedHeader({ alg: 'RS256' })
                  .setExpirationTime('1h');
                const token = await signJwt.sign(privateKey1);

                assert.ok(await validateSig(token, SAMPLEKEY_RSA_PUBLIC_PEM));
            });
            it('check that a signature can be validated when the key is loaded beforehand', async () => {

                const signJwt = new jose.SignJWT({ 'claim': 'hello' })
                  .setProtectedHeader({ alg: 'RS256' })
                  .setExpirationTime('1h');
                const token = await signJwt.sign(privateKey1);

                const publicKey1 = await crypto.subtle.importKey('jwk', SAMPLEKEY_RSA_PUBLIC_JWK, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, [ 'verify' ]);

                assert.ok(await validateSig(token, publicKey1));
            });
            it('check that a signature can\'t be validated if it\'s expired', async () => {

                const signJwt = new jose.SignJWT({ 'claim': 'hello' })
                  .setProtectedHeader({ alg: 'RS256' })
                  .setExpirationTime('-1h');
                const token = await signJwt.sign(privateKey1);

                assert.ok(!await validateSig(token, SAMPLEKEY_RSA_PUBLIC_PEM));
            });
            it('check that a signature can\'t be validated if the key doesn\'t match', async () => {

                const signJwt = new jose.SignJWT({ 'claim': 'hello' })
                  .setProtectedHeader({ alg: 'RS256' })
                  .setExpirationTime('1h');
                const token = await signJwt.sign(privateKey1);

                assert.ok(!await validateSig(token, SAMPLEKEY_EC_PUBLIC_PEM));
            });
            it('check the ISS of a claim', async () => {

                const signJwt = new jose.SignJWT({
                    'claim': 'hello',
                    'iss': 'foo',
                })
                    .setProtectedHeader({ alg: 'RS256' })
                    .setExpirationTime('1h');
                const token = await signJwt.sign(privateKey1);

                assert.ok(await validateSig(token, SAMPLEKEY_RSA_PUBLIC_PEM, 'foo'));
            });
            it('check claim with missing ISS won\'t validate', async () => {

                const signJwt = new jose.SignJWT({
                    'claim': 'hello',
                })
                    .setProtectedHeader({ alg: 'RS256' })
                    .setExpirationTime('1h');
                const token = await signJwt.sign(privateKey1);

                assert.ok(!await validateSig(token, SAMPLEKEY_RSA_PUBLIC_PEM, 'foo'));
            });
            it('check claim with mismatched ISS won\'t validate', async () => {

                const signJwt = new jose.SignJWT({
                    'claim': 'hello',
                    'iss': 'bar',
                })
                    .setProtectedHeader({ alg: 'RS256' })
                    .setExpirationTime('1h');
                const token = await signJwt.sign(privateKey1);

                assert.ok(!await validateSig(token, SAMPLEKEY_RSA_PUBLIC_PEM, 'foo'));
            });
        });
        describe('exp claim', () => {
            let rsaPrivateKey: jose.KeyLike;
            before(async () => {
                rsaPrivateKey = await jose.importPKCS8(SAMPLEKEY_RSA_PRIVATE_PEM, 'RS256');
            });
            it('validates an HS256 token that has exp', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'HS256' })
                    .setExpirationTime('1h')
                    .sign(textEncoder.encode('key=='));

                assert.strictEqual(await validateSig(token, 'key=='), true);
            });
            it('does not validate an HS256 token that has no exp', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'HS256' })
                    .sign(textEncoder.encode('key=='));

                assert.strictEqual(await validateSig(token, 'key=='), false);
            });
            it('does not validate an HS256 token that has no exp, with a matching iss', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello', 'iss': 'foo' })
                    .setProtectedHeader({ alg: 'HS256' })
                    .sign(textEncoder.encode('key=='));

                assert.strictEqual(await validateSig(token, 'key==', 'foo'), false);
            });
            it('does not validate an RS256 token that has no exp, with a PEM key', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'RS256' })
                    .sign(rsaPrivateKey);

                assert.strictEqual(await validateSig(token, SAMPLEKEY_RSA_PUBLIC_PEM), false);
            });
            it('does not validate an RS256 token that has no exp, with a JWK key', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'RS256' })
                    .sign(rsaPrivateKey);

                assert.strictEqual(await validateSig(token, new JwkKey(SAMPLEKEY_RSA_PUBLIC_JWK)), false);
            });
            it('does not validate an RS256 token that has no exp, with a CryptoKey key', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'RS256' })
                    .sign(rsaPrivateKey);
                const publicKey = await crypto.subtle.importKey('jwk', SAMPLEKEY_RSA_PUBLIC_JWK, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, [ 'verify' ]);

                assert.strictEqual(await validateSig(token, publicKey), false);
            });
        });
        describe('Using JWK keys', () => {
            let rsaPrivateKey: jose.KeyLike;
            let hmacSecret: Uint8Array;
            before(async () => {
                rsaPrivateKey = await jose.importPKCS8(SAMPLEKEY_RSA_PRIVATE_PEM, 'RS256');
                hmacSecret = await jose.importJWK(SAMPLEKEY_HMAC_JWK as jose.JWK, 'HS256') as Uint8Array;
            });
            it('validates an RS256 token with an RSA JWK key', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'RS256' })
                    .setExpirationTime('1h')
                    .sign(rsaPrivateKey);

                assert.strictEqual(await validateSig(token, new JwkKey(SAMPLEKEY_RSA_PUBLIC_JWK)), true);
                assert.strictEqual(await validateSig(token, JSON.stringify(SAMPLEKEY_RSA_PUBLIC_JWK)), true);
            });
            it('validates an HS256 token with an HMAC JWK key', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'HS256' })
                    .setExpirationTime('1h')
                    .sign(hmacSecret);

                assert.strictEqual(await validateSig(token, new JwkKey(SAMPLEKEY_HMAC_JWK)), true);
            });
            it('does not validate an expired RS256 token with an RSA JWK key', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'RS256' })
                    .setExpirationTime('-1h')
                    .sign(rsaPrivateKey);

                assert.strictEqual(await validateSig(token, new JwkKey(SAMPLEKEY_RSA_PUBLIC_JWK)), false);
            });
            it('does not validate an RS256 token with an RSA JWK key if the iss does not match', async () => {
                const token = await new jose.SignJWT({ 'claim': 'hello', 'iss': 'bar' })
                    .setProtectedHeader({ alg: 'RS256' })
                    .setExpirationTime('1h')
                    .sign(rsaPrivateKey);

                assert.strictEqual(await validateSig(token, new JwkKey(SAMPLEKEY_RSA_PUBLIC_JWK), 'foo'), false);
            });
        });
        describe('Token that does not match the key', () => {
            let rsaPrivateKey: jose.KeyLike;
            let hs256Token: string;
            let rs256Token: string;
            before(async () => {
                rsaPrivateKey = await jose.importPKCS8(SAMPLEKEY_RSA_PRIVATE_PEM, 'RS256');
                hs256Token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'HS256' })
                    .setExpirationTime('1h')
                    .sign(textEncoder.encode('key=='));
                rs256Token = await new jose.SignJWT({ 'claim': 'hello' })
                    .setProtectedHeader({ alg: 'RS256' })
                    .setExpirationTime('1h')
                    .sign(rsaPrivateKey);
            });
            it('returns false for an HS256 token with an EC PEM key', async () => {
                assert.strictEqual(await validateSig(hs256Token, SAMPLEKEY_EC_PUBLIC_PEM), false);
            });
            it('returns false for an RS256 token with an EC PEM key', async () => {
                assert.strictEqual(await validateSig(rs256Token, SAMPLEKEY_EC_PUBLIC_PEM), false);
            });
            it('returns false for an HS256 token with an RSA PEM key', async () => {
                assert.strictEqual(await validateSig(hs256Token, SAMPLEKEY_RSA_PUBLIC_PEM), false);
            });
            it('returns false for an HS256 token with an EC JWK key', async () => {
                assert.strictEqual(await validateSig(hs256Token, new JwkKey(SAMPLEKEY_EC_PUBLIC_JWK)), false);
            });
            it('returns false for an RS256 token with an EC JWK key', async () => {
                assert.strictEqual(await validateSig(rs256Token, new JwkKey(SAMPLEKEY_EC_PUBLIC_JWK)), false);
            });
            it('returns false for an RS256 token with an HMAC JWK key', async () => {
                assert.strictEqual(await validateSig(rs256Token, new JwkKey(SAMPLEKEY_HMAC_JWK)), false);
            });
            it('returns false for a token with an alg that is not supported', async () => {
                const header = Buffer.from(JSON.stringify({ alg: 'XYZ', typ: 'JWT' })).toString('base64url');
                const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
                const token = `${header}.${payload}.c2ln`;
                assert.strictEqual(await validateSig(token, SAMPLEKEY_RSA_PUBLIC_PEM), false);
                assert.strictEqual(await validateSig(token, new JwkKey(SAMPLEKEY_RSA_PUBLIC_JWK)), false);
            });
            it('returns false if the key import for the token\'s alg throws', async () => {
                // jose for Node.js imports a key for any alg. jose for WebCrypto runtimes
                // throws when the alg does not match the key. These keys throw in the same way.
                class StrictPemKey extends PemKey {
                    override async getKeyLike(alg: string) {
                        if (alg !== 'ES256') {
                            throw new jose.errors.JOSENotSupported(`alg ${alg} not supported`);
                        }
                        return super.getKeyLike(alg);
                    }
                }
                class StrictJwkKey extends JwkKey {
                    override async getSecretOrKeyLike(alg?: string) {
                        if (alg !== 'ES256') {
                            throw new jose.errors.JOSENotSupported(`alg ${alg} not supported`);
                        }
                        return super.getSecretOrKeyLike(alg);
                    }
                }
                const pemKey = new StrictPemKey(SAMPLEKEY_EC_PUBLIC_PEM);
                const jwkKey = new StrictJwkKey(SAMPLEKEY_EC_PUBLIC_JWK);
                assert.strictEqual(await validateSig(hs256Token, pemKey), false);
                assert.strictEqual(await validateSig(rs256Token, pemKey), false);
                assert.strictEqual(await validateSig(hs256Token, jwkKey), false);
                assert.strictEqual(await validateSig(rs256Token, jwkKey), false);
            });
            it('returns false for a token that is not a JWT', async () => {
                assert.strictEqual(await validateSig('not-a-jwt', SAMPLEKEY_RSA_PUBLIC_PEM), false);
                assert.strictEqual(await validateSig('not-a-jwt', new JwkKey(SAMPLEKEY_RSA_PUBLIC_JWK)), false);
                assert.strictEqual(await validateSig('not-a-jwt', 'key=='), false);
            });
        });
    });
});

describe('utilities/jwt #validateSig does not throw', () => {
    let token: string;
    before(async () => {
        token = await new jose.SignJWT({ 'claim': 'hello' })
            .setProtectedHeader({ alg: 'HS256' })
            .setExpirationTime('1h')
            .sign(textEncoder.encode('key=='));
    });
    it('returns false for a key that is not valid base64', async () => {
        assert.strictEqual(await validateSig(token, 'base64:='), false);
        assert.strictEqual(await validateSig(token, 'base64:a'), false);
    });
    it('returns false for a token that is not a string', async () => {
        for (const value of [ null, undefined, 1, {}, [], new Uint8Array(1) ]) {
            assert.strictEqual(await validateSig(value as unknown as string, 'key=='), false);
        }
    });
    it('returns false for a key of a type that is not supported', async () => {
        for (const value of [ null, undefined, 1, true, {}, [], { kty: 'oct', k: 'a2V5PT0' }, () => {} ]) {
            assert.strictEqual(await validateSig(token, value as unknown as string), false);
        }
    });
    it('returns false for a Node.js KeyObject', async () => {
        const rsaToken = await new jose.SignJWT({ 'claim': 'hello' })
            .setProtectedHeader({ alg: 'RS256' })
            .setExpirationTime('1h')
            .sign(createPrivateKey(SAMPLEKEY_RSA_PRIVATE_PEM));
        assert.strictEqual(await validateSig(rsaToken, SAMPLEKEY_RSA_PUBLIC_PEM), true);
        assert.strictEqual(await validateSig(rsaToken, createPublicKey(SAMPLEKEY_RSA_PUBLIC_PEM) as unknown as CryptoKey), false);
        assert.strictEqual(await validateSig(token, createSecretKey(textEncoder.encode('key==')) as unknown as CryptoKey), false);
    });
    it('returns false for a CryptoKey that does not have the verify usage', async () => {
        const key = await crypto.subtle.importKey('raw', textEncoder.encode('key=='), { name: 'HMAC', hash: 'SHA-256' }, false, [ 'sign' ]);
        assert.strictEqual(await validateSig(token, key), false);
    });
});

describe('utilities/jwt #validateSig with forms of an oct JWK k value', () => {
    // These bytes give '+', '/', and '=' in base64.
    const secret = new Uint8Array([ 0xfb, 0xff, 0xbf, 0x3e, 0x10 ]);
    const forms = {
        'base64 with padding': '+/+/PhA=',
        'base64 without padding': '+/+/PhA',
        'base64url': '-_-_PhA',
        'base64url with padding': '-_-_PhA=',
    };
    let token: string;
    before(async () => {
        token = await new jose.SignJWT({ 'claim': 'hello' })
            .setProtectedHeader({ alg: 'HS256' })
            .setExpirationTime('1h')
            .sign(secret);
    });
    for (const [ name, k ] of Object.entries(forms)) {
        it(`verifies with k as ${name}`, async () => {
            assert.deepStrictEqual(await new JwkKey({ kty: 'oct', k }).getSecretOrKeyLike('HS256'), secret);
            assert.strictEqual(await validateSig(token, new JwkKey({ kty: 'oct', k })), true);
            assert.strictEqual(await validateSig(token, JSON.stringify({ kty: 'oct', k })), true);
        });
    }
    it('does not verify with an empty k', async () => {
        assert.strictEqual(await validateSig(token, new JwkKey({ kty: 'oct', k: '' })), false);
    });
    // 'Z3JpcC1rZXk' is the base64url text of 'grip-key'.
    const invalidForms = {
        'a space': 'Z3Jp cC1rZXk',
        'a newline': 'Z3Jp\ncC1rZXk',
        'a tab': 'Z3Jp\tcC1rZXk',
        'a space at the end': 'Z3JpcC1rZXk ',
        'a period': 'Z3Jp.cC1rZXk',
        '= in the middle': 'Z3Jp=cC1rZXk',
        'three = at the end': 'Z3JpcC1rZXk===',
        'a character that is not ASCII': 'Z3JpcC1rZXk\u00e9',
    };
    for (const [ name, k ] of Object.entries(invalidForms)) {
        it(`throws a TypeError for k with ${name}, and does not verify`, async () => {
            const keyToken = await new jose.SignJWT({ 'claim': 'hello' })
                .setProtectedHeader({ alg: 'HS256' })
                .setExpirationTime('1h')
                .sign(textEncoder.encode('grip-key'));
            await assert.rejects(new JwkKey({ kty: 'oct', k }).getSecretOrKeyLike('HS256'), {
                name: 'TypeError',
                message: 'JWK "k" value is not base64 or base64url',
            });
            assert.strictEqual(await validateSig(keyToken, new JwkKey({ kty: 'oct', k })), false);
            assert.strictEqual(await validateSig(keyToken, JSON.stringify({ kty: 'oct', k })), false);
        });
    }
    it('makes publish reject with a PublishError for k with a space, and does not call fetch', async () => {
        let fetchCalled = false;
        const client = new PublisherClient({
            control_uri: 'https://example.com/',
            control_iss: 'foo',
            key: { kty: 'oct', k: 'Z3Jp cC1rZXk' },
        }, {
            async fetch() {
                fetchCalled = true;
                return new Response();
            },
        });
        await assert.rejects(client.publish('chan', new Item(new HttpStreamFormat('x'))), (err) => {
            assert.ok(err instanceof PublishError);
            assert.strictEqual(err.message, 'Could not build the Authorization header: JWK "k" value is not base64 or base64url');
            assert.strictEqual(err.context.statusCode, -1);
            return true;
        });
        assert.strictEqual(fetchCalled, false);
    });
    it('gives the same bytes for k in base64 and base64url, with and without padding', async () => {
        // 'grip-key!!' gives '==' padding in base64.
        const bytes = textEncoder.encode('grip-key!!');
        const values = [
            Buffer.from(bytes).toString('base64'),
            Buffer.from(bytes).toString('base64').replace(/=+$/, ''),
            Buffer.from(bytes).toString('base64url'),
            Buffer.from(bytes).toString('base64url') + '==',
        ];
        for (const k of values) {
            assert.deepStrictEqual(await new JwkKey({ kty: 'oct', k }).getSecretOrKeyLike('HS256'), bytes, k);
        }
    });
    it('does not verify a token whose signature is in base64 with padding', async () => {
        const [ header, payload, signature ] = token.split('.');
        const base64Signature = Buffer.from(signature, 'base64url').toString('base64');
        assert.strictEqual(await validateSig(`${header}.${payload}.${base64Signature}`, new JwkKey({ kty: 'oct', k: forms.base64url })), false);
    });
});

describe('utilities/jwt #validateSig with no global CryptoKey', () => {
    it('verifies a token with a Uint8Array secret', async () => {
        const secret = textEncoder.encode('my secret');
        const token = await new jose.SignJWT({ 'claim': 'hello' })
            .setProtectedHeader({ alg: 'HS256' })
            .setExpirationTime('1h')
            .sign(secret);
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'CryptoKey');
        assert.ok(descriptor != null);
        delete (globalThis as { CryptoKey?: unknown }).CryptoKey;
        try {
            assert.strictEqual(typeof (globalThis as { CryptoKey?: unknown }).CryptoKey, 'undefined');
            assert.strictEqual(await validateSig(token, secret), true);
            assert.strictEqual(await validateSig(token, textEncoder.encode('other secret')), false);
            assert.strictEqual(await validateSig(token, 'my secret'), true);
        } finally {
            Object.defineProperty(globalThis, 'CryptoKey', descriptor);
        }
        assert.strictEqual(typeof CryptoKey, 'function');
    });
});

describe('utilities/jwt #validateSig with an RSA-PSS key type PEM', () => {
    it('returns false for a PS256 token, and does not throw', async () => {
        const pss = generateKeyPairSync('rsa-pss', { modulusLength: 2048 });
        const pssPublicPem = pss.publicKey.export({ type: 'spki', format: 'pem' }) as string;
        const header = Buffer.from(JSON.stringify({ alg: 'PS256' })).toString('base64url');
        const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
        const signature = cryptoSign('sha256', Buffer.from(`${header}.${payload}`), {
            key: pss.privateKey,
            padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
            saltLength: 32,
        });
        const token = `${header}.${payload}.${signature.toString('base64url')}`;

        // The same token verifies with node:crypto, so only the key type makes the result false.
        assert.ok(cryptoVerify('sha256', Buffer.from(`${header}.${payload}`), {
            key: pss.publicKey,
            padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
            saltLength: 32,
        }, signature));

        assert.strictEqual(await validateSig(token, pssPublicPem), false);
        assert.strictEqual(await validateSig(token, textEncoder.encode(pssPublicPem)), false);
        assert.strictEqual(await validateSig(token, new PemKey(pssPublicPem)), false);
        const publisher = new Publisher({ control_uri: 'https://example.com/', verify_key: pssPublicPem });
        assert.deepStrictEqual(await publisher.validateGripSig(token), { isProxied: false, needsSigned: true, isSigned: false });
    });
});
