const config = require("../config/index.js");
const scopeNames = { "scope.record": "麦克风", "scope.camera": "摄像头" };
const actionLabels = {
  mini: "打开小程序权限设置",
  system: "打开手机系统权限设置",
  privacy: "重新授权微信隐私",
  contract: "查看微信隐私指引",
};

function failure(code, message, target = "", context = {}, native = {}) {
  native = native || {};
  const raw =
    typeof native.errMsg === "string" ? native.errMsg : native.message || "";
  const parts = [
    raw,
    native.errno != null ? "errno=" + native.errno : "",
    native.errCode != null ? "errCode=" + native.errCode : "",
  ].filter(Boolean);
  const error = Object.assign(new Error(message), {
    code,
    isNativePermissionError: true,
    settingsTarget: target,
    scope: context.scope || "",
    nativeDetail: parts.join(" · "),
    apiName: context.apiName || "",
  });
  if (config.development && parts.length)
    console.warn("[微信能力调用失败]", {
      api: error.apiName,
      scope: error.scope,
      code,
      detail: error.nativeDetail,
    });
  return error;
}
function systemSetting() {
  try {
    return typeof wx.getAppAuthorizeSetting === "function"
      ? wx.getAppAuthorizeSetting()
      : {};
  } catch (_) {
    return {};
  }
}
function deniedSystemScope(scope) {
  const settings = systemSetting();
  return (
    settings[
      scope === "scope.camera" ? "cameraAuthorized" : "microphoneAuthorized"
    ] === "denied"
  );
}
function nativeFailure(native = {}, context = {}) {
  native = native || {};
  if (native.isNativePermissionError) return native;
  const raw = String(native.errMsg || native.message || "");
  let scope = context.scope || "";
  if (/microphone|麦克风|录音/i.test(raw)) scope = "scope.record";
  else if (/camera|摄像头/i.test(raw)) scope = "scope.camera";
  context = { ...context, scope };
  const label = scopeNames[scope] || context.purpose || "此功能";
  if (
    /not declared|undeclared|未声明|隐私.*未配置|privacy.*not configured/i.test(
      raw,
    )
  ) {
    return failure(
      "PRIVACY_DECLARATION_MISSING",
      config.development
        ? `小程序的微信隐私保护指引尚未声明${label}功能。请在微信公众平台补充对应隐私接口，更新后重新编译。`
        : "该功能的隐私配置尚未完成，请稍后重试。",
      "contract",
      context,
      native,
    );
  }
  if (
    /privacy.*banned|privacy interface is banned|disablePrivacyOfficialPopup|隐私.*禁用/i.test(
      raw,
    )
  )
    return failure(
      "PRIVACY_INTERFACE_BLOCKED",
      "微信暂未开放此隐私功能，请检查小程序的隐私保护指引与平台配置。",
      "contract",
      context,
      native,
    );
  if (/privacy|隐私/i.test(raw))
    return failure(
      "PRIVACY_AUTH_REQUIRED",
      "请先同意微信的小程序隐私保护指引，再使用" + label + "功能。",
      "privacy",
      context,
      native,
    );
  if (
    scope &&
    (deniedSystemScope(scope) ||
      /system.*(?:permission|auth).*denied|system.*拒绝/i.test(raw))
  )
    return failure(
      "SYSTEM_PERMISSION_DENIED",
      `手机系统已关闭微信的${label}权限，请在手机系统设置中允许微信使用${label}。`,
      "system",
      context,
      native,
    );
  if (/cancel|取消/i.test(raw))
    return failure(
      "NATIVE_CANCELLED",
      "已取消本次操作，可以再次尝试。",
      "",
      context,
      native,
    );
  if (
    /not supported|not support|not available|unsupported|invalid scope|不支持|scope.*不存在/i.test(
      raw,
    )
  )
    return failure(
      "NATIVE_UNSUPPORTED",
      `当前微信环境暂不支持${label}，请使用手机微信或更新微信后重试。`,
      "",
      context,
      native,
    );
  if (
    scope &&
    /denied|deny|not allowed|auth fail|unauthorized|拒绝|未授权|permission/i.test(
      raw,
    )
  )
    return failure(
      "MINI_PERMISSION_DENIED",
      `小程序的${label}权限尚未开启，请在小程序权限设置中允许后重试。`,
      "mini",
      context,
      native,
    );
  return failure(
    "NATIVE_API_FAILED",
    context.apiName === "chooseMessageFile"
      ? "微信未能打开聊天文件选择器。请先把 PDF 或 DOCX 简历发送到微信聊天，再重新选择。" +
          (config.development ? "具体原因见下方微信返回信息。" : "")
      : `${label}调用未完成，请重试。` +
          (config.development ? "具体原因见下方微信返回信息。" : ""),
    "",
    context,
    native,
  );
}
function getSetting() {
  if (typeof wx.getSetting !== "function")
    return Promise.resolve({ authSetting: {} });
  return new Promise((resolve, reject) =>
    wx.getSetting({
      success: resolve,
      fail: (error) =>
        reject(
          nativeFailure(error, {
            apiName: "getSetting",
            purpose: "权限状态检查",
          }),
        ),
    }),
  );
}
async function ensurePrivacy(purpose = "相关功能") {
  if (typeof wx.getPrivacySetting === "function") {
    const setting = await new Promise((resolve, reject) =>
      wx.getPrivacySetting({
        success: resolve,
        fail: (error) =>
          reject(
            nativeFailure(error, { apiName: "getPrivacySetting", purpose }),
          ),
      }),
    );
    if (setting.needAuthorization === false) return;
  }
  if (typeof wx.requirePrivacyAuthorize !== "function")
    throw failure(
      "NATIVE_UNSUPPORTED",
      "当前微信版本不支持隐私授权，请更新微信后重试。",
    );
  await new Promise((resolve, reject) =>
    wx.requirePrivacyAuthorize({
      success: resolve,
      fail: (error) =>
        reject(
          nativeFailure(error, { apiName: "requirePrivacyAuthorize", purpose }),
        ),
    }),
  );
}
async function authorizeScopes(mode) {
  if (mode === "TEXT") return;
  const scopes =
    mode === "VIDEO" ? ["scope.record", "scope.camera"] : ["scope.record"];
  for (const scope of scopes) {
    if (deniedSystemScope(scope))
      throw failure(
        "SYSTEM_PERMISSION_DENIED",
        `手机系统已关闭微信的${scopeNames[scope]}权限，请在手机系统设置中允许微信使用${scopeNames[scope]}。`,
        "system",
        { scope },
      );
  }
  await ensurePrivacy(mode === "VIDEO" ? "录音与摄像头" : "录音");
  const setting = await getSetting();
  for (const scope of scopes) {
    if (setting.authSetting && setting.authSetting[scope] === true) continue;
    if (setting.authSetting && setting.authSetting[scope] === false)
      throw failure(
        "MINI_PERMISSION_DENIED",
        `小程序的${scopeNames[scope]}权限已被关闭，请在小程序权限设置中重新允许。`,
        "mini",
        { scope },
      );
    if (typeof wx.authorize !== "function")
      throw failure(
        "NATIVE_UNSUPPORTED",
        "当前微信环境不支持权限申请，请更新微信后重试。",
      );
    await new Promise((resolve, reject) =>
      wx.authorize({
        scope,
        success: resolve,
        fail: (error) =>
          reject(nativeFailure(error, { apiName: "authorize", scope })),
      }),
    );
  }
}
function issue(error) {
  if (!error || !error.isNativePermissionError) return null;
  return {
    message: error.message,
    settingsTarget: error.settingsTarget,
    actionLabel: actionLabels[error.settingsTarget] || "",
    scope: error.scope,
    code: error.code,
    detail: config.development
      ? [error.apiName, error.nativeDetail].filter(Boolean).join(" · ")
      : "",
  };
}
async function openPermissionSettings(problem) {
  const target = (problem && problem.settingsTarget) || "mini";
  const method = {
    mini: "openSetting",
    system: "openAppAuthorizeSetting",
    contract: "openPrivacyContract",
  }[target];
  if (target === "privacy") {
    await ensurePrivacy("相关功能");
    return true;
  }
  if (!method || typeof wx[method] !== "function")
    throw new Error(
      target === "system"
        ? "请在手机系统设置中找到微信，允许相应的麦克风或摄像头权限。"
        : "当前微信暂不支持此设置入口，请更新微信后重试。",
    );
  const result = await new Promise((resolve, reject) =>
    wx[method]({
      success: resolve,
      fail: (error) =>
        reject(
          nativeFailure(error, {
            apiName: method,
            scope: problem && problem.scope,
          }),
        ),
    }),
  );
  if (target === "contract") return false;
  if (!problem || !problem.scope) return true;
  if (target === "system") {
    const key =
      problem.scope === "scope.camera"
        ? "cameraAuthorized"
        : "microphoneAuthorized";
    return systemSetting()[key] === "authorized";
  }
  return !!(result.authSetting && result.authSetting[problem.scope] === true);
}
async function chooseResumeFile() {
  await ensurePrivacy("聊天文件选择");
  if (typeof wx.chooseMessageFile !== "function")
    throw failure(
      "NATIVE_UNSUPPORTED",
      "当前微信不支持聊天文件选择，请使用手机微信或更新微信后重试。",
    );
  const result = await new Promise((resolve, reject) =>
    wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ["pdf", "docx"],
      success: resolve,
      fail(error) {
        if (/cancel|取消/i.test(String((error && error.errMsg) || "")))
          resolve(null);
        else
          reject(
            nativeFailure(error, {
              apiName: "chooseMessageFile",
              purpose: "聊天文件选择",
            }),
          );
      },
    }),
  );
  if (!result || !Array.isArray(result.tempFiles) || !result.tempFiles.length)
    return null;
  const file = result.tempFiles[0];
  if (
    !file ||
    typeof file.name !== "string" ||
    !(file.path || file.tempFilePath)
  )
    throw failure(
      "NATIVE_FILE_INVALID",
      "微信未返回完整文件信息，请把 PDF 或 DOCX 简历发送到微信聊天后重新选择。",
    );
  const extension = file.name.split(".").pop().toLowerCase();
  if (!["pdf", "docx"].includes(extension))
    throw new Error("请上传 PDF 或 DOCX 简历");
  if (file.name.length > 200)
    throw new Error("简历文件名过长，请缩短到 200 字以内后重新选择");
  if (file.size === 0) throw new Error("简历文件为空，请重新导出后上传");
  if (file.size > 10 * 1024 * 1024) throw new Error("简历最大支持 10MB");
  return { ...file, path: file.path || file.tempFilePath, extension };
}
module.exports = {
  authorizeScopes,
  ensurePrivacy,
  nativeFailure,
  issue,
  openPermissionSettings,
  chooseResumeFile,
};
