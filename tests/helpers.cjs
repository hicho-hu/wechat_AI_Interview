const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
function harness(overrides = {}) {
  const storage = new Map();
  const calls = [];
  const removedFiles = [];
  const toasts = [];
  const definitions = { apps: [], pages: [], components: [] };
  const wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: "develop" } }),
    getStorageSync: (key) => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: (key) => storage.delete(key),
    getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
    request: (options) => {
      calls.push(options);
      if (overrides.request) overrides.request(options);
      else options.success({ statusCode: 200, data: { code: "OK", data: {} } });
    },
    getFileSystemManager: () => ({
      readFile: (options) =>
        options.success({ data: overrides.bytes || new ArrayBuffer(16) }),
      unlink: (options) => removedFiles.push(options.filePath),
    }),
    navigateTo: (options) => calls.push({ navigation: options.url }),
    showToast: (options) => toasts.push(options.title),
    onNetworkStatusChange() {},
    ...overrides.wx,
  };
  const modules = new Map();
  function load(relative) {
    let file = path.resolve(__dirname, "../miniprogram", relative);
    if (!file.endsWith(".js")) file += ".js";
    if (modules.has(file)) return modules.get(file).exports;
    if (!fs.existsSync(file)) throw new Error("Missing module: " + file);
    const module = { exports: {} };
    modules.set(file, module);
    const context = vm.createContext({
      wx,
      module,
      exports: module.exports,
      require: (target) =>
        load(
          path.relative(
            path.resolve(__dirname, "../miniprogram"),
            path.resolve(path.dirname(file), target),
          ),
        ),
      console: overrides.console || console,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      Page: (definition) => {
        definitions.pages.push(definition);
        module.exports = definition;
      },
      App: (definition) => {
        definitions.apps.push(definition);
        module.exports = definition;
      },
      Component: (definition) => {
        definitions.components.push(definition);
        module.exports = definition;
      },
      getCurrentPages: () => [{}],
    });
    vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: file });
    return module.exports;
  }
  function login(uid = "10000000") {
    const api = load("utils/api");
    api.saveSession({
      access_token: "test-token",
      expires_in: 3600,
      user: { uid, nickname: "测试用户" },
    });
    return api;
  }
  return { wx, storage, calls, removedFiles, toasts, load, login, definitions };
}
module.exports = { harness };
