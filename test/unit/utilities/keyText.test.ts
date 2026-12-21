import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import * as jose from 'jose';
import {
    evaluateGripSig,
    getVerifyComponents,
    isSymmetricSecret,
    JwkKey,
    loadKey,
    PemKey,
    Publisher,
    PublishError,
    PublisherClient,
    validateSig,
    Item,
    Format,
} from '../../../src/index.js';
import {
    SAMPLEKEY_HMAC_JWK,
    SAMPLEKEY_RSA_PRIVATE_JWK,
    SAMPLEKEY_RSA_PRIVATE_PEM,
    SAMPLEKEY_RSA_PUBLIC_JWK,
    SAMPLEKEY_RSA_PUBLIC_PEM,
} from '../sampleKeys.js';

const textEncoder = new TextEncoder();

// The three forms of a key value in a GRIP configuration.
function keyForms(text: string): [ string, string | Uint8Array ][] {
    return [
        [ 'string', text ],
        [ 'base64: string', 'base64:' + Buffer.from(text).toString('base64') ],
        [ 'Uint8Array', textEncoder.encode(text) ],
    ];
}

async function signHs256(secret: string) {
    return new jose.SignJWT({ 'claim': 'hello' })
        .setProtectedHeader({ alg: 'HS256' })
        .setExpirationTime('1h')
        .sign(textEncoder.encode(secret));
}

class TestFormat extends Format {
    name() {
        return 'testformat';
    }
    export() {
        return { content: 'x' };
    }
}

