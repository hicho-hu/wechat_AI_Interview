const api = require("./api.js");
const config = require("../config/index.js");
const { authorizeScopes } = require("./permissions.js");
async function grant(kinds) {
  const existing = await api.request("/users/me/consents");
  if (existing.policy_version !== config.policyVersion) {
    throw new Error("服务协议已更新，请更新小程序并阅读新版说明后重新授权");
  }
  for (const kind of kinds) {
    if (
      !existing.items.some(
        (i) =>
          i.consent_type === kind &&
          i.policy_version === existing.policy_version &&
          !i.revoked_at,
      )
    ) {
      await api.post("/users/me/consents", {
        consent_type: kind,
        policy_version: existing.policy_version,
      });
    }
  }
}
async function authorizeMedia(mode) {
  if (mode === "TEXT") return;
  await authorizeScopes(mode);
  await grant(mode === "VIDEO" ? ["MICROPHONE", "CAMERA"] : ["MICROPHONE"]);
}
module.exports = { grant, authorizeMedia };
