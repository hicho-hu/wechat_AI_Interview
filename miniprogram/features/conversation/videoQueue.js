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
async function enqueue(interviewId, turnId, audioAssetId, video, durationMs, provisionalKey) {
  if (!video?.path) return;
  const uid = api.session()?.user.uid;
  if (!uid) return;
  const interviewPrefix = prefix + uid + "." + interviewId + ".";
  const base = interviewPrefix + (provisionalKey ? "draft-" + provisionalKey : turnId);
  const clips = video.segments?.length ? video.segments : [video];
  try {
    for (let index = 0; index < clips.length; index++) {
      const clip = clips[index], segmented = video.segmented === true || clips.length > 1;
      const offset = segmented ? Math.max(0, Math.round(clip.offsetMs)) : null;
      const length = segmented ? Math.min(Math.round(clip.durationMs), durationMs - offset) : durationMs;
      if (!clip.path || length <= 0) continue;
      const key = segmented ? base + "." + index : base;
      const filePath = wx.env.USER_DATA_PATH + "/video-" + (provisionalKey || turnId) + (segmented ? "-" + index : "") + ".mp4";
      await new Promise((resolve, reject) => wx.getFileSystemManager().copyFile({srcPath: clip.path, destPath: filePath, success: resolve, fail: () => reject(new Error("录像保存空间不足，请清理手机空间"))}));
      if (api.session()?.user.uid !== uid) { wx.getFileSystemManager().unlink({filePath, fail() {}}); return; }
      const existing = wx.getStorageSync(key) || {}, anchor = wx.getStorageSync(base) || {};
      const assignedTurn = provisionalKey ? anchor.turnId : turnId;
      const audioAnchor = assignedTurn ? wx.getStorageSync(interviewPrefix + assignedTurn) || {} : {};
      wx.setStorageSync(key, {...existing, uid, interviewId, turnId: assignedTurn || null,
        audioAssetId: assignedTurn ? audioAssetId || existing.audioAssetId || audioAnchor.audioAssetId : null,
        durationMs: length, ...(segmented ? {audioOffsetMs: offset} : {}), media: {path: filePath}});
    }
  } finally {
    // A later clip can fail to copy because the phone is full. Earlier clips
    // still need to be visible and uploaded from their persisted queue entries.
    dirty = true; notify(); if (!conversationActive) drain();
  }
}
function attach(interviewId, turnId, audioAssetId) {
  const uid = api.session()?.user.uid; if (!uid) return;
  const key = prefix + uid + "." + interviewId + "." + turnId;
  const job = wx.getStorageSync(key) || { uid, interviewId, turnId };
  wx.setStorageSync(key, { ...job, audioAssetId });
  for (const segmentKey of keys()) {
    const segment = wx.getStorageSync(segmentKey);
    if (segment?.interviewId === interviewId && segment.turnId === turnId)
      wx.setStorageSync(segmentKey, {...segment, audioAssetId});
  }
  dirty = true; notify(); if (!conversationActive) drain();
}
function resolveDraft(interviewId, draftKey, turnId) {
  const uid = api.session()?.user.uid; if (!uid || !draftKey) return;
  const interviewPrefix = prefix + uid + "." + interviewId + ".";
  const base = interviewPrefix + "draft-" + draftKey;
  const audioAnchor = wx.getStorageSync(interviewPrefix + turnId) || {};
  const anchor = wx.getStorageSync(base) || { uid, interviewId };
  wx.setStorageSync(base, { ...anchor, turnId, audioAssetId: audioAnchor.audioAssetId });
  for (const key of keys().filter(value => value.startsWith(base + "."))) {
    const job = wx.getStorageSync(key);
    if (job) wx.setStorageSync(key, { ...job, turnId, audioAssetId: audioAnchor.audioAssetId });
  }
  dirty = true; notify(); if (!conversationActive) drain();
}
function pending(interviewId) {
  return keys().filter(key => {
    const job = wx.getStorageSync(key);
    return job?.media?.path && job.turnId && (!interviewId || job.interviewId === interviewId);
  }).length;
}
function notify() { for (const watcher of watchers) watcher(); }
function watch(callback, interviewId) {
  const watcher = () => callback(pending(interviewId));
  watchers.add(watcher); watcher(); return () => watchers.delete(watcher);
}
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
      if (!job.media?.path || !job.turnId || !job.audioAssetId) continue;
      try {
        // A stable ticket lets retries complete the same asset after a timeout.
        await upload(job.media.path, { media_type: "VIDEO", filename: "answer.mp4", content_type: "video/mp4", interview_id: job.interviewId, turn_id: job.turnId, duration_ms: job.durationMs }, null, {
          complete: { audio_asset_id: job.audioAssetId, ...(job.audioOffsetMs == null ? {} : {audio_offset_ms: job.audioOffsetMs}), defer_processing: true }, ticket: job.ticket,
          onTicket: ticket => { if (api.session()?.user.uid !== job.uid) throw new Error("登录状态已改变"); job.ticket = ticket; wx.setStorageSync(key, job); },
          onRequest: task => { currentPut = task; if (conversationActive) task.abort(); },
        });
        wx.removeStorageSync(key);
        wx.getFileSystemManager().unlink({ filePath: job.media.path, fail() {} });
      } catch (_) { failed++; }
      finally { currentPut = null; notify(); }
    }
    return { pending: pending(), failed };
  })().finally(() => { active = null; if (dirty && !conversationActive) setTimeout(() => drain(), 250); });
  return active;
}
module.exports = { enqueue, attach, resolveDraft, drain, pending, watch, setActive };
