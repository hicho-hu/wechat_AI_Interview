const api = require("./api.js");
const config = require("../config/index.js");

function uploadUrl(direct, ticket) {
  const url = api.absoluteUrl(direct.upload_url);
  if (config.development || ticket.method !== "OSS_STS") return url;
  // Match the fixed Web/Vite OSS upstream. Preserve the signed path and query
  // byte for byte; never forward a site token or accept an arbitrary upstream.
  const match =
    /^https:\/\/ai-interview-storage\.oss-cn-hangzhou\.aliyuncs\.com(\/ai-interview\/user\/[A-Za-z0-9-]+\/incoming\/([A-Za-z0-9-]+)\.[A-Za-z0-9]+)(\?[^#\s]+)$/.exec(
      url,
    );
  if (
    !match ||
    match[2] !== ticket.asset_id ||
    (ticket.object_key && match[1] !== "/" + ticket.object_key) ||
    !/^https:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?$/.test(config.webBaseUrl)
  ) {
    throw Object.assign(
      new Error("文件上传服务配置异常，请稍后重试或联系平台"),
      {
        code: "UPLOAD_PROXY_INVALID",
      },
    );
  }
  return config.webBaseUrl + match[1] + match[3];
}

function uploadFailure(error = {}) {
  const detail = error.errMsg || "";
  let message = "上传中断，请检查网络后重试";
  let code = "UPLOAD_NETWORK_ERROR";
  if (/not in domain|domain list|合法域名/i.test(detail)) {
    message = "文件上传服务暂不可用，请稍后重试或联系平台";
    code = "UPLOAD_DOMAIN_DENIED";
  } else if (/ssl|certificate|tls/i.test(detail)) {
    message = "文件上传安全连接失败，请稍后重试";
    code = "UPLOAD_TLS_FAILED";
  } else if (/timeout/i.test(detail)) {
    message = "上传超时，已选文件仍保留，请重试";
    code = "UPLOAD_TIMEOUT";
  } else if (/interrupted|background/i.test(detail)) {
    message = "上传被中断，请保持小程序在前台后重试";
    code = "UPLOAD_INTERRUPTED";
  } else if (/abort/i.test(detail)) {
    message = "已取消上传";
    code = "UPLOAD_ABORTED";
  }
  // SDK diagnostics may contain the full signed URL; never expose or log them.
  return Object.assign(new Error(message), { code });
}
module.exports = { uploadUrl, uploadFailure };
