import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    type IGripConfig,
    getVerifyComponents,
    JwkKey,
    PemKey,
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
});
