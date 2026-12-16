import { type PublishContext } from './index.js';

// The error that a publish operation throws when it fails.
export class PublishError extends Error {
    context: PublishContext;

    constructor(message: string, context: PublishContext) {
        super(message);
        this.name = 'PublishError';
        this.context = context;
    }
}
