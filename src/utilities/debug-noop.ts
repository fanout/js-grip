// A replacement for the 'debug' package that does not log.
// The '#debug' import selects it on runtimes other than Node.js.
export default function createDebug(namespace: string) {
    const debug = (..._args: unknown[]) => {};
    debug.enabled = false;
    debug.namespace = namespace;
    return debug;
}
