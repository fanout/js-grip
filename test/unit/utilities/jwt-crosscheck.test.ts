// Compares validateSig() with jose.jwtVerify(..., { requiredClaims: ['exp'] }) for the same tokens and keys.
// The tokens are signed with node:crypto, so that the tokens do not depend on jose or on this library.
// Each case gives the expected result. A case with joseExpected is an intended difference from jose.

import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import {
    constants,
    createHmac,
    generateKeyPairSync,
    sign as cryptoSign,
    type KeyObject,
} from 'node:crypto';
import * as jose from 'jose';
import { JwkKey, validateSig } from '../../../src/index.js';

const textEncoder = new TextEncoder();

function b64url(value: string | Uint8Array) {
    return Buffer.from(value).toString('base64url');
}

type Signer = (data: Buffer) => Buffer;

type AlgFamily = 'HS' | 'RS' | 'PS' | 'ES' | 'EdDSA';

function getFamily(alg: string): AlgFamily {
    return alg === 'EdDSA' ? 'EdDSA' : alg.slice(0, 2) as AlgFamily;
}

function makeSigner(alg: string, key: KeyObject | Uint8Array): Signer {
    const hash = `sha${alg.slice(-3)}`;
    switch (getFamily(alg)) {
        case 'HS':
            return (data) => createHmac(hash, key as Uint8Array).update(data).digest();
        case 'RS':
            return (data) => cryptoSign(hash, data, key as KeyObject);
        case 'PS':
            return (data) => cryptoSign(hash, data, {
                key: key as KeyObject,
                padding: constants.RSA_PKCS1_PSS_PADDING,
                saltLength: parseInt(alg.slice(-3), 10) / 8,
            });
        case 'ES':
            return (data) => cryptoSign(hash, data, { key: key as KeyObject, dsaEncoding: 'ieee-p1363' });
        case 'EdDSA':
            return (data) => cryptoSign(null, data, key as KeyObject);
    }
}

// Builds a compact JWS. A string header or payload is used as the JSON text.
function makeToken(header: object | string, payload: object | string, signer: Signer | null) {
    const h = b64url(typeof header === 'string' ? header : JSON.stringify(header));
    const p = b64url(typeof payload === 'string' ? payload : JSON.stringify(payload));
    const signingInput = `${h}.${p}`;
    const signature = signer != null ? b64url(signer(Buffer.from(signingInput))) : '';
    return `${signingInput}.${signature}`;
}

function getSubtleImportParams(alg: string) {
    const hash = `SHA-${alg.slice(-3)}`;
    switch (getFamily(alg)) {
        case 'HS':
            return { name: 'HMAC', hash };
        case 'RS':
            return { name: 'RSASSA-PKCS1-v1_5', hash };
        case 'PS':
            return { name: 'RSA-PSS', hash };
        case 'ES':
            return { name: 'ECDSA', namedCurve: { ES256: 'P-256', ES384: 'P-384', ES512: 'P-521' }[alg] };
        case 'EdDSA':
            return { name: 'Ed25519' };
    }
}

// Another alg of the same family, with a different hash.
const SIBLING_ALG: Record<string, string | undefined> = {
    HS256: 'HS384', HS384: 'HS512', HS512: 'HS256',
    RS256: 'RS384', RS384: 'RS512', RS512: 'RS256',
    PS256: 'PS384', PS384: 'PS512', PS512: 'PS256',
    ES256: 'ES384', ES384: 'ES512', ES512: 'ES256',
    EdDSA: undefined,
};

type KeyPairs = {
    rsa: { privateKey: KeyObject, publicKey: KeyObject },
    rsa2: { privateKey: KeyObject, publicKey: KeyObject },
    ec: Record<string, { privateKey: KeyObject, publicKey: KeyObject }>,
    ec2: Record<string, { privateKey: KeyObject, publicKey: KeyObject }>,
    ed: { privateKey: KeyObject, publicKey: KeyObject },
    ed2: { privateKey: KeyObject, publicKey: KeyObject },
};

type Case = {
    name: string,
    token: string,
    iss?: string,
    expected: boolean,
    // The result of jose, when it is not the same as expected (an intended difference).
    joseExpected?: boolean,
};

const ALGS = [
    'HS256', 'HS384', 'HS512',
    'RS256', 'RS384', 'RS512',
    'PS256', 'PS384', 'PS512',
    'ES256', 'ES384', 'ES512',
    'EdDSA',
];

