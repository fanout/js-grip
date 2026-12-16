import { describe, it } from 'node:test';
import assert from 'node:assert';
import createDebug from '../../../src/utilities/debug-noop.js';

describe('utilities/debug-noop', () => {
    it('returns a function that does nothing and is not enabled', () => {
        const debug = createDebug('js-grip');
        assert.strictEqual(typeof debug, 'function');
        assert.strictEqual(debug.enabled, false);
        assert.strictEqual(debug.namespace, 'js-grip');
        assert.strictEqual(debug('message', 1, { a: 2 }), undefined);
    });
});
