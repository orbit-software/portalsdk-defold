// Stands in for dmloader.js with the same requests as Defold 1.13.2's (EngineLoader.load ->
// GameArchiveLoader.loadArchiveDescription -> onReceiveDescription), with the default
// archive_location_filter (prefix "archive", no suffix) and html5.wasm_streaming on:
//   archive/archive_files.json      XMLHttpRequest, responseType "text"
//   <exe>_wasm.js                   XMLHttpRequest "text", then a <script src> of the same URL
//   <exe>.wasm                      fetch(path) -> WebAssembly.instantiateStreaming, when the
//                                   wasm.js calls Module.instantiateWasm
//   archive/<piece>                 XMLHttpRequest "arraybuffer"; the pieces of one file at once,
//                                   file after file (no DMFS: straight after the description)
// run.mjs --loader <real dmloader.js> runs the real thing instead.
var Module = {};

var EngineLoader = {
  xhr: function (url, responseType, onload) {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.responseType = responseType;
    xhr.onload = function () { if (xhr.status === 200) onload(xhr.response, url); };
    xhr.send(null);
  },

  load: function (appCanvasId, exeName) {
    EngineLoader.xhr("archive" + "/archive_files.json", "text", function (text) {
      var files = JSON.parse(text).content;
      Module.instantiateWasm = function (imports, successCallback) {
        WebAssembly.instantiateStreaming(fetch(exeName + ".wasm"), imports).then(function (output) {
          successCallback(output.instance, output.module);
        });
        return {};
      };
      EngineLoader.xhr(exeName + "_wasm.js", "text", function (response, url) {
        var script = document.createElement("script");
        script.src = url;
        script.type = "text/javascript";
        document.body.appendChild(script);
      });
      (function downloadFile(index) {
        if (index == files.length) return;
        var left = files[index].pieces.length;
        files[index].pieces.forEach(function (piece) {
          EngineLoader.xhr("archive" + "/" + piece.name, "arraybuffer", function () {
            if (--left == 0) downloadFile(index + 1);
          });
        });
      })(0);
    });
  },
};
