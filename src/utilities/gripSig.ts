import type * as jose from 'jose';
import { type IGripConfig } from '../engine/IGripConfig.js';
import { loadKey, JwkKey, PemKey } from './keys.js';
import { validateSig } from './jwt.js';
import { isSymmetricVerifyFallbackKey } from './verifyKeyFallback.js';

export type VerifyComponents = {
    verifyIss?: string;
    verifyKey?: Uint8Array | jose.KeyLike | PemKey | JwkKey;
};

export type ValidateGripSigResult = {
    isProxied: boolean,
    needsSigned: boolean,
    isSigned: boolean,
};

// Returns the components that verify the Grip-Sig header for one GRIP configuration,
// or undefined if the configuration has no verify_iss and no verify key.
// If control_iss is set, key is a symmetric secret, and verify_key is not set,
// then key is also used as the verify key. This keeps compatibility with
// earlier versions of this library. isSymmetricVerifyFallbackKey() decides if key is
// a symmetric secret. The verify key is the key that loadKey() gives for key.
export function getVerifyComponents(gripConfig: IGripConfig): VerifyComponents | undefined {
    const { control_iss: iss, key: keyValue, verify_iss: verifyIss } = gripConfig;
    let verifyKeyValue = gripConfig.verify_key;

    if (iss != null && verifyKeyValue == null && keyValue != null && isSymmetricVerifyFallbackKey(keyValue)) {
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

// Evaluates the Grip-Sig header against the verify components of each GRIP proxy.
// - If the header is not present, or if there are no verifiers, the request is not proxied.
// - If each verifier has a verify key, the request is proxied and signed only if
//   the header is a valid signature for at least one of the verifiers.
// - Otherwise, the request is proxied but not signed.
// The verifiers are examined in order. The examination stops at the first verifier
// that has no verify key. The signature is not checked after a verifier accepts it.
// The verifyIss of a verifier is read only when its signature is checked.
export async function evaluateGripSig(
    gripSigHeader: string | null | undefined,
    verifiers: readonly VerifyComponents[],
): Promise<ValidateGripSigResult> {
    let isProxied = false;
    let needsSigned = false;
    let isSigned = false;

    if (gripSigHeader == null || verifiers.length === 0) {
        return {
            isProxied,
            needsSigned,
            isSigned,
        };
    }

    let signatureValidated = false;

    // The value needs to be appropriately signed if all the verifiers
    // have a verify key.
    needsSigned = true;

    for (const verifier of verifiers) {
        const verifyKey = verifier.verifyKey;
        if (verifyKey == null) {
            needsSigned = false;
            break;
        }

        // Only one verifier needs to accept the signature.
        if (!signatureValidated) {
            const verifyIss = verifier.verifyIss;
            if (verifyIss == null) {
                signatureValidated = await validateSig(gripSigHeader, verifyKey);
            } else {
                signatureValidated = await validateSig(gripSigHeader, verifyKey, verifyIss);
            }
        }
    }

    if (needsSigned) {
        if (signatureValidated) {
            isProxied = true;
            isSigned = true;
        }
    } else {
        isProxied = true;
    }

    return {
        isProxied,
        needsSigned,
        isSigned,
    };
}
