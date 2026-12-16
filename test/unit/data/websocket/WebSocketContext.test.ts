import { describe, it } from 'node:test';
import assert from 'node:assert';
import { WebSocketContext, WebSocketEvent } from '../../../../src/index.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

describe('WebSocketContext', () => {
	describe('opening', () => {
		it('can accept accept a context with OPEN', () => {
			const ws = new WebSocketContext('conn-1', {}, [new WebSocketEvent('OPEN')]);
			assert.strictEqual(ws.id, 'conn-1');
			assert.ok(ws.isOpening());
			assert.ok(!ws.canRecv());
			assert.ok(!ws.accepted);
			ws.accept();
			assert.ok(ws.accepted);
		});
	});
	describe('receive', () => {
		it('can receive a message from context with TEXT', () => {
			const ws = new WebSocketContext('conn-1', {}, [new WebSocketEvent('TEXT', textEncoder.encode('hello'))]);
			assert.ok(!ws.isOpening());
			assert.ok(ws.canRecv());
			const msg = ws.recv();
			assert.strictEqual(msg, 'hello');
			assert.ok(!ws.canRecv());
		});
	});
	describe('send', () => {
		it('can send messages through context', () => {
			const ws = new WebSocketContext('conn-1', {}, []);
			assert.ok(!ws.isOpening());
			assert.ok(!ws.canRecv());
			assert.strictEqual(ws.outEvents.length, 0);
			ws.send(textEncoder.encode('apple'));
			ws.send('banana');
			ws.sendBinary(textEncoder.encode('cherry'));
			ws.sendBinary('date');
			assert.strictEqual(ws.outEvents.length, 4);

			assert.strictEqual(ws.outEvents[0].getType(), 'TEXT');
			let content = ws.outEvents[0].getContent();
			assert.ok(content instanceof Uint8Array);
			assert.deepStrictEqual(content, textEncoder.encode('m:apple'));

			assert.strictEqual(ws.outEvents[1].getType(), 'TEXT');
			content = ws.outEvents[1].getContent();
			assert.ok(content instanceof Uint8Array);
			assert.deepStrictEqual(content, textEncoder.encode('m:banana'));

			assert.strictEqual(ws.outEvents[2].getType(), 'BINARY');
			content = ws.outEvents[2].getContent();
			assert.ok(content instanceof Uint8Array);
			assert.deepStrictEqual(content, textEncoder.encode('m:cherry'));

			assert.strictEqual(ws.outEvents[3].getType(), 'BINARY');
			content = ws.outEvents[3].getContent();
			assert.ok(content instanceof Uint8Array);
			assert.deepStrictEqual(content, textEncoder.encode('m:date'));
		});
	});
	describe('control', () => {
		it('can send control messages', () => {
			const ws = new WebSocketContext('conn-1', {}, []);
			assert.strictEqual(ws.outEvents.length, 0);
			ws.subscribe('foo');
			ws.unsubscribe('bar');
			assert.strictEqual(ws.outEvents.length, 2);

			assert.strictEqual(ws.outEvents[0].getType(), 'TEXT');
			let content = ws.outEvents[0].getContent();
			assert.ok(content instanceof Uint8Array);
			assert.ok(textDecoder.decode(content).startsWith('c:'));
			assert.deepEqual(JSON.parse(textDecoder.decode(content.slice(2))),
				{type: 'subscribe', channel: 'foo'});

			assert.strictEqual(ws.outEvents[1].getType(), 'TEXT');
			content = ws.outEvents[1].getContent();
			assert.ok(content instanceof Uint8Array);
			assert.ok(textDecoder.decode(content).startsWith('c:'));
			assert.deepEqual(JSON.parse(textDecoder.decode(content.slice(2))),
				{type: 'unsubscribe', channel: 'bar'});
		});
	});
	describe('close', () => {
		it('can handle a CLOSE message', () => {
			const ws = new WebSocketContext('conn-1', {}, [new WebSocketEvent('CLOSE', new Uint8Array([0, 100]))]);
			assert.ok(!ws.isOpening());
			assert.ok(ws.canRecv());
			const msg = ws.recv();
			assert.ok(msg == null);
			assert.strictEqual(ws.closeCode, 100);
		});
		it('can send a CLOSE message', () => {
			const ws = new WebSocketContext('conn-1', {}, []);
			assert.ok(!ws.isOpening());
			assert.ok(!ws.canRecv());
			assert.ok(!ws.closed);
			ws.close(100);
			assert.strictEqual(ws.outCloseCode, 100);
		});
		it('decodes the close code as a 2-byte big-endian value', () => {
			for (const [octets, code] of [
				[[0, 0], 0],
				[[3, 232], 1000],
				[[3, 243], 1011],
				[[15, 160], 4000],
				[[255, 255], 65535],
			] as [number[], number][]) {
				const ws = new WebSocketContext('conn-1', {}, [new WebSocketEvent('CLOSE', new Uint8Array(octets))]);
				assert.strictEqual(ws.recv(), null);
				assert.strictEqual(ws.closeCode, code);
			}
		});
		it('does not set the close code if the CLOSE content is not 2 bytes', () => {
			for (const content of [
				undefined,
				new Uint8Array([]),
				new Uint8Array([3]),
				new Uint8Array([3, 232, 65, 66]),
				'\x03\xe8',
			]) {
				const ws = new WebSocketContext('conn-1', {}, [new WebSocketEvent('CLOSE', content)]);
				assert.strictEqual(ws.recv(), null);
				assert.strictEqual(ws.closeCode, null);
			}
		});
		it('encodes the close code as a 2-byte big-endian value', () => {
			for (const [code, octets] of [
				[undefined, [0, 0]],
				[0, [0, 0]],
				[1, [0, 1]],
				[1000, [3, 232]],
				[1011, [3, 243]],
				[4000, [15, 160]],
				[65535, [255, 255]],
			] as [number | undefined, number[]][]) {
				const ws = new WebSocketContext('conn-1', {}, []);
				ws.close(code);
				const events = ws.getOutgoingEvents();
				assert.strictEqual(events.length, 1);
				assert.strictEqual(events[0].getType(), 'CLOSE');
				assert.deepStrictEqual(events[0].getContent(), new Uint8Array(octets));
			}
		});
		it('clamps and truncates out-of-range close codes when it encodes them', () => {
			for (const [code, octets] of [
				[65536, [255, 255]],
				[70000, [255, 255]],
				[2 ** 32, [255, 255]],
				[Infinity, [255, 255]],
				[-1, [0, 0]],
				[-65537, [0, 0]],
				[-Infinity, [0, 0]],
				[-0.5, [0, 0]],
				[1.5, [0, 1]],
				[1000.9, [3, 232]],
				[NaN, [0, 0]],
			] as [number, number[]][]) {
				const ws = new WebSocketContext('conn-1', {}, []);
				ws.close(code);
				const events = ws.getOutgoingEvents();
				assert.strictEqual(events.length, 1);
				assert.strictEqual(events[0].getType(), 'CLOSE');
				assert.deepStrictEqual(events[0].getContent(), new Uint8Array(octets), `close code ${code}`);
			}
		});
	});
	describe('disconnect', () => {
		it('can send a DISCONNECT message', () => {
			const ws = new WebSocketContext('conn-5', {}, []);
			assert.strictEqual(ws.outEvents.length, 0);
			ws.disconnect();
			assert.strictEqual(ws.outEvents.length, 1);
			assert.strictEqual(ws.outEvents[0].getType(), 'DISCONNECT');
			assert.ok(ws.outEvents[0].getContent() === null, 'disconnect event has null content')
		});
	});
	describe('ping / pong', () => {
		it('Correctly handle requests that contain only PING / PONG messages (including after handling earlier messages)', () => {
			const ws = new WebSocketContext('conn-1', {}, [
				new WebSocketEvent('PING', textEncoder.encode('ping1')),
				new WebSocketEvent('PONG'),
				new WebSocketEvent('TEXT', textEncoder.encode('hello')),
				new WebSocketEvent('PING', textEncoder.encode('ping2')),
			]);
			assert.strictEqual(ws.outEvents.length, 0);

			assert.ok(ws.canRecv());
			assert.strictEqual(ws.outEvents.length, 1);

			assert.strictEqual(ws.outEvents[0].getType(), 'PONG');
			const content0 = ws.outEvents[0].getContent();
			assert.ok(content0 instanceof Uint8Array);
			assert.strictEqual(textDecoder.decode(content0), 'ping1');

			assert.ok(ws.canRecv());
			assert.strictEqual(ws.outEvents.length, 1);

			const msg = ws.recv();
			assert.strictEqual(msg, 'hello');
			assert.strictEqual(ws.outEvents.length, 1);

			assert.ok(!ws.canRecv());
			assert.strictEqual(ws.outEvents.length, 2);

			assert.strictEqual(ws.outEvents[1].getType(), 'PONG');
			const content1 = ws.outEvents[1].getContent();
			assert.ok(content1 instanceof Uint8Array);
			assert.strictEqual(textDecoder.decode(content1), 'ping2');
		});
	});
});
