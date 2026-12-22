import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { createHmac, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import * as Auth from '../../../src/auth/index.js';
import {
    getVerifyComponents,
    HttpStreamFormat,
    Item,
    JwkKey,
    Publisher,
    PublishError,
    PublisherClient,
    validateSig,
} from '../../../src/index.js';

const textEncoder = new TextEncoder();

function base64url(bytes: Uint8Array | string) {
    return Buffer.from(bytes).toString('base64url');
}

// Makes a token with node:crypto, so that the token does not depend on this library.
function makeToken(alg: string, sign: (data: Buffer) => Buffer) {
    const header = base64url(JSON.stringify({ alg }));
    const payload = base64url(JSON.stringify({ iss: 'foo', exp: Math.floor(Date.now() / 1000) + 3600 }));
    const signature = sign(Buffer.from(`${header}.${payload}`));
    return `${header}.${payload}.${base64url(signature)}`;
}

type KeyCase = {
    name: string,
    alg: string,
    publicJwk: JsonWebKey,
    privateJwk: JsonWebKey,
    token: string,
};

// The key_ops and use values to check, with the result for verify and for sign.
const fieldCases: { name: string, fields: Record<string, unknown>, verify: boolean, sign: boolean }[] = [
    { name: 'no key_ops and no use', fields: {}, verify: true, sign: true },
    { name: 'key_ops []', fields: { key_ops: [] }, verify: false, sign: false },
    { name: 'key_ops ["sign"]', fields: { key_ops: [ 'sign' ] }, verify: false, sign: true },
    { name: 'key_ops ["verify"]', fields: { key_ops: [ 'verify' ] }, verify: true, sign: false },
    { name: 'key_ops ["verify", "sign"]', fields: { key_ops: [ 'verify', 'sign' ] }, verify: true, sign: true },
    { name: 'key_ops "verify" (not an array)', fields: { key_ops: 'verify' }, verify: false, sign: false },
    { name: 'key_ops null', fields: { key_ops: null }, verify: false, sign: false },
    { name: 'use "sig"', fields: { use: 'sig' }, verify: true, sign: true },
    { name: 'use "enc"', fields: { use: 'enc' }, verify: false, sign: false },
    { name: 'use 1 (not a string)', fields: { use: 1 }, verify: false, sign: false },
    { name: 'key_ops ["verify", "sign"] and use "sig"', fields: { key_ops: [ 'verify', 'sign' ], use: 'sig' }, verify: true, sign: true },
    { name: 'key_ops ["verify"] and use "enc"', fields: { key_ops: [ 'verify' ], use: 'enc' }, verify: false, sign: false },
    { name: 'key_ops ["sign"] and use "sig"', fields: { key_ops: [ 'sign' ], use: 'sig' }, verify: false, sign: true },
];

describe('internal/cryptoKey JWK key_ops and use', () => {
    const keyCases: KeyCase[] = [];
    before(() => {
        const secret = textEncoder.encode('my secret for the key_ops tests');
        const octJwk: JsonWebKey = { kty: 'oct', k: base64url(secret) };
        keyCases.push({
            name: 'oct',
            alg: 'HS256',
            publicJwk: octJwk,
            privateJwk: octJwk,
            token: makeToken('HS256', (data) => createHmac('sha256', secret).update(data).digest()),
        });
        const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
        keyCases.push({
            name: 'RSA',
            alg: 'RS256',
            publicJwk: rsa.publicKey.export({ format: 'jwk' }) as JsonWebKey,
            privateJwk: rsa.privateKey.export({ format: 'jwk' }) as JsonWebKey,
            token: makeToken('RS256', (data) => cryptoSign('sha256', data, rsa.privateKey)),
        });
        const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
        keyCases.push({
            name: 'EC',
            alg: 'ES256',
            publicJwk: ec.publicKey.export({ format: 'jwk' }) as JsonWebKey,
            privateJwk: ec.privateKey.export({ format: 'jwk' }) as JsonWebKey,
            token: makeToken('ES256', (data) => cryptoSign('sha256', data, { key: ec.privateKey, dsaEncoding: 'ieee-p1363' })),
        });
    });

    it('verifies only if key_ops and use allow verify', async () => {
        for (const k of keyCases) {
            for (const f of fieldCases) {
                const jwk = { ...k.publicJwk, ...f.fields } as JsonWebKey;
                const label = `${k.name}, ${f.name}`;
                assert.strictEqual(await validateSig(k.token, new JwkKey(jwk), 'foo'), f.verify, `${label}, JwkKey`);
                assert.strictEqual(await validateSig(k.token, JSON.stringify(jwk), 'foo'), f.verify, `${label}, JWK text`);
                const publisher = new Publisher({ control_uri: 'https://example.com/', verify_key: jwk });
                assert.deepStrictEqual(await publisher.validateGripSig(k.token), {
                    isProxied: f.verify,
                    needsSigned: true,
                    isSigned: f.verify,
                }, `${label}, JWK object as verify_key`);
            }
        }
    });

    it('signs only if key_ops and use allow sign', async () => {
        for (const k of keyCases) {
            for (const f of fieldCases) {
                const jwk = { ...k.privateJwk, ...f.fields } as JsonWebKey;
                const label = `${k.name}, ${f.name}`;
                const auth = new Auth.Jwt({ iss: 'foo' }, new JwkKey(jwk), k.alg);
                if (f.sign) {
                    const header = await auth.buildHeader();
                    const token = header.slice('Bearer '.length);
                    // Verify with the public JWK that has no key_ops and no use.
                    assert.strictEqual(await validateSig(token, new JwkKey(k.publicJwk), 'foo'), true, label);
                } else {
                    await assert.rejects(auth.buildHeader(), {
                        name: 'TypeError',
                        message: 'The JWK does not allow the sign operation',
                    }, label);
                }
            }
        }
    });

    it('makes publish reject with a PublishError if the JWK does not allow sign, and does not call fetch', async () => {
        for (const k of keyCases) {
            for (const f of fieldCases.filter((c) => !c.sign)) {
                const label = `${k.name}, ${f.name}`;
                let fetchCalled = false;
                const client = new PublisherClient({
                    control_uri: 'https://example.com/',
                    control_iss: 'foo',
                    key: { ...k.privateJwk, ...f.fields } as JsonWebKey,
                }, {
                    async fetch() {
                        fetchCalled = true;
                        return new Response();
                    },
                });
                await assert.rejects(client.publish('chan', new Item(new HttpStreamFormat('x'))), (err) => {
                    assert.ok(err instanceof PublishError, label);
                    assert.strictEqual(err.message, 'Could not build the Authorization header: The JWK does not allow the sign operation', label);
                    assert.strictEqual(err.context.statusCode, -1, label);
                    return true;
                });
                assert.strictEqual(fetchCalled, false, label);
            }
        }
    });

    it('uses the same rule for an oct JWK key that is the fallback verify key', async () => {
        const k = keyCases[0];
        for (const f of fieldCases) {
            for (const form of [ 'object', 'text' ]) {
                const jwk = { ...k.publicJwk, ...f.fields } as JsonWebKey;
                const label = `${f.name}, ${form}`;
                const config = {
                    control_uri: 'https://example.com/',
                    control_iss: 'foo',
                    key: form === 'object' ? jwk : JSON.stringify(jwk),
                };
                assert.ok(getVerifyComponents(config)?.verifyKey instanceof JwkKey, label);
                assert.deepStrictEqual(await new Publisher(config).validateGripSig(k.token), {
                    isProxied: f.verify,
                    needsSigned: true,
                    isSigned: f.verify,
                }, label);
            }
        }
    });
});
