// A Uint8Array that is always backed by an ArrayBuffer, never a SharedArrayBuffer.
// Newer TypeScript versions accept it as a Response body, a Blob part, or a
// BufferSource. It is written without type arguments so that the declaration
// files also work with TypeScript versions where Uint8Array is not generic.
export type ArrayBufferBackedUint8Array = Uint8Array & { readonly buffer: ArrayBuffer };

export function concatUint8Arrays(...arrays: Uint8Array[]): ArrayBufferBackedUint8Array {

  const combinedBuffer = new Uint8Array(arrays.reduce((acc, seg) => acc + seg.length, 0));
  let offset = 0;
  for (const item of arrays) {
    combinedBuffer.set(item, offset);
    offset = offset + item.length;
  }

  return combinedBuffer;
}
