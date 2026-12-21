import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import * as jose from 'jose';
import * as Auth from '../../../src/auth/index.js';
import { JwkKey, PemKey, Publisher, validateSig } from '../../../src/index.js';

const textEncoder = new TextEncoder();

function getTokenFromHeader(header: string) {
    assert.ok(header.startsWith('Bearer '));
    return header.slice(7);
}

function getSubtleImportParams(alg: string) {
    const hash = `SHA-${alg.slice(-3)}`;
    switch (alg.slice(0, 2)) {
        case 'HS':
            return { name: 'HMAC', hash };
        case 'RS':
            return { name: 'RSASSA-PKCS1-v1_5', hash };
        case 'PS':
            return { name: 'RSA-PSS', hash };
        case 'ES':
            return { name: 'ECDSA', namedCurve: { ES256: 'P-256', ES384: 'P-384', ES512: 'P-521' }[alg] };
    }
    return { name: 'Ed25519' };
}

describe('auth/Jwt', () => {
    describe('#buildHeader round trip', () => {
        const pairs: Record<string, { privateKey: KeyObject, publicKey: KeyObject }> = {};
        before(() => {
            const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
            for (const alg of [ 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512' ]) {
                pairs[alg] = rsa;
            }
            pairs.ES256 = generateKeyPairSync('ec', { namedCurve: 'P-256' });
            pairs.ES384 = generateKeyPairSync('ec', { namedCurve: 'P-384' });
            pairs.ES512 = generateKeyPairSync('ec', { namedCurve: 'P-521' });
            pairs.EdDSA = generateKeyPairSync('ed25519');
        });

        async function checkToken(header: string, alg: string, joseKey: jose.KeyLike | Uint8Array, ourKey: string | Uint8Array) {
            const now = Math.floor(Date.now() / 1000);
            const token = getTokenFromHeader(header);
            const result = await jose.jwtVerify(token, joseKey, { requiredClaims: [ 'exp' ], issuer: 'foo' });
            assert.deepStrictEqual(result.protectedHeader, { alg });
            assert.strictEqual(result.payload.iss, 'foo');
            const exp = result.payload.exp as number;
            // The token is built before now is read, so exp can be 1 second less than now + 600.
            assert.ok(exp >= now + 599 && exp <= now + 600, `exp ${exp}, now ${now}`);
            assert.strictEqual(await validateSig(token, ourKey, 'foo'), true);
        }

        for (const alg of [ 'HS256', 'HS384', 'HS512' ]) {
            describe(alg, () => {
                const secret = textEncoder.encode(`test-secret-${alg}`);
                it('Uint8Array key', async () => {
                    const header = await new Auth.Jwt({ iss: 'foo' }, secret, alg).buildHeader();
                    await checkToken(header, alg, secret, secret);
                });
                it('CryptoKey key', async () => {
                    const key = await crypto.subtle.importKey('raw', secret, getSubtleImportParams(alg), false, [ 'sign' ]);
                    const header = await new Auth.Jwt({ iss: 'foo' }, key, alg).buildHeader();
                    await checkToken(header, alg, secret, secret);
                });
                it('JwkKey key', async () => {
                    const key = new JwkKey({ kty: 'oct', k: Buffer.from(secret).toString('base64url') });
                    const header = await new Auth.Jwt({ iss: 'foo' }, key, alg).buildHeader();
                    await checkToken(header, alg, secret, secret);
                });
            });
        }

        for (const alg of [ 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA' ]) {
            describe(alg, () => {
                it('PemKey key', async () => {
                    const { privateKey, publicKey } = pairs[alg];
                    const key = new PemKey(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
                    const header = await new Auth.Jwt({ iss: 'foo' }, key, alg).buildHeader();
                    await checkToken(header, alg, publicKey, publicKey.export({ type: 'spki', format: 'pem' }) as string);
                });
                it('JwkKey key', async () => {
                    const { privateKey, publicKey } = pairs[alg];
                    const key = new JwkKey(privateKey.export({ format: 'jwk' }));
                    const header = await new Auth.Jwt({ iss: 'foo' }, key, alg).buildHeader();
                    await checkToken(header, alg, publicKey, publicKey.export({ type: 'spki', format: 'pem' }) as string);
                });
                it('CryptoKey key', async () => {
                    const { privateKey, publicKey } = pairs[alg];
                    const der = privateKey.export({ type: 'pkcs8', format: 'der' });
                    const key = await crypto.subtle.importKey('pkcs8', der, getSubtleImportParams(alg), false, [ 'sign' ]);
                    const header = await new Auth.Jwt({ iss: 'foo' }, key, alg).buildHeader();
                    await checkToken(header, alg, publicKey, publicKey.export({ type: 'spki', format: 'pem' }) as string);
                });
            });
        }

        it('uses HS256 by default for a symmetric key', async () => {
            const secret = textEncoder.encode('test-secret');
            const header = await new Auth.Jwt({ iss: 'foo' }, secret).buildHeader();
            await checkToken(header, 'HS256', secret, secret);
        });
        it('uses RS256 by default for an asymmetric key', async () => {
            const { privateKey, publicKey } = pairs.RS256;
            const key = new PemKey(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
            const header = await new Auth.Jwt({ iss: 'foo' }, key).buildHeader();
            await checkToken(header, 'RS256', publicKey, publicKey.export({ type: 'spki', format: 'pem' }) as string);
        });
    });

    describe('#buildHeader with forms of an oct JWK k value', () => {
        // These bytes give '+', '/', and '=' in base64.
        const secret = new Uint8Array([ 0xfb, 0xff, 0xbf, 0x3e, 0x10 ]);
        for (const k of [ '+/+/PhA=', '+/+/PhA', '-_-_PhA' ]) {
            it(`signs with k = ${k}`, async () => {
                const header = await new Auth.Jwt({ iss: 'foo' }, new JwkKey({ kty: 'oct', k })).buildHeader();
                const result = await jose.jwtVerify(getTokenFromHeader(header), secret, { requiredClaims: [ 'exp' ] });
                assert.deepStrictEqual(result.protectedHeader, { alg: 'HS256' });
            });
        }
    });

    describe('a JWK key with an alg field', () => {
        const secret = textEncoder.encode('test-secret-jwk-alg');
        const k = Buffer.from(secret).toString('base64url');
        it('signs with HS256 by default for an oct JWK with alg HS512', async () => {
            const header = await new Auth.Jwt({ iss: 'foo' }, new JwkKey({ kty: 'oct', k, alg: 'HS512' })).buildHeader();
            const result = await jose.jwtVerify(getTokenFromHeader(header), secret, { requiredClaims: [ 'exp' ] });
            assert.deepStrictEqual(result.protectedHeader, { alg: 'HS256' });
        });
        it('signs with the alg that is given, not the alg field', async () => {
            const header = await new Auth.Jwt({ iss: 'foo' }, new JwkKey({ kty: 'oct', k, alg: 'HS512' }), 'HS384').buildHeader();
            const result = await jose.jwtVerify(getTokenFromHeader(header), secret, { requiredClaims: [ 'exp' ] });
            assert.deepStrictEqual(result.protectedHeader, { alg: 'HS384' });
        });
        it('signs with RS256 by default for an RSA JWK with alg RS512', async () => {
            const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
            const jwk = { ...privateKey.export({ format: 'jwk' }), alg: 'RS512' };
            const header = await new Auth.Jwt({ iss: 'foo' }, new JwkKey(jwk)).buildHeader();
            const result = await jose.jwtVerify(getTokenFromHeader(header), publicKey, { requiredClaims: [ 'exp' ] });
            assert.deepStrictEqual(result.protectedHeader, { alg: 'RS256' });
        });
        it('publishes with HS256 and verifies an HS256 Grip-Sig, as key with control_iss', async () => {
            let authorization: string | null = null;
            const publisher = new Publisher({
                control_uri: 'https://example.com/',
                control_iss: 'foo',
                key: { kty: 'oct', k, alg: 'HS512' },
            }, {
                async fetch(_input, init) {
                    authorization = new Headers(init?.headers).get('Authorization');
                    return new Response();
                },
            });
            await publisher.publishHttpStream('chan', 'data');
            assert.ok(authorization != null);
            const result = await jose.jwtVerify(getTokenFromHeader(authorization), secret, { issuer: 'foo', requiredClaims: [ 'exp' ] });
            assert.deepStrictEqual(result.protectedHeader, { alg: 'HS256' });

            const gripSig = await new jose.SignJWT({})
                .setProtectedHeader({ alg: 'HS256' })
                .setExpirationTime('1h')
                .sign(secret);
            assert.deepStrictEqual(await publisher.validateGripSig(gripSig), {
                isProxied: true,
                needsSigned: true,
                isSigned: true,
            });
        });
    });

    describe('#buildHeader errors', () => {
        it('throws an Error for an empty Uint8Array secret', async () => {
            await assert.rejects(new Auth.Jwt({}, new Uint8Array(0)).buildHeader(), {
                name: 'Error',
                message: 'The key is an empty secret',
            });
        });
        it('throws an Error for an HMAC CryptoKey that reports length 0', async () => {
            const key = await crypto.subtle.importKey('raw', textEncoder.encode('key'), { name: 'HMAC', hash: 'SHA-256' }, false, [ 'sign' ]);
            Object.defineProperty(key, 'algorithm', { value: { ...key.algorithm, length: 0 } });
            await assert.rejects(new Auth.Jwt({}, key).buildHeader(), {
                name: 'Error',
                message: 'The key is an empty secret',
            });
        });
        it('throws an Error for an oct JWK with an empty k', async () => {
            await assert.rejects(new Auth.Jwt({}, new JwkKey({ kty: 'oct', k: '' })).buildHeader(), Error);
        });
        it('throws an Error for an alg that is not supported', async () => {
            await assert.rejects(new Auth.Jwt({}, textEncoder.encode('key'), 'none').buildHeader(), {
                name: 'Error',
                message: 'alg none is not supported',
            });
        });
        it('throws an Error for a public key', async () => {
            const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
            const key = new PemKey(publicKey.export({ type: 'spki', format: 'pem' }) as string);
            await assert.rejects(new Auth.Jwt({}, key, 'ES256').buildHeader(), Error);
        });
        it('throws an Error for an alg that does not match the key', async () => {
            await assert.rejects(new Auth.Jwt({}, textEncoder.encode('key'), 'RS256').buildHeader(), Error);
        });
    });
});
