const api = require("./api.js");
const { uploadUrl, uploadFailure } = require("./uploadUrl.js");
function readFile(filePath) {
  return new Promise((resolve, reject) =>
    wx.getFileSystemManager().readFile({
      filePath,
      success: (r) => resolve(r.data),
      fail: () => reject(new Error("文件读取失败，请重新选择")),
    }),
  );
}
async function upload(filePath, metadata, onProgress, options = {}) {
  const owner = api.session();
  function current() {
    const now = api.session();
    if (
      !owner ||
      now?.token !== owner.token ||
      now?.user.uid !== owner.user.uid ||
      (options.isCurrent && !options.isCurrent())
    )
      throw Object.assign(new Error("上传已停止，请重新登录后重试"), {
        code: "UPLOAD_SESSION_CHANGED",
      });
  }
  current();
  const bytes = await readFile(filePath);
  current();
  const size = bytes.byteLength;
  const limit =
    metadata.media_type === "RESUME" ? 10 * 1024 * 1024 : metadata.media_type === "PRACTICE_AUDIO" ? 512 * 1024 * 1024 : 32 * 1024 * 1024;
  if (!size || size > limit)
    throw new Error(
      metadata.media_type === "RESUME"
        ? "简历大小需在 10MB 以内"
        : metadata.media_type === "PRACTICE_AUDIO" ? "录制文件需在 512MB 以内，请重新录制" : "录制文件需在 32MB 以内，请重新录制",
    );
  if (options.ticket) {
    const state = await api.request("/media/" + options.ticket.asset_id);
    current();
    if (state.status === "READY") return options.ticket;
  }
  const ticket =
    options.ticket ||
    (await api.post(
      metadata.media_type === "RESUME"
        ? "/resumes/upload-url"
        : "/media/upload-url",
      { ...metadata, size },
    ));
  current();
  if (options.onTicket) options.onTicket(ticket);
  if (ticket.method === "EXISTING") return ticket;
  const direct =
    ticket.method === "OSS_STS" || options.ticket
      ? await api.post("/media/" + ticket.asset_id + "/direct-upload-url")
      : ticket;
  current();
  await new Promise((resolve, reject) => {
    const task = wx.request({
      url: uploadUrl(direct, ticket),
      method: "PUT",
      data: bytes,
      header: direct.headers,
      timeout: 120000,
      success(r) {
        if (r.statusCode >= 200 && r.statusCode < 300) {
          if (onProgress) onProgress(100);
          resolve();
        } else
          reject(
            Object.assign(
              new Error(
                r.statusCode === 403
                  ? "上传授权已失效，请重新点击保存重试"
                  : "文件上传失败，请重试",
              ),
              { code: "UPLOAD_FAILED", status: r.statusCode },
            ),
          );
      },
      fail(error) {
        reject(uploadFailure(error));
      },
    });
    if (options.onRequest) options.onRequest(task);
  });
  current();
  await api.post(
    "/media/" + ticket.asset_id + "/complete",
    options.complete || {},
    { timeout: 90000 },
  );
  current();
  return ticket;
}
module.exports = { upload, readFile };
