const api = require("../../utils/api.js");
const { upload } = require("../../utils/upload.js");
const { VoiceGate, joinPcm, writeWav } = require("./voice.js");
const { streamAnswer, LiveTranscription } = require("./transport.js");
const { PcmPlayer } = require("./player.js");
const { audioOptions } = require("./audio.js");
const { VideoCapture } = require("./video.js");
const videos = require("./videoQueue.js");
const terminal = row => ["FINISHING", "COMPLETED", "REPORT_FAILED"].includes(row.status);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let recorderOwner = null;

class LiveRoom {
  constructor(id, hooks) {
    this.id = id; this.hooks = hooks; this.alive = true; this.active = false; this.epoch = 0;
    this.owner = api.session()?.user.uid;
    this.player = new PcmPlayer(() => this.spoken(), error => this.playbackFailed(error));
    this.recorder = wx.getRecorderManager();
    this.onStart = () => {
      if (recorderOwner !== this) return;
      if (!this.capture || this.capture.stopping || !this.active) { this.recorder.stop(); return; }
      if (this.capture.started) return;
      this.capture.started = true;
      if (!this.active) { this.recorder.stop(); return; }
      if (!this.capture.monitorQuestion || this.audioDone) this.phase("listening");
    };
    this.onFrame = event => {
      if (recorderOwner !== this) return;
      const c = this.capture;
      if (!c || !event.frameBuffer?.byteLength) return;
      c.frames.push(event.frameBuffer); c.bytes += event.frameBuffer.byteLength; c.totalBytes += event.frameBuffer.byteLength;
      if (c.userSpoken) c.live?.push(event.frameBuffer);
      else while (c.frames.length > 1 && c.bytes - c.frames[0].byteLength >= 16000) c.bytes -= c.frames.shift().byteLength;
      if (!c.stopping) c.gate.push(event.frameBuffer);
      // A silent microphone never creates a fabricated answer or grows unbounded.
      if (!c.stopping && c.totalBytes >= 32000 * 25 && !c.userSpoken && this.audioDone) this.restartSilent();
    };
    this.onStop = result => {
      if (recorderOwner !== this) return;
      recorderOwner = null;
      clearTimeout(this.frameTimer);
      const c = this.capture;
      if (!c) return;
      this.capture = null;
      // Only frame PCM is canonical. The SDK's temporary encoding is not used.
      if (result.tempFilePath) wx.getFileSystemManager().unlink({ filePath: result.tempFilePath, fail() {} });
      c.resolve(c);
      if (!c.stopping && this.active) {
        this.active = false; this.phase("paused", { error: "录音被系统中断，请点击继续面试。已采集的回答会保留。" });
        this.persist(c).catch(error => this.error(error));
        api.post(this.path("/pause")).catch(() => {});
      }
    };
    this.onError = () => {
      if (recorderOwner !== this) return;
      recorderOwner = null;
      const c = this.capture; this.capture = null; clearTimeout(this.frameTimer);
      if (c) { c.stopping = true; c.resolve(c); }
      if (c?.video) this.stopVideo(c);
      this.active = false; this.player.stop();
      this.phase("paused", { error: "麦克风采集失败，请检查微信权限后继续。" });
      if (c) this.persist(c).catch(error => this.error(error));
      api.post(this.path("/pause")).catch(() => {});
    };
    this.recorder.onStart(this.onStart); this.recorder.onFrameRecorded(this.onFrame);
    this.recorder.onStop(this.onStop); this.recorder.onError(this.onError);
    this.onInterrupted = () => { if (recorderOwner === this) this.pause().catch(error => this.error(error)); };
    if (this.recorder.onInterruptionBegin) this.recorder.onInterruptionBegin(this.onInterrupted);
  }
  path(suffix = "") { return "/interviews/" + encodeURIComponent(this.id) + suffix; }
  valid() { return this.alive && api.session()?.user.uid === this.owner; }
  update(value) { if (this.valid()) this.hooks.update(value); }
  phase(phase, extra = {}) { this.state = phase; this.update({ phase, ...extra }); }
  error(error) { this.update({ error: error.message || "连接暂时中断，请重试" }); }
  key(turnId) { return "interviewer.answer.live." + this.owner + "." + this.id + "." + turnId; }
  async load() {
    const row = await api.request(this.path());
    if (!this.valid()) return;
    this.apply(row);
    if (terminal(row)) { videos.drain().catch(() => {}); this.hooks.finished(row); }
    else if (row.status === "FAILED") this.phase("paused", { error: "首问准备失败，请点击重新准备面试，已有记录会保留。" });
    else if (row.status === "CANCELLED") this.phase("cancelled", { error: "本场面试已取消，可返回面试记录。" });
    else this.phase(row.status === "READY" ? "ready" : row.status === "PREPARING" || row.status === "DRAFT" ? "preparing" : "paused");
    if (["PREPARING", "DRAFT"].includes(row.status)) this.recoveryTimer = setTimeout(() => this.load().catch(e => this.error(e)), 1500);
  }
  apply(row) {
    this.row = row; this.synced = Date.now();
    // A committed next turn acknowledges earlier drafts, including a stream
    // that completed while the page was hidden. Do not leave orphaned recordings.
    const prefix = "interviewer.answer.live." + this.owner + "." + this.id + ".";
    for (const key of wx.getStorageInfoSync().keys.filter(value => value.startsWith(prefix))) {
      const draft = wx.getStorageSync(key);
      if (draft?.media?.path && !draft.pendingCommit && (terminal(row) || (row.current_question && draft.turnId !== row.current_question.id))) {
        wx.removeStorageSync(key); wx.getFileSystemManager().unlink({ filePath: draft.media.path, fail() {} });
      }
    }
    if (this.pending && (terminal(row) || (row.current_question && this.pending.turnId !== row.current_question.id))) this.pending = null;
    this.update({ interview: row, question: row.current_question });
  }
  async retryPreparation() { await api.post(this.path("/retry")); await this.load(); }
  async start(camera) {
    if (this.active || this.starting || !this.valid()) return;
    this.starting = true; clearTimeout(this.recoveryTimer);
    videos.setActive(true);
    try {
      const latest = await api.request(this.path());
      if (!this.valid()) return;
      this.apply(latest);
      if (terminal(latest)) { this.active = true; this.committed(latest); return; }
      if (!this.row?.conversation_features?.streaming_answers) throw new Error("服务端尚未更新连续面试功能，请更新后端后重试");
      if (this.row.mode === "VIDEO" && (!VideoCapture.supported() || !this.row.conversation_features.native_video_mux)) throw new Error("视频连续面试需要更新微信及后端服务后使用");
      this.camera = camera; await this.player.prepare();
      const audio = await audioOptions(); this.duplex = audio.duplex; this.captureOptions = audio.options;
      this.update({ bargeEnabled: this.duplex });
      let row = this.row;
      if (row.status === "READY") row = await api.post(this.path("/start"));
      else if (row.status === "PAUSED") row = await api.post(this.path("/resume"));
      if (!this.valid()) return;
      this.apply(row); this.active = true; this.epoch++;
      const draft = row.current_question && wx.getStorageSync(this.key(row.current_question.id));
      if (row.current_question?.status === "FAILED" && row.current_question.task_id) {
        await api.post("/tasks/" + row.current_question.task_id + "/retry");
        this.pending = draft?.media?.path ? draft : null; await this.recover();
      } else if (draft?.media?.path) { draft.pendingCommit = false; this.pending = draft; this.save(draft); await this.submit(draft); }
      else if (row.current_question?.status === "WAITING_ANSWER") this.question(row.current_question);
      else await this.recover();
    } finally { this.starting = false; if (!this.active) videos.setActive(false); }
  }
  question(turn) {
    if (!this.active || !this.valid()) return;
    this.turn = turn; this.confirmed = true; this.audioDone = false; this.streamAudio = false;
    this.phase("questioning", { question: turn, caption: "", error: "" });
    if (turn.question_audio?.download_url) this.player.play(turn.question_audio.download_url);
    else this.spoken();
    if (this.duplex && !this.audioDone) this.listen(true).catch(e => this.failCapture(e));
  }
  playbackFailed(error) {
    this.streamAudio = false; this.audioFailedTurn = this.turn?.id; this.update({ notice: error.message });
    if (!this.active || !this.valid()) return;
    if (this.state === "closing") { this.closeReport(); return; }
    if (this.confirmed && this.turn?.question_audio?.download_url && this.player.lastFailure === "pcm") this.player.play(this.turn.question_audio.download_url);
    else if (this.confirmed) this.spoken();
    else this.audioDone = true;
  }
  spoken() {
    this.audioDone = true;
    if (!this.active || !this.valid()) return;
    if (this.state === "closing") { this.closeReport(); return; }
    if (this.capture) {
      this.capture.monitorQuestion = false; this.capture.gate.options.onsetMs = 64;
      if (!this.capture.userSpoken) this.phase("listening");
      return;
    }
    // A provisional turn may be heard immediately, but is never answered before commit.
    if (this.confirmed && !this.capture && !this.beginning) this.listen().catch(e => this.failCapture(e));
  }
  async listen(duringQuestion = false) {
    if (!this.active || !this.turn || (!this.confirmed && !duringQuestion) || !this.valid() || this.capture || this.beginning) return;
    this.beginning = true; const epoch = this.epoch;
    let video;
    try {
      // Let the speaker tail decay before opening the microphone.
      if (!duringQuestion) await wait(180);
      if (!this.active || epoch !== this.epoch) return;
      if (recorderOwner && recorderOwner !== this) await recorderOwner.pause();
      if (!this.active || epoch !== this.epoch) return;
      if (!this.active || epoch !== this.epoch) { if (video) await video.stop(); return; }
      const c = { turnId: this.turn.id, frames: [], bytes: 0, totalBytes: 0, video, monitorQuestion: duringQuestion, userSpoken: false };
      c.done = new Promise(resolve => { c.resolve = resolve; });
      c.gate = new VoiceGate(() => this.voiceStarted(c), () => this.endSpeech(), { maxMs: this.row.mode === "VIDEO" ? 108000 : 168000, onsetMs: duringQuestion ? 256 : 64 });
      if (this.row.conversation_features.live_transcription) c.live = new LiveTranscription(this.id, c.turnId, (text, final) => {
        if (this.capture === c && (final || Date.now() - (c.captionAt || 0) > 120)) { c.captionAt = Date.now(); this.update({ caption: text }); }
      });
      this.capture = c;
      recorderOwner = this;
      this.recorder.start({ duration: 600000, sampleRate: 16000, numberOfChannels: 1, format: "PCM", frameSize: 2, audioSource: "auto", ...this.captureOptions });
      this.frameTimer = setTimeout(() => { if (this.capture === c && !c.bytes) this.failCapture(new Error("当前微信未提供实时录音帧，请使用手机微信最新版重试")); }, 4500);
    } catch (error) { if (video?.recorder) await video.stop().catch(() => {}); throw error; }
    finally { this.beginning = false; }
  }
  voiceStarted(c) {
    if (this.capture !== c || c.stopping || !this.active) return;
    c.userSpoken = true; c.gate.elapsed = c.bytes / 32;
    if (c.monitorQuestion) { this.bargedTurn = c.turnId; this.audioDone = true; this.player.stop(); }
    c.live?.push(joinPcm(c.frames).buffer);
    if (this.row.mode === "VIDEO") {
      c.video = new VideoCapture(this.camera, error => this.failCapture(error));
      c.videoStart = c.video.start();
      c.videoStart.catch(error => this.failCapture(error));
    }
    this.phase("speaking", { notice: c.monitorQuestion ? "已停止播报，正在聆听您的回答" : "" });
  }
  stopVideo(c) {
    if (!c?.video) return null;
    if (!c.videoResult) c.videoResult = Promise.resolve(c.videoStart).then(() => c.video.stop()).catch(error => { c.videoError = error.message; this.error(error); return null; });
    return c.videoResult;
  }
  interruptQuestion() {
    if (!this.active || this.state !== "questioning") return;
    this.bargedTurn = this.turn.id; this.player.stop(); this.audioDone = true;
    if (this.capture) this.spoken();
    else this.listen(true).catch(error => this.failCapture(error));
  }
  async stopCapture() {
    const c = this.capture;
    if (!c) return null;
    if (!c.stopping) {
      c.stopping = true; this.recorder.stop();
      if (c.video) this.stopVideo(c);
    }
    let stopTimer;
    const result = await Promise.race([c.done, new Promise(resolve => { stopTimer = setTimeout(() => resolve(null), 4000); })]);
    clearTimeout(stopTimer);
    if (!result) throw new Error("麦克风暂未停止，请稍后重试");
    return c;
  }
  async persist(c) {
    if (!c || c.bytes < 3200 || c.gate.voiced < 280 || !this.valid()) { c?.live?.dispose(); return null; }
    if (c.persisting) return c.persisting;
    c.persisting = (async () => {
      const pcm = joinPcm(c.frames), durationMs = Math.round(pcm.byteLength / 32);
      const path = wx.env.USER_DATA_PATH + "/live-" + this.id + "-" + c.turnId + ".wav";
      await writeWav(path, pcm);
      const draft = { turnId: c.turnId, media: { path }, durationMs, key: api.nonce(), endSession: this.ending === true, pendingCommit: this.row?.current_question?.id !== c.turnId };
      wx.setStorageSync(this.key(c.turnId), draft);
      // ASR finalization and media upload run concurrently. Never wait seconds for it.
      draft.proof = c.live ? c.live.finish() : Promise.resolve(null);
      draft.videoResult = this.stopVideo(c);
      if (draft.videoResult) draft.videoResult.then(video => {
        if (video && api.session()?.user.uid === this.owner) return videos.enqueue(this.id, draft.turnId, draft.assetId, video, draft.durationMs);
      }).catch(e => this.error(e));
      return draft;
    })();
    return c.persisting;
  }
  async endSpeech() {
    if (!this.active || !this.capture) return;
    if (this.working || !this.confirmed) {
      const c = this.capture;
      if (!this.deferredAnswer) { this.deferredAnswer = { turnId: c.turnId, promise: this.stopCapture().then(value => this.persist(value)) }; this.deferredAnswer.promise.then(() => this.flushDeferred()).catch(e => this.failCapture(e)); this.phase("processing"); }
      return;
    }
    this.workCompletion = new Promise(resolve => { this.resolveWork = resolve; });
    this.working = true; this.phase("processing");
    try {
      const draft = await this.persist(await this.stopCapture());
      if (draft) { this.pending = draft; if (this.active) await this.submit(draft); }
      else if (this.active) await this.listen();
    } catch (error) { this.phase("paused", { error: error.message }); await this.pause().catch(() => {}); }
    finally { this.working = false; this.resolveWork(); this.flushDeferred(); }
  }
  async flushDeferred() {
    const entry = this.deferredAnswer;
    if (!entry || this.draining || this.working || !this.confirmed || this.row?.current_question?.id !== entry.turnId || !this.active) return;
    this.draining = true; this.working = true;
    let resolveWork; this.workCompletion = new Promise(resolve => { resolveWork = resolve; });
    try { const draft = await entry.promise; this.deferredAnswer = null; if (draft && this.active) { draft.pendingCommit = false; this.save(draft); this.pending = draft; await this.submit(draft); } }
    catch (error) { this.failCapture(error); }
    finally { this.draining = false; this.working = false; resolveWork(); this.flushDeferred(); }
  }
  async restartSilent() {
    if (this.resetting) return;
    this.resetting = true;
    try { const c = await this.stopCapture(); c?.live?.dispose(); if (this.active) await this.listen(); }
    catch (e) { this.failCapture(e); }
    finally { this.resetting = false; }
  }
  async submit(draft) {
    this.phase("processing", { error: "" });
    if (!draft.assetId) {
      const ticket = await upload(draft.media.path, { filename: "answer.wav", content_type: "audio/wav", media_type: "AUDIO", interview_id: this.id, turn_id: draft.turnId, duration_ms: draft.durationMs }, null, {
        ticket: draft.ticket, onTicket: ticket => { draft.ticket = ticket; this.save(draft); },
      });
      draft.assetId = ticket.asset_id; this.save(draft);
    }
    // No video PUT on the hot path. The persisted queue survives page transitions.
    if (this.row.mode === "VIDEO") videos.attach(this.id, draft.turnId, draft.assetId);
    const proof = await Promise.race([draft.proof || Promise.resolve(null), wait(350).then(() => null)]);
    if (!draft.body) { draft.body = { asset_id: draft.assetId, client_duration_ms: draft.durationMs, end_session: draft.endSession === true, ...(proof ? { live_transcript_id: proof.transcriptId } : {}) }; this.save(draft); }
    if (!this.active || !this.valid()) return;
    this.pending = draft; this.confirmed = false; this.streamAudio = false; this.audioDone = false;
    this.stream = streamAnswer(this.id, draft.turnId, draft.body, draft.key, event => this.event(event));
    try { await this.stream.promise; }
    catch (error) { this.update({ notice: "连接波动，正在恢复已提交的回答…" }); await this.recover(); }
    finally { this.stream = null; }
  }
  save(draft) {
    const { proof, videoResult, ...stored } = draft;
    if (this.valid()) wx.setStorageSync(this.key(draft.turnId), stored);
  }
  event(event) {
    if (!this.active || !this.valid()) return;
    if (event.type === "transcript") this.update({ caption: event.text });
    else if (event.type === "question") {
      this.turn = { id: event.turn_id, question: event.text, turn_no: event.turn_no, competency: event.competency, status: "WAITING_ANSWER" };
      this.confirmed = false; this.audioDone = false; this.streamAudio = false;
      this.bargedTurn = null; this.audioFailedTurn = null;
      this.phase("questioning", { question: this.turn, caption: "" });
      if (this.duplex) this.listen(true).catch(e => this.failCapture(e));
    } else if (event.type === "audio_reset" && event.turn_id === this.turn?.id && this.bargedTurn !== event.turn_id && this.audioFailedTurn !== event.turn_id) { this.player.begin(); this.streamAudio = false; }
    else if (event.type === "audio" && event.turn_id === this.turn?.id && this.bargedTurn !== event.turn_id && this.audioFailedTurn !== event.turn_id) {
      try { this.player.append(event.pcm, event.sample_rate); this.streamAudio = true; }
      catch (_) { this.player.stop(); this.streamAudio = false; }
    } else if (event.type === "audio_end" && event.turn_id === this.turn?.id && this.bargedTurn !== event.turn_id && this.audioFailedTurn !== event.turn_id) {
      if (this.streamAudio) this.streamAudio = this.player.finish();
    } else if (event.type === "closing") { this.player.stop(); this.phase("closing", { closing: event.text }); }
    else if (event.type === "complete" || event.type === "deferred") {
      if (event.interview) this.committed(event.interview);
      if (event.type === "deferred") this.recover().catch(e => this.error(e));
    }
  }
  committed(row) {
    this.apply(row);
    const current = row.current_question;
    if (this.pending && (terminal(row) || (current && current.id !== this.pending.turnId))) {
      wx.removeStorageSync(this.key(this.pending.turnId));
      wx.getFileSystemManager().unlink({ filePath: this.pending.media.path, fail() {} });
      this.pending = null;
    }
    if (terminal(row)) {
      this.phase("closing", { closing: row.closing_message || "感谢您参加本次面试。我们将根据本次作答形成完整的面试复盘报告，供您查阅。" });
      if (row.closing_audio?.download_url) this.player.play(row.closing_audio.download_url);
      else this.closeReport();
    } else if (current?.status === "WAITING_ANSWER" && !this.pending) {
      if (this.stopRequested) { this.finishAfterPending().catch(e => this.error(e)); return; }
      const same = current.id === this.turn?.id;
      this.turn = current; this.confirmed = true;
      if (this.capture?.turnId === current.id && this.capture.userSpoken && !this.capture.stopping) { this.phase("speaking"); return; }
      if (same && this.audioDone && this.capture && !this.capture.monitorQuestion) { this.phase("listening"); return; }
      if (this.bargedTurn === current.id || this.deferredAnswer?.turnId === current.id) {
        this.flushDeferred();
        if (!this.capture && !this.deferredAnswer) this.spoken();
        return;
      }
      if (same && this.streamAudio) { if (this.player.mode === "pcm" && !this.player.ended) this.player.finish(); if (this.audioDone) this.spoken(); }
      else this.question(current);
    }
  }
  async recover() {
    if (this.recovering) return;
    this.recovering = true;
    try {
      for (let n = 0; n < 90 && this.active && this.valid(); n++) {
        const row = await api.request(this.path());
        const q = row.current_question;
        if (terminal(row) || (q?.status === "WAITING_ANSWER" && (!this.pending || q.id !== this.pending.turnId))) { this.committed(row); return; }
        if (q?.task_id) {
          const task = await api.request("/tasks/" + q.task_id);
          if (task.status === "FAILED") throw new Error("回答已保存，分析暂未完成。请点击重试分析继续。");
        }
        // No response was accepted: retry only on the explicit resume action,
        // with the original payload and Idempotency-Key.
        if (q?.status === "WAITING_ANSWER" && this.pending) throw new Error("回答尚未提交成功，已保留录音。点击继续面试重试。");
        await wait(Math.min(800 + n * 150, 2500));
      }
      if (this.active) throw new Error("回答正在处理中，可稍后继续面试，录音已保留。");
    } catch (error) { this.phase("paused", { error: error.message }); await this.pause().catch(() => {}); }
    finally { this.recovering = false; }
  }
  async pause() {
    if (this.pausing) return this.pausing;
    this.pausing = this.pauseNow().finally(() => { this.pausing = null; });
    return this.pausing;
  }
  async pauseNow() {
    this.active = false; this.epoch++; clearTimeout(this.recoveryTimer); this.player.stop();
    videos.setActive(false);
    if (this.stream) this.stream.abort();
    this.phase("paused");
    const c = await this.stopCapture(); if (c) { const draft = await this.persist(c); if (draft) this.pending = draft; }
    if (this.deferredAnswer) { const draft = await this.deferredAnswer.promise; if (draft) this.pending = draft; }
    if (this.row?.status === "IN_PROGRESS") { this.apply(await api.post(this.path("/pause"))); }
    videos.drain().catch(() => {});
  }
  failCapture(error) { this.error(error); this.pause().catch(e => this.error(e)); }
  async finish() {
    if (this.ending) return;
    this.ending = true; this.stopRequested = true;
    try {
      if (this.working) { await this.workCompletion; if (terminal(this.row) || !this.active) return; }
      if (this.capture?.gate.voiced >= 280) { await this.endSpeech(); return; }
      this.player.stop(); const c = await this.stopCapture(); c?.live?.dispose();
      const draft = this.row?.current_question && wx.getStorageSync(this.key(this.row.current_question.id));
      if (!this.active && this.row?.status === "PAUSED") {
        this.active = true;
        if (draft?.media?.path && this.row.current_question.status === "WAITING_ANSWER") {
          this.apply(await api.post(this.path("/resume")));
          if (!draft.body) draft.endSession = true;
          this.pending = draft; await this.submit(draft); return;
        }
      }
      // A submitted answer must finish before the state machine permits /finish.
      if (this.pending || this.stream || this.recovering) { this.update({ notice: "正在保存最后一轮回答，完成后将结束面试。" }); await this.recover(); if (this.pending) return; }
      if (!this.active || terminal(this.row)) return;
      await this.finishAfterPending();
    } finally { this.ending = false; }
  }
  async finishAfterPending() {
    if (this.finishing || terminal(this.row)) return;
    this.finishing = true; this.player.stop(); this.phase("closing");
    try {
      const reason = this.timeExpired ? "TIME_LIMIT" : "USER";
      await api.post(this.path("/finish"), { reason }, { key: api.actionKey("finish-" + this.id, { reason }) });
      this.committed(await api.request(this.path()));
    } catch (error) { this.phase("paused", { error: error.message }); await this.pause().catch(() => {}); throw error; }
    finally { this.finishing = false; }
  }
  async closeReport() {
    if (this.closed) return;
    this.closed = true; this.active = false;
    videos.setActive(false);
    videos.drain().catch(() => {});
    // Keep the formal closing text readable even when speech is unavailable.
    await wait(1200);
    if (this.valid()) this.hooks.finished(this.row);
  }
  async dispose() {
    await this.pause().catch(() => {});
    this.alive = false; this.player.dispose();
    this.recorder.offStart(this.onStart); this.recorder.offFrameRecorded(this.onFrame); this.recorder.offStop(this.onStop); this.recorder.offError(this.onError);
    if (this.recorder.offInterruptionBegin) this.recorder.offInterruptionBegin(this.onInterrupted);
  }
}
module.exports = { LiveRoom };
