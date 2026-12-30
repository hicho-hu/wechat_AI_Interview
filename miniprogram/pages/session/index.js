const { sharePage } = require("../../utils/sharePage.js");
const { leaveGuard } = require("../../utils/leaveGuard.js");
const sharing = require("../../utils/sharing.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const { upload } = require("../../utils/upload.js");
const { authorizeMedia } = require("../../utils/consent.js");
const { closingMessage } = require("../../features/conversation/closing.js");
const permissions = require("../../utils/permissions.js");
Page(sharePage({
  data: {
    id: "",
    interview: null,
    question: null,
    loading: true,
    busy: false,
    error: "",
    permissionIssue: null,
    processing: false,
    taskFailed: false,
    text: "",
    inputMode: "TEXT",
    recording: false,
    recordingTime: "00:00",
    media: null,
    playing: false,
    elapsed: "00:00",
    remaining: "",
    timeExpired: false,
    previous: [],
    showPrevious: false,
    cameraReady: false,
    closingMessage: "",
    statusBarHeight: 24, navBarHeight: 44,
  },
  onLoad(options) {
    this._alive = true;
    this._leaveGuard = leaveGuard();
    try {
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync(), menu = wx.getMenuButtonBoundingClientRect?.();
      this._windowWidth = info.windowWidth;
      const statusBarHeight = info.statusBarHeight || 24;
      this.setData({statusBarHeight, navBarHeight: menu ? Math.max(44, menu.height + 2 * (menu.top - statusBarHeight)) : 44});
    } catch (_) {}
    this._visible = false;
    this.setData({ id: options.id || "" });
    this._audio = wx.createInnerAudioContext();
    this._audio.obeyMuteSwitch = false;
    this._audio.onEnded(() => this.safeSet({ playing: false }));
    this._audio.onError(() => {
      this.safeSet({ playing: false });
      api.showError(new Error("音频暂时无法播放，可直接阅读问题"));
    });
    this._recorder = wx.getRecorderManager();
    this._onStart = () => {
      this._startingRecord = false;
      this._recordAt ||= Date.now();
      this.safeSet({ recording: true, recordingTime: ui.clock((Date.now() - this._recordAt) / 1000) });
    };
    this._onStop = (r) => {
      this._startingRecord = false;
      const renew = this._continuousRecording && r.duration >= 55000;
      if (!renew) this._continuousRecording = false;
      this._segmentSave = (r.tempFilePath ? this.saveMedia(r.tempFilePath, r.duration, "AUDIO") : Promise.resolve())
        .then(() => { if (renew && this._continuousRecording && this._alive && this._visible) this.startNativeSegment(); else this.safeSet({recording: false}); })
        .catch(error => {this._continuousRecording = false; this.safeSet({recording: false, error: error.message});});
    };
    this._onRecordError = (error) => {
      this._continuousRecording = false;
      this._startingRecord = false;
      this.safeSet({
        recording: false,
        permissionIssue: permissions.issue(
          permissions.nativeFailure(error, {
            apiName: "RecorderManager.start",
            scope: "scope.record",
          }),
        ),
      });
    };
    this._recorder.onStart(this._onStart);
    this._recorder.onStop(this._onStop);
    this._recorder.onError(this._onRecordError);
  },
  async onShow() {
    this._visible = true;
    if (!api.ensureLogin()) {
      this.setData({ loading: false });
      return;
    }
    this._leaveGuard.set(true);
    if (this._pausePromise) await this._pausePromise;
    await this.refresh();
    if (this._visible && this._alive)
      this._clockTimer = setInterval(() => this.tick(), 1000);
  },
  onHide() {
    this._visible = false;
    this.safeSet({ cameraReady: false });
    clearTimeout(this._pollTimer);
    clearInterval(this._clockTimer);
    clearTimeout(this._closingTimer);
    this.stopAudio();
    this.stopRecording();
    if (
      this.data.interview &&
      this.data.interview.status === "IN_PROGRESS" &&
      !this.data.busy
    ) {
      this._pausePromise = api
        .post("/interviews/" + this.data.id + "/pause")
        .then((row) => this.apply(row))
        .catch(() => {})
        .finally(() => {
          this._pausePromise = null;
        });
    }
  },
  onUnload() {
    this._leaveGuard.set(false);
    this._alive = false;
    this._visible = false;
    clearTimeout(this._pollTimer);
    clearInterval(this._clockTimer);
    clearTimeout(this._closingTimer);
    this._audio.destroy();
    this._recorder.offStart(this._onStart);
    this._recorder.offError(this._onRecordError);
    // Keep a pending stop callback long enough to persist an interrupted recording.
    if (this.data.recording || this._startingRecord)
      setTimeout(() => this._recorder.offStop(this._onStop), 2000);
    else this._recorder.offStop(this._onStop);
  },
  async back() {
    if (this._backPending) return;
    this._backPending = true;
    try {
      const unfinished = !!this.data.id && !["FINISHING", "COMPLETED", "REPORT_FAILED", "CANCELLED"].includes(this.data.interview?.status);
      if (unfinished && !await ui.confirm("离开当前面试？", "离开当前页面将暂停面试，已记录的回答会保留。确定离开吗？", "暂停离开", "继续面试")) return;
      this.stopRecording();
      if (this._segmentSave) await this._segmentSave;
      this.saveDraft();
      if (this.data.interview?.status === "IN_PROGRESS") this.apply(await api.post("/interviews/" + this.data.id + "/pause"));
      this._leaving = true; this._leaveGuard.set(false);
      wx.navigateBack({delta: 1, fail: () => wx.switchTab({url: "/pages/history/index"})});
    } catch (error) {this._leaving = false; api.showError(error);}
    finally {this._backPending = false;}
  },
  leaveTouchStart(event) {const touch = event.touches?.[0]; if (touch) this._leaveTouch = {x: touch.clientX, y: touch.clientY};},
  leaveTouchEnd(event) {
    const start = this._leaveTouch, end = event.changedTouches?.[0]; this._leaveTouch = null;
    if (!start || !end || (start.x > 32 && start.x < (this._windowWidth || 375) - 32)) return;
    if (Math.abs(end.clientX - start.x) >= 90 && Math.abs(end.clientY - start.y) <= 45) this.back();
  },
  safeSet(value) {
    if (this._alive) this.setData(value);
  },
  async refresh() {
    if (this._refreshing || !this._alive || !this._visible) return;
    this._refreshing = true;
    clearTimeout(this._pollTimer);
    let delay = 15000;
    try {
      const row = await api.request(
        "/interviews/" + encodeURIComponent(this.data.id),
      );
      if (!this._alive) return;
      if (row.mode !== "TEXT" && !["FINISHING", "COMPLETED", "REPORT_FAILED"].includes(row.status)) {
        this._visible = false;
        wx.redirectTo({ url: "/pages/conversation/index?id=" + encodeURIComponent(row.id) });
        return;
      }
      const previous = this.data.interview;
      if (["FINISHING", "COMPLETED", "REPORT_FAILED"].includes(row.status)) {
        if (this.data.closingMessage || ["IN_PROGRESS", "PAUSED"].includes(previous?.status)) this.showClosing(row);
        else this.viewReport();
        return;
      }
      this.apply(row);
      if (
        row.current_question &&
        row.current_question.status !== "WAITING_ANSWER" &&
        row.current_question.task_id
      ) {
        const task = await api.request(
          "/tasks/" + row.current_question.task_id,
        );
        this.safeSet({
          taskFailed: task.status === "FAILED",
          error:
            task.status === "FAILED"
              ? "回答分析暂未完成，已提交的回答仍然保留。请重试分析。"
              : "",
        });
      }
      delay =
        ["PREPARING", "DRAFT"].includes(row.status) || this.data.processing
          ? 3500
          : 15000;
    } catch (e) {
      this.safeSet({ error: e.message });
      delay = 8000;
    } finally {
      this._refreshing = false;
      this.safeSet({ loading: false });
      if (this._alive && this._visible)
        this._pollTimer = setTimeout(() => this.refresh(), delay);
    }
  },
  apply(row) {
    if (this._visible) this._leaveGuard.set(!this._leaving && ["IN_PROGRESS", "PAUSED", "READY", "PREPARING", "DRAFT"].includes(row.status));
    const question = row.current_question;
    const changed =
      !this.data.question ||
      (question && this.data.question.id !== question.id);
    this._elapsed = row.elapsed_seconds || 0;
    this._syncedAt = Date.now();
    this.safeSet({
      interview: ui.interviewView(row),
      question,
      processing:
        !!question &&
        question.status !== "WAITING_ANSWER" &&
        row.status === "IN_PROGRESS",
      error: "",
      ...(row.status !== "IN_PROGRESS" ? { cameraReady: false } : {}),
    });
    if (changed && question) {
      this.stopAudio();
      if (this._draftKey) this.clearDraft(this._draftKey);
      this._draftKey = "interviewer.answer." + row.id + "." + question.id;
      const draft = wx.getStorageSync(this._draftKey) || {};
      this.safeSet({
        text: draft.text || "",
        media: draft.media || null,
        inputMode: draft.inputMode || (row.mode === "TEXT" ? "TEXT" : row.mode),
        taskFailed: false,
      });
      this.loadTurns();
    }
    this.tick();
  },
  tick() {
    if (!this.data.interview) return;
    const row = this.data.interview;
    const elapsed =
      this._elapsed +
      (row.status === "IN_PROGRESS" ? (Date.now() - this._syncedAt) / 1000 : 0);
    const left = row.config.duration_minutes * 60 - elapsed;
    this.safeSet({
      elapsed: ui.clock(elapsed),
      remaining: ui.clock(left),
      timeExpired: left <= 0,
      ...(this.data.recording
        ? { recordingTime: ui.clock((Date.now() - this._recordAt) / 1000) }
        : {}),
    });
  },
  async loadTurns() {
    try {
      const data = await api.request("/interviews/" + this.data.id + "/turns");
      this.safeSet({
        previous: data.items.filter((t) => t.status === "COMPLETED"),
      });
    } catch (_) {
      /* Current question stays usable. */
    }
  },
  input(e) {
    this.setData({ text: e.detail.value });
    this.saveDraft();
  },
  saveDraft() {
    if (this._draftKey)
      wx.setStorageSync(this._draftKey, {
        text: this.data.text,
        media: this.data.media,
        inputMode: this.data.inputMode,
      });
  },
  clearDraft(key) {
    const draft = wx.getStorageSync(key);
    if (draft && draft.media && draft.media.path)
      wx.getFileSystemManager().unlink({
        filePath: draft.media.path,
        fail() {},
      });
    wx.removeStorageSync(key);
  },
  togglePrevious() {
    this.setData({ showPrevious: !this.data.showPrevious });
  },
  async start() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: "", permissionIssue: null });
    try {
      await authorizeMedia(this.data.interview.mode);
      if (!this._alive || !this._visible) return;
      this.apply(await api.post("/interviews/" + this.data.id + "/start"));
    } catch (e) {
      this.safeSet({
        error: e.isNativePermissionError ? "" : e.message,
        permissionIssue: permissions.issue(e),
      });
    } finally {
      this.safeSet({ busy: false });
    }
  },
  async togglePause() {
    if (this.data.busy || this.data.recording) return;
    this.setData({ busy: true, error: "" });
    this.stopAudio();
    try {
      this.apply(
        await api.post(
          "/interviews/" +
            this.data.id +
            (this.data.interview.status === "PAUSED" ? "/resume" : "/pause"),
        ),
      );
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
      this.refresh();
    }
  },
  setInputMode() {
    if (this.data.recording || this._startingRecord || this.data.busy) return;
    this.stopAudio();
    this.setData({
      inputMode:
        this.data.inputMode === "TEXT" ? this.data.interview.mode : "TEXT",
      cameraReady: false,
      permissionIssue: null,
    });
    this.saveDraft();
  },
  cameraReady() {
    this.safeSet({
      cameraReady: true,
      ...(this.data.permissionIssue &&
      this.data.permissionIssue.scope === "scope.camera"
        ? { permissionIssue: null }
        : {}),
    });
  },
  cameraError(event) {
    this.safeSet({
      cameraReady: false,
      permissionIssue: permissions.issue(
        permissions.nativeFailure(event && event.detail, {
          apiName: "camera",
          scope: "scope.camera",
        }),
      ),
    });
  },
  async settings() {
    try {
      const resolved = await permissions.openPermissionSettings(
        this.data.permissionIssue,
      );
      if (resolved && this._alive) {
        this.setData({ permissionIssue: null });
        wx.showToast({ title: "权限已更新，请重新尝试录制", icon: "none" });
      }
    } catch (error) {
      api.showError(error);
    }
  },
  async record() {
    if (this.data.recording) {
      this.stopRecording();
      return;
    }
    if (this._startingRecord || this.data.busy || this.data.media) return;
    this._startingRecord = true;
    this.stopAudio();
    this.setData({ error: "", permissionIssue: null });
    try {
      await authorizeMedia(this.data.inputMode);
      if (
        !this._alive ||
        !this._visible ||
        this.data.interview.status !== "IN_PROGRESS"
      ) {
        this._startingRecord = false;
        return;
      }
      this._recordTurn = this.data.question.id;
      this._recordDraftKey = this._draftKey;
      this._continuousRecording = true;
      this._recordAt = Date.now();
      this._recordingSegments = [];
      if (this.data.inputMode === "VIDEO") {
        if (!this.data.cameraReady) throw new Error("摄像头正在准备，请稍候");
        this._camera = wx.createCameraContext();
      }
      this.startNativeSegment();
    } catch (e) {
      this._startingRecord = false;
      this.safeSet({
        error: e.isNativePermissionError ? "" : e.message,
        permissionIssue: permissions.issue(e),
      });
    }
  },
  startNativeSegment() {
    this._segmentAt = Date.now();
    if (this.data.inputMode === "VIDEO") this._camera.startRecord({
      timeout: 60, timeoutCallback: result => this.videoStopped(result),
      success: () => {this._startingRecord = false; this.safeSet({recording: true});},
      fail: error => {this._continuousRecording = false; this._startingRecord = false; this.safeSet({recording: false, permissionIssue: permissions.issue(permissions.nativeFailure(error, {apiName: "CameraContext.startRecord", scope: "scope.camera"}))});},
    });
    else this._recorder.start({duration: 60000, sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000, format: "mp3"});
  },
  stopRecording() {
    this._continuousRecording = false;
    if (!this.data.recording && !this._startingRecord) return;
    if (this.data.inputMode === "VIDEO" && this._camera)
      this._camera.stopRecord({
        success: (r) => this.videoStopped(r),
        fail: () => this.safeSet({ recording: false }),
      });
    else this._recorder.stop();
  },
  videoStopped(result) {
    this._startingRecord = false;
    const elapsed = Date.now() - this._segmentAt;
    const renew = this._continuousRecording && elapsed >= 55000;
    if (!renew) this._continuousRecording = false;
    if (!result.tempVideoPath) {this.safeSet({recording: false}); return;}
    this._segmentSave = new Promise(resolve => wx.getVideoInfo({src: result.tempVideoPath,
      success: info => resolve(Math.round(info.duration * 1000)), fail: () => resolve(elapsed)}))
      .then(duration => this.saveMedia(result.tempVideoPath, duration, "VIDEO"))
      .then(() => {if (renew && this._continuousRecording && this._alive && this._visible) this.startNativeSegment(); else this.safeSet({recording: false});})
      .catch(error => {this._continuousRecording = false; this.safeSet({recording: false, error: error.message});});
  },
  async saveMedia(path, duration, type) {
    const key = this._recordDraftKey;
    const turnId = this._recordTurn;
    if (!duration || duration < 500) {
      api.showError(new Error("录制时间太短，请重新回答"));
      return;
    }
    const saved = await new Promise((resolve) =>
      wx.getFileSystemManager().saveFile({
        tempFilePath: path,
        success: (r) => resolve(r.savedFilePath),
        fail: () => resolve(path),
      }),
    );
    const segment = {path: saved, duration, type, turnId};
    this._recordingSegments ||= [];
    this._recordingSegments.push(segment);
    const segments = this._recordingSegments.slice();
    const total = segments.reduce((sum, part) => sum + part.duration, 0);
    const media = {...segments[0], duration: total, segments, label: ui.clock(total / 1000)};
    const draft = wx.getStorageSync(key) || {};
    wx.setStorageSync(key, { ...draft, media });
    if (this._alive && this.data.question && this.data.question.id === turnId)
      this.setData({ media });
  },
  discardMedia() {
    if (this.data.busy) return;
    this.stopAudio();
    if (this.data.media)
      wx.getFileSystemManager().unlink({
        filePath: this.data.media.path,
        fail() {},
      });
    this.setData({ media: null });
    this.saveDraft();
  },
  playQuestion() {
    const audio = this.data.question && this.data.question.question_audio;
    if (audio && audio.download_url)
      this.play(api.absoluteUrl(audio.download_url));
  },
  playAnswer() {
    if (this.data.media) this.play(this.data.media.path);
  },
  play(src) {
    if (this.data.playing) {
      this.stopAudio();
      return;
    }
    this._audio.src = src;
    this._audio.play();
    this.setData({ playing: true });
  },
  stopAudio() {
    if (this._audio) this._audio.stop();
    this.safeSet({ playing: false });
  },
  async submit() {
    if (this.data.busy || this.data.recording || this.data.processing) return;
    const text = this.data.text.trim();
    const media = this.data.media;
    if (this.data.inputMode === "TEXT" ? !text : !media) {
      api.showError(new Error("请先完成你的回答"));
      return;
    }
    const turn = this.data.question;
    if (!turn || turn.status !== "WAITING_ANSWER") {
      this.refresh();
      return;
    }
    this.setData({ busy: true, error: "" });
    this.stopAudio();
    try {
      let payload;
      if (this.data.inputMode === "TEXT") payload = { text };
      else {
        const parts = media.segments?.length ? media.segments : [media];
        for (const part of parts) {
          if (part.assetId) continue;
          const ticket = await upload(part.path, {filename: "answer-" + turn.id + (part.type === "VIDEO" ? ".mp4" : ".mp3"),
            content_type: part.type === "VIDEO" ? "video/mp4" : "audio/mpeg", media_type: part.type,
            interview_id: this.data.id, turn_id: turn.id, duration_ms: part.duration});
          part.assetId = ticket.asset_id;
          this.setData({media}); this.saveDraft();
        }
        payload = {...(parts.length > 1 ? {asset_ids: parts.map(part => part.assetId)} : {asset_id: parts[0].assetId}), client_duration_ms: media.duration};
      }
      await api.post(
        "/interviews/" + this.data.id + "/turns/" + turn.id + "/submit",
        payload,
        { key: api.actionKey("answer-" + turn.id, payload) },
      );
      this.setData({ processing: true });
      await this.refresh();
    } catch (e) {
      if (
        ["INTERVIEW_ALREADY_SUBMITTED", "INTERVIEW_NOT_CURRENT_TURN"].includes(
          e.code,
        )
      )
        await this.refresh();
      else this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  async retry() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: "" });
    try {
      const q = this.data.question;
      await api.post(
        this.data.taskFailed && q && q.task_id
          ? "/tasks/" + q.task_id + "/retry"
          : "/interviews/" + this.data.id + "/retry",
      );
      this.setData({ taskFailed: false });
      await this.refresh();
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  async finish() {
    if (
      this.data.busy ||
      this.data.recording ||
      (this.data.processing && !this.data.taskFailed)
    )
      return;
    if (
      !(await ui.confirm(
        "结束本次面试？",
        "系统将根据已提交的回答生成点评报告。当前未提交的回答不会计入报告。",
        "生成报告",
      ))
    )
      return;
    this.setData({ busy: true, error: "" });
    this.stopAudio();
    try {
      const result = await api.post(
        "/interviews/" + this.data.id + "/finish",
        { reason: "USER" },
        { key: api.actionKey("finish-" + this.data.id, { reason: "USER" }) },
      );
      this.showClosing({ ...this.data.interview, status: result.report_status || "FINISHING", closing_message: result.closing_message });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  showClosing(row) {
    if (!this._alive || this._reportOpened) return;
    this.stopAudio(); this._leaveGuard.set(false);
    this.safeSet({ interview: ui.interviewView(row), question: null, loading: false, closingMessage: row.closing_message || closingMessage(row.config?.language) });
    clearTimeout(this._closingTimer);
    if (this._visible) this._closingTimer = setTimeout(() => this.viewReport(), 4500);
  },
  viewReport() {
    if (!this._alive || this._reportOpened) return;
    this._reportOpened = true; this._visible = false; this._leaveGuard.set(false);
    clearTimeout(this._closingTimer);
    wx.redirectTo({ url: "/pages/report/index?id=" + encodeURIComponent(this.data.id) });
  },
  async cancel() {
    if (
      this.data.busy ||
      !(await ui.confirm(
        "取消这场准备？",
        "尚未开始的面试会释放预占次数。",
        "取消面试",
      ))
    )
      return;
    this.setData({ busy: true });
    try {
      await api.post("/interviews/" + this.data.id + "/cancel");
      wx.switchTab({ url: "/pages/history/index" });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  shareQuestion() {
    const row = this.data.interview, question = this.data.question;
    if (row && question) sharing.create("CHALLENGE", { interview: row.id, turn: question.id });
  },
  askFriend() {
    const row = this.data.interview, question = this.data.question;
    if (row && question) sharing.create("HELP", { interview: row.id, turn: question.id });
  },
}));
