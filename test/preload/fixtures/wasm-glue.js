// Stands in for <exe>_wasm.js (Emscripten glue). At boot it asks the page's Module to
// instantiate the wasm, which is where dmloader.js fetches <exe>.wasm.
Module.instantiateWasm({ env: {} }, function () { window.__wasmInstantiated = true; });
