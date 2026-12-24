const api = require("./api.js");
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
  const bytes = await readFile(filePath);
  const size = bytes.byteLength;
  const limit =
    metadata.media_type === "RESUME" ? 10 * 1024 * 1024 : 32 * 1024 * 1024;
  if (!size || size > limit)
    throw new Error(
      metadata.media_type === "RESUME"
        ? "简历大小需在 10MB 以内"
        : "录制文件需在 32MB 以内，请重新录制",
    );
  if (options.ticket) {
    const current = await api.request("/media/" + options.ticket.asset_id);
    if (current.status === "READY") return options.ticket;
  }
  const ticket = options.ticket || await api.post(
    metadata.media_type === "RESUME"
      ? "/resumes/upload-url"
      : "/media/upload-url",
    { ...metadata, size },
  );
  if (options.onTicket) options.onTicket(ticket);
  if (options.onTicket) options.onTicket(ticket);
  if (ticket.method === "EXISTING") return ticket;
  const direct =
    ticket.method === "OSS_STS" || options.ticket || options.ticket
      ? await api.post("/media/" + ticket.asset_id + "/direct-upload-url")
      : ticket;
  await new Promise((resolve, reject) => {
    const task = wx.request({
      url: api.absoluteUrl(direct.upload_url),
      method: "PUT",
      data: bytes,
      header: direct.headers,
      timeout: 120000,
      success(r) {
        if (r.statusCode >= 200 && r.statusCode < 300) {
          if (onProgress) onProgress(100);
          resolve();
        } else reject(new Error("文件上传失败，请重试"));
      },
      fail() {
        reject(new Error("上传中断，请检查网络后重试"));
      },
    });
    if (options.onRequest) options.onRequest(task);
  });
  await api.post("/media/" + ticket.asset_id + "/complete", options.complete || {}, { timeout: 90000 });
  return ticket;
}
module.exports = { upload, readFile };
