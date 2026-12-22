import { type IWebSocketEvent } from './IWebSocketEvent.js';
import { createWebSocketControlMessage, concatUint8Arrays } from '../../utilities/index.js';
import { WebSocketEvent } from './WebSocketEvent.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// Encodes a WebSocket close code as a 2-byte big-endian unsigned integer.
// The value is clamped to the range 0-65535, and a fractional part is dropped.
function encodeCloseCode(code: number) {
    const value = code < 0 ? 0 : code > 0xffff ? 0xffff : code;
    return new Uint8Array([(value >> 8) & 0xff, value & 0xff]);
}

// The close code for a normal closure (RFC 6455, section 7.4.1).
const NORMAL_CLOSURE = 1000;

// Tells if the server can send the close code in a Close frame.
// - RFC 6455, section 7.4.1: 1004 is reserved. 1005, 1006, and 1015 must not be sent.
//   The server does not use 1010, because it can fail the WebSocket handshake instead.
// - IANA WebSocket Close Code Number Registry: 1012, 1013, and 1014 are registered.
//   1016-2999 are not assigned.
// - RFC 6455, section 7.4.2: 0-999 are not used. 3000-3999 are for libraries, frameworks,
//   and applications. 4000-4999 are for private use. Codes from 5000 are not defined.
function isSendableCloseCode(code: number | null): code is number {
    if (code == null) {
        return false;
    }
    return (
        (code >= 1000 && code <= 1003) ||
        (code >= 1007 && code <= 1009) ||
        (code >= 1011 && code <= 1014) ||
        (code >= 3000 && code <= 4999)
    );
}

// Decodes the first 2 bytes as a big-endian unsigned integer.
// In the content of a CLOSE event, the close reason can follow these 2 bytes.
function decodeCloseCode(octets: Uint8Array) {
    return (octets[0] << 8) | octets[1];
}

export class WebSocketContext {
    id: string;
    _inEvents: IWebSocketEvent[];
    opening: boolean = false;
    accepted: boolean = false;
    closeCode: number | null = null;
    closed: boolean = false;
    outCloseCode: number | null = null;
    outEvents: IWebSocketEvent[] = [];
    origMeta: Record<string, string>;
    meta: Record<string, string>;
    prefix: string;

    constructor(id: string, meta: Record<string, string>, inEvents: IWebSocketEvent[], prefix = '') {
        this.id = id;
        this.meta = JSON.parse(JSON.stringify(meta));
        this.origMeta = meta;
        this._inEvents = inEvents;
        if (inEvents[0]?.type === 'OPEN') {
            this.opening = true;
        }
        this.prefix = prefix;
    }

    isOpening() {
        return this.opening;
    }

    accept() {
        this.accepted = true;
    }

    /**
     * Closes the WebSocket connection: `getOutgoingEvents()` then includes a `CLOSE` event.
     *
     * The close code is chosen when `close()` runs. If you do not give a code, the close code
     * that `recv()` has already read from the client (`closeCode`) is used. Thus, to send the
     * close code of the client back, call `close()` after `recv()` returns `null`.
     *
     * @param code The close code to send. If you do not give a code, `closeCode` is used.
     * If `closeCode` is `null`, or is a code that the server cannot send in a Close frame
     * (for example 1005, 1006, or 1010), 1000 (normal closure) is used.
     */
    close(code?: number) {
        this.closed = true;
        this.outCloseCode = code ?? (isSendableCloseCode(this.closeCode) ? this.closeCode : NORMAL_CLOSURE);
    }

    handleUpcomingPingsAndPongs() {
        while (true) {
            const e = this._inEvents.at(0);
            if (
                e == null ||
                !['PING', 'PONG'].includes(e.type)
            ) {
                return;
            }
            this._inEvents.shift();

            if (e.type === 'PING') {
                this.outEvents.push(
                    new WebSocketEvent('PONG', e.content),
                );
            }
        }
    }

    canRecv() {
        this.handleUpcomingPingsAndPongs();

        return this._inEvents.some(event =>
            ['TEXT', 'BINARY', 'CLOSE', 'DISCONNECT'].includes(event.type)
        );
    }

