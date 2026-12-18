PortalSDK for Defold
=====================================

The HTML5 template (`portalsdk/manifests/web_template/engine_template.html`) loads the Portal SDK and starts
the engine after `PortalSDK.initialize()`. In Chromium it starts downloading the engine files (wasm, its glue,
every archive piece) at page start, so they arrive while `initialize()` runs.

`test/preload` proves each of those files downloads once and starts before the SDK script has finished:
`cd test/preload && npm install && npx playwright install chromium webkit && npm test`
(`node run.mjs --loader <a bundle's dmloader.js>` runs a real loader instead of the stub).
