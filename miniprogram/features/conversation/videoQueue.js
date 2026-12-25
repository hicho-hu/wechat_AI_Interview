const api = require("../../utils/api.js");
const { upload } = require("../../utils/upload.js");
let active = null;
let conversationActive = false, currentPut = null, dirty = false;
const watchers = new Set();
const prefix = "interviewer.answer.video.";
function keys() {
  const uid = api.session()?.user.uid;
  return uid ? wx.getStorageInfoSync().keys.filter(key => key.startsWith(prefix + uid + ".")) : [];
}
async function enqueue(interviewId, turnId, audioAssetId, video, durationMs) {
  if (!video?.path) return;
  const uid = api.session()?.user.uid;
  if (!uid) return;
  const key = prefix + uid + "." + interviewId + "." + turnId;
  const filePath = wx.env.USER_DATA_PATH + "/video-" + turnId + ".mp4";
  await new Promise((resolve, reject) => wx.getFileSystemManager().copyFile({ srcPath: video.path, destPath: filePath, success: resolve, fail: () => reject(new Error("录像保存空间不足，请清理手机空间")) }));
  if (api.session()?.user.uid !== uid) { wx.getFileSystemManager().unlink({ filePath, fail() {} }); return; }
  const existing = wx.getStorageSync(key) || {};
  wx.setStorageSync(key, { ...existing, uid, interviewId, turnId, audioAssetId: audioAssetId || existing.audioAssetId, durationMs, media: { path: filePath } });
  dirty = true; notify(); if (!conversationActive) drain();
}
function attach(interviewId, turnId, audioAssetId) {
  const uid = api.session()?.user.uid; if (!uid) return;
  const key = prefix + uid + "." + interviewId + "." + turnId;
  const job = wx.getStorageSync(key) || { uid, interviewId, turnId };
  wx.setStorageSync(key, { ...job, audioAssetId });
  dirty = true; notify(); if (!conversationActive) drain();
}
function pending() { return keys().filter(key => wx.getStorageSync(key)?.media?.path).length; }
function notify() { for (const watcher of watchers) watcher(pending()); }
function watch(callback) { watchers.add(callback); callback(pending()); return () => watchers.delete(callback); }
function setActive(value) { conversationActive = value; if (value && currentPut) currentPut.abort(); else if (!value) drain(); }
function drain() {
  if (conversationActive) return Promise.resolve({ pending: pending(), failed: 0 });
  if (active) return active;
  dirty = false;
  active = (async () => {
    let failed = 0;
    for (const key of keys()) {
      if (conversationActive) break;
      const job = wx.getStorageSync(key);
      if (!job || api.session()?.user.uid !== job.uid) break;
      if (!job.media?.path || !job.audioAssetId) continue;
      try {
        // A stable ticket lets retries complete the same asset after a timeout.
        await upload(job.media.path, { media_type: "VIDEO", filename: "answer.mp4", content_type: "video/mp4", interview_id: job.interviewId, turn_id: job.turnId, duration_ms: job.durationMs }, null, {
          complete: { audio_asset_id: job.audioAssetId, defer_processing: true }, ticket: job.ticket,
          onTicket: ticket => { if (api.session()?.user.uid !== job.uid) throw new Error("登录状态已改变"); job.ticket = ticket; wx.setStorageSync(key, job); },
          onRequest: task => { currentPut = task; if (conversationActive) task.abort(); },
        });
        wx.removeStorageSync(key);
        wx.getFileSystemManager().unlink({ filePath: job.media.path, fail() {} });
      } catch (_) { failed++; }
      finally { currentPut = null; notify(); }
    }
    return { pending: keys().length, failed };
  })().finally(() => { active = null; if (dirty && !conversationActive) setTimeout(() => drain(), 250); });
  return active;
}
module.exports = { enqueue, attach, drain, pending, watch, setActive };
