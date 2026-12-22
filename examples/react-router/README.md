# Examples for React Router

The examples in this directory illustrate the use of GRIP using
a [React Router](https://reactrouter.com) 8 application as the backend.
They use React Router in [framework mode](https://reactrouter.com/start/modes), with React 19 and Vite.

* [`http-stream/`](./http-stream) - HTTP streaming using GRIP.
* [`websocket/`](./websocket) - WebSocket-over-HTTP using GRIP.

For details on each example, view the `README` file in its
respective directory.

> NOTE: React Router is the successor of Remix 2.

## Running the examples locally

Each example can be run locally by running it alongside an instance of
[Pushpin](https://pushpin.org/).

To run the examples locally, you'll need:

* Node.js (v22.22 or newer). React Router 8 needs Node.js 22.22 or newer, and `@fanoutio/grip` needs Node.js 22 or newer.
* Pushpin - [installation instructions](https://pushpin.org/docs/install/)

> NOTE: Instead of local Pushpin, you can also run the examples using Fastly Fanout for the GRIP proxy.
See [Running the examples on Fastly Fanout](#running-the-examples-with-fastly-fanout-as-the-grip-proxy) below.

1. Set up Pushpin by modifying the `routes` file with the following content
   (See [this page](https://pushpin.org/docs/configuration/) for details on
   Pushpin configuration):

```
* 127.0.0.1:3000,over_http
```

The `over_http` option makes Pushpin send WebSocket connections to the application as
WebSocket-over-HTTP requests. The `websocket` example needs it. The `http-stream` example does not use it.

2. Start Pushpin.

```
pushpin
```

By default, it will listen on port 7999, with a publishing
endpoint open on port 5561. Leave Pushpin running in that terminal window.

3. In a new terminal window, switch to the example's directory, and
   install dependencies. The examples use the local `@fanoutio/grip` package, so
   build it in the root of this repository first
   (see [Using the local package](../README.md#using-the-local-package)):

```
npm install
```

4. Start the example:

```
npm run dev
```

This will invoke [`react-router dev`](https://reactrouter.com/api/other-api/dev)
to start the local development server on `127.0.0.1:3000`. The `server` settings
in `vite.config.ts` set this address and port.

To run the production build, use `npm run build` and then `npm run start`.
The `start` script uses [`react-router-serve`](https://reactrouter.com/api/other-api/serve),
which listens on port 3000 by default.
The environment variables for GRIP (see below) are read when the server
starts, not when you build, so you can set them in the environment of `npm run start`.

5. Go on to follow the steps under each example's `README` file.

## Description of common code between the examples

Each example has the same general structure in an `app/` directory that contains:
* `routes.ts` to declare the URL of each API endpoint
* `routes/` to define the API endpoints
  * Checking GRIP status
  * Handling (specific to the example)
* `utils/` directory
  * Configuring GRIP and instantiating the `Publisher`

### API Routes

The examples declare their routes in the [`app/routes.ts`](https://reactrouter.com/api/framework-conventions/routes.ts)
file, with the `route()` function (see [Routing](https://reactrouter.com/start/framework/routing)).

```typescript
export default [
    route('api/stream', 'routes/api.stream.ts'),
    route('api/publish', 'routes/api.publish.ts'),
] satisfies RouteConfig;
```

Each route module is a [resource route](https://reactrouter.com/how-to/resource-routes):
it exports a `loader` (for `GET` requests) or an `action` (for `POST` requests), and it does not
export a default component. React Router returns the `Response` from the `loader` or `action`
to the client, and does not render a page.

### Configuration of GRIP

Each example interfaces with GRIP using the `Publisher` class. The code for this
exists in the `app/utils/publisher.server.ts` file. The `.server` part of the file name
makes it a [server-only module](https://reactrouter.com/api/framework-conventions/server-modules).
React Router does not put server-only modules in the client bundle, so the
values of the environment variables do not go to the browser.

To configure `Publisher`, a GRIP configuration object `gripConfig` is used.
The example applications give it a default value of `http://127.0.0.1:5561/` to point to
local Pushpin.

```typescript
let gripConfig: string | IGripConfig = 'http://127.0.0.1:5561/';
```

It may be overridden using a `GRIP_URL`, which in the React Router backend application is read from
`process.env` on the server.
Additionally, in the example, the utility function `parseGripUri` is used to merge in the `GRIP_VERIFY_KEY`
if it's required by the proxy.

```typescript
let gripConfig: string | IGripConfig = 'http://127.0.0.1:5561/';
const gripUrl = process.env.GRIP_URL;
if (gripUrl) {
    gripConfig = parseGripUri(gripUrl, { 'verify-key': process.env.GRIP_VERIFY_KEY });
}
```

Alternatively, the values for `FANOUT_SERVICE_ID` and `FANOUT_API_TOKEN` are checked, and if present,
they are used with the `buildFanoutGripConfig()` function to build the `gripConfig`.

```typescript
const fanoutServiceId = process.env.FANOUT_SERVICE_ID;
const fanoutApiToken = process.env.FANOUT_API_TOKEN;
if (fanoutServiceId != null && fanoutApiToken != null) {
    gripConfig = buildFanoutGripConfig({
        serviceId: fanoutServiceId,
        apiToken: fanoutApiToken,
    });
}
```

Finally, this `gripConfig` is used to instantiate `Publisher`.

```typescript
const publisher = new Publisher(gripConfig);
```

In the React Router example, this initialization happens in the `app/utils/publisher.server.ts` file,
and that single instance is reused among incoming requests. The server loads this module when it starts,
so it reads the environment variables at that time.

### GRIP status

The backend application is intended to be called via a GRIP proxy. When the handler runs,
a GRIP proxy will have inserted a `Grip-Sig` header into the request, which it has
signed with a secret or key.

Route handlers that issue GRIP instructions call `publisher.validateGripSig` to validate
this header, storing the result in the `gripStatus` variable.
```typescript
const gripStatus = await publisher.validateGripSig(request.headers.get('grip-sig'));
```

This result can be checked for three fields:
`gripStatus.isProxied` - When `true`, indicates that the current request is behind
a GRIP proxy. If `needsSigned` is `true`, then this will only be `true` if the
signature validation has also succeeded.
`gripStatus.needsSigned` - When `true`, indicates that the GRIP proxy specified in the
configuration signs incoming requests.
`gripStatus.isSigned` - When `true`, indicates that the signature validation was successful.

### Handling Routes

The route handlers in each example handle requests in their respective ways. Refer
to the README in each project for details.

## Running the examples with Fastly Fanout as the GRIP proxy

By publishing these examples publicly, they can also be run behind
[Fastly Fanout](https://docs.fastly.com/products/fanout) to benefit from a global
network and holding client connections at the edge.

Aside from your backend application running publicly on the internet,
you will need a separate Fastly Compute service with Fanout enabled.
This Fastly service runs a small program at the edge that examines
each request and performs a "handoff" to Fanout for relevant requests,
allowing Fanout to hold client connections and interpret GRIP messages.

The [Fastly Fanout Forwarding Starter Kit (JavaScript)](https://github.com/fastly/compute-starter-kit-javascript-fanout-forward#readme)
can be used for this purpose. In many cases it can be used as is,
or as a starting point for further customization.

> NOTE: If your hosting platform installs the dependencies itself, it cannot use the local `@fanoutio/grip` package (`file:../../..`). To deploy, use `@fanoutio/grip` from npm, as described in [Copying an example out of this repository](../README.md#copying-an-example-out-of-this-repository).

Back to [examples](../)