describe('loadKey key text detection', () => {
    let ecPrivateKey: KeyObject;
    let ecPublicPem: string;
    let ecPublicJwkText: string;
    let rsaToken: string;
    let ecToken: string;
    before(async () => {
        const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
        ecPrivateKey = ec.privateKey;
        ecPublicPem = ec.publicKey.export({ type: 'spki', format: 'pem' }) as string;
        ecPublicJwkText = JSON.stringify(ec.publicKey.export({ format: 'jwk' }));
        rsaToken = await new jose.SignJWT({ 'claim': 'hello' })
            .setProtectedHeader({ alg: 'RS256' })
            .setExpirationTime('1h')
            .sign(await jose.importPKCS8(SAMPLEKEY_RSA_PRIVATE_PEM, 'RS256'));
        ecToken = await new jose.SignJWT({ 'claim': 'hello' })
            .setProtectedHeader({ alg: 'ES256' })
            .setExpirationTime('1h')
            .sign(ecPrivateKey);
    });

    describe('PEM and JWK text with whitespace before and after it', () => {
        const cases = () => [
            { name: 'RSA SPKI PEM with a newline before it', text: `\n${SAMPLEKEY_RSA_PUBLIC_PEM}`, token: rsaToken, type: PemKey },
            { name: 'RSA SPKI PEM with whitespace before and after it', text: ` \r\n${SAMPLEKEY_RSA_PUBLIC_PEM}\n\n  `, token: rsaToken, type: PemKey },
            { name: 'EC SPKI PEM with spaces before it', text: `   ${ecPublicPem}`, token: ecToken, type: PemKey },
            { name: 'RSA JWK with whitespace before and after it', text: `\n  ${JSON.stringify(SAMPLEKEY_RSA_PUBLIC_JWK)}\n`, token: rsaToken, type: JwkKey },
            { name: 'EC JWK with a tab before it', text: `\t${ecPublicJwkText}`, token: ecToken, type: JwkKey },
        ];
        it('loads each form as a PemKey or JwkKey', () => {
            for (const c of cases()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    assert.ok(loadKey(value) instanceof c.type, `${c.name}, ${formName}`);
                }
            }
        });
        it('verifies a valid token with each form', async () => {
            for (const c of cases()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    assert.strictEqual(await validateSig(c.token, value), true, `${c.name}, ${formName}`);
                }
            }
        });
        it('does not verify an HS256 token signed with the key text as the secret', async () => {
            for (const c of cases()) {
                const tokens = [ await signHs256(c.text), await signHs256(c.text.trim()) ];
                for (const [ formName, value ] of keyForms(c.text)) {
                    for (const token of tokens) {
                        assert.strictEqual(await validateSig(token, value), false, `${c.name}, ${formName}`);
                    }
                }
            }
        });
    });

    describe('text that starts with -----BEGIN but is not a supported PEM type', () => {
        const unsupported = () => {
            const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
            const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
            const certificate = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUKZr9\n-----END CERTIFICATE-----\n';
            return [
                { name: 'RSA PUBLIC KEY (PKCS#1)', text: rsa.publicKey.export({ type: 'pkcs1', format: 'pem' }) as string },
                { name: 'RSA PRIVATE KEY (PKCS#1)', text: rsa.privateKey.export({ type: 'pkcs1', format: 'pem' }) as string },
                { name: 'EC PRIVATE KEY (SEC1)', text: ec.privateKey.export({ type: 'sec1', format: 'pem' }) as string },
                { name: 'CERTIFICATE', text: certificate },
                { name: 'CERTIFICATE with whitespace before it', text: `\n  ${certificate}` },
                { name: 'a label with no body', text: '-----BEGIN SOMETHING-----' },
            ];
        };
        it('does not load the text as a Uint8Array', () => {
            for (const c of unsupported()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    const loaded = loadKey(value);
                    assert.ok(loaded instanceof PemKey, `${c.name}, ${formName}`);
                }
            }
        });
        it('does not verify an HS256 token signed with the key text as the secret', async () => {
            for (const c of unsupported()) {
                const tokens = [ await signHs256(c.text), await signHs256(c.text.trim()) ];
                for (const [ formName, value ] of keyForms(c.text)) {
                    for (const token of tokens) {
                        assert.strictEqual(await validateSig(token, value), false, `${c.name}, ${formName}`);
                        assert.strictEqual(await validateSig(token, loadKey(value)), false, `${c.name}, ${formName}, loaded`);
                    }
                }
            }
        });
        it('does not verify an RS256 token', async () => {
            for (const c of unsupported()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    assert.strictEqual(await validateSig(rsaToken, value), false, `${c.name}, ${formName}`);
                }
            }
        });
        it('does not throw when the GRIP configuration is read', async () => {
            for (const c of unsupported()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    const configs = [
                        { control_uri: 'https://example.com/', verify_key: value },
                        { control_uri: 'https://example.com/', control_iss: 'foo', key: value },
                    ];
                    for (const config of configs) {
                        assert.doesNotThrow(() => getVerifyComponents(config), `${c.name}, ${formName}`);
                        assert.doesNotThrow(() => new PublisherClient(config), `${c.name}, ${formName}`);
                        assert.doesNotThrow(() => new Publisher(config), `${c.name}, ${formName}`);
                    }
                    const token = await signHs256(c.text);
                    const publisher = new Publisher({ control_uri: 'https://example.com/', verify_key: value });
                    assert.deepStrictEqual(await publisher.validateGripSig(token), {
                        isProxied: false,
                        needsSigned: true,
                        isSigned: false,
                    }, `${c.name}, ${formName}`);
                }
            }
        });
        it('gives no verify key when it is the key for control_iss', () => {
            for (const c of unsupported()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    const config = { control_uri: 'https://example.com/', control_iss: 'foo', key: value };
                    assert.strictEqual(getVerifyComponents(config), undefined, `${c.name}, ${formName}`);
                }
            }
        });
        it('makes publish reject when it is the key for control_iss, and does not call fetch', async () => {
            const c = unsupported()[0];
            let fetchCalled = false;
            const client = new PublisherClient({ control_uri: 'https://example.com/', control_iss: 'foo', key: c.text }, {
                async fetch() {
                    fetchCalled = true;
                    return new Response();
                },
            });
            await assert.rejects(client.publish('chan', new Item(new TestFormat())), (err) => {
                assert.ok(err instanceof PublishError);
                assert.strictEqual(err.message, 'Could not build the Authorization header: PEM type not supported.');
                assert.strictEqual(err.context.statusCode, -1);
                return true;
            });
            assert.strictEqual(fetchCalled, false);
        });
        it('makes PemKey.getKeyLike() throw PEM type not supported', async () => {
            for (const c of unsupported()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    const loaded = loadKey(value);
                    assert.ok(loaded instanceof PemKey, `${c.name}, ${formName}`);
                    for (const alg of [ 'RS256', 'ES256' ]) {
                        await assert.rejects(loaded.getKeyLike(alg), {
                            name: 'Error',
                            message: 'PEM type not supported.',
                        }, `${c.name}, ${formName}, ${alg}`);
                    }
                }
            }
        });
    });

    describe('key with control_iss and no verify_key', () => {
        const signed = { isProxied: true, needsSigned: true, isSigned: true };
        const notSigned = { isProxied: false, needsSigned: true, isSigned: false };
        const proxiedNotSigned = { isProxied: true, needsSigned: false, isSigned: false };

        // Keys that are not a symmetric secret, each with the tokens to check.
        const notSecretKeys = async () => {
            const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
            const pkcs1Token = await new jose.SignJWT({ 'claim': 'hello' })
                .setProtectedHeader({ alg: 'RS256' })
                .setExpirationTime('1h')
                .sign(rsa.privateKey);
            const certificate = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUKZr9\n-----END CERTIFICATE-----\n';
            const texts = [
                { name: 'PKCS#8 PEM', text: SAMPLEKEY_RSA_PRIVATE_PEM, token: rsaToken },
                { name: 'PKCS#8 PEM with a newline before it', text: `\n${SAMPLEKEY_RSA_PRIVATE_PEM}`, token: rsaToken },
                { name: 'PKCS#8 PEM with newlines after it', text: `${SAMPLEKEY_RSA_PRIVATE_PEM}\n\n`, token: rsaToken },
                { name: 'SPKI PEM', text: SAMPLEKEY_RSA_PUBLIC_PEM, token: rsaToken },
                { name: 'SPKI PEM with a newline before it', text: `\n${SAMPLEKEY_RSA_PUBLIC_PEM}`, token: rsaToken },
                { name: 'private RSA JWK text', text: JSON.stringify(SAMPLEKEY_RSA_PRIVATE_JWK), token: rsaToken },
                { name: 'private RSA JWK text with a space before it', text: ` ${JSON.stringify(SAMPLEKEY_RSA_PRIVATE_JWK)}`, token: rsaToken },
                { name: 'public RSA JWK text', text: JSON.stringify(SAMPLEKEY_RSA_PUBLIC_JWK), token: rsaToken },
                { name: 'public RSA JWK text with a tab before it', text: `\t${JSON.stringify(SAMPLEKEY_RSA_PUBLIC_JWK)}`, token: rsaToken },
                { name: 'RSA PRIVATE KEY (PKCS#1) PEM', text: rsa.privateKey.export({ type: 'pkcs1', format: 'pem' }) as string, token: pkcs1Token },
                { name: 'CERTIFICATE', text: certificate, token: rsaToken },
                { name: '-----BEGIN x', text: '-----BEGIN x', token: rsaToken },
            ];
            const values: { name: string, value: string | Uint8Array | JsonWebKey | CryptoKey, tokens: string[] }[] = [];
            for (const c of texts) {
                const tokens = [ c.token, await signHs256(c.text), await signHs256(c.text.trim()) ];
                for (const [ formName, value ] of keyForms(c.text)) {
                    values.push({ name: `${c.name}, ${formName}`, value, tokens });
                }
            }
            const rsaAlgorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
            values.push(
                { name: 'private RSA JWK object', value: SAMPLEKEY_RSA_PRIVATE_JWK, tokens: [ rsaToken ] },
                { name: 'public RSA JWK object', value: SAMPLEKEY_RSA_PUBLIC_JWK, tokens: [ rsaToken ] },
                {
                    name: 'private RSA CryptoKey',
                    value: await crypto.subtle.importKey('jwk', SAMPLEKEY_RSA_PRIVATE_JWK, rsaAlgorithm, false, [ 'sign' ]),
                    tokens: [ rsaToken ],
                },
                {
                    name: 'public RSA CryptoKey',
                    value: await crypto.subtle.importKey('jwk', SAMPLEKEY_RSA_PUBLIC_JWK, rsaAlgorithm, false, [ 'verify' ]),
                    tokens: [ rsaToken ],
                },
            );
            return values;
        };

        it('has no verify key for a key that is not a symmetric secret', async () => {
            for (const c of await notSecretKeys()) {
                const config = { control_uri: 'https://example.com/', control_iss: 'foo', key: c.value };
                assert.strictEqual(getVerifyComponents(config), undefined, c.name);
                const configWithIss = { ...config, verify_iss: 'foo' };
                assert.deepStrictEqual(getVerifyComponents(configWithIss), { verifyIss: 'foo', verifyKey: undefined }, c.name);
                for (const cfg of [ config, configWithIss ]) {
                    const publisher = new Publisher(cfg);
                    assert.deepStrictEqual(await publisher.validateGripSig('not-a-jwt'), proxiedNotSigned, c.name);
                    for (const token of c.tokens) {
                        assert.deepStrictEqual(await publisher.validateGripSig(token), proxiedNotSigned, c.name);
                    }
                }
            }
        });

        it('has the key as the verify key for a symmetric secret', async () => {
            const secret = ' my secret ';
            // The token has the iss claim 'foo', so that it is valid with and without verify_iss.
            const token = await new jose.SignJWT({ 'claim': 'hello' })
                .setProtectedHeader({ alg: 'HS256' })
                .setIssuer('foo')
                .setExpirationTime('1h')
                .sign(textEncoder.encode(secret));
            for (const [ formName, value ] of keyForms(secret)) {
                for (const verifyIss of [ undefined, 'foo' ]) {
                    const config = {
                        control_uri: 'https://example.com/',
                        control_iss: 'foo',
                        key: value,
                        ...(verifyIss != null ? { verify_iss: verifyIss } : {}),
                    };
                    const label = `${formName}, verify_iss ${verifyIss}`;
                    assert.deepStrictEqual(getVerifyComponents(config), { verifyIss, verifyKey: textEncoder.encode(secret) }, label);
                    const publisher = new Publisher(config);
                    assert.deepStrictEqual(await publisher.validateGripSig(token), signed, label);
                    assert.deepStrictEqual(await publisher.validateGripSig(await signHs256(secret.trim())), notSigned, label);
                    assert.deepStrictEqual(await publisher.validateGripSig('not-a-jwt'), notSigned, label);
                }
            }
        });

        it('has the key as the verify key for an oct JWK and a secret CryptoKey', async () => {
            const secret = jose.base64url.decode(SAMPLEKEY_HMAC_JWK.k as string);
            const token = await new jose.SignJWT({ 'claim': 'hello' })
                .setProtectedHeader({ alg: 'HS256' })
                .setExpirationTime('1h')
                .sign(secret);
            const hmacKey = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, [ 'verify' ]);
            const values: [ string, string | Uint8Array | JsonWebKey | CryptoKey ][] = [
                ...keyForms(JSON.stringify(SAMPLEKEY_HMAC_JWK)).map(([ formName, value ]) => [ `oct JWK text, ${formName}`, value ] as [ string, string | Uint8Array ]),
                ...keyForms(` ${JSON.stringify(SAMPLEKEY_HMAC_JWK)}`).map(([ formName, value ]) => [ `oct JWK text with a space before it, ${formName}`, value ] as [ string, string | Uint8Array ]),
                [ 'oct JWK object', SAMPLEKEY_HMAC_JWK ],
                [ 'HMAC CryptoKey', hmacKey ],
            ];
            for (const [ name, value ] of values) {
                const config = { control_uri: 'https://example.com/', control_iss: 'foo', key: value };
                const verifyKey = getVerifyComponents(config)?.verifyKey;
                if (value === hmacKey) {
                    assert.strictEqual(verifyKey, hmacKey, name);
                } else {
                    assert.ok(verifyKey instanceof JwkKey, name);
                }
                const publisher = new Publisher(config);
                assert.deepStrictEqual(await publisher.validateGripSig(token), signed, name);
                assert.deepStrictEqual(await publisher.validateGripSig('not-a-jwt'), notSigned, name);
            }
        });

        it('gives the same result from evaluateGripSig() and Publisher.validateGripSig()', async () => {
            const secret = 'my secret';
            const configs = [
                { control_uri: 'https://example.com/', control_iss: 'foo', key: secret },
                { control_uri: 'https://example.com/', control_iss: 'foo', key: SAMPLEKEY_RSA_PRIVATE_PEM, verify_iss: 'foo' },
                { control_uri: 'https://example.com/', control_iss: 'foo', key: `\n${SAMPLEKEY_RSA_PRIVATE_PEM}`, verify_iss: 'foo' },
            ];
            for (const config of configs) {
                const components = getVerifyComponents(config);
                assert.notStrictEqual(components, undefined);
                for (const token of [ 'not-a-jwt', await signHs256(secret), rsaToken ]) {
                    assert.deepStrictEqual(
                        await evaluateGripSig(token, [ components! ]),
                        await new Publisher(config).validateGripSig(token),
                    );
                }
            }
        });
    });

    describe('a secret that is not PEM or JWK text', () => {
        it('keeps whitespace in the secret', async () => {
            const secret = ' my secret with spaces ';
            const token = await signHs256(secret);
            const trimmedToken = await signHs256(secret.trim());
            for (const [ formName, value ] of keyForms(secret)) {
                assert.deepStrictEqual(loadKey(value), textEncoder.encode(secret), formName);
                assert.strictEqual(await validateSig(token, value), true, formName);
                assert.strictEqual(await validateSig(trimmedToken, value), false, formName);
            }
        });
        it('keeps a secret that has hyphens and spaces', async () => {
            const secret = ' ----- BEGIN';
            const token = await signHs256(secret);
            for (const [ formName, value ] of keyForms(secret)) {
                assert.deepStrictEqual(loadKey(value), textEncoder.encode(secret), formName);
                assert.strictEqual(await validateSig(token, value), true, formName);
            }
        });
        it('keeps a secret that starts with { and is not JSON', async () => {
            const secret = ' {not json';
            const token = await signHs256(secret);
            for (const [ formName, value ] of keyForms(secret)) {
                assert.deepStrictEqual(loadKey(value), textEncoder.encode(secret), formName);
                assert.strictEqual(await validateSig(token, value), true, formName);
            }
        });
        it('keeps a secret that is not a JSON object', async () => {
            const secrets = [ '{not json', '[1,2]', ' [1,2] ', 'null', '"text"', '42', '{"a":1' ];
            for (const secret of secrets) {
                const token = await signHs256(secret);
                for (const [ formName, value ] of keyForms(secret)) {
                    assert.deepStrictEqual(loadKey(value), textEncoder.encode(secret), `${secret}, ${formName}`);
                    assert.strictEqual(await validateSig(token, value), true, `${secret}, ${formName}`);
                }
            }
        });
    });

    describe('key text that is a JSON object with no kty', () => {
        const notSigned = { isProxied: false, needsSigned: true, isSigned: false };
        const cases = () => {
            const jwks = JSON.stringify({ keys: [ SAMPLEKEY_RSA_PUBLIC_JWK ] });
            const { kty, ...noKty } = SAMPLEKEY_RSA_PUBLIC_JWK;
            return [
                { name: 'JWK Set', text: jwks },
                { name: 'JWK with kyt in place of kty', text: JSON.stringify({ kyt: kty, ...noKty }) },
                { name: 'empty object', text: '{}' },
                { name: 'object with a space before it', text: ' {"a":1}' },
                { name: 'JWK Set with whitespace before and after it', text: `\n  ${jwks}\t\n` },
            ];
        };
        it('loads each form as a JwkKey that is not a Uint8Array', async () => {
            for (const c of cases()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    const loaded = loadKey(value);
                    assert.ok(loaded instanceof JwkKey, `${c.name}, ${formName}`);
                    assert.ok(!(loaded instanceof Uint8Array), `${c.name}, ${formName}`);
                    assert.strictEqual(isSymmetricSecret(loaded), false, `${c.name}, ${formName}`);
                    await assert.rejects((loaded as JwkKey).getSecretOrKeyLike('HS256'), { message: 'JWK type not supported.' }, `${c.name}, ${formName}`);
                }
            }
        });
        it('does not verify an HS256 token signed with the key text as the secret', async () => {
            for (const c of cases()) {
                const tokens = [ await signHs256(c.text), await signHs256(c.text.trim()) ];
                for (const [ formName, value ] of keyForms(c.text)) {
                    for (const token of tokens) {
                        assert.strictEqual(await validateSig(token, value), false, `${c.name}, ${formName}`);
                        assert.strictEqual(await validateSig(token, loadKey(value)), false, `${c.name}, ${formName}, loaded`);
                    }
                }
            }
        });
        it('does not verify an RS256 token', async () => {
            for (const c of cases()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    assert.strictEqual(await validateSig(rsaToken, value), false, `${c.name}, ${formName}`);
                }
            }
        });
        it('needs a signature when it is the verify_key', async () => {
            for (const c of cases()) {
                const tokens = [ 'not-a-jwt', rsaToken, await signHs256(c.text), await signHs256(c.text.trim()) ];
                for (const [ formName, value ] of keyForms(c.text)) {
                    const config = { control_uri: 'https://example.com/', verify_key: value };
                    assert.doesNotThrow(() => getVerifyComponents(config), `${c.name}, ${formName}`);
                    assert.doesNotThrow(() => new PublisherClient(config), `${c.name}, ${formName}`);
                    const publisher = new Publisher(config);
                    for (const token of tokens) {
                        assert.deepStrictEqual(await publisher.validateGripSig(token), notSigned, `${c.name}, ${formName}`);
                    }
                }
            }
        });
        it('has an empty verify key and needs a signature when it is the key for control_iss', async () => {
            for (const c of cases()) {
                const tokens = [ 'not-a-jwt', rsaToken, await signHs256(c.text), await signHs256(c.text.trim()) ];
                for (const [ formName, value ] of keyForms(c.text)) {
                    for (const verifyIss of [ undefined, 'foo' ]) {
                        const config = {
                            control_uri: 'https://example.com/',
                            control_iss: 'foo',
                            key: value,
                            ...(verifyIss != null ? { verify_iss: verifyIss } : {}),
                        };
                        const label = `${c.name}, ${formName}, verify_iss ${verifyIss}`;
                        const components = getVerifyComponents(config);
                        assert.deepStrictEqual(components?.verifyKey, new Uint8Array(0), label);
                        assert.doesNotThrow(() => new PublisherClient(config), label);
                        const publisher = new Publisher(config);
                        for (const token of tokens) {
                            assert.deepStrictEqual(await publisher.validateGripSig(token), notSigned, label);
                            assert.deepStrictEqual(await evaluateGripSig(token, [ components ]), notSigned, label);
                        }
                    }
                }
            }
        });
        it('makes publish reject when it is the key for control_iss, and does not call fetch', async () => {
            for (const c of cases()) {
                for (const [ formName, value ] of keyForms(c.text)) {
                    for (const verifyIss of [ undefined, 'foo' ]) {
                        let fetchCalled = false;
                        const client = new PublisherClient({
                            control_uri: 'https://example.com/',
                            control_iss: 'foo',
                            key: value,
                            ...(verifyIss != null ? { verify_iss: verifyIss } : {}),
                        }, {
                            async fetch() {
                                fetchCalled = true;
                                return new Response();
                            },
                        });
                        await assert.rejects(client.publish('chan', new Item(new TestFormat())), {
                            message: 'JWK type not supported.',
                        }, `${c.name}, ${formName}, verify_iss ${verifyIss}`);
                        assert.strictEqual(fetchCalled, false, `${c.name}, ${formName}, verify_iss ${verifyIss}`);
                    }
                }
            }
        });
    });
});
