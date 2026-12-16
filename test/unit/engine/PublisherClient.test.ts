import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    Auth,
    Item,
    Format,
    type IItem,
    type PublishEntry,
    PublisherClient,
    PublishError,
    encodeBytesToBase64String,
    JwkKey,
} from '../../../src/index.js';
import { PUBLIC_KEY_FASTLY_FANOUT_JWK } from '../../../src/fastly-fanout/index.js';

class TestFormat extends Format {
    content: string;
    constructor(content: string) {
        super();
        this.content = content;
    }
    name() {
        return 'testformat';
    }
    export() {
        return { content: this.content };
    }
}

const textEncoder = new TextEncoder();

describe('PublisherClient', () => {
    describe('#constructor', () => {
        it('constructs with just a control URI', async () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            });
            assert.strictEqual(pcc.publishUri, 'https://www.example.com/publish/');
            assert.strictEqual(pcc.getAuth(), undefined);
            assert.strictEqual(pcc.getVerifyIss(), undefined);
            assert.strictEqual(pcc.getVerifyKey(), undefined);
        });
        it('constructs with user and pass to use Basic auth', () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
                user: 'user',
                pass: 'pass',
            });
            const auth = pcc.getAuth();
            assert.ok(auth instanceof Auth.Basic);
            assert.strictEqual(auth.getUser(), 'user');
            assert.strictEqual(auth.getPass(), 'pass');
        });
        it('constructs with iss and key to use JWT auth', async () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: textEncoder.encode('key'),
            });
            const auth = pcc.getAuth();
            assert.ok(auth instanceof Auth.Jwt);
            assert.deepStrictEqual(auth.getClaim(), {iss: 'foo'});
            assert.deepStrictEqual(auth.getKey(), textEncoder.encode('key'));
        });
        it('constructs with token to use Bearer auth', () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
                key: 'token',
            });
            const auth = pcc.getAuth();
            assert.ok(auth instanceof Auth.Bearer);
            assert.strictEqual(auth.getToken(), 'token');
        });
        it('constructs with verify_iss and verify_key', async () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
                verify_iss: 'iss',
                verify_key: PUBLIC_KEY_FASTLY_FANOUT_JWK,
            });
            assert.strictEqual(pcc.getVerifyIss(), 'iss');
            const verifyKey = pcc.getVerifyKey();
            assert.ok(verifyKey instanceof JwkKey);
        });
    });
    describe('#getVerifyIss', () => {
        it('has no value if not set', () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            });
            assert.strictEqual(pcc.getVerifyIss(), undefined);
        });
        it('has the value if set', () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
                verify_iss: 'iss',
                verify_key: 'key',
            });
            assert.strictEqual(pcc.getVerifyIss(), 'iss');
        });
    });
    describe('#getVerifyKey', () => {
        it('has no value if not set and no auth', async () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            });
            assert.strictEqual(pcc.getVerifyKey(), undefined);
        });
        it('has the value if JWT auth key is set', async () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: 'key',
            });
            assert.deepStrictEqual(pcc.getVerifyKey(), textEncoder.encode('key'));
        });
        it('has the value if verify_key is set', async () => {
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
                control_iss: 'foo',
                key: 'key2',
                verify_iss: 'iss',
                verify_key: 'key1',
            });
            // the verifyKey should win when both are provided
            assert.deepStrictEqual(pcc.getVerifyKey(), textEncoder.encode('key1'));
        });
    });
    describe('#publish', () => {
        it('sets content-type header', async () => {
            let wasWorkerCalled = false;
            const itm = new Item(new TestFormat('bodyval'));
            const exportedItem = itm.export();
            exportedItem['channel'] = 'channel';
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            }, {
                async fetch(url, init) {
                    const headers = new Headers(init?.headers);
                    assert.strictEqual(headers.get('Content-Type'), 'application/json');
                    wasWorkerCalled = true;
                    return new Response();
                }
            });
            await pcc.publish('channel', itm);
            assert.ok(wasWorkerCalled);
        });
        it('sets content-length header', async () => {
            let wasWorkerCalled = false;
            const itm = new Item(new TestFormat('bodyval'));
            const exportedItem = itm.export();
            exportedItem['channel'] = 'channel';
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            }, {
                async fetch(url, init) {
                    const body = init?.body;
                    const text = await new Response(body).text();

                    const headers = new Headers(init?.headers);
                    assert.strictEqual(headers.get('Content-Length'), String(textEncoder.encode(text).length));
                    wasWorkerCalled = true;
                    return new Response();
                }
            });
            await pcc.publish('channel', itm);
            assert.ok(wasWorkerCalled);
        });
        it('creates appropriate auth header', async () => {
            let wasWorkerCalled = false;
            const itm = new Item(new TestFormat('bodyval'));
            const exportedItem = itm.export();
            exportedItem['channel'] = 'channel';
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
                user: 'user',
                pass: 'pass',
            }, {
                async fetch(url, init) {
                    const headers = new Headers(init?.headers);
                    assert.strictEqual(headers.get('Authorization'), `Basic ${encodeBytesToBase64String(textEncoder.encode('user:pass'))}`);

                    const body = init?.body;
                    const json = await new Response(body).json();
                    assert.deepStrictEqual(json.items, [exportedItem]);
                    wasWorkerCalled = true;
                    return new Response();
                }
            });
            await pcc.publish('channel', itm);
            assert.ok(wasWorkerCalled);
        });
        it('includes no auth headers when there is no auth', async () => {
            let wasWorkerCalled = false;
            const itm = new Item(new TestFormat('bodyval'));
            const exportedItem = itm.export();
            exportedItem['channel'] = 'channel';
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            }, {
                async fetch(url, init) {
                    const headers = new Headers(init?.headers);
                    assert.ok(headers.get('Authorization') == null);

                    const body = init?.body;
                    const json = await new Response(body).json();
                    assert.deepStrictEqual(json.items, [exportedItem]);
                    wasWorkerCalled = true;
                    return new Response();
                }
            });
            await pcc.publish('channel', itm);
            assert.ok(wasWorkerCalled);
        });
        it('fails when fetch throws', async () => {
            const itm = new Item(new TestFormat('bodyval'));
            const exportedItem = itm.export();
            exportedItem['channel'] = 'channel';
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com'
            }, {
                fetch(url, init) {
                    throw new Error('fail');
                }
            });
            await assert.rejects(async () => {
                await pcc.publish('channel', itm);
            }, ex => {
                assert.ok(ex instanceof PublishError);
                assert.strictEqual(ex.message, 'fail');
                return true;
            });
        });
        it('succeeds when fetch returns a valid result', async () => {
            const itm = new Item(new TestFormat('bodyval'));
            const exportedItem = itm.export();
            exportedItem['channel'] = 'channel';
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            }, {
                async fetch(url, init) {
                    return new Response(
                        'result',
                        {
                          status: 200
                        },
                    );
                }
            });
            await assert.doesNotReject(async () => {
                await pcc.publish('channel', itm);
            });
        });
        it('fails when publish status code is outside 200 range', async () => {
            const itm = new Item(new TestFormat('bodyval'));
            const exportedItem = itm.export();
            exportedItem['channel'] = 'channel';
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            }, {
                async fetch(url, init) {
                    return new Response(
                        'result',
                        {
                            status: 300
                        },
                    );
                }
            });
            await assert.rejects(async () => {
                await pcc.publish('channel', itm);
            }, ex => {
                assert.ok(ex instanceof PublishError);
                assert.strictEqual(ex.message, '\"result\"');
                assert.strictEqual(ex.context.statusCode, 300);
                return true;
            });
        });
        it('fails when response closes unexpectedly', async () => {
            const itm = new Item(new TestFormat('bodyval'));
            const exportedItem = itm.export();
            exportedItem['channel'] = 'channel';
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            }, {
                async fetch(url, init) {
                    const res = new Response(
                        'result',
                        {
                            status: 300
                        },
                    );
                    // Consume body to simulate connection closed
                    await res.text();
                    return res;
                }
            });
            await assert.rejects(async () => {
                await pcc.publish('channel', itm);
            }, ex => {
                assert.ok(ex instanceof PublishError);
                assert.strictEqual(ex.message, 'Connection closed unexpectedly');
                assert.strictEqual(ex.context.statusCode, 300);
                return true;
            });
        });
    });
    describe('#constructor maxRequestBytes', () => {
        for (const value of [0, -1, 1.5, NaN, Infinity]) {
            it(`throws RangeError for ${value}`, () => {
                assert.throws(() => {
                    new PublisherClient({ control_uri: 'https://www.example.com/' }, { maxRequestBytes: value });
                }, RangeError);
            });
        }
        it('accepts a positive integer', () => {
            assert.doesNotThrow(() => {
                new PublisherClient({ control_uri: 'https://www.example.com/' }, { maxRequestBytes: 1 });
            });
        });
    });
    describe('#publish body', () => {
        it('sends the same body as JSON.stringify of the exported item with channel last', async () => {
            const itm = new Item(new TestFormat('bodyval'), 'id1', 'id0');
            let body = '';
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
            }, {
                async fetch(url, init) {
                    body = String(init?.body);
                    return new Response();
                }
            });
            await pcc.publish('channel', itm);
            assert.strictEqual(body, JSON.stringify({ items: [{ ...itm.export(), channel: 'channel' }] }));
            assert.ok(body.endsWith('"channel":"channel"}]}'));
        });
    });
    describe('#publishItems', () => {
        const makeEntries = (n: number): PublishEntry[] =>
            Array.from({ length: n }, (_, k) => ({
                channel: `chan${k}`,
                item: new Item(new TestFormat(`content${k}`)),
            }));
        const expectedItem = (entry: PublishEntry) => ({ ...entry.item.export(), channel: entry.channel });
        const itemBytes = (entry: PublishEntry) => textEncoder.encode(JSON.stringify(expectedItem(entry))).length;
        const bodyBytes = (entries: PublishEntry[]) =>
            textEncoder.encode(JSON.stringify({ items: entries.map(expectedItem) })).length;
        const makeRecorder = (maxRequestBytes?: number, respond?: (n: number) => Response) => {
            const bodies: string[] = [];
            const headersList: Headers[] = [];
            const urls: string[] = [];
            const pcc = new PublisherClient({
                control_uri: 'https://www.example.com/',
                user: 'user',
                pass: 'pass',
            }, {
                maxRequestBytes,
                async fetch(url, init) {
                    urls.push(String(url));
                    bodies.push(String(init?.body));
                    headersList.push(new Headers(init?.headers));
                    return respond?.(bodies.length) ?? new Response();
                }
            });
            return { pcc, bodies, headersList, urls };
        };

        it('sends N entries in one request, in order, with channels', async () => {
            const entries = makeEntries(5);
            const { pcc, bodies, headersList, urls } = makeRecorder();
            await pcc.publishItems(entries);
            assert.strictEqual(bodies.length, 1);
            assert.strictEqual(urls[0], 'https://www.example.com/publish/');
            assert.strictEqual(bodies[0], JSON.stringify({ items: entries.map(expectedItem) }));
            assert.strictEqual(headersList[0].get('Content-Type'), 'application/json');
            assert.strictEqual(headersList[0].get('Content-Length'), String(textEncoder.encode(bodies[0]).length));
            assert.ok(headersList[0].get('Authorization')?.startsWith('Basic '));
        });
        it('uses the fetch function from the options', async () => {
            let called = 0;
            const pcc = new PublisherClient({ control_uri: 'https://www.example.com/' }, {
                async fetch() {
                    called++;
                    return new Response();
                }
            });
            await pcc.publishItems(makeEntries(2));
            assert.strictEqual(called, 1);
        });
        it('does not send a request for an empty list', async () => {
            const { pcc, bodies } = makeRecorder();
            await pcc.publishItems([]);
            assert.strictEqual(bodies.length, 0);
        });
        it('fails with PublishError when the status code is outside 200 range', async () => {
            const { pcc } = makeRecorder(undefined, () => new Response('result', { status: 500 }));
            await assert.rejects(async () => {
                await pcc.publishItems(makeEntries(2));
            }, ex => {
                assert.ok(ex instanceof PublishError);
                assert.strictEqual(ex.context.statusCode, 500);
                return true;
            });
        });
        it('fails with PublishError and status code -1 when fetch throws', async () => {
            const pcc = new PublisherClient({ control_uri: 'https://www.example.com/' }, {
                async fetch() {
                    throw new Error('fail');
                }
            });
            await assert.rejects(async () => {
                await pcc.publishItems(makeEntries(2));
            }, ex => {
                assert.ok(ex instanceof PublishError);
                assert.strictEqual(ex.message, 'fail');
                assert.strictEqual(ex.context.statusCode, -1);
                return true;
            });
        });
        it('splits into more than one request when the body is too large', async () => {
            const entries = makeEntries(10);
            const max = bodyBytes(entries.slice(0, 3));
            const { pcc, bodies } = makeRecorder(max);
            await pcc.publishItems(entries);
            assert.ok(bodies.length > 1);
            const items: unknown[] = [];
            for (const body of bodies) {
                assert.ok(textEncoder.encode(body).length <= max);
                items.push(...JSON.parse(body).items);
            }
            assert.deepStrictEqual(items, entries.map(expectedItem));
        });
        it('sends a body of exactly the maximum size in one request', async () => {
            const entries = makeEntries(3);
            const { pcc, bodies } = makeRecorder(bodyBytes(entries));
            await pcc.publishItems(entries);
            assert.strictEqual(bodies.length, 1);
        });
        it('splits when the body is one byte over the maximum', async () => {
            const entries = makeEntries(3);
            const { pcc, bodies } = makeRecorder(bodyBytes(entries) - 1);
            await pcc.publishItems(entries);
            assert.strictEqual(bodies.length, 2);
            assert.deepStrictEqual(
                bodies.flatMap((body) => JSON.parse(body).items),
                entries.map(expectedItem),
            );
        });
        it('counts bytes and not characters', async () => {
            const entries: PublishEntry[] = [
                { channel: 'a', item: new Item(new TestFormat('\u3042\u3044\u3046')) },
                { channel: 'b', item: new Item(new TestFormat('\u3042\u3044\u3046')) },
            ];
            const { pcc, bodies } = makeRecorder(bodyBytes(entries));
            await pcc.publishItems(entries);
            assert.strictEqual(bodies.length, 1);
            const second = makeRecorder(bodyBytes(entries) - 1);
            await second.pcc.publishItems(entries);
            assert.strictEqual(second.bodies.length, 2);
        });
        it('sends an oversize item alone, in its place in the order', async () => {
            const entries = makeEntries(5);
            entries[2] = { channel: 'big', item: new Item(new TestFormat('x'.repeat(500))) };
            const max = bodyBytes([entries[0], entries[1]]);
            assert.ok(12 + itemBytes(entries[2]) > max);
            const { pcc, bodies } = makeRecorder(max);
            await pcc.publishItems(entries);
            const sent = bodies.map((body) => JSON.parse(body).items.map((i: { channel: string }) => i.channel));
            assert.deepStrictEqual(sent, [['chan0', 'chan1'], ['big'], ['chan3', 'chan4']]);
        });
        it('stops after a failure in the second request', async () => {
            const entries = makeEntries(6);
            const max = bodyBytes(entries.slice(0, 2));
            const { pcc, bodies } = makeRecorder(max, (n) => new Response('no', { status: n === 2 ? 500 : 200 }));
            await assert.rejects(async () => {
                await pcc.publishItems(entries);
            }, ex => ex instanceof PublishError);
            assert.strictEqual(bodies.length, 2);
        });
        it('builds the auth header for each request', async () => {
            const entries = makeEntries(4);
            const max = bodyBytes(entries.slice(0, 2));
            let built = 0;
            const { pcc, bodies } = makeRecorder(max);
            const auth = pcc.getAuth()!;
            const original = auth.buildHeader.bind(auth);
            auth.buildHeader = async () => {
                built++;
                return original();
            };
            await pcc.publishItems(entries);
            assert.strictEqual(built, bodies.length);
            assert.ok(bodies.length > 1);
        });
        it('sends nothing when export throws', async () => {
            const entries = makeEntries(3);
            entries[2] = {
                channel: 'bad',
                item: {
                    export() {
                        throw new Error('export fail');
                    }
                } as unknown as IItem,
            };
            const { pcc, bodies } = makeRecorder(bodyBytes(entries.slice(0, 1)));
            await assert.rejects(async () => {
                await pcc.publishItems(entries);
            }, /export fail/);
            assert.strictEqual(bodies.length, 0);
        });
    });
});
