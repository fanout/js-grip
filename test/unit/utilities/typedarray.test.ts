import { describe, it } from 'node:test';
import assert from 'node:assert';
import { concatUint8Arrays, decodeBytesFromBase64String, encodeWebSocketEvents, WebSocketEvent } from '../../../src/index.js';

describe('concatTypedArrays', () => {
  it('combines arrays', () => {

    const a = new Uint8Array([100, 101, 102, 103]);
    const b = new Uint8Array([104, 105, 106]);
    const c = new Uint8Array([107, 108, 109]);

    const combined = concatUint8Arrays(a, b, c);

    assert.deepStrictEqual(combined,
      new Uint8Array([100, 101, 102, 103, 104, 105, 106, 107, 108, 109])
    );

  });
});

describe('byte arrays that the library creates', () => {
  // These assignments are type checks. They fail to compile if a return type
  // is not accepted as a Response body.
  it('can be used as a Response body', async () => {

    const concatenated: BodyInit = concatUint8Arrays(new Uint8Array([65, 66]));
    const decoded: BodyInit = decodeBytesFromBase64String('QUJD');
    const encoded: BodyInit = encodeWebSocketEvents([new WebSocketEvent('TEXT', 'hi')]);

    assert.strictEqual(await new Response(concatenated).text(), 'AB');
    assert.strictEqual(await new Response(decoded).text(), 'ABC');
    assert.strictEqual(await new Response(encoded).text(), 'TEXT 2\r\nhi\r\n');

  });
});