    disconnect() {
        this.outEvents.push(new WebSocketEvent('DISCONNECT'));
    }

    recvRaw(): Uint8Array | string | null {
        this.handleUpcomingPingsAndPongs();

        let e: IWebSocketEvent | undefined = undefined;
        while (true) {
            e = this._inEvents.shift();
            if (e == null) {
                throw new Error('Read from empty buffer.');
            }
            if (['TEXT', 'BINARY', 'CLOSE', 'DISCONNECT'].includes(e.type)) {
                break;
            }
        }

        const { type } = e;

        if (type === 'TEXT') {
            if (e.content == null) {
                return '';
            }
            if (typeof e.content === 'string') {
                return e.content;
            }
            return textDecoder.decode(e.content);
        }

        if (type === 'BINARY') {
            if (e.content == null) {
                return new Uint8Array();
            }
            if (typeof e.content === 'string') {
                return textEncoder.encode(e.content);
            }
            return e.content;
        }

        if (type === 'CLOSE') {
            const { content } = e;
            if (content instanceof Uint8Array && content.length >= 2) {
                this.closeCode = decodeCloseCode(content);
            }
            return null;
        } else {
            throw new Error('Client disconnected unexpectedly.');
        }
    }

    recv() {
        const result = this.recvRaw();
        if (result instanceof Uint8Array) {
            return textDecoder.decode(result);
        }
        return result;
    }

    send(message: string | Uint8Array) {
        this.outEvents.push(
            new WebSocketEvent(
                'TEXT',
                concatUint8Arrays(textEncoder.encode('m:'), message instanceof Uint8Array ? message : textEncoder.encode(message)),
            ),
        );
    }
    sendBinary(message: string | Uint8Array) {
        this.outEvents.push(
            new WebSocketEvent(
                'BINARY',
                concatUint8Arrays(textEncoder.encode('m:'), message instanceof Uint8Array ? message : textEncoder.encode(message)),
            ),
        );
    }
    sendControl(message: string | Uint8Array) {
        this.outEvents.push(
            new WebSocketEvent(
                'TEXT',
                concatUint8Arrays(textEncoder.encode('c:'), message instanceof Uint8Array ? message : textEncoder.encode(message)),
            ),
        );
    }
    subscribe(channel: string) {
        this.sendControl(createWebSocketControlMessage('subscribe', { channel: this.prefix + channel }));
    }
    unsubscribe(channel: string) {
        this.sendControl(createWebSocketControlMessage('unsubscribe', { channel: this.prefix + channel }));
    }
    detach() {
        this.sendControl(createWebSocketControlMessage('detach'));
    }

    getOutgoingEvents() {
        const events = [];
        if (this.accepted) {
            events.push(new WebSocketEvent('OPEN'));
        }
        for (const event of this.outEvents) {
            events.push(event);
        }
        if (this.closed) {
            events.push(new WebSocketEvent('CLOSE', encodeCloseCode(this.outCloseCode ?? NORMAL_CLOSURE)));
        }
        return events;
    }

    toHeaders() {
        // Find all keys of wsContext.origMeta that don't have the same key
        // in wsContext.meta
        const metaToRemove = Object.keys(this.origMeta).filter((k) =>
            Object.keys(this.meta).every((nk) => nk.toLowerCase() !== k),
        );

        // Find all items in wsContext.meta whose keys and values don't match
        // any in wsContext.origMeta
        const metaToSet = Object.entries(this.meta).reduce((acc: Record<string, string>, [nk, nv]) => {
            const lname = nk.toLowerCase();
            if (Object.entries(this.origMeta).every(([k, v]) => lname !== k || nv !== v)) {
                acc[lname] = nv;
            }
            return acc;
        }, {});

        const headers: Record<string, string> = {
            'Content-Type': 'application/websocket-events',
        };

        if (this.accepted) {
            headers['Sec-WebSocket-Extensions'] = 'grip';
        }
        for (const k of metaToRemove) {
            headers['Set-Meta-' + k] = '';
        }
        for (const [k, v] of Object.entries(metaToSet)) {
            headers['Set-Meta-' + k] = String(v);
        }

        return headers;
    }
}
