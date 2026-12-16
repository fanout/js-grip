import { describe, it } from 'node:test';
import assert from 'node:assert';
import { Item, Format, Publisher, PublisherClient, PublishError } from '../../../src/index.js';

class TestFormat extends Format {
    name() {
        return 'testformat';
    }
    export() {
        return { content: 'x' };
    }
}

describe('PublishError', () => {
    it('is an Error with name, message, and context', () => {
        const context = { statusCode: 500, httpBody: 'body' };
        const err = new PublishError('message', context);
        assert.ok(err instanceof Error);
        assert.ok(err instanceof PublishError);
        assert.strictEqual(err.name, 'PublishError');
        assert.strictEqual(err.message, 'message');
        assert.strictEqual(err.context, context);
        assert.ok(typeof err.stack === 'string');
    });
    describe('when control_iss is set and key is not set', () => {
        const config = { control_uri: 'https://www.example.com/', control_iss: 'foo' };
        it('PublisherClient can be constructed', () => {
            assert.doesNotThrow(() => new PublisherClient(config));
        });
        it('PublisherClient.publish rejects with a PublishError, and does not call fetch', async () => {
            let fetchCalled = false;
            const client = new PublisherClient(config, {
                async fetch() {
                    fetchCalled = true;
                    return new Response();
                },
            });
            await assert.rejects(client.publish('chan', new Item(new TestFormat())), (ex) => {
                assert.ok(ex instanceof PublishError);
                assert.strictEqual(ex.message, 'Could not build the Authorization header: The key is an empty secret');
                assert.strictEqual(ex.context.statusCode, -1);
                return true;
            });
            assert.strictEqual(fetchCalled, false);
        });
        it('Publisher.publishHttpStream rejects with a PublishError', async () => {
            const publisher = new Publisher(config, {
                async fetch() {
                    return new Response();
                },
            });
            await assert.rejects(publisher.publishHttpStream('chan', 'data'), PublishError);
        });
    });
});
