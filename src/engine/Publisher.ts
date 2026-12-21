import {
    type IFormat,
    type IItem,
    Item,
    HttpResponseFormat,
    HttpStreamFormat,
} from '../data/index.js';
import { type IPublisherClient, type PublishEntry } from './IPublisherClient.js';
import { validateMaxRequestBytes } from './validateMaxRequestBytes.js';
import { type IGripConfig } from './IGripConfig.js';
import { PublisherClient, type PublisherClientOptions } from './PublisherClient.js';
import {
    evaluateGripSig,
    parseGripUri,
    type ValidateGripSigResult,
    type VerifyComponents,
} from '../utilities/index.js';

/**
 * @deprecated
 */
export type GripUrlOrConfigs = GripConfig | GripConfig[];

export type GripConfig = string | IGripConfig;

export type PublisherOptions = PublisherClientOptions & {
    prefix?: string,
};

// The Publisher class allows consumers to easily publish HTTP response
// and HTTP stream format messages to GRIP proxies. Publisher can be configured
// using IGripConfig objects.
export class Publisher {
    public clients: IPublisherClient[] = [];
    public prefix: string | undefined;

    constructor(config?: GripConfig | GripConfig[], publisherOptions?: PublisherOptions) {
        validateMaxRequestBytes(publisherOptions?.maxRequestBytes);
        this.applyConfigs(config ?? [], publisherOptions);
        this.prefix = publisherOptions?.prefix;
    }

    // Apply the specified GRIP configurations to this PublisherBase instance.
    applyConfigs(config: GripConfig | GripConfig[], publisherClientOptions?: PublisherClientOptions) {
        const configsAsArray = Array.isArray(config) ? config : [config];
        for (const configEntry of configsAsArray) {
            this.applyConfig(configEntry, publisherClientOptions);
        }
    }

    // Apply the specified GRIP configuration to this PublisherBase instance.
    // The parameter corresponds to a single PublisherClient instance. Each object
    // will be parsed and a PublisherClient will be created either using just
    // a URI or a URI and authentication information (Basic, JWT, or Bearer Token).
    applyConfig(config: string | IGripConfig, publisherClientOptions?: PublisherClientOptions) {
        const gripConfig = typeof config === 'string' ? parseGripUri(config) : config;
        const client = new PublisherClient(
            gripConfig,
            {
                fetch: publisherClientOptions?.fetch,
                maxRequestBytes: publisherClientOptions?.maxRequestBytes,
            }
        );
        this.addClient(client);
    }

    // Add the specified PublisherClient instance.
    addClient(client: IPublisherClient) {
        this.clients.push(client);
    }

    // The publish method for publishing the specified item to the specified
    // channel on the configured endpoint.
    // This function returns a promise which is resolved when the publish is complete,
    // or rejected with an exception describing the failure if the publish fails.
    async publish(channel: string, item: IItem) {
        await Promise.all(this.clients.map((client) => client.publish((this.prefix ?? '') + channel, item)));
    }

    // Publish many items with as few requests as possible to each configured endpoint.
    // Pass a list of entries, each with a channel and an item, or pass one channel and a list of items.
    // The prefix is added to each channel.
    // A client that has no publishItems method gets one publish call for each entry, one after the other.
    // This function returns a promise which is resolved when the publish is complete,
    // or rejected with an exception describing the failure if the publish fails.
    publishItems(entries: readonly PublishEntry[]): Promise<void>;
    publishItems(channel: string, items: readonly IItem[]): Promise<void>;
    async publishItems(entriesOrChannel: readonly PublishEntry[] | string, items?: readonly IItem[]): Promise<void> {
        const source: readonly PublishEntry[] = typeof entriesOrChannel === 'string'
            ? (items ?? []).map((item) => ({ channel: entriesOrChannel, item }))
            : entriesOrChannel;
        const entries = source.map(({ channel, item }) => ({ channel: (this.prefix ?? '') + channel, item }));
        await Promise.all(this.clients.map(async (client) => {
            if (client.publishItems != null) {
                await client.publishItems(entries);
                return;
            }
            for (const entry of entries) {
                await client.publish(entry.channel, entry.item);
            }
        }));
    }

    // A utility method for publishing an item to the specified channel on the configured endpoint
    // by building it from a single Format object or array of Format objects.
    // This function returns a promise which is resolved when the publish is complete,
    // or rejected with an exception describing the failure if the publish fails.
    async publishFormats(channel: string, formats: IFormat | IFormat[], id?: string, prevId?: string) {
        await this.publish(channel, new Item(formats, id, prevId));
    }

    // Publish an HTTP response format message to all of the configured
    // PubControlClients with a specified channel, message, and optional ID, and
    // previous ID.  The 'data' parameter may be provided as either an HttpResponseFormat
    // instance or a string (in which case an HttpResponseFormat instance will
    // be created and have the 'body' field set to the specified string).
    // This function returns a promise which is resolved when the publish is complete,
    // or rejected with an exception describing the failure if the publish fails.
    async publishHttpResponse(channel: string, data: HttpResponseFormat | string, id?: string, prevId?: string) {
        const httpResponse = data instanceof HttpResponseFormat ? data : new HttpResponseFormat({ body: data });

        return this.publishFormats(channel, httpResponse, id, prevId);
    }

    // Publish an HTTP stream format message to all of the configured
    // PubControlClients with a specified channel, message, and optional ID, and
    // previous ID.  The 'data' parameter may be provided as either an HttpStreamFormat
    // instance or a string (in which case an HttpStreamFormat instance will
    // be created and have the 'content' field set to the specified string).
    // This function returns a promise which is resolved when the publish is complete,
    // or rejected with an exception describing the failure if the publish fails.
    async publishHttpStream(channel: string, data: HttpStreamFormat | string, id?: string, prevId?: string) {
        const httpStream = data instanceof HttpStreamFormat ? data : new HttpStreamFormat(data);

        return this.publishFormats(channel, httpStream, id, prevId);
    }

    async validateGripSig(gripSigHeaderValue: string | null): Promise<ValidateGripSigResult> {
        // The getters call the client methods only when evaluateGripSig reads the values.
        const verifiers: VerifyComponents[] = this.clients.map((client) => ({
            get verifyKey() {
                return client.getVerifyKey?.();
            },
            get verifyIss() {
                return client.getVerifyIss?.();
            },
        }));
        return evaluateGripSig(gripSigHeaderValue, verifiers);
    }
}
