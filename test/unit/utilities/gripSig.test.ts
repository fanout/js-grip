import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import * as jose from 'jose';
import {
    type IGripConfig,
    type VerifyComponents,
    evaluateGripSig,
    getVerifyComponents,
    JwkKey,
    PemKey,
    Publisher,
    PublisherClient,
} from '../../../src/index.js';
import {
    SAMPLEKEY_HMAC_JWK,
    SAMPLEKEY_RSA_PRIVATE_PEM,
    SAMPLEKEY_RSA_PUBLIC_PEM,
} from '../sampleKeys.js';

const textEncoder = new TextEncoder();

function assertSameAsPublisherClient(config: IGripConfig) {
    const components = getVerifyComponents(config);
    const client = new PublisherClient(config);
    assert.deepStrictEqual(components?.verifyKey, client.getVerifyKey());
    assert.deepStrictEqual(components?.verifyIss, client.getVerifyIss());
}

describe('utilities/gripSig', () => {
    describe('#getVerifyComponents', () => {
        it('returns undefined when there is no verify information', () => {
            const config = { control_uri: 'https://www.example.com/' };
            assert.strictEqual(getVerifyComponents(config), undefined);
            assertSameAsPublisherClient(config);
        });
        it('uses key as the verify key when control_iss is set, key is symmetric, and verify_key is not set', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: 'key==',
            };
            assert.deepStrictEqual(getVerifyComponents(config), {
                verifyIss: undefined,
                verifyKey: textEncoder.encode('key=='),
            });
            assertSameAsPublisherClient(config);
        });
        it('uses a base64 symmetric key as the verify key when control_iss is set', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: 'base64:a2V5PT0=',
            };
            assert.deepStrictEqual(getVerifyComponents(config)?.verifyKey, textEncoder.encode('key=='));
            assertSameAsPublisherClient(config);
        });
        it('uses a symmetric JWK key as the verify key when control_iss is set', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: SAMPLEKEY_HMAC_JWK,
            };
            const components = getVerifyComponents(config);
            assert.ok(components?.verifyKey instanceof JwkKey);
            assert.deepStrictEqual(components.verifyKey.jwk, SAMPLEKEY_HMAC_JWK);
            assertSameAsPublisherClient(config);
        });
        it('uses verify_key, not key, when control_iss is set, key is symmetric, and verify_key is set', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: 'key2',
                verify_key: 'key1',
            };
            assert.deepStrictEqual(getVerifyComponents(config), {
                verifyIss: undefined,
                verifyKey: textEncoder.encode('key1'),
            });
            assertSameAsPublisherClient(config);
        });
        it('does not use key as the verify key when key is not symmetric', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: SAMPLEKEY_RSA_PRIVATE_PEM,
            };
            assert.strictEqual(getVerifyComponents(config), undefined);
            assertSameAsPublisherClient(config);
        });
        it('does not use key as the verify key when key is not symmetric, but uses verify_key', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: SAMPLEKEY_RSA_PRIVATE_PEM,
                verify_key: SAMPLEKEY_RSA_PUBLIC_PEM,
            };
            const components = getVerifyComponents(config);
            assert.ok(components?.verifyKey instanceof PemKey);
            assert.strictEqual(components.verifyKey.keyString, SAMPLEKEY_RSA_PUBLIC_PEM);
            assertSameAsPublisherClient(config);
        });
        it('does not use key as the verify key when control_iss is not set', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                key: 'key==',
            };
            assert.strictEqual(getVerifyComponents(config), undefined);
            assertSameAsPublisherClient(config);
        });
        it('returns undefined when control_iss is set and key is not set', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
            };
            assert.strictEqual(getVerifyComponents(config), undefined);
            assertSameAsPublisherClient(config);
        });
        it('returns only verify_iss when only verify_iss is set', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                verify_iss: 'bar',
            };
            assert.deepStrictEqual(getVerifyComponents(config), {
                verifyIss: 'bar',
                verifyKey: undefined,
            });
            assertSameAsPublisherClient(config);
        });
        it('returns verify_iss and the key when control_iss, key, and verify_iss are set', () => {
            const config = {
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: 'key==',
                verify_iss: 'bar',
            };
            assert.deepStrictEqual(getVerifyComponents(config), {
                verifyIss: 'bar',
                verifyKey: textEncoder.encode('key=='),
            });
            assertSameAsPublisherClient(config);
        });
    });

    describe('#evaluateGripSig', () => {
        const key1 = textEncoder.encode('key1');
        const key2 = textEncoder.encode('key2');
        let tokenKey1: string;
        let tokenKey2: string;
        let tokenKey2IssFoo: string;
        let tokenRs256: string;
        before(async () => {
            const sign = (key: Uint8Array, payload: jose.JWTPayload = {}) =>
                new jose.SignJWT(payload)
                    .setProtectedHeader({ alg: 'HS256' })
                    .setExpirationTime('1h')
                    .sign(key);
            tokenKey1 = await sign(key1);
            tokenKey2 = await sign(key2);
            tokenKey2IssFoo = await sign(key2, { iss: 'foo' });
            const rsaPrivateKey = await jose.importPKCS8(SAMPLEKEY_RSA_PRIVATE_PEM, 'RS256');
            tokenRs256 = await new jose.SignJWT({})
                .setProtectedHeader({ alg: 'RS256' })
                .setExpirationTime('1h')
                .sign(rsaPrivateKey);
        });

        const notProxied = { isProxied: false, needsSigned: false, isSigned: false };
        const proxiedNotSigned = { isProxied: true, needsSigned: false, isSigned: false };
        const signed = { isProxied: true, needsSigned: true, isSigned: true };
        const badSignature = { isProxied: false, needsSigned: true, isSigned: false };

        it('returns not proxied when there is no header', async () => {
            assert.deepStrictEqual(await evaluateGripSig(undefined, [{ verifyKey: key1 }]), notProxied);
            assert.deepStrictEqual(await evaluateGripSig(null, [{ verifyKey: key1 }]), notProxied);
            assert.deepStrictEqual(await evaluateGripSig(undefined, [{}]), notProxied);
        });
        it('returns not proxied when there are no verifiers', async () => {
            assert.deepStrictEqual(await evaluateGripSig(tokenKey1, []), notProxied);
            assert.deepStrictEqual(await evaluateGripSig('value', []), notProxied);
        });
        it('returns signed when all verifiers have keys and the first one accepts the signature', async () => {
            assert.deepStrictEqual(await evaluateGripSig(tokenKey1, [{ verifyKey: key1 }, { verifyKey: key2 }]), signed);
        });
        it('returns signed when all verifiers have keys and the second one accepts the signature', async () => {
            assert.deepStrictEqual(await evaluateGripSig(tokenKey2, [{ verifyKey: key1 }, { verifyKey: key2 }]), signed);
        });
        it('returns needsSigned and not proxied when no verifier accepts the signature', async () => {
            assert.deepStrictEqual(await evaluateGripSig(tokenKey2, [{ verifyKey: key1 }]), badSignature);
            assert.deepStrictEqual(await evaluateGripSig('value', [{ verifyKey: key1 }, { verifyKey: key2 }]), badSignature);
            assert.deepStrictEqual(await evaluateGripSig('', [{ verifyKey: key1 }]), badSignature);
        });
        it('returns needsSigned and not proxied when the verify key is empty', async () => {
            const emptyToken = await new jose.SignJWT({})
                .setProtectedHeader({ alg: 'HS256' })
                .setExpirationTime('1h')
                .sign(new Uint8Array(0));
            assert.deepStrictEqual(await evaluateGripSig(emptyToken, [{ verifyKey: new Uint8Array(0) }]), badSignature);
            const emptyKeyConfigs: IGripConfig[] = [
                { control_uri: 'https://example.com', verify_key: '' },
                { control_uri: 'https://example.com', verify_key: 'base64:' },
                { control_uri: 'https://example.com', verify_key: new Uint8Array(0) },
                { control_uri: 'https://example.com', verify_key: '{"kty":"oct","k":""}' },
            ];
            for (const config of emptyKeyConfigs) {
                const verifyComponents = getVerifyComponents(config);
                assert.ok(verifyComponents != null);
                assert.deepStrictEqual(await evaluateGripSig(emptyToken, [verifyComponents]), badSignature);
            }
        });
        it('returns needsSigned and not signed from Publisher when the verify key is empty', async () => {
            const emptyToken = await new jose.SignJWT({})
                .setProtectedHeader({ alg: 'HS256' })
                .setExpirationTime('1h')
                .sign(new Uint8Array(0));
            for (const config of [
                'https://example.com/?verify-key=',
                'https://example.com/?verify-key=base64:',
                { control_uri: 'https://example.com', verify_key: '' },
            ]) {
                const publisher = new Publisher(config);
                assert.deepStrictEqual(await publisher.validateGripSig(emptyToken), badSignature);
            }
        });
        it('returns needsSigned and not proxied when the alg of the token does not match the key', async () => {
            assert.deepStrictEqual(await evaluateGripSig(tokenRs256, [{ verifyKey: key1 }]), badSignature);
        });
        it('checks verifyIss when it is set', async () => {
            assert.deepStrictEqual(await evaluateGripSig(tokenKey2IssFoo, [{ verifyKey: key2, verifyIss: 'foo' }]), signed);
            assert.deepStrictEqual(await evaluateGripSig(tokenKey2IssFoo, [{ verifyKey: key2, verifyIss: 'bar' }]), badSignature);
            assert.deepStrictEqual(await evaluateGripSig(tokenKey2, [{ verifyKey: key2, verifyIss: 'foo' }]), badSignature);
            assert.deepStrictEqual(await evaluateGripSig(tokenKey2IssFoo, [{ verifyKey: key2 }]), signed);
        });
        it('returns proxied and not signed when one verifier has no key', async () => {
            assert.deepStrictEqual(await evaluateGripSig('value', [{}]), proxiedNotSigned);
            assert.deepStrictEqual(await evaluateGripSig('value', [{ verifyIss: 'foo' }]), proxiedNotSigned);
            assert.deepStrictEqual(await evaluateGripSig('value', [{ verifyKey: key1 }, {}]), proxiedNotSigned);
            assert.deepStrictEqual(await evaluateGripSig('value', [{}, { verifyKey: key1 }]), proxiedNotSigned);
        });
        it('returns proxied and not signed when one verifier has no key, also when another verifier accepts the signature', async () => {
            assert.deepStrictEqual(await evaluateGripSig(tokenKey1, [{ verifyKey: key1 }, {}]), proxiedNotSigned);
        });
        it('reads the verifiers in order, and stops at the first verifier without a key', async () => {
            const reads: string[] = [];
            const verifier = (name: string, verifyKey?: Uint8Array): VerifyComponents => ({
                get verifyKey() {
                    reads.push(`${name}.verifyKey`);
                    return verifyKey;
                },
                get verifyIss() {
                    reads.push(`${name}.verifyIss`);
                    return undefined;
                },
            });
            const result = await evaluateGripSig(tokenKey1, [
                verifier('a', key2),
                verifier('b', key1),
                verifier('c', key2),
                verifier('d'),
                verifier('e', key1),
            ]);
            assert.deepStrictEqual(result, proxiedNotSigned);
            assert.deepStrictEqual(reads, [
                'a.verifyKey', 'a.verifyIss',
                'b.verifyKey', 'b.verifyIss',
                'c.verifyKey',
                'd.verifyKey',
            ]);
        });
    });
});
