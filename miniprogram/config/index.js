const servers = require("./server.js");
const { normalizeOrigin } = require("./origin.js");
let environment = "release";
try {
  environment = wx.getAccountInfoSync().miniProgram.envVersion;
} catch (_) {
  /* Fail closed. */
}
const development = environment === "develop";
const config = {
  development,
  apiBaseUrl: normalizeOrigin(servers[environment]),
  webBaseUrl: normalizeOrigin((servers.web && servers.web[environment]) || "https://ai-ms.me"),
  enableDevLogin: development && servers.enableDevLogin !== false,
  policyVersion: "1.0",
  requestTimeout: 30000,
};
module.exports = config;
