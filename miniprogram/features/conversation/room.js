const { PlaybackGuard } = require("./playbackGuard.js");
const { closingMessage } = require("./closing.js");
const api = require("../../utils/api.js");
const { upload } = require("../../utils/upload.js");
const { VoiceGate, joinPcm, writeWav } = require("./voice.js");
const { AnswerBoundary } = require("./boundary.js");
const { streamAnswer, LiveTranscription } = require("./transport.js");
const { PcmPlayer } = require("./player.js");
const { audioOptions } = require("./audio.js");
const { deadline } = require("./async.js");
const { VideoCapture } = require("./video.js");
const videos = require("./videoQueue.js");
const terminal = row => ["FINISHING", "COMPLETED", "REPORT_FAILED"].includes(row.status);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let recorderOwner = null;

class LiveRoom {
  constructor(id, hooks) {
    this.id = id; this.hooks = hooks; this.alive = true; this.active = false; this.epoch = 0;
    this.owner = api.session()?.user.uid;
    this.playbackGuard = new PlaybackGuard();
    this.player = new PcmPlayer(() => this.spoken(), error => this.playbackFailed(error), () => this.playbackStarted());
    this.recorder = wx.getRecorderManager();
    this.onStart = () => {
      if (recorderOwner !== this) return;
      if (!this.capture || this.capture.stopping || !this.active) { this.recorder.stop(); return; }
      if (this.capture.started) return;
      this.capture.started = true;
      if (!this.active) { this.recorder.stop(); return; }
      if (!this.capture.awaitingNext && (!this.capture.monitorQuestion || this.audioDone)) this.phase("listening");
    };
    this.onFrame = event => {
      if (recorderOwner !== this) return;
      const c = this.capture;
      if (!c || !event.frameBuffer?.byteLength) return;
      c.frames.push(event.frameBuffer); c.bytes += event.frameBuffer.byteLength; c.totalBytes += event.frameBuffer.byteLength; c.recorderBytes += event.frameBuffer.byteLength;
      // Native stop can deliver the last PCM frame after finish entered closing.
      // Preserve accepted answer bytes; suppress only new standby activity.
      if (c.stopping || (this.state === "closing" && (c.userSpoken || c.manual))) {
        if (c.userSpoken) c.live?.push(event.frameBuffer);
        return;
      }
      if (this.state === "closing" || (this.playbackGuard.blocked && !c.userSpoken && !c.awaitingNext)) {
        c.frames = []; c.bytes = 0; c.manualAudio = false; c.manualNotified = false;
        c.gate.reset();
        return;
      }
      if (c.userSpoken) c.live?.push(event.frameBuffer);
      if (!c.stopping) c.gate.push(event.frameBuffer);
      if (this.audioDone && !c.awaitingNext && c.gate.lastRms >= 0.001) c.manualAudio = true;
      if (c.manualAudio && !c.manualNotified && !c.stopping) {
        c.manualNotified = true;
        this.update({canCompleteAnswer: true});
        if (this.row.mode === "VIDEO") this.startVideo(c);
      }
      if (!c.userSpoken && !c.manualAudio) while (c.frames.length > 1 && c.bytes - c.frames[0].byteLength >= 16000) c.bytes -= c.frames.shift().byteLength;

    };
    this.onStop = result => {
      if (recorderOwner !== this) return;
      const c = this.capture;
      if (!c) return;
      if (result.tempFilePath) wx.getFileSystemManager().unlink({filePath: result.tempFilePath, fail() {}});
      // The SDK stops each minute. Renew the microphone under the same logical
      // answer, retaining ASR, semantic state, video and all accepted PCM.
      if (!c.stopping && this.active && this.valid() && c.recorderBytes >= 55 * 32000) {
        c.recorderBytes = 0;
        this.startRecorder();
        return;
      }
      recorderOwner = null;
      clearTimeout(this.frameTimer);
      c.boundary?.dispose();
      this.capture = null;
      c.resolve(c);
      if (!c.stopping && this.active) this.captureInterrupted(c, "录音被系统中断，请点击继续面试。已采集的回答会保留。");
    };
    this.onError = () => {
      if (recorderOwner !== this) return;
      recorderOwner = null;
      const c = this.capture; this.capture = null; clearTimeout(this.frameTimer);
      c?.boundary?.dispose();
      if (c) { c.stopping = true; c.resolve(c); }
      this.captureInterrupted(c, "麦克风采集失败，请检查微信权限后继续。");
    };
    this.recorder.onStart(this.onStart); this.recorder.onFrameRecorded(this.onFrame);
    this.recorder.onStop(this.onStop); this.recorder.onError(this.onError);
    this.onInterrupted = () => { if (recorderOwner === this) this.pause().catch(error => this.error(error)); };
    if (this.recorder.onInterruptionBegin) this.recorder.onInterruptionBegin(this.onInterrupted);
  }
  captureInterrupted(c, message) {
    if (c) {
      c.stopping = true;
      if (c.video) this.stopVideo(c);
      this.interruptedCapture = c;
    }
    this.phase("paused", { error: message });
    // Serialize local persistence and the server pause with any subsequent resume.
    this.pause().catch(error => this.error(error));
  }
  metric(event, outcome, duration, turnId, responseId) {
    if (!this.valid()) return;
    const sample = { sample_id: api.nonce(), client: "WECHAT", event, outcome, duration_ms: duration == null ? null : Math.max(0, Math.min(600000, Math.round(duration))), turn_id: turnId || null, response_id: responseId || null };
    api.post(this.path("/realtime-metrics"), { samples: [sample] }, { timeout: 2500 }).catch(() => {});
  }
  playbackStarted() {
    this.unheardPreviousTurnId = null;
    const sample = this.switchSample;
    if (!sample) return;
    this.switchSample = null;
    this.metric("TURN_SWITCH", "OK", Date.now() - sample.endedAt, sample.turnId, sample.responseId);
  }
  checkIdle(now = Date.now()) {
    if (this.active && this.state === "processing" && now - (this.phaseSince || now) >= 8000 && !this.slowReported) {
      this.slowReported = true; this.metric("MODEL_WAIT", "TIMEOUT", now - this.phaseSince, this.lastSubmittedTurnId);
      this.update({ notice: "服务响应较慢，正在恢复进度。录音会保留，您可以暂停后继续。" });
    }
    if (!this.active || !this.audioDone || !["listening", "speaking", "thinking"].includes(this.state)) return;
    const elapsed = now - (this.idleSince || now);
    if (elapsed >= 15000 && !this.idleHintShown) {
      this.idleHintShown = true;
      this.update({ idleNotice: this.capture?.userSpoken || this.capture?.manualAudio ? "我在聆听，您可以慢慢思考后继续回答。" : "可以慢慢思考；如果已经开口，请检查麦克风是否正常收音。" });
    }
    if (elapsed >= 30000 && !this.idleActionsShown) {
      this.idleActionsShown = true;
      this.update({ idleActions: true });
    }
  }
  async continueThinking() {
    if (!this.active || !this.valid() || this.stopRequested) throw new Error("面试已暂停，请先继续面试后补充回答");
    this.player.stop(); this.playbackGuard.interrupt(); this.audioDone = true;
    if (this.capture?.stopping) await this.stopCapture();
    if (!this.capture) await this.listen(true, this.working && !this.confirmed);
    for (let n = 0; n < 200 && this.active && this.valid() && !this.capture?.started; n++) await wait(20);
    if (!this.active || !this.capture?.started || this.capture.stopping) throw new Error("麦克风未能恢复，请暂停后继续面试");
    this.capture.monitorQuestion = false;
    this.capture.boundary.hold(); this.idleSince = Date.now(); this.idleHintShown = false; this.idleActionsShown = false;
    this.phase(this.capture.userSpoken ? "thinking" : "listening", { idleActions: false, idleNotice: "麦克风已开启，您可以继续思考和补充。" });
  }
  async skipQuestion() {
    if (!this.active || this.working || !this.confirmed || !this.turn) return;
    this.working = true;
    let resolveWork; this.workCompletion = new Promise(resolve => { resolveWork = resolve; });
    try {
      const draft = await this.persist(await this.stopCapture()) || {turnId: this.turn.id, media: {path: ""}, key: api.actionKey("skip-" + this.id + "-" + this.turn.id), body: {text: "【用户主动跳过本题】", skip_question: true}};
      draft.skipQuestion = true;
      this.pending = draft; this.save(draft);
      await this.submit(draft);
    } catch (error) { this.failCapture(error); }
    finally { this.working = false; resolveWork(); this.flushDeferred(); }
  }
  path(suffix = "") { return "/interviews/" + encodeURIComponent(this.id) + suffix; }
  valid() { return this.alive && api.session()?.user.uid === this.owner; }
  update(value) { if (this.valid()) this.hooks.update(value); }
  phase(phase, extra = {}) { if (this.state !== phase) { this.phaseSince = Date.now(); this.slowReported = false; } this.state = phase; this.update({ phase, ...(!["listening", "speaking", "thinking"].includes(phase) ? {idleActions: false, idleNotice: "", canCompleteAnswer: false} : {}), ...extra }); }
  cancelStart() { this.startSequence = (this.startSequence || 0) + 1; this.starting = false; }
  error(error) { this.update({ error: error.message || "连接暂时中断，请重试" }); }
  key(turnId) { return "interviewer.answer.live." + this.owner + "." + this.id + "." + turnId; }
  async load() {
    const row = await api.request(this.path());
    if (!this.valid()) return;
    this.apply(row);
    if (terminal(row)) {
      if (this.active || this.closingInterrupted) { this.active = true; this.closingInterrupted = false; this.committed(row); }
      else { videos.drain().catch(() => {}); this.hooks.finished(row); }
    }
    else if (this.active && row.status === "IN_PROGRESS") return;
    else if (this.active && row.status === "PAUSED") await this.pause();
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
      let draft = wx.getStorageSync(key);
      if (draft?.awaitingNext && draft.media?.path && row.current_question?.status === "WAITING_ANSWER" && row.current_question.turn_no === draft.awaitingAfterNo + 1) {
        draft = { ...draft, turnId: row.current_question.id, awaitingNext: false, pendingCommit: false };
        wx.setStorageSync(this.key(draft.turnId), draft); wx.removeStorageSync(key);
        if (row.mode === "VIDEO") videos.resolveDraft(this.id, draft.key, draft.turnId);
        if (this.pending?.awaitingNext) this.pending = null;
        continue;
      }
      if (draft && (terminal(row) || (!draft.pendingCommit && row.current_question && draft.turnId !== row.current_question.id))) {
        wx.removeStorageSync(key);
        if (draft.media?.path) wx.getFileSystemManager().unlink({ filePath: draft.media.path, fail() {} });
      }
    }
    if (this.pending && (terminal(row) || (row.current_question && this.pending.turnId !== row.current_question.id))) this.pending = null;
    const question = this.capture?.supplementFor && !this.capture.awaitingNext && row.current_question?.id === this.capture.turnId ? { ...row.current_question, question: this.capture.originalQuestion, turn_type: "SUPPLEMENT" } : row.current_question;
    this.update({ interview: row, question });
  }
  async retryPreparation() { await api.post(this.path("/retry")); await this.load(); }
  async start(camera) {
    if (this.pausing) await deadline(this.pausing, 8000, "上一轮暂停尚未完成，请稍后重试");
    if (this.working) await deadline(this.workCompletion, 8000, "正在恢复上一轮已保存的回答，请稍后重试");
    if (this.active || this.starting || !this.valid()) return;
    const sequence = this.startSequence = (this.startSequence || 0) + 1;
    const current = () => this.valid() && sequence === this.startSequence;
    this.stopRequested = false; this.timeExpired = false;
    this.starting = true; clearTimeout(this.recoveryTimer);
    videos.setActive(true);
    let startAttempted = false;
    try {
      const latest = await api.request(this.path());
      if (!current()) return;
      this.apply(latest);
      if (terminal(latest)) { this.active = true; this.committed(latest); return; }
      if (!this.row?.conversation_features?.streaming_answers) throw new Error("服务端尚未更新连续面试功能，请更新后端后重试");
      if (this.row.mode === "VIDEO" && (!VideoCapture.supported() || !this.row.conversation_features.native_video_mux)) throw new Error("视频连续面试需要更新微信及后端服务后使用");
      this.camera = camera; await this.player.prepare();
      if (!current()) return;
      const audio = await audioOptions(); this.duplex = audio.duplex; this.captureOptions = audio.options;
      if (!current()) return;
      this.update({ bargeEnabled: this.duplex });
      let row = this.row;
      const action = row.status === "READY" ? "/start" : row.status === "PAUSED" ? "/resume" : null;
      if (action) {
        startAttempted = true;
        const transition = this.startTransition = api.post(this.path(action));
        try { row = await transition; }
        finally { if (this.startTransition === transition) this.startTransition = null; }
      }
      if (!current()) return;
      this.apply(row); this.active = true; this.epoch++;
      if (terminal(row)) { this.committed(row); return; }
      if (row.status !== "IN_PROGRESS") { this.active = false; throw new Error("本场面试已无法继续，请查看面试记录"); }
      const draft = row.current_question && wx.getStorageSync(this.key(row.current_question.id));
      this.pending = draft?.media?.path || draft?.body ? draft : null;
      if (row.current_question?.status === "FAILED" && row.current_question.task_id) {
        await api.post("/tasks/" + row.current_question.task_id + "/retry");
        await this.recover();
      } else if (this.pending && row.current_question?.status === "WAITING_ANSWER") { draft.pendingCommit = false; this.save(draft); await this.submit(draft); }
      else if (row.current_question?.status === "WAITING_ANSWER") this.question(row.current_question);
      else await this.recover();
    } catch (error) {
      if (current() && startAttempted && !this.active) {
        const latest = await api.request(this.path()).catch(() => null);
        if (current() && latest) this.apply(latest);
      }
      if (current() && (this.active || this.row?.status === "IN_PROGRESS")) await this.pause().catch(() => {});
      throw error;
    } finally { if (sequence === this.startSequence) { this.starting = false; if (!this.active) videos.setActive(false); } }
  }
  question(turn) {
    if (!this.active || !this.valid()) return;
    this.turn = turn; this.confirmed = true; this.audioDone = false; this.streamAudio = false;
    if (this.adoptDeferred(turn)) {
      this.player.stop(); this.playbackGuard.interrupt(); this.audioDone = true;
      this.phase("processing", { notice: "正在保存您对上一问的补充。" });
      this.flushDeferred();
      return;
    }
    const capture = this.capture;
    // Poll recovery can commit a next turn without receiving its SSE question
    // event. Adopt the waiting microphone just as the streaming path does.
    if (capture?.awaitingNext) {
      capture.awaitingNext = false; capture.turnId = turn.id;
      if (capture.userSpoken) {
        capture.supplementFor ||= this.lastSubmittedTurnId;
        capture.monitorQuestion = false; this.audioDone = true;
        this.bargedTurn = turn.id; this.player.stop(); this.playbackGuard.interrupt();
        this.startTranscription(capture);
        this.phase("speaking", {question: {...turn, question: capture.originalQuestion, turn_type: "SUPPLEMENT"}, canCompleteAnswer: true});
        return;
      }
      capture.supplementFor = null; capture.frames = []; capture.bytes = 0;
      capture.manualAudio = false; capture.manualNotified = false; capture.gate.reset();
    }
    this.playbackGuard.start();
    this.phase("questioning", { question: turn, caption: "", error: "", canCompleteAnswer: false, videoWarning: "", limitReached: false });
    const play = () => {
      if (!this.active || !this.valid() || this.turn?.id !== turn.id) return;
      if (turn.question_audio?.download_url) this.player.play(turn.question_audio.download_url);
      else { this.update({ notice: "题目语音暂不可用，可阅读问题后直接作答。" }); this.spoken(); }
      if (this.duplex && !this.audioDone) this.listen(true).catch(error => this.failCapture(error));
    };
    if (capture && !capture.userSpoken && !this.duplex) {
      this.stopCapture().then(stopped => {stopped?.live?.dispose(); return wait(180);})
        .then(play).catch(error => this.playbackFailed(error));
    } else play();
  }
  async replayQuestion() {
    if (!this.active || !this.confirmed || this.state !== "listening" || this.capture?.userSpoken || this.capture?.manualAudio) return;
    const turnId = this.turn?.id, epoch = this.epoch;
    const current = () => this.active && this.valid() && this.epoch === epoch && this.turn?.id === turnId && this.state === "listening" && !this.capture?.userSpoken && !this.capture?.manualAudio;
    let turn = this.row?.current_question;
    if (!turn?.question_audio?.download_url || turn.id !== turnId) {
      const row = await api.request(this.path());
      if (!current() || row.current_question?.id !== turnId || row.status !== "IN_PROGRESS") return;
      turn = row.current_question;
    }
    if (current()) this.question(turn);
  }
  playbackFailed(error) {
    this.metric("PLAYBACK_STALL", "ERROR", null, this.turn?.id);
    this.streamAudio = false; this.audioFailedTurn = this.turn?.id; this.update({ notice: this.state === "closing" ? "结束语语音暂时无法播放，正在尝试恢复。" : error.message });
    if (!this.active || !this.valid()) return;
    if (this.state === "closing") {
      if (terminal(this.row) && this.closingAttempts < 2) {
        this.releaseClosingMedia();
        this.playClosingAudio(this.row, true, this.closingRun).catch(() => this.closeReport());
      } else this.closeReport();
      return;
    }
    const capture = this.capture;
    if (this.duplex && capture?.monitorQuestion && !capture.userSpoken && this.turn?.question_audio?.download_url && this.player.lastFailure === "url") {
      // Some devices advertise voiceChat but interrupt native playback when the
      // recorder opens. Stop the silent monitor and retry once without overlap.
      this.duplex = false; this.recoveringAudio = true;
      this.update({ bargeEnabled: false, notice: "正在调整设备语音通道，播报结束后会自动收音。" });
      const turnId = this.turn.id;
      this.stopCapture().then(async stopped => {
        stopped?.live?.dispose(); await wait(180);
        if (!this.active || !this.valid() || this.turn?.id !== turnId) return;
        if (this.bargedTurn === turnId || this.capture?.userSpoken) this.spoken();
        else this.player.play(this.turn.question_audio.download_url);
      }).catch(() => { if (this.active && this.valid() && this.turn?.id === turnId) this.spoken(); }).finally(() => { this.recoveringAudio = false; });
      return;
    }
    if (this.confirmed && this.turn?.question_audio?.download_url && this.player.lastFailure === "pcm") this.player.play(this.turn.question_audio.download_url);
    else if (this.confirmed) this.spoken();
    else {this.audioDone = true; this.playbackGuard.finish();}
  }
  spoken(immediate = false) {
    if (immediate) this.playbackGuard.interrupt(); else this.playbackGuard.finish();
    this.audioDone = true; this.idleSince = Date.now(); this.idleHintShown = false; this.idleActionsShown = false;
    if (!this.capture?.userSpoken) this.unheardPreviousTurnId = null;
    if (!this.active || !this.valid()) return;
    if (this.state === "closing") { this.closeReport(true); return; }
    if (this.capture) {
      this.capture.monitorQuestion = false; this.capture.gate.options.onsetMs = 64;
      if (!this.capture.userSpoken) this.phase("listening");
      return;
    }
    // A provisional turn may be heard immediately, but is never answered before commit.
    if (this.confirmed && !this.capture && !this.beginning) this.listen().catch(e => this.failCapture(e));
  }
  async listen(duringQuestion = false, awaitingNext = false) {
    if (!this.active || !this.turn || (!this.confirmed && !duringQuestion) || !this.valid() || this.capture || this.beginning) return;
    this.beginning = true; const epoch = this.epoch;
    let video;
    try {
      // Let the speaker tail decay before opening the microphone.
      if (!duringQuestion) await wait(180);
      if (!this.active || epoch !== this.epoch) return;
      if (recorderOwner && recorderOwner !== this) await recorderOwner.pause();
      if (!this.active || epoch !== this.epoch) return;
      const c = { turnId: this.turn.id, frames: [], bytes: 0, totalBytes: 0, recorderBytes: 0, video, monitorQuestion: duringQuestion, userSpoken: false, originalTurnNo: this.turn.turn_no, originalQuestion: this.turn.question, awaitingNext, supplementFor: awaitingNext ? this.lastSubmittedTurnId : null };
      c.done = new Promise(resolve => { c.resolve = resolve; });
      c.boundary = new AnswerBoundary(
        body => {
          if (this.capture !== c || !this.active || !this.confirmed || !this.valid() || !this.row.conversation_features.semantic_turn_completion) return null;
          return api.post(this.path("/turns/" + encodeURIComponent(c.turnId) + "/answer-boundary"), { ...body, ...(c.supplementFor ? { supplement_to_turn_id: c.supplementFor } : {}) }, { timeout: 4500 });
        },
        () => { if (this.capture === c && !c.stopping && this.active) this.endSpeech(); },
        state => {
          if (this.capture !== c || c.stopping || !this.active || !c.userSpoken) return;
          if (state === "unavailable") {
            c.boundaryUnavailable = true;
            this.update({ notice: "正在自动重试回答判断，请继续自然作答，录音会保留。", canCompleteAnswer: true });
          } else {
            this.phase(state, { canCompleteAnswer: true });
          }
        },
      );
      c.gate = new VoiceGate(() => this.voiceStarted(c), () => this.endSpeech(), {
        onsetMs: duringQuestion ? 256 : 64,
        onVoice: () => { c.boundary.activity(); c.lastVoiceAt = Date.now(); this.idleSince = Date.now(); },
        onResume: () => { c.boundary.resume(); c.live?.speechStarted(); c.boundaryRequested = false; this.idleHintShown = false; this.idleActionsShown = false; this.update({ idleActions: false, idleNotice: "" }); },
        onPause: quiet => {
          // The previous SSE may still be committing a provisional turn. Keep
          // recording, and check only after it becomes the current stored turn.
          if (!c.awaitingNext && this.confirmed && (!this.working || c.supplementFor)) {
            c.boundary.pause(quiet);
            this.recoverTranscript(c, quiet);
            if (!c.boundaryRequested && quiet >= 400) { c.boundaryRequested = true; c.live?.requestBoundary(); }
          }
        },
      });
      this.capture = c;
      recorderOwner = this;
      this.startRecorder();
      this.frameTimer = setTimeout(() => { if (this.capture === c && !c.totalBytes) this.failCapture(new Error("当前微信未提供实时录音帧，请使用手机微信最新版重试")); }, 4500);
    } catch (error) { if (video?.recorder) await video.stop().catch(() => {}); throw error; }
    finally { this.beginning = false; }
  }
  startRecorder() {
    this.recorder.start({duration: 60000, sampleRate: 16000, numberOfChannels: 1, format: "PCM", frameSize: 2, audioSource: "auto", ...this.captureOptions});
  }
  voiceStarted(c) {
    if (this.capture !== c || c.stopping || !this.active) return;
    if (this.unheardPreviousTurnId && this.unheardPreviousTurnId !== c.turnId) c.supplementFor = this.unheardPreviousTurnId;
    c.userSpoken = true; c.gate.elapsed = c.bytes / 32; this.idleHintShown = false; this.idleActionsShown = false; this.update({ idleNotice: "", idleActions: false });
    if (c.monitorQuestion) { this.bargedTurn = c.turnId; this.audioDone = true; this.player.stop(); }
    this.startTranscription(c);
    if (this.row.mode === "VIDEO") this.startVideo(c);
    this.phase("speaking", { notice: c.awaitingNext || c.supplementFor ? "正在记录您对上一问的补充" : c.monitorQuestion ? "已停止播报，正在聆听您的回答" : c.boundaryUnavailable || !c.live ? "语音识别正在自动恢复，请正常回答，无需提交。" : "", canCompleteAnswer: true, limitReached: false });
  }
  startVideo(c) {
    if (c.video || c.stopping) return;
    c.video = new VideoCapture(this.camera, error => this.videoFailed(error, c), Math.round(c.bytes / 32));
    c.videoStart = c.video.start();
    c.videoStart.catch(error => this.videoFailed(error, c));
  }
  startTranscription(c) {
    if (c.live || c.awaitingNext || !this.row.conversation_features.live_transcription) return;
    if (this.row.conversation_features.live_transcription) c.live = new LiveTranscription(this.id, c.turnId, (text, final) => {
      c.boundary.caption(text, final);
      if (this.capture === c && (final || Date.now() - (c.captionAt || 0) > 120)) { c.captionAt = Date.now(); this.update({ caption: text }); }
    }, () => {
      c.boundaryUnavailable = true; c.boundary.invalidateTranscript();
      if (this.capture === c && c.userSpoken) this.update({ notice: "语音识别正在自动恢复，请正常回答，无需提交。", canCompleteAnswer: true });
    }, (text, value) => { if (this.capture === c) c.boundary.prediction(text, value); }, c.supplementFor);
    c.live?.push(joinPcm(c.frames).buffer);
  }
  async recoverTranscript(c, quiet) {
    if (!c.boundary.needsTranscript || c.recovering || quiet < 2500 || Date.now() < (c.recoveryAt || 0) ||
        this.capture !== c || c.stopping || !this.active || !this.valid() || !c.userSpoken || c.awaitingNext) return;
    const revision = c.boundary.checkpoint(), pcm = joinPcm(c.frames), durationMs = Math.round(pcm.byteLength / 32);
    if (durationMs < 280) return;
    c.recovering = true;
    const path = wx.env.USER_DATA_PATH + "/recovery-" + api.nonce() + ".wav";
    try {
      await writeWav(path, pcm);
      const ticket = await upload(path, {filename: "recovery.wav", content_type: "audio/wav", media_type: "AUDIO", interview_id: this.id, turn_id: c.turnId, duration_ms: durationMs}, () => {});
      if (this.capture !== c || c.stopping || !this.active || !this.valid() || c.boundary.checkpoint() !== revision) return;
      const result = await api.post(this.path("/turns/" + encodeURIComponent(c.turnId) + "/answer-boundary"), {
        transcript: "", asset_id: ticket.asset_id, revision, silence_ms: Math.min(180000, Math.round(quiet)),
        ...(c.supplementFor ? {supplement_to_turn_id: c.supplementFor} : {}),
      }, {timeout: 20000});
      if (this.capture === c && !c.stopping && this.active && this.valid() && c.boundary.recover(revision, result)) {
        this.update({caption: result.transcript, notice: ""});
      }
    } catch (_) {
      if (this.capture === c && !c.stopping && this.active && this.valid()) this.update({notice: "识别服务正在恢复，回答会保留，请继续自然作答。"});
    } finally {
      c.recovering = false; c.recoveryAt = Date.now() + 6000;
      wx.getFileSystemManager().unlink({filePath: path, fail() {}});
    }
  }
  videoFailed(error, c = this.capture) {
    if (!c || c.videoFailed) return;
    c.videoFailed = true;
    this.metric("VIDEO_DEGRADED", "ERROR", null, c.turnId);
    if (c.video) this.stopVideo(c);
    if (this.active && this.capture === c) this.update({ videoWarning: "本轮录像暂不可用，语音回答继续保留，您可以正常作答。" });
  }
  stopVideo(c) {
    if (!c?.video) return null;
    if (!c.videoResult) c.videoResult = c.video.stop().catch(error => { c.videoError = error.message; this.videoFailed(error, c); return null; });
    return c.videoResult;
  }
  interruptQuestion() {
    if (!this.active || this.state !== "questioning") return;
    this.bargedTurn = this.turn.id; this.player.stop(); this.playbackGuard.interrupt(); this.audioDone = true;
    if (this.capture) this.spoken(true);
    else this.listen(true).catch(error => this.failCapture(error));
  }
  async stopCapture() {
    const c = this.capture;
    if (!c) return null;
    if (!c.stopping) {
      c.stopping = true; c.boundary?.dispose(); this.update({ canCompleteAnswer: false }); this.recorder.stop();
      if (c.video) this.stopVideo(c);
    }
    let stopTimer;
    const result = await Promise.race([c.done, new Promise(resolve => { stopTimer = setTimeout(() => resolve(null), 4000); })]);
    clearTimeout(stopTimer);
    if (!result) throw new Error("麦克风暂未停止，请稍后重试");
    return c;
  }
  async persist(c) {
    if (!c || c.bytes < 3200 || (!c.manual && !c.manualAudio && c.gate.voiced < 280) || !this.valid()) {
      c?.live?.dispose();
      if (c?.video) this.stopVideo(c);
      return null;
    }
    if (c.persisting) return c.persisting;
    c.persisting = (async () => {
      const pcm = joinPcm(c.frames), durationMs = Math.round(pcm.byteLength / 32);
      const path = wx.env.USER_DATA_PATH + "/live-" + this.id + "-" + c.turnId + "-" + api.nonce() + ".wav";
      await writeWav(path, pcm);
      const draft = { turnId: c.turnId, media: { path }, durationMs, key: api.nonce(), endSession: this.ending === true, pendingCommit: c.awaitingNext || this.row?.current_question?.id !== c.turnId, supplementFor: c.supplementFor, awaitingNext: c.awaitingNext, awaitingAfterNo: c.originalTurnNo };
      wx.setStorageSync(this.key(c.turnId) + (c.awaitingNext ? ".supplement" : ""), draft);
      // ASR finalization and media upload run concurrently. Never wait seconds for it.
      draft.proof = c.live ? c.live.finish() : Promise.resolve(null);
      draft.videoResult = this.stopVideo(c);
      if (draft.videoResult) this.enqueueVideo(draft);
      return draft;
    })();
    return c.persisting;
  }
  enqueueVideo(draft) {
    if (!draft.videoResult || draft.videoQueued) return;
    draft.videoQueued = true;
    const provisionalKey = draft.awaitingNext ? draft.key : undefined;
    draft.videoResult.then(video => {
      if (video && api.session()?.user.uid === this.owner) return videos.enqueue(this.id, draft.turnId, draft.assetId, video, draft.durationMs, provisionalKey);
    }).catch(error => this.error(error));
  }
  adoptDeferred(turn) {
    const entry = this.deferredAnswer;
    if (!entry || !turn) return false;
    if (entry.awaitingNext && turn.turn_no === entry.awaitingAfterNo + 1) {
      entry.turnId = turn.id;
      entry.awaitingNext = false;
    }
    return entry.turnId === turn.id && !entry.awaitingNext;
  }
  remapDraft(draft, turnId) {
    if (!draft?.awaitingNext) return;
    wx.removeStorageSync(this.key(draft.turnId) + ".supplement");
    draft.turnId = turnId; draft.awaitingNext = false; draft.pendingCommit = false;
    this.save(draft);
    if (this.row?.mode === "VIDEO") videos.resolveDraft(this.id, draft.key, turnId);
    this.enqueueVideo(draft);
  }
  async completeAnswer() {
    const c = this.capture;
    if (!this.active || !this.valid() || !c || c.stopping) return;
    if ((c.bytes || 0) < 6400 && !(c.userSpoken && c.gate.voiced >= 80)) throw new Error("暂未收到录音，请确认麦克风已开启后再提交");
    c.manual = true;
    c.userSpoken = true;
    c.boundary.dispose();
    await this.endSpeech();
  }
  async endSpeech() {
    if (!this.active || !this.capture || this.capture.stopping) return;
    this.switchSample = { turnId: this.capture.turnId, endedAt: this.capture.lastVoiceAt || Date.now() };
    if (this.working || !this.confirmed) {
      const c = this.capture;
      if (!this.deferredAnswer) {
        this.deferredAnswer = { turnId: c.turnId, awaitingNext: c.awaitingNext, awaitingAfterNo: c.originalTurnNo, promise: this.stopCapture().then(value => this.persist(value)) };
        this.deferredAnswer.promise.then(() => this.flushDeferred()).catch(e => this.failCapture(e));
        this.phase("processing");
      }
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
    if (!entry || this.draining || this.working || !this.confirmed || !this.active || !this.adoptDeferred(this.row?.current_question)) return;
    this.draining = true; this.working = true;
    let resolveWork; this.workCompletion = new Promise(resolve => { resolveWork = resolve; });
    try {
      const draft = await entry.promise;
      this.deferredAnswer = null;
      if (draft) {
        this.remapDraft(draft, entry.turnId);
        draft.pendingCommit = false; this.save(draft);
        if (this.active) { this.pending = draft; await this.submit(draft); }
      }
    }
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
  async submit(draft, recoveryRetry = false) {
    this.phase(this.stopRequested ? "closing" : "processing", { error: "" });
    this.lastSubmittedTurnId = draft.turnId; this.unheardPreviousTurnId = draft.turnId;
    if (!draft.endSession && !this.stopRequested) this.listen(true, true).catch(error => this.failCapture(error));
    if (!draft.assetId && !draft.body) {
      const ticket = await upload(draft.media.path, { filename: "answer.wav", content_type: "audio/wav", media_type: "AUDIO", interview_id: this.id, turn_id: draft.turnId, duration_ms: draft.durationMs }, null, {
        ticket: draft.ticket, onTicket: ticket => { draft.ticket = ticket; this.save(draft); },
      });
      draft.assetId = ticket.asset_id; this.save(draft);
    }
    // No video PUT on the hot path. The persisted queue survives page transitions.
    if (this.row.mode === "VIDEO" && draft.assetId) videos.attach(this.id, draft.turnId, draft.assetId);
    const proof = await Promise.race([draft.proof || Promise.resolve(null), wait(900).then(() => null)]);
    if (!draft.body) { draft.body = { asset_id: draft.assetId, client_duration_ms: draft.durationMs, end_session: draft.endSession === true, ...(draft.supplementFor ? { supplement_to_turn_id: draft.supplementFor } : {}), ...(draft.skipQuestion ? { skip_question: true } : {}), ...(proof ? { live_transcript_id: proof.transcriptId } : {}) }; this.save(draft); }
    if (!this.active || !this.valid()) return;
    this.pending = draft; this.confirmed = false; this.streamAudio = false; this.audioDone = false;
    const sequence = this.answerSequence = (this.answerSequence || 0) + 1;
    this.responseId = null;
    const stream = this.stream = streamAnswer(this.id, draft.turnId, draft.body, draft.key, event => this.event(event, sequence));
    try { await stream.promise; }
    catch (error) {
      if (!this.active || !this.valid() || sequence !== this.answerSequence) return;
      if (recoveryRetry) throw error;
      this.update({notice: "连接波动，正在恢复已提交的回答…"});
      await this.recover();
    }
    finally { if (this.stream === stream) this.stream = null; }
  }
  save(draft) {
    const { proof, videoResult, ...stored } = draft;
    if (this.valid()) wx.setStorageSync(this.key(draft.turnId), stored);
  }
  event(event, sequence) {
    if (!this.active || !this.valid() || (sequence != null && sequence !== this.answerSequence)) return;
    if (this.stopRequested && ["question", "audio_reset", "audio", "audio_end"].includes(event.type)) return;
    if (event.response_id) {
      if (this.responseId && this.responseId !== event.response_id) return;
      this.responseId = event.response_id;
    }
    if (this.switchSample && event.response_id) this.switchSample.responseId = event.response_id;
    if (event.type === "notice") this.update({ notice: event.text || "正在恢复实时面试" });
    else if (event.type === "transcript") this.update({ caption: event.text });
    else if (event.type === "question") {
      this.turn = { id: event.turn_id, question: event.text, turn_no: event.turn_no, competency: event.competency, status: "WAITING_ANSWER" };
      this.confirmed = false; this.audioDone = false; this.streamAudio = false;
      this.bargedTurn = null; this.audioFailedTurn = null;
      if (this.adoptDeferred(this.turn)) {
        this.bargedTurn = this.turn.id; this.audioDone = true;
        this.player.stop(); this.playbackGuard.interrupt();
        this.phase("processing", { notice: "正在保存您对上一问的补充。" });
        return;
      }
      const capturing = this.capture;
      if (capturing?.awaitingNext) {
        capturing.awaitingNext = false; capturing.turnId = this.turn.id;
        if (capturing.userSpoken) {
          this.bargedTurn = this.turn.id; this.audioDone = true; capturing.monitorQuestion = false;
          this.player.stop(); this.startTranscription(capturing);
        } else {
          capturing.supplementFor = null; capturing.gate.options.onsetMs = 256;
          capturing.frames = []; capturing.bytes = 0; capturing.manualAudio = false; capturing.manualNotified = false; capturing.gate.reset();
          if (!this.duplex) this.stopCapture().then(c => { c?.live?.dispose(); if (this.active && this.audioDone && !this.capture) this.listen().catch(e => this.failCapture(e)); }).catch(e => this.failCapture(e));
        }
      }
      if (capturing?.userSpoken) this.playbackGuard.interrupt(); else this.playbackGuard.start();
      this.phase(capturing?.userSpoken ? "speaking" : "questioning", { question: capturing?.supplementFor && capturing.userSpoken ? {...this.turn, question: capturing.originalQuestion, turn_type: "SUPPLEMENT"} : this.turn, ...(capturing?.userSpoken ? {} : {caption: ""}), canCompleteAnswer: !!capturing?.userSpoken, videoWarning: "", limitReached: false });
      if (this.duplex) this.listen(true).catch(e => this.failCapture(e));
    } else if (event.type === "audio_reset" && event.turn_id === this.turn?.id && this.bargedTurn !== event.turn_id && this.audioFailedTurn !== event.turn_id) { this.player.begin(); this.streamAudio = false; }
    else if (event.type === "audio" && event.turn_id === this.turn?.id && this.bargedTurn !== event.turn_id && this.audioFailedTurn !== event.turn_id) {
      try { this.player.append(event.pcm, event.sample_rate); this.streamAudio = true; }
      catch (_) { this.player.stop(); this.streamAudio = false; }
    } else if (event.type === "audio_end" && event.turn_id === this.turn?.id && this.bargedTurn !== event.turn_id && this.audioFailedTurn !== event.turn_id) {
      if (this.streamAudio) this.streamAudio = this.player.finish();
    } else if (event.type === "closing") { this.player.stop(); this.playbackGuard.start(); this.phase("closing", { closing: event.text }); }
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
      if (this.pending.media?.path) wx.getFileSystemManager().unlink({ filePath: this.pending.media.path, fail() {} });
      this.pending = null;
    }
    if (terminal(row)) {
      this.playbackGuard.start();
      this.phase("closing", { closing: row.closing_message || closingMessage(row.config?.language), notice: "" });
      if (!this.closingPlayback) {
        this.closingPlayback = true; this.closingAttempts = 0; this.closingShownAt = Date.now();
        this.playClosing(row).catch(error => { if (this.active && this.valid()) { this.error(error); this.closeReport(); } });
      }
    } else if (current?.status === "WAITING_ANSWER" && !this.pending) {
      if (this.stopRequested) { if (!this.ending) this.finishAfterPending().catch(e => this.error(e)); return; }
      const same = current.id === this.turn?.id;
      this.turn = current; this.confirmed = true;
      if (same && this.recoveringAudio) return;
      if (this.capture?.turnId === current.id && this.capture.userSpoken && !this.capture.stopping) { this.phase("speaking"); return; }
      if (same && this.audioDone && this.capture && !this.capture.monitorQuestion) { this.phase("listening"); return; }
      if (this.bargedTurn === current.id || this.adoptDeferred(current)) {
        this.flushDeferred();
        if (!this.capture && !this.deferredAnswer) this.spoken();
        return;
      }
      if (same && this.streamAudio) { if (this.player.mode === "pcm" && !this.player.ended) this.player.finish(); if (this.audioDone) this.spoken(); }
      else this.question(current);
    }
  }
  async recover() {
    if (this.recovering && this.recoveryEpoch === this.epoch) return;
    const epoch = this.epoch, run = this.recoveryRun = (this.recoveryRun || 0) + 1;
    const current = () => this.active && this.valid() && epoch === this.epoch && run === this.recoveryRun;
    this.recovering = true; this.recoveryEpoch = epoch;
    let retried = false;
    try {
      for (let n = 0; n < 90 && current(); n++) {
        const row = await api.request(this.path(), {timeout: 2500});
        if (!current()) return;
        const q = row.current_question;
        if (terminal(row) || (q?.status === "WAITING_ANSWER" && (!this.pending || q.id !== this.pending.turnId))) {this.committed(row); return;}
        if (q?.task_id && q.status !== "WAITING_ANSWER") {
          const task = await api.request("/tasks/" + q.task_id, {timeout: 2500});
          if (!current()) return;
          if (task.status === "FAILED") {
            if (!retried) {retried = true; await api.post("/tasks/" + q.task_id + "/retry"); continue;}
            throw new Error("回答已保存，分析服务暂时不可用，请稍后继续面试。");
          }
        }
        if (q?.status === "WAITING_ANSWER" && this.pending) {
          if (retried) throw new Error("网络暂时不可用，录音已保留，恢复网络后可继续面试。");
          retried = true;
          this.apply(row); this.confirmed = true;
          // Retry the exact saved body and key. A lost response must not strand
          // the resumed interview or create a second answer/charge.
          await this.submit(this.pending, true);
          if (!current()) return;
          if (terminal(this.row) || !this.pending) return;
          continue;
        }
        await wait(Math.min(800 + n * 150, 2500));
      }
      if (current()) throw new Error("回答正在处理中，录音已保留，稍后可继续。");
    } catch (error) {if (current()) {this.phase("paused", {error: error.message}); await this.pause().catch(() => {});}}
    finally {if (run === this.recoveryRun) this.recovering = false;}
  }
  async pause() {
    if (this.pausing) return this.pausing;
    this.pausing = this.pauseNow().finally(() => { this.pausing = null; });
    return this.pausing;
  }
  async pauseNow() {
    const transition = this.startTransition;
    this.cancelStart();
    this.closingInterrupted = this.closingPlayback && !this.closed;
    this.closingPlayback = false; this.closingRun = (this.closingRun || 0) + 1;
    this.releaseClosingMedia();
    this.playbackGuard.interrupt();
    this.active = false; this.epoch++; this.answerSequence = (this.answerSequence || 0) + 1; clearTimeout(this.recoveryTimer); this.player.stop();
    videos.setActive(false);
    if (this.stream) this.stream.abort();
    this.phase("paused");
    try {
      if (transition) {
        const row = await transition.catch(() => api.request(this.path()));
        if (this.valid()) this.apply(row);
      }
      const c = await this.stopCapture() || this.interruptedCapture;
      this.interruptedCapture = null;
      if (c) { const draft = await this.persist(c); if (draft) this.pending = draft; }
      if (this.deferredAnswer) {
        const entry = this.deferredAnswer, draft = await entry.promise;
        if (draft) {
          if (this.adoptDeferred(this.row?.current_question)) this.remapDraft(draft, entry.turnId);
          this.pending = draft;
        }
        this.deferredAnswer = null;
      }
    } finally {
      if (this.valid() && this.row?.status === "IN_PROGRESS") this.apply(await api.post(this.path("/pause")));
      this.update({ cameraEnabled: false, cameraReady: false });
      videos.drain().catch(() => {});
    }
  }
  failCapture(error) { this.error(error); this.pause().catch(e => this.error(e)); }
  async finish() {
    if (this.ending) return;
    this.ending = true; this.stopRequested = true;
    const transition = this.startTransition;
    this.cancelStart(); this.epoch++; this.player.stop();
    this.phase("closing", { notice: "正在结束面试，保存当前回答并生成复盘报告。" });
    try {
      if (this.pausing) await deadline(this.pausing, 8000, "暂停操作尚未完成，请稍后再次结束");
      if (transition) {
        const row = await transition.catch(() => api.request(this.path()));
        if (this.valid()) this.apply(row);
      }
      const c = await this.stopCapture();
      let draft = c ? await this.persist(c) : null;
      if (this.working) await deadline(this.workCompletion, 12000, "上一轮回答仍在处理，录音已保留，请稍后再次结束面试");
      const readyBefore = Date.now() + 12000;
      while (this.valid() && ["SUBMITTED", "TRANSCRIBING", "ANALYZING"].includes(this.row?.current_question?.status)) {
        if (Date.now() >= readyBefore) throw new Error("上一轮回答仍在处理，录音已保留，请稍后再次结束面试");
        this.apply(await api.request(this.path(), {timeout: 2500}));
        if (terminal(this.row)) { this.committed(this.row); return; }
        if (this.row.current_question?.status === "FAILED") throw new Error("回答已保留，上一轮分析需要重试后再结束面试");
        if (["SUBMITTED", "TRANSCRIBING", "ANALYZING"].includes(this.row.current_question?.status)) await wait(300);
      }
      if (!this.valid()) return;
      if (terminal(this.row)) { if (!this.closed) { this.active = true; this.committed(this.row); } return; }
      if (["READY", "DRAFT", "PREPARING", "FAILED"].includes(this.row.status)) {
        await api.post(this.path("/cancel")); this.apply({...this.row,status:"CANCELLED"});
        this.active = false; videos.setActive(false); this.phase("cancelled"); this.hooks.finished(this.row); return;
      }
      this.active = true;
      const current = this.row?.current_question;
      draft ||= current && wx.getStorageSync(this.key(current.id));
      if (draft?.awaitingNext) {
        if (current?.turn_no !== draft.awaitingAfterNo + 1) throw new Error("补充录音已保留，正在确认上一轮状态，请稍后再次结束");
        this.remapDraft(draft, current.id);
      }
      if ((draft?.media?.path || draft?.body) && current?.status === "WAITING_ANSWER") {
        if (this.row.status === "PAUSED") this.apply(await api.post(this.path("/resume")));
        if (!draft.body) draft.endSession = true;
        this.pending = draft; this.save(draft); await this.submit(draft);
      }
      if (terminal(this.row)) return;
      await this.finishAfterPending();
    } catch (error) {
      if (!terminal(this.row)) { this.phase("paused", {error: error.message}); await this.pause().catch(() => {}); }
      throw error;
    } finally { this.ending = false; }
  }
  async finishAfterPending() {
    if (this.finishing || terminal(this.row)) return;
    this.finishing = true; this.player.stop(); this.phase("closing");
    try {
      const reason = this.timeExpired ? "TIME_LIMIT" : "USER";
      const result = await api.post(this.path("/finish"), { reason }, { key: api.actionKey("finish-" + this.id, { reason }) });
      const latest = await api.request(this.path(), { timeout: 4500 }).catch(() => null);
      if (!this.valid()) return;
      if (latest && terminal(latest)) this.committed(latest);
      else if (terminal({ status: result?.report_status })) this.committed({ ...this.row, status: result.report_status, closing_message: result.closing_message, closing_audio: result.closing_audio });
      else throw new Error("结束面试状态暂未确认，请重试");
    } catch (error) {
      const latest = await api.request(this.path(), { timeout: 4500 }).catch(() => null);
      if (this.valid() && latest && terminal(latest)) { this.committed(latest); return; }
      this.phase("paused", { error: error.message }); await this.pause().catch(() => {}); throw error;
    }
    finally { this.finishing = false; }
  }
  async playClosing(row) {
    const run = this.closingRun = (this.closingRun || 0) + 1;
    // Release native microphone and camera before the final speech owns playback.
    const c = await this.stopCapture();
    c?.live?.dispose();
    if (c?.video) this.stopVideo(c);
    this.update({ cameraEnabled: false, cameraReady: false });
    if (this.currentClosing(run)) await this.playClosingAudio(row, false, run);
  }
  currentClosing(run) { return this.active && this.valid() && !this.closed && run === this.closingRun; }
  releaseClosingMedia() {
    this.closingDownload?.abort?.(); this.closingDownload = null;
    if (this.closingFile) wx.getFileSystemManager().unlink({ filePath: this.closingFile, fail() {} });
    this.closingFile = null;
  }
  async playClosingAudio(row, refresh, run) {
    if (!this.currentClosing(run)) return;
    this.closingAttempts = (this.closingAttempts || 0) + 1;
    let media = row.closing_audio;
    if (!media?.download_url && !media?.playback_url || refresh) {
      const latest = await api.post(this.path("/closing-audio"), {}, { timeout: 15000 }).catch(() => null);
      if (!this.currentClosing(run)) return;
      if (latest?.closing_message) this.update({ closing: latest.closing_message });
      if (latest?.closing_audio) media = latest.closing_audio;
    }
    const expected = "/api/v1" + this.path("/closing-audio/content");
    if (media?.playback_url === expected && typeof wx.downloadFile === "function") {
      try {
        const token = api.session()?.token;
        const file = await new Promise((resolve, reject) => {
          this.closingDownload = wx.downloadFile({ url: api.absoluteUrl(expected), header: { Authorization: "Bearer " + token }, timeout: 15000,
            success: result => {
              if (result.statusCode === 200 && result.tempFilePath) resolve(result.tempFilePath);
              else { if (result.tempFilePath) wx.getFileSystemManager().unlink({filePath: result.tempFilePath, fail() {}}); reject(new Error("结束语下载失败")); }
            }, fail: reject });
        });
        this.closingDownload = null;
        if (!this.currentClosing(run)) { wx.getFileSystemManager().unlink({filePath: file, fail() {}}); return; }
        this.closingFile = file;
        this.player.play(file, true);
        return;
      } catch (_) { if (!this.currentClosing(run)) return; }
    }
    if (media?.download_url) this.player.play(media.download_url);
    else this.closeReport();
  }
  async closeReport(spoken = false) {
    if (this.closed) return;
    this.closed = true; this.active = false; this.epoch++;
    this.closingRun = (this.closingRun || 0) + 1;
    this.player.stop(); this.releaseClosingMedia();
    videos.setActive(false);
    videos.drain().catch(() => {});
    // A complete audible ending advances afterwards. Preserve reading time when TTS is unavailable.
    await wait(spoken ? 1200 : Math.max(0, 4500 - (Date.now() - (this.closingShownAt || Date.now()))));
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
