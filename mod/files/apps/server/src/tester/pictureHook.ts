/**
 * Loaded into a project's Playwright workers so the test browser can be watched. It only takes
 * pictures: it doesn't touch the page or the tests, and skips pages with a password field.
 */
export const PLAYWRIGHT_PICTURE_HOOK = `
const fs = require("node:fs");
const Module = require("node:module");
const out = process.env.OMNITRIX_TESTER_PICTURE;
if (out) {
  let page = null;
  let busy = false;
  const once = (object, patch) => {
    const proto = Object.getPrototypeOf(object);
    if (proto.__testerWatched) return;
    Object.defineProperty(proto, "__testerWatched", { value: true });
    patch(proto);
  };
  const after = (proto, name, then) => {
    const original = proto[name];
    if (typeof original !== "function") return;
    proto[name] = async function (...args) {
      const result = await original.apply(this, args);
      try { then(result); } catch {}
      return result;
    };
  };
  const context = (value) => value.on("page", (opened) => { page = opened; });
  const browser = (value) => once(value, (proto) => after(proto, "newContext", context));
  const types = (exported) => {
    const type = exported && exported.chromium;
    if (!type || typeof type.launch !== "function") return;
    once(type, (proto) => {
      after(proto, "launch", browser);
      after(proto, "connect", browser);
      after(proto, "launchPersistentContext", context);
    });
  };
  const load = Module._load;
  Module._load = function (request, ...rest) {
    const exported = load.call(this, request, ...rest);
    if (/playwright/.test(request)) { try { types(exported); types(exported && exported.playwright); } catch {} }
    return exported;
  };
  setInterval(async () => {
    if (busy || !page || page.isClosed() || page.url() === "about:blank") return;
    busy = true;
    try {
      if ((await page.locator("input[type=password]").count()) === 0) {
        const data = await page.screenshot({ type: "jpeg", quality: 55, scale: "css", caret: "initial", timeout: 2000 });
        fs.writeFileSync(out + ".next", data);
        fs.renameSync(out + ".next", out);
      }
    } catch {}
    busy = false;
  }, 700).unref();
}
`;
