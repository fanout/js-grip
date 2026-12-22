# Examples

In this directory you will find examples of using `@fanoutio/grip` to enable the
use of GRIP in your application. For more details, see the `README` files under
each example.

* [`nodejs/`](./nodejs) - Usage with a Node.js application as the origin.
  * [`http-stream/`](./nodejs/http-stream) - HTTP streaming using GRIP.
  * [`websocket/`](./nodejs/websocket) - WebSocket-over-HTTP using GRIP.

* [`fastly-compute/`](./fastly-compute) - Usage with a Fastly Compute application as 
  the origin.
    * [`http-stream/`](./fastly-compute/http-stream) - HTTP streaming using GRIP.
    * [`websocket/`](./fastly-compute/websocket) - WebSocket-over-HTTP using GRIP.

* [`bun/`](./bun) - Usage with a Bun application as the origin.
  * [`http-stream/`](./bun/http-stream) - HTTP streaming using GRIP.
  * [`websocket/`](./bun/websocket) - WebSocket-over-HTTP using GRIP.

* [`deno/`](./deno) - Usage with a Deno application as the origin.
  * [`http-stream/`](./deno/http-stream) - HTTP streaming using GRIP.
  * [`websocket/`](./deno/websocket) - WebSocket-over-HTTP using GRIP.

* [`cloudflare-workers/`](./cloudflare-workers) - Usage with a Cloudflare Workers application as the origin.
  * [`http-stream/`](./cloudflare-workers/http-stream) - HTTP streaming using GRIP.
  * [`websocket/`](./cloudflare-workers/websocket) - WebSocket-over-HTTP using GRIP.

* [`react-router/`](./react-router) - Usage with a React Router application as the origin.
  * [`http-stream/`](./react-router/http-stream) - HTTP streaming using GRIP.
  * [`websocket/`](./react-router/websocket) - WebSocket-over-HTTP using GRIP.

* [`nextjs/`](./nextjs) - Usage with a Next.js application as the origin.
  * [`http-stream/`](./nextjs/http-stream) - HTTP streaming using GRIP.
  * [`websocket/`](./nextjs/websocket) - WebSocket-over-HTTP using GRIP.

## Using the local package

The examples use the `@fanoutio/grip` package from this repository, and not the
package from npm. Each example has `"@fanoutio/grip": "file:../../.."` in its
`package.json`, and an `.npmrc` file that sets `install-links=true`. With these
settings, npm installs a copy of the package (the files in `build/`) in the
`node_modules` directory of the example. The Bun and Deno examples also use npm
to install their dependencies, because Bun links the folder in place of a copy.

> NOTE: `@fanoutio/grip` needs Node.js 22 or newer. On Fastly Compute, it needs
`@fastly/js-compute` 4.0 or newer.

Before you install an example, build the package in the root of this repository:

```
npm install
npm run build-package
```

Then, in the directory of the example, install the dependencies:

```
npm install
```

After you change the source of `@fanoutio/grip`, build the package again, and then
refresh the copy in the example:

```
rm -rf node_modules/@fanoutio
npm install
```

### Copying an example out of this repository

If you copy an example out of this repository, it can no longer find the local
package. In the copy, change the `@fanoutio/grip` dependency to the package from
npm (you can also delete the `.npmrc` file):

```
npm install @fanoutio/grip
```

For the Deno examples, do these steps in place of the `npm install` command:

1. In `index.ts`, change the imports to `npm:@fanoutio/grip@^5` and
   `npm:@fanoutio/grip@^5/fastly-fanout`.
2. In `deno.json`, remove `"nodeModulesDir": "manual"`.
3. Delete the `package.json`, `.npmrc` and `.gitignore` files, and the `node_modules` directory.

The Deno examples need Deno 2.0 or newer. Deno Deploy does not use the
`node_modules` directory, so a deployed example must use the `npm:` imports.
