# js-grip Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- `WebSocketContext.close()` with no code no longer sends the close code 0, which is not a valid WebSocket close code. Through Pushpin, the client got the close code 1006 (abnormal closure). Now `close()` sends the close code that the client sent, if an endpoint can send that code in a Close frame. Otherwise, it sends 1000 (normal closure). ([#70](https://github.com/fanout/js-grip/issues/70))
- `WebSocketContext.recv()` now sets `closeCode` also when the `CLOSE` event has a close reason after the close code.

## [5.0.0] - 2026-12-22

### Changed

- **Breaking:** The library uses WebCrypto (`crypto.subtle`) instead of the `jose` package to sign and verify JWTs. `jose` is no longer a dependency, and the bundle is smaller. Node.js and other runtimes now use the same code. Some of these changes were already true on runtimes other than Node.js:
  - Keys are `string`, `JsonWebKey`, `Uint8Array`, or `CryptoKey`. A Node.js `KeyObject` is no longer supported. No `jose` type is in the public types.
  - `PemKey.getKeyLike()` returns `Promise<CryptoKey>`. `JwkKey.getSecretOrKeyLike()` returns `Promise<Uint8Array | CryptoKey>`.
  - `PemKey.getKeyLike()` throws for an HS alg (HS256, HS384, or HS512). A private PEM or JWK gives a `CryptoKey` that can only sign. When `JwkKey.getSecretOrKeyLike()` gets no alg, it uses the `alg` field of the JWK, or a default alg for the key type.
  - A private key (PKCS#8 PEM, or a JWK that has `d`) used as `verify_key` no longer verifies a `Grip-Sig` header. Use the public key.
  - A JWK can only do the operations that its `key_ops` and `use` fields allow.
  - A PEM key with the RSA-PSS key type is not supported. For an RSA key, use the RSA key type.
  - Publishing with an empty JWT secret fails with a `PublishError`. This also applies when `control_iss` is set and `key` is not set.
  - `validateSig()` does not accept ES256K or Ed448 tokens.
  - `validateSig()` accepts only compact tokens (three parts) in strict base64url: no padding, no `+` or `/`, and no whitespace. It rejects a token that has a `crit` header parameter.
  - The `k` value of an `oct` JWK must be base64 or base64url. Other characters throw a `TypeError`.
  - Requires Node.js 22 or later. On Fastly Compute, requires `@fastly/js-compute` 4.0 or later.
- **Breaking:** The type declarations need TypeScript 5.7 or later.
- **Breaking:** The publish functions throw `PublishError` instead of `PublishException`. `PublishError` extends `Error`, and has the same `message` and `context` fields. `JSON.stringify()` of the error does not include `message`. ([#57](https://github.com/fanout/js-grip/issues/57))
- `validateSig()` supports HS256, HS384, HS512, RS256, RS384, RS512, ES256, ES384, and ES512. PS256, PS384, PS512, and EdDSA (Ed25519) work only if the runtime supports them. Node.js supports all of them. On Fastly Compute, EdDSA needs `@fastly/js-compute` 4.1 or later, and PS256, PS384, and PS512 do not work.
- `encodeWebSocketEvents()`, `concatUint8Arrays()`, and `decodeBytesFromBase64String()` return `Uint8Array<ArrayBuffer>`. Newer TypeScript versions accept it as a `Response` body, for example `new Response(encodeWebSocketEvents(events))`.

### Removed

- **Breaking:** `PublishException`. Use `PublishError`.
- **Breaking:** The export of `PUBLIC_KEY_FASTLY_FANOUT_PEM` and `PUBLIC_KEY_FASTLY_FANOUT_JWK` from `@fanoutio/grip`. Import them from `@fanoutio/grip/fastly-fanout`.
- **Breaking:** The `GripUrlOrConfigs` type. Use `GripConfig | GripConfig[]`.

### Fixed

- `validateSig()` no longer throws for a key that is not valid base64, for example `'base64:='`. It returns `false`.
- When `PublisherClient` cannot make the `Authorization` header, `publish()` and `publishItems()` now reject with a `PublishError`.

### How to upgrade

- Replace a Node.js `KeyObject` key with a `CryptoKey`, a PEM string, or a JWK.
- Replace `PublishException` with `PublishError`.
- Import `PUBLIC_KEY_FASTLY_FANOUT_PEM` and `PUBLIC_KEY_FASTLY_FANOUT_JWK` from `@fanoutio/grip/fastly-fanout`.
- Replace `GripUrlOrConfigs` with `GripConfig | GripConfig[]`.
- If `verify_key` is a private key, use the public key.
- If you publish with `control_iss` and no `key` (or an empty `key`), set a `key` that is not empty. Publishing now rejects with a `PublishError`.
- If you call `PemKey.getKeyLike()` or `JwkKey.getSecretOrKeyLike()`, use the new return types: `Promise<CryptoKey>` and `Promise<Uint8Array | CryptoKey>`.
- Use Node.js 22 or later. On Fastly Compute, use `@fastly/js-compute` 4.0 or later.
- If you use TypeScript, use TypeScript 5.7 or later.

## [4.6.2] - 2026-12-21

### Fixed

- `loadKey()` now treats key text that is a JSON object with no `kty` value (for example a JWK Set) as a key that is not supported. It is not used as a secret to sign or verify tokens.

## [4.6.1] - 2026-12-21

### Fixed

- `loadKey()` now detects PEM and JWK key text that has whitespace before or after it. Key text that starts with `-----BEGIN` but is not a supported PEM type (SPKI `PUBLIC KEY` or PKCS#8 `PRIVATE KEY`) is not used as a secret.
- When `control_iss` is set and `verify_key` is not set, and `key` is PEM text, or JWK text whose `kty` is not `oct`, with whitespace before it, or a PEM type that is not supported, no `Grip-Sig` is accepted as signed for that configuration.

## [4.6.0] - 2026-12-21

### Added

- `Publisher.publishItems()`: Publishes many items with as few requests as possible to each endpoint. You can pass a list of `PublishEntry` objects, or one channel and a list of items. `PublisherClient.publishItems()` does the same for one endpoint. The optional `publishItems` method of `IPublisherClient` is used when a client has it. For other clients, `Publisher` calls `publish` for each item.
- `PublishEntry` type: One entry for `publishItems()`, with a `channel` and an `item`.
- `maxRequestBytes` option for `Publisher` and `PublisherClient`: The maximum size, in bytes, of the body of one publish request. The default is 1,000,000. `publishItems()` splits the items into more requests when needed. The option must be a positive integer. Other values throw a `RangeError`.

### Fixed

- README: The import path of `buildFanoutGripConfig()` is `@fanoutio/grip/fastly-fanout`, not `@fanoutio/grip/fastly-compute`.

## [4.5.1] - 2026-12-16

### Fixed

- `validateSig()` now returns `false` when the verify key is empty. An empty verify key now means that no request is signed.

## [4.5.0] - 2026-12-16

### Added

- `getVerifyComponents()`: Gets the verify key and the verify issuer from one GRIP configuration. It uses the same rules as `PublisherClient`.
- `evaluateGripSig()`: Gets `isProxied`, `isSigned`, and `needsSigned` from a `Grip-Sig` header and a list of verify components. It uses the same rules as `Publisher.validateGripSig()`.

### Fixed

- `validateSig()` now rejects a token that has no `exp` (expiration) claim. Pushpin and the Python and Ruby GRIP libraries also reject such a token.
- `validateSig()` now returns `false` when the `alg` of the token does not match the key. Before, it could throw an error on runtimes that use WebCrypto, for example Fastly Compute.

### Changed

- Set `"sideEffects": false` in `package.json`. Bundlers can now remove the modules that your code does not use.
- Removed the `jspack` dependency. The library now encodes and decodes WebSocket close codes with its own code.
- Debug logging does nothing when the `node` import condition is not set, for example on Fastly Compute. The library loads the `debug` package only when this condition is set, for example on Node.js.
- Compile the unit tests with `tsc` and run them with `node --test`. The tests now run on Node.js 24 and later.

## [4.4.0] - 2026-02-12

### Added

- Release to npmjs using updated CI workflow and trusted publishing

## [4.3.2] - 2025-10-24

### Fixed

- Correctly handle requests that contain only PING / PONG messages (including after handling earlier messages)

## [4.3.1] - 2025-01-06

### Added

- Release to npmjs using CI workflow

## [4.3.0] - 2024-10-14

### Added

- Added conditional export "node" - symbols previously only exported from `@fanoutio/grip/node`
   are now available on the main `@fanoutio/grip` export when the condition `"node"` is present when
   resolving imports.

## [4.2.0] - 2024-03-25

### Added

- examples: Added examples for using `@fanoutio/grip` with Bun,
   Deno, Cloudflare Workers, Remix, and Next.js backend applications

### Fixed

- docs: Correct wording of Fastly Compute demos to use Secret Store
- docs: Correct imports in buildFanoutGripConfig example in README
- examples: Correct typos and use consistent spacing in Node.js and Fastly Compute examples 

## [4.1.0] - 2024-03-18

### Added

- feat: Added buildGripConfig function for Fastly Fanout
- docs: Update docs on publishing through Fastly Fanout

## [4.0.2] - 2024-03-06

### Fixed

- fix: Fix "types" field in package.json

### Changed

- docs: Write `127.0.0.1` instead of `localhost`

## [4.0.1] - 2024-03-04

### Added

- `parseGripUri` second parameter can have `undefined` values and they will successfully be
  ignored.

## [4.0.0] - 2024-03-01
- Major update improving simplicity
- Simplified build, now exported as ESM modules only.
- Now based on Web-interoperable APIs (such as `fetch()` and `crypto.subtle`).
  - Usage on Web-interoperable runtimes no longer requires polyfills for Node.js
    functionality such as `node:crypto`.
  - `isWsOverHttp()` and `getWebSocketContextFromReq()` functions now work with
    `Request` objects rather than Node.js's `IncomingMessage` objects.
- Separated out Node.js support into its own export, `"@fanoutio/grip/node"`.
  - `isNodeReqWsOverHttp()` and `getWebSocketContextFromNodeReq()` functions work with
    Node.js's `IncomingMessage` objects.
- `GRIP_URL` now allows `key` and `verify-key` query parameters to be provided as:
  - JSON stringified representation of `JsonWebKey`
  - base64-encoded representations (prefixed with `base64:`) of `Uint8Array`, JSON-stringified `JsonWebKey`,
    or PEM file (SPKI or PKCS#8).
- `parseGripUri` now accepts a second parameter which can be used to merge parameters into a `IGripConfig`.
- `validateGripSig` is now available on `Publisher`, allowing you to easily check a
  `Grip-Sig` header against the publisher clients registered with a `Publisher`.
- `Publisher` can now be configured with a custom channel prefix that will be applied
  when publishing messages.
- `Publisher` can now be configured with an override `fetch()` function that will be
  called when publishing messages.
- Public Keys for Fastly Fanout are now exported as constants.

## [3.3.1] - 2023-09-14
- Updated dependency versions

## [3.3.0] - 2023-09-02

### Added
- Support for `verify_iss` and `verify_key` GRIP configurations and parsing them from GRIP_URLs.
- Support for Bearer tokens, using the new `Auth.Bearer` class.
  - Use a Bearer token by creating IGripConfig with `key`, but without a `control_iss`. This can also be parsed from
    `GRIP_URL` that have a `key` without an `iss`. 
- Updated with full support for Fastly Fanout.

## [3.2.0] - 2022-11-06
- Revert to npm instead of pnpm
- Removed unneeded log message

## [3.1.0] - 2022-06-06
- Now uses pnpm instead of npm
- Pluggable architecture for Publishers that need to use a different transport mechanism

## [3.0.0] - 2020-08-24
- Major update with great improvements in usability, with support for modern
  language features such as `class` and `async`/`await`.
- Collapsed `js-pubcontrol` into `js-grip`, simplifying use and deployment.
- Reorganized utility functions into categorized files.
- Rewritten in TypeScript and exporting types files to enable static type checking and
  IDE completion. 
- CommonJS and ESM builds are standard TypeScript builds, so that they can be imported in
  Node and in modern bundlers that offer features such as tree shaking.
- Source code formatted with Prettier. 

### Added
- `GripInstruct` class to handle generation of `Grip-*` headers

### Changed
- Using `jsonwebtoken` library instead of `jwt-simple`. This is a more modern implementation that
  does not depend on the `crypto` library from Node.   
- `buildWebSocketControlMessage()` renamed to `createWebSocketControlMessage()`.

### Removed
- Removed `createHold*` functions in favor of `GripInstruct` class 

## [2.0.0-beta.0] - 2020-01-13
### Added
- Added ESM build. Uses Rollup (https://rollupjs.org/) to build bundles for consumption as
  CommonJS, ESM, and the Browser.
- Added new simple NodeJS based demo, providing a server and a publisher, designed
  to be used with pushpin (https://pushpin.org).
- Added a shimmed `Buffer` object to browser build, as it is needed during JWT authorization.
- IDE metadata for IntelliJ IDEA.  

### Changed
- Repository now called `js-grip` to reflect that this is useful in all types of JavaScript,
  including the browser.
- Now distributed as a public scoped package `@fanouio/grip`.
- Source files and tests rewritten in modern style JavaScript
- Source files moved from `/lib` to `/src`
- Basic data structures now using ES6 classes.
- Start using "changelog" over "change log" since it's the common usage.
- Bump major version to 2 to indicate that this is a modernized new version.
- Improved README by being more straightforward with the basic use case.
- `GripPubControl` now directory inherits from `PubControl`. 
- `GripPubControl.publish` API has been changed, and the callback is now optional.
  If no callback is provided, a Promise is returned instead.

### Removed

## Older entries

v 0.1.0 04-03-2013  - Initial Release. Formats, Channel, Response, Publisher.  
v 0.1.1 04-16-2013  - Fixed serious bug in Response that was preventing proper JSON generation.  
v 0.1.2 04-17-2013  - Signature validation, HttpStream Close.  
v 0.1.3 04-18-2013  - Fixed signature validation exp calculation.  
v 0.1.4 04-18-2013  - Updated samples to match pubcontrol v0.2  
v 0.1.5 05-15-2013  - Documentation updates to reflect new company name.  
v 1.0.0 01-21-2015  - Changed design to match the other language libs.  
v 1.1.0 01-22-2015  - Added an applyConfig method to GripPubControl.  
v 1.2.0 01-31-2015  - Added timeout functionality to create_hold_response.  
v 1.2.1 02-02-2015  - Updated the dependency versions.  
v 1.2.2 03-03-2015  - Added createHold as an export.  
v 1.2.3 03-03-2015  - Added buffer decoding to decodeWebSocketEvents.  
v 1.2.4 03-08-2015  - Added buffer encoding to decodeWebSocketEvents.  
v 1.2.5 03-25-2015  - Split code into multiple files and added tests and docs.  
v 1.2.6 12-10-2017  - Implement workaround for parseGripUri.
v 1.2.7 12-13-2017  - Clean package dir.


[unreleased]: https://github.com/fanout/js-grip/compare/v5.0.0...HEAD
[5.0.0]: https://github.com/fanout/js-grip/compare/v4.6.2...v5.0.0
[4.6.2]: https://github.com/fanout/js-grip/compare/v4.6.1...v4.6.2
[4.6.1]: https://github.com/fanout/js-grip/compare/v4.6.0...v4.6.1
[4.6.0]: https://github.com/fanout/js-grip/compare/v4.5.1...v4.6.0
[4.5.1]: https://github.com/fanout/js-grip/compare/v4.5.0...v4.5.1
[4.5.0]: https://github.com/fanout/js-grip/compare/v4.4.0...v4.5.0
[4.4.0]: https://github.com/fanout/js-grip/compare/v4.3.2...v4.4.0
[4.3.2]: https://github.com/fanout/js-grip/compare/v4.3.1...v4.3.2
[4.3.1]: https://github.com/fanout/js-grip/compare/v4.3.0...v4.3.1
[4.3.0]: https://github.com/fanout/js-grip/compare/v4.2.0...v4.3.0
[4.2.0]: https://github.com/fanout/js-grip/compare/v4.1.0...v4.2.0
[4.1.0]: https://github.com/fanout/js-grip/compare/v4.0.2...v4.1.0
[4.0.2]: https://github.com/fanout/js-grip/compare/v4.0.1...v4.0.2
[4.0.1]: https://github.com/fanout/js-grip/compare/v4.0.0...v4.0.1
[4.0.0]: https://github.com/fanout/js-grip/compare/v3.3.1...v4.0.0
[3.3.1]: https://github.com/fanout/js-grip/compare/v3.3.0...v3.3.1
[3.3.0]: https://github.com/fanout/js-grip/compare/v3.2.0...v3.3.0
[3.2.0]: https://github.com/fanout/js-grip/compare/v3.1.0...v3.2.0
[3.1.0]: https://github.com/fanout/js-grip/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/fanout/js-grip/compare/v2.0.0-beta.0...v3.0.0
[2.0.0-beta.0]: https://github.com/fanout/js-grip/releases/tag/v2.0.0-beta.0
