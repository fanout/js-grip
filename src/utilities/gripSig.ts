import type * as jose from 'jose';
import { type IGripConfig } from '../engine/IGripConfig.js';
import { isSymmetricSecret, loadKey, JwkKey, PemKey } from './keys.js';

export type VerifyComponents = {
    verifyIss?: string;
    verifyKey?: Uint8Array | jose.KeyLike | PemKey | JwkKey;
};

// Returns the components that verify the Grip-Sig header for one GRIP configuration,
// or undefined if the configuration has no verify_iss and no verify key.
// If control_iss is set, key is a symmetric secret, and verify_key is not set,
// then key is also used as the verify key. This keeps compatibility with
// earlier versions of this library.
export function getVerifyComponents(gripConfig: IGripConfig): VerifyComponents | undefined {
    const { control_iss: iss, key: keyValue, verify_iss: verifyIss } = gripConfig;
    let verifyKeyValue = gripConfig.verify_key;

    if (iss != null && verifyKeyValue == null && keyValue != null && isSymmetricSecret(loadKey(keyValue))) {
        verifyKeyValue = keyValue;
    }

    if (verifyIss == null && verifyKeyValue == null) {
        return undefined;
    }

    return {
        verifyIss,
        verifyKey: verifyKeyValue != null ? loadKey(verifyKeyValue) : undefined,
    };
}
