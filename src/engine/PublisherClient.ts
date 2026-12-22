import * as Auth from '../auth/index.js';
import { getVerifyComponents, loadKey, type JwkKey, type PemKey, type VerifyComponents } from '../utilities/index.js';
import { PublishError } from './PublishError.js';
import { type IItem } from '../data/index.js';
import { type IGripConfig } from './IGripConfig.js';
import { type IPublisherClient, type PublishEntry } from './IPublisherClient.js';
import { validateMaxRequestBytes } from './validateMaxRequestBytes.js';

export type PublisherClientOptions = {
    fetch?: typeof fetch,
    // The maximum size, in bytes, of the body of one publish request.
    maxRequestBytes?: number,
};

export type PublishContext = {
    statusCode: number,
    headers?: Headers,
    httpBody?: unknown;
};

const textEncoder = new TextEncoder();

const DEFAULT_MAX_REQUEST_BYTES = 1_000_000;

// The size of '{"items":[' and ']}'.
const BODY_OVERHEAD_BYTES = 12;

// The PublisherClient class allows consumers to publish to an endpoint of
// their choice. The consumer wraps a Format class instance in an Item class
// instance and passes that to the publish method.
export class PublisherClient implements IPublisherClient {
    public publishUri: string;
    public _auth?: Auth.IAuth;
    private _verifyComponents?: VerifyComponents;
    public options: PublisherClientOptions;

    constructor(gripConfig: IGripConfig, options?: PublisherClientOptions) {
        const { control_uri: controlUri, control_iss: iss, user, pass, key: keyValue } = gripConfig;

        const url = new URL(controlUri);
        if (!url.pathname.endsWith('/')) {
            // To avoid breaking previous implementation, if the URL does
            // not end in a slash then we add one.
            // e.g. if URI is 'https://www.example.com/foo' then the
            // publishing URI is 'https://www.example.com/foo/publish'
            url.pathname += '/';
        }
        url.pathname += 'publish/';
        this.publishUri = String(url);

        if (iss != null) {
            const key = keyValue != null ? loadKey(keyValue) : new Uint8Array();
            this._auth = new Auth.Jwt({ iss }, key);
        } else if (typeof keyValue === 'string') {
            this._auth = new Auth.Bearer(keyValue);
        } else if (user != null && pass != null) {
            this._auth = new Auth.Basic(user, pass);
        }

        this._verifyComponents = getVerifyComponents(gripConfig);

        validateMaxRequestBytes(options?.maxRequestBytes);

        this.options = options ?? {};
    }

    getAuth() {
        return this._auth;
    }

    getVerifyIss() {
        return this._verifyComponents?.verifyIss;
    }

    getVerifyKey(): Uint8Array | CryptoKey | PemKey | JwkKey | undefined {
        return this._verifyComponents?.verifyKey;
    }

    // The publish method for publishing the specified item to the specified
    // channel on the configured endpoint.
    async publish(channel: string, item: IItem): Promise<void> {
        await this.publishItems([{ channel, item }]);
    }

    // The publishItems method publishes the specified entries to the
    // configured endpoint, in order. It sends as many entries as possible in
    // each request. It splits the entries into more than one request when the
    // body of a request would be larger than the maxRequestBytes option.
    // An entry that is too large for one request is sent alone.
    // The requests are sent one after the other. On the first failure, the
    // method throws and sends no more requests. The entries in earlier
    // requests are already published.
    async publishItems(entries: readonly PublishEntry[]): Promise<void> {
        if (entries.length === 0) {
            return;
        }

        // Serialize all entries before the first request, so that an error
        // in export() stops the whole call before anything is sent.
        const serialized = entries.map((entry) => {
            const i = entry.item.export();
            i.channel = entry.channel;
            const json = JSON.stringify(i);
            return { json, bytes: textEncoder.encode(json).length };
        });

        const maxBytes = this.options.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES;
        const requests: string[][] = [];
        let current: string[] = [];
        let currentBytes = BODY_OVERHEAD_BYTES;
        for (const { json, bytes } of serialized) {
            // Each item after the first needs one more byte for the comma.
            if (current.length > 0 && currentBytes + 1 + bytes > maxBytes) {
                requests.push(current);
                current = [];
                currentBytes = BODY_OVERHEAD_BYTES;
            }
            currentBytes += bytes + (current.length > 0 ? 1 : 0);
            current.push(json);
        }
        requests.push(current);

        for (const jsonItems of requests) {
            await this.sendRequest(`{"items":[${jsonItems.join(',')}]}`);
        }
    }

    // Sends one request with the specified body to the publish endpoint.
    private async sendRequest(content: string): Promise<void> {
        let authHeader: string | null = null;
        try {
            if (this._auth != null) {
                authHeader = await this._auth.buildHeader();
            }
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            throw new PublishError(`Could not build the Authorization header: ${message}`, { statusCode: -1 });
        }
        // Build HTTP headers
        const headers: HeadersInit = {
            'Content-Type': 'application/json',
            'Content-Length': String(textEncoder.encode(content).length),
        };
        if (authHeader != null) {
            headers['Authorization'] = authHeader;
        }

        const init: RequestInit = {
            method: 'POST',
            headers,
            body: content,
        };

        let res;
        try {
            res = await (this.options.fetch ?? fetch)(this.publishUri, init);
        } catch (err) {
            throw new PublishError(err instanceof Error ? err.message : String(err), { statusCode: -1 });
        }

        let mode: 'end' | 'close';
        let data;
        try {
            mode = 'end';
            data = await res.text();
        } catch (err) {
            mode = 'close';
            data = err;
        }

        const context: PublishContext = {
            statusCode: res.status,
            headers: res.headers,
            httpBody: data,
        };

        if (mode === 'end') {
            if (context.statusCode < 200 || context.statusCode >= 300) {
                throw new PublishError(JSON.stringify(context.httpBody), context);
            }
        } else if (mode === 'close') {
            throw new PublishError('Connection closed unexpectedly', context);
        }
    }
}