describe('utilities/jwt cross-check with jose', () => {
    let keys: KeyPairs;
    before(() => {
        const ecPair = (namedCurve: string) => generateKeyPairSync('ec', { namedCurve });
        keys = {
            rsa: generateKeyPairSync('rsa', { modulusLength: 2048 }),
            rsa2: generateKeyPairSync('rsa', { modulusLength: 2048 }),
            ec: { ES256: ecPair('P-256'), ES384: ecPair('P-384'), ES512: ecPair('P-521') },
            ec2: { ES256: ecPair('P-256'), ES384: ecPair('P-384'), ES512: ecPair('P-521') },
            ed: generateKeyPairSync('ed25519'),
            ed2: generateKeyPairSync('ed25519'),
        };
    });

    function getPair(alg: string, second = false) {
        switch (getFamily(alg)) {
            case 'RS':
            case 'PS':
                return second ? keys.rsa2 : keys.rsa;
            case 'ES':
                return second ? keys.ec2[alg] : keys.ec[alg];
            case 'EdDSA':
                return second ? keys.ed2 : keys.ed;
        }
        throw new Error('not an asymmetric alg');
    }

    function getSecret(alg: string, second = false) {
        return textEncoder.encode(`test-secret-${alg}${second ? '-2' : ''}`);
    }

    function buildCases(alg: string, verifyKeyText: string): Case[] {
        const now = Math.floor(Date.now() / 1000);
        const family = getFamily(alg);
        const signer = family === 'HS' ? makeSigner(alg, getSecret(alg)) : makeSigner(alg, getPair(alg).privateKey);
        const wrongSigner = family === 'HS' ? makeSigner(alg, getSecret(alg, true)) : makeSigner(alg, getPair(alg, true).privateKey);
        const header = { alg };
        const claims = { exp: now + 60 };
        const valid = makeToken(header, claims, signer);
        const [ validHeader, validPayload, validSignature ] = valid.split('.');

        const cases: Case[] = [
            { name: 'valid', token: valid, expected: true },
            { name: 'wrong key', token: makeToken(header, claims, wrongSigner), expected: false },
            { name: 'none', token: makeToken({ alg: 'none' }, claims, null), expected: false },
            { name: 'alg missing', token: makeToken({}, claims, signer), expected: false },
            { name: 'alg not supported', token: makeToken({ alg: 'XYZ' }, claims, signer), expected: false },
            { name: 'crit', token: makeToken({ alg, crit: [ 'foo' ], foo: 1 }, claims, signer), expected: false },
            {
                name: 'crit b64 true (intended difference: crit is always rejected)',
                token: makeToken({ alg, crit: [ 'b64' ], b64: true }, claims, signer),
                expected: false,
                joseExpected: true,
            },
            { name: 'no exp', token: makeToken(header, {}, signer), expected: false },
            { name: 'exp null', token: makeToken(header, { exp: null }, signer), expected: false },
            { name: 'expired', token: makeToken(header, { exp: now - 60 }, signer), expected: false },
            { name: 'exp = now', token: makeToken(header, { exp: now }, signer), expected: false },
            { name: 'exp is a string', token: makeToken(header, { exp: String(now + 60) }, signer), expected: false },
            { name: 'nbf in the future', token: makeToken(header, { exp: now + 60, nbf: now + 30 }, signer), expected: false },
            { name: 'nbf = now', token: makeToken(header, { exp: now + 60, nbf: now }, signer), expected: true },
            { name: 'nbf is a string', token: makeToken(header, { exp: now + 60, nbf: String(now) }, signer), expected: false },
            { name: 'iat is a number', token: makeToken(header, { exp: now + 60, iat: now }, signer), expected: true },
            { name: 'iat is a string', token: makeToken(header, { exp: now + 60, iat: String(now) }, signer), expected: false },
            { name: 'iss matches', token: makeToken(header, { exp: now + 60, iss: 'foo' }, signer), iss: 'foo', expected: true },
            { name: 'iss does not match', token: makeToken(header, { exp: now + 60, iss: 'bar' }, signer), iss: 'foo', expected: false },
            { name: 'iss missing', token: valid, iss: 'foo', expected: false },
            { name: 'two parts', token: `${validHeader}.${validPayload}`, expected: false },
            { name: 'four parts', token: `${valid}.${validSignature}`, expected: false },
            { name: 'empty string', token: '', expected: false },
            { name: 'header is not base64url', token: makeTokenFromParts('%%%', validPayload, signer), expected: false },
            { name: 'header is not JSON', token: makeToken('{', claims, signer), expected: false },
            { name: 'header is an array', token: makeToken('[]', claims, signer), expected: false },
            { name: 'header is null', token: makeToken('null', claims, signer), expected: false },
            { name: 'payload is not JSON', token: makeToken(header, '{', signer), expected: false },
            { name: 'payload is an array', token: makeToken(header, '[]', signer), expected: false },
            { name: 'payload is a string', token: makeToken(header, '"x"', signer), expected: false },
            {
                // jose for Node.js decodes base64url with Buffer, which skips characters that are not base64.
                name: 'signature has a character that is not base64url (intended difference: strict base64url)',
                token: `${validHeader}.${validPayload}.${validSignature.slice(0, 4)}!${validSignature.slice(4)}`,
                expected: false,
                joseExpected: true,
            },
            {
                name: 'signature ends with "=" (intended difference: strict base64url)',
                token: `${valid}=`,
                expected: false,
                joseExpected: true,
            },
        ];

        const sibling = SIBLING_ALG[alg];
        if (sibling != null) {
            // The header has another alg of the same family. The signature uses the hash of alg.
            cases.push({ name: `wrong alg (${sibling})`, token: makeToken({ alg: sibling }, claims, signer), expected: false });
        }
        if (family === 'HS') {
            cases.push({
                name: 'alg mismatch (RS256 token)',
                token: makeToken({ alg: 'RS256' }, claims, makeSigner('RS256', keys.rsa.privateKey)),
                expected: false,
            });
        } else {
            // A token signed with HS256, with the text of the public key as the secret.
            cases.push({
                name: 'alg mismatch (HS256 token, public key text as the secret)',
                token: makeToken({ alg: 'HS256' }, claims, makeSigner('HS256', textEncoder.encode(verifyKeyText))),
                expected: false,
            });
        }
        return cases;
    }

    function makeTokenFromParts(headerPart: string, payloadPart: string, signer: Signer) {
        const signingInput = `${headerPart}.${payloadPart}`;
        return `${signingInput}.${b64url(signer(Buffer.from(signingInput)))}`;
    }

    async function joseVerifies(token: string, key: jose.KeyLike | Uint8Array, iss?: string) {
        try {
            await jose.jwtVerify(token, key, { requiredClaims: [ 'exp' ], ...(iss != null ? { issuer: iss } : {}) });
            return true;
        } catch {
            return false;
        }
    }

    async function runCases(cases: Case[], ourKey: string | Uint8Array | CryptoKey | JwkKey, joseKey: jose.KeyLike | Uint8Array) {
        const failures: string[] = [];
        for (const c of cases) {
            const ours = await validateSig(c.token, ourKey, c.iss);
            const theirs = await joseVerifies(c.token, joseKey, c.iss);
            const joseExpected = c.joseExpected ?? c.expected;
            if (ours !== c.expected) {
                failures.push(`${c.name}: validateSig gave ${ours}, expected ${c.expected}`);
            }
            if (theirs !== joseExpected) {
                failures.push(`${c.name}: jose gave ${theirs}, expected ${joseExpected}`);
            }
        }
        assert.deepStrictEqual(failures, []);
    }

    for (const alg of ALGS) {
        describe(alg, () => {
            if (getFamily(alg) === 'HS') {
                it('Uint8Array key', async () => {
                    const secret = getSecret(alg);
                    await runCases(buildCases(alg, ''), secret, secret);
                });
                it('CryptoKey key', async () => {
                    const secret = getSecret(alg);
                    const key = await crypto.subtle.importKey('raw', secret, getSubtleImportParams(alg), false, [ 'verify' ]);
                    await runCases(buildCases(alg, ''), key, key);
                });
                it('JWK key (JwkKey)', async () => {
                    const secret = getSecret(alg);
                    const jwk = { kty: 'oct', k: b64url(secret) };
                    await runCases(buildCases(alg, JSON.stringify(jwk)), new JwkKey(jwk), secret);
                });
                it('JWK key (JSON string)', async () => {
                    const secret = getSecret(alg);
                    const jwkText = JSON.stringify({ kty: 'oct', k: b64url(secret) });
                    await runCases(buildCases(alg, jwkText), jwkText, secret);
                });
            } else {
                it('CryptoKey key', async () => {
                    const { publicKey } = getPair(alg);
                    const der = publicKey.export({ type: 'spki', format: 'der' });
                    const key = await crypto.subtle.importKey('spki', der, getSubtleImportParams(alg), false, [ 'verify' ]);
                    await runCases(buildCases(alg, ''), key, key);
                });
                it('PEM key', async () => {
                    const { publicKey } = getPair(alg);
                    const pem = publicKey.export({ type: 'spki', format: 'pem' }) as string;
                    await runCases(buildCases(alg, pem), pem, publicKey);
                });
                it('JWK key (JSON string)', async () => {
                    const { publicKey } = getPair(alg);
                    const jwkText = JSON.stringify(publicKey.export({ format: 'jwk' }));
                    await runCases(buildCases(alg, jwkText), jwkText, publicKey);
                });
                it('JWK key (JwkKey, with alg)', async () => {
                    const { publicKey } = getPair(alg);
                    const jwk = { ...publicKey.export({ format: 'jwk' }), alg };
                    await runCases(buildCases(alg, JSON.stringify(jwk)), new JwkKey(jwk), publicKey);
                });
            }
        });
    }

    describe('RSA key shorter than 2048 bits', () => {
        it('is rejected by both', async () => {
            const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
            const now = Math.floor(Date.now() / 1000);
            const token = makeToken({ alg: 'RS256' }, { exp: now + 60 }, makeSigner('RS256', privateKey));
            const pem = publicKey.export({ type: 'spki', format: 'pem' }) as string;
            assert.strictEqual(await validateSig(token, pem), false);
            assert.strictEqual(await joseVerifies(token, publicKey), false);
        });
    });

    describe('the alg field of a JWK', () => {
        it('is ignored, the same as jose.importJWK with an alg argument', async () => {
            const now = Math.floor(Date.now() / 1000);
            const { privateKey, publicKey } = keys.rsa;
            const token = makeToken({ alg: 'RS256' }, { exp: now + 60 }, makeSigner('RS256', privateKey));
            const jwk = { ...publicKey.export({ format: 'jwk' }), alg: 'RS384' };
            assert.strictEqual(await validateSig(token, new JwkKey(jwk)), true);
            assert.strictEqual(await validateSig(token, JSON.stringify(jwk)), true);
            assert.strictEqual(await joseVerifies(token, await jose.importJWK(jwk as jose.JWK, 'RS256') as jose.KeyLike), true);
        });
        it('does not change the key type check', async () => {
            const now = Math.floor(Date.now() / 1000);
            const { publicKey } = keys.rsa;
            const jwkText = JSON.stringify({ ...publicKey.export({ format: 'jwk' }), alg: 'RS256' });
            const token = makeToken({ alg: 'HS256' }, { exp: now + 60 }, makeSigner('HS256', textEncoder.encode(jwkText)));
            assert.strictEqual(await validateSig(token, jwkText), false);
        });
    });

    describe('intended differences', () => {
        it('a private key cannot verify (jose for Node.js verifies with it)', async () => {
            const now = Math.floor(Date.now() / 1000);
            for (const alg of [ 'RS256', 'ES256' ]) {
                const { privateKey } = getPair(alg);
                const token = makeToken({ alg }, { exp: now + 60 }, makeSigner(alg, privateKey));
                const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
                const jwk = privateKey.export({ format: 'jwk' });
                assert.strictEqual(await validateSig(token, pem), false);
                assert.strictEqual(await validateSig(token, new JwkKey(jwk)), false);
                assert.strictEqual(await joseVerifies(token, privateKey), true);
            }
        });
        it('EdDSA works only with Ed25519 (jose also accepts Ed448)', async () => {
            const now = Math.floor(Date.now() / 1000);
            const { privateKey, publicKey } = generateKeyPairSync('ed448');
            const token = makeToken({ alg: 'EdDSA' }, { exp: now + 60 }, makeSigner('EdDSA', privateKey));
            const pem = publicKey.export({ type: 'spki', format: 'pem' }) as string;
            assert.strictEqual(await validateSig(token, pem), false);
            assert.strictEqual(await joseVerifies(token, publicKey), true);
        });
    });
});
