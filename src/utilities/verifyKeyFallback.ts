// Internal helper for getVerifyComponents(). No index module re-exports this module.
// getVerifyComponents() uses isSymmetricVerifyFallbackKey() to decide if key can be the verify key.
// It then uses loadKey() to decide if key is a symmetric secret.

import type * as jose from 'jose';
import { decodeBytesFromBase64String } from './base64.js';

const textDecoder = new TextDecoder();

function isPemStart(text: string) {
    return text.startsWith('-----BEGIN PUBLIC KEY-----') || text.startsWith('-----BEGIN PRIVATE KEY-----');
}

// Returns the kty of a JSON text that is a JWK, or undefined if the text is not a JWK.
function getJwkTextKty(text: string): unknown {
    let jsonObj: unknown = null;
    try {
        jsonObj = JSON.parse(text);
    } catch {
    }
    if (jsonObj == null) {
        return undefined;
    }
    return (jsonObj as JsonWebKey).kty ?? undefined;
}

// Returns true if the value of 'key' can be the verify key when control_iss is set
// and verify_key is not set. If the result is false, there is no verify key.
// If the result is true, getVerifyComponents() also needs loadKey(key) to give a symmetric secret.
// These rules do not ignore whitespace:
// - Text that starts with '-----BEGIN PUBLIC KEY-----' or '-----BEGIN PRIVATE KEY-----' cannot be the verify key.
// - Text that starts with '{' and is a JWK can be the verify key only if its kty is 'oct'.
// - Any other string or Uint8Array can be the verify key.
// - A JsonWebKey object can be the verify key only if its kty is 'oct'.
// - Any other object can be the verify key only if its type is 'secret'.
// A string that starts with 'base64:' is decoded first. This throws if it is not valid base64.
export function isSymmetricVerifyFallbackKey(key: string | JsonWebKey | Uint8Array | jose.KeyLike): boolean {
    let value = key;
    if (typeof value === 'string' && value.startsWith('base64:')) {
        value = decodeBytesFromBase64String(value.slice(7));
    }

    let text: string | null = null;
    if (typeof value === 'string') {
        text = value;
    } else if (value instanceof Uint8Array) {
        if (value.at(0) === 45 && value.at(1) === 45 && value.at(2) === 45 && value.at(3) === 45 && value.at(4) === 45) {
            text = textDecoder.decode(value);
        } else if (value.at(0) === 123) {
            text = textDecoder.decode(value);
        } else {
            return true;
        }
    }

    if (text != null) {
        if (isPemStart(text)) {
            return false;
        }
        if (text.startsWith('{')) {
            const kty = getJwkTextKty(text);
            if (kty != null) {
                return kty === 'oct';
            }
        }
        return true;
    }

    const kty = (value as JsonWebKey).kty;
    if (kty != null) {
        return kty === 'oct';
    }
    return (value as jose.KeyLike).type === 'secret';
}
