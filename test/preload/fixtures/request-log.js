// Injected before the page runs: records every fetch(), XMLHttpRequest and <script src> the page
// makes, with the time it was made and whether it succeeded. The server counts downloads; this
// log shows the loader really asked for each file and got it.
(() => {
  const log = (window.__requestLog = []);
  const abs = (u) => new URL(String(u instanceof Request ? u.url : u), location.href).href;

  const originalFetch = window.fetch;
  window.fetch = function (resource, init) {
    const entry = { kind: "fetch", url: abs(resource), t: performance.now(), credentials: init && init.credentials, mode: init && init.mode };
    log.push(entry);
    const p = originalFetch.apply(this, arguments);
    p.then((r) => { entry.done = true; entry.ok = r.ok || r.status === 304; entry.status = r.status; }, () => { entry.done = true; entry.ok = false; });
    return p;
  };

  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__entry = { kind: "xhr", method, url: abs(url) };
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    const entry = this.__entry;
    if (entry) {
      entry.t = performance.now();
      entry.responseType = this.responseType;
      log.push(entry);
      this.addEventListener("loadend", () => { entry.done = true; entry.ok = this.status >= 200 && this.status < 300; entry.status = this.status; });
    }
    return send.apply(this, arguments);
  };

  new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        if (node.tagName !== "SCRIPT" || !node.src) continue;
        const entry = { kind: "script", url: abs(node.src), t: performance.now() };
        log.push(entry);
        node.addEventListener("load", () => { entry.done = true; entry.ok = true; });
        node.addEventListener("error", () => { entry.done = true; entry.ok = false; });
      }
  }).observe(document, { childList: true, subtree: true });
})();
