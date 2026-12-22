import { describe, it } from 'node:test';
import assert from 'node:assert';
import { decodeBase64Url, encodeBase64Url } from '../../../src/internal/jws.js';

const textEncoder = new TextEncoder();

describe('internal/jws', () => {
    describe('#decodeBase64Url', () => {
        it('decodes input with no padding, length mod 4 = 2', () => {
            assert.deepStrictEqual(decodeBase64Url('YQ'), textEncoder.encode('a'));
        });
        it('decodes input with no padding, length mod 4 = 3', () => {
            assert.deepStrictEqual(decodeBase64Url('YWI'), textEncoder.encode('ab'));
        });
        it('decodes input with length mod 4 = 0', () => {
            assert.deepStrictEqual(decodeBase64Url('YWJj'), textEncoder.encode('abc'));
        });
        it('decodes the empty string', () => {
            assert.deepStrictEqual(decodeBase64Url(''), new Uint8Array(0));
        });
        it('decodes the base64url characters - and _', () => {
            assert.deepStrictEqual(decodeBase64Url('-_8'), new Uint8Array([ 0xfb, 0xff ]));
        });
        it('throws a TypeError for characters that are not base64url', () => {
            for (const input of [ 'YQ==', 'YWI=', '+/8', 'Y Q', 'YQ!', 'YQ\n' ]) {
                assert.throws(() => decodeBase64Url(input), TypeError, input);
            }
        });
        it('throws a TypeError for length mod 4 = 1', () => {
            assert.throws(() => decodeBase64Url('YWJjZ'), TypeError);
        });
    });
    describe('#encodeBase64Url', () => {
        it('encodes with no padding, with - and _', () => {
            assert.strictEqual(encodeBase64Url(textEncoder.encode('a')), 'YQ');
            assert.strictEqual(encodeBase64Url(textEncoder.encode('ab')), 'YWI');
            assert.strictEqual(encodeBase64Url(new Uint8Array([ 0xfb, 0xff ])), '-_8');
        });
        it('gives the same result as Buffer', () => {
            const bytes = new Uint8Array(256).map((_, i) => i);
            for (let length = 0; length <= bytes.length; length += 17) {
                const input = bytes.subarray(0, length);
                assert.strictEqual(encodeBase64Url(input), Buffer.from(input).toString('base64url'));
                assert.deepStrictEqual(decodeBase64Url(encodeBase64Url(input)), new Uint8Array(input));
            }
        });
    });
});
