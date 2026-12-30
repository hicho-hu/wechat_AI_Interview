const { interviewLifetime } = require("../../utils/lifecycle.js");
const { sharePage } = require("../../utils/sharePage.js");
const sharing = require("../../utils/sharing.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const { authorizeMedia } = require("../../utils/consent.js");
const permissions = require("../../utils/permissions.js");
const { membershipView } = require("../../utils/membership.js");
const { LiveRoom } = require("../../features/conversation/room.js");
const { leaveGuard } = require("../../utils/leaveGuard.js");
const ended = row => row && ["FINISHING", "COMPLETED", "REPORT_FAILED", "CANCELLED"].includes(row.status);
const phases = { preparing: "正在准备首问", ready: "准备开始", paused: "面试已暂停", questioning: "面试官正在提问", listening: "正在聆听，请直接回答", speaking: "正在聆听您的回答", thinking: "我在聆听，您可以继续思考和补充", processing: "正在分析，准备追问", closing: "本次面试结束", cancelled: "面试已取消" };
Page(sharePage({
  data: { loading: true, busy: false, pausing: false, finishing: false, isVip: false, initial: "你", phase: "preparing", phaseLabel: phases.preparing, interview: null, question: null, caption: "", error: "", notice: "", cameraEnabled: false, cameraReady: false, remaining: "", closing: "", permissionIssue: null, avatarUrl: "", bargeEnabled: false, canCompleteAnswer: false, limitReached: false, videoWarning: "", loadingMask: true, loadingText: "正在连接面试", waitingSeconds: 0, statusBarHeight: 24, navBarHeight: 44 },
  onLoad(options) {
    this._alive = true; this._visible = false; this._id = options.id || ""; this._leaveGuard = leaveGuard();
    try {
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync(), menu = wx.getMenuButtonBoundingClientRect?.();
      this._windowWidth = info.windowWidth;
      const statusBarHeight = info.statusBarHeight || 24;
      this.setData({ statusBarHeight, navBarHeight: menu ? Math.max(44, menu.height + 2 * (menu.top - statusBarHeight)) : 44 });
    } catch (_) {}
    this._room = new LiveRoom(this._id, {
      update: value => { if (this._alive) { this.setData({ ...value, ...(value.phase ? { phaseLabel: phases[value.phase] || "连接中" } : {}) }); this.syncUi(); this.renderClock(); } },
      finished: row => { this._leaving = true; this._leaveGuard.set(false); if (this._alive && this._visible) { if (row.status === "CANCELLED") wx.switchTab({url:"/pages/history/index"}); else wx.redirectTo({ url: "/pages/report/index?id=" + encodeURIComponent(row.id) }); } },
    });
  },
  syncUi() {
    if (!this._alive) return;
    const row = this.data.interview, phase = this.data.phase;
    if (this._visible) this._leaveGuard.set(!this._leaving && !!this._id && !!api.session() && (!!row || this.data.loading) && !ended(row) && phase !== "closing");
    const loadingMask = phase !== "closing" && !this.data.finishing && !this.data.error && !this.data.permissionIssue && (this.data.loading || phase === "preparing" || (this.data.busy && !this._room.active));
    const loadingText = this.data.loading ? "正在连接面试" : phase === "preparing" ? "正在生成面试官首问" : phase === "processing" ? "正在分析回答，生成下一问" : "正在连接音视频";
    if (loadingMask && !this._waitingSince) this._waitingSince = Date.now();
    if (!loadingMask) this._waitingSince = 0;
    const waitingSeconds = this._waitingSince ? Math.floor((Date.now() - this._waitingSince) / 1000) : 0;
    if (this.data.loadingMask !== loadingMask || this.data.loadingText !== loadingText || this.data.waitingSeconds !== waitingSeconds) this.setData({ loadingMask, loadingText, waitingSeconds });
  },
  async onShow() {
    this._visible = true;
    if (!api.ensureLogin()) { this._leaveGuard.set(false); this.setData({ loading: false }); return; }
    this.syncUi();
    if (this._hiding) await this._hiding;
    try {
      await this._room.load();
      api.request("/users/me").then(user => { if (this._alive) this.setData({ avatarUrl: api.absoluteUrl(user.avatar_url), initial: (user.nickname || "你").slice(0,1), ...membershipView(user) }); }).catch(() => {});
    } catch (e) { if (this._alive) this.setData({ error: e.message }); }
    finally { if (this._alive) { this.setData({ loading: false }); this.syncUi(); } }
    clearInterval(this._clock); this._clock = setInterval(() => this.tick(), 1000);
    if (wx.setKeepScreenOn) wx.setKeepScreenOn({ keepScreenOn: true, fail() {} });
  },
  onHide() {
    this.cancelConnecting();
    this._visible = false; clearInterval(this._clock);
    this._hiding = this._room.pause().catch(e => { if (this._alive) { this.setData({ error: e.message }); this.syncUi(); } });
    this.setData({ cameraEnabled: false, cameraReady: false });
    if (wx.setKeepScreenOn) wx.setKeepScreenOn({ keepScreenOn: false, fail() {} });
  },
  onUnload() { this._leaveGuard.set(false); this._visible = false; this._alive = false; clearInterval(this._clock); clearTimeout(this._cameraTimer); this._room.dispose().catch(() => {}); },
  tick() {
    if (!this._alive || this._ticking) return;
    this._ticking = true;
    try {
      this.syncUi();
      this._room?.checkIdle();
      const remaining = this.renderClock(), room = this._room;
      if (remaining != null && remaining <= 0 && room.active && !room.timeExpired) { room.timeExpired = true; room.finish().catch(e => { if (this._alive) { this.setData({ error: e.message }); this.syncUi(); } }); }
    } finally { this._ticking = false; }
  },
  renderClock() {
    if (!this._alive) return null;
    const room = this._room, row = room?.row;
    if (!row?.config) return;
    const elapsed = (row.elapsed_seconds || 0) + (row.status === "IN_PROGRESS" ? (Date.now() - room.synced) / 1000 : 0);
    const lifetime = interviewLifetime(row);
    if (this.data.lifetimeText !== lifetime.lifetimeText) this.setData({lifetimeText: lifetime.lifetimeText});
    if (lifetime.lifetimeExpired && !ended(row) && !this._checkingExpiry) {
      this._checkingExpiry = true;
      this._room.load().catch(error => this.setData({error: error.message})).finally(() => {this._checkingExpiry = false;});
    }
    const remaining = Math.min(row.config.duration_minutes * 60 - elapsed, lifetime.lifetimeRemaining ?? Infinity);
    const value = ui.clock(remaining); if (value !== this.data.remaining) this.setData({ remaining: value });
    return remaining;
  },
  async start() {
    if (this.data.busy || this.data.loadingMask || this.data.pausing || this.data.finishing) return;
    const sequence = this._startSequence = (this._startSequence || 0) + 1;
    const current = () => this._alive && this._visible && sequence === this._startSequence;
    this.setData({ busy: true, error: "", permissionIssue: null, notice: "" }); this.syncUi();
    try {
      if (this.data.interview.status === "FAILED") { await this._room.retryPreparation(); return; }
      await authorizeMedia(this.data.interview.mode);
      if (!current()) return;
      if (this.data.interview.mode === "VIDEO") {
        this.setData({ cameraEnabled: true });
        await new Promise((resolve, reject) => {
          if (this.data.cameraReady) resolve();
          else { this._cameraResolve = resolve; this._cameraReject = reject; this._cameraTimer = setTimeout(() => reject(new Error("摄像头启动超时，请检查权限后重试")), 10000); }
        });
      }
      if (current()) await this._room.start(this.data.interview.mode === "VIDEO" ? wx.createCameraContext() : null);
    } catch (e) { if (current()) this.setData({ error: e.isNativePermissionError ? "" : e.message, permissionIssue: permissions.issue(e) }); }
    finally { if (sequence === this._startSequence) { clearTimeout(this._cameraTimer); this._cameraResolve = null; this._cameraReject = null; if (this._alive) { this.setData({ busy: false, ...(!this._room.active ? { cameraEnabled: false, cameraReady: false } : {}) }); this.syncUi(); } } }
  },
  cancelConnecting() {
    this._startSequence = (this._startSequence || 0) + 1;
    this._room?.cancelStart(); clearTimeout(this._cameraTimer);
    this._cameraReject?.(new Error("连接已取消")); this._cameraResolve = null; this._cameraReject = null;
    if (this._alive) this.setData({busy: false});
  },
  cameraReady() { if (!this._alive || !this._visible || !this.data.cameraEnabled) return; this.setData({ cameraReady: true }); if (this._cameraResolve) this._cameraResolve(); },
  cameraError(event) {
    const error = permissions.nativeFailure(event.detail || {}, { apiName: "camera", scope: "scope.camera" });
    if (this._cameraReject) this._cameraReject(error);
    if (this._room.active) { this._room.videoFailed(error); this.setData({ cameraReady: false }); return; }
    this._room.failCapture(error); this.setData({ cameraReady: false, permissionIssue: permissions.issue(error) }); this.syncUi();
  },
  async completeAnswer() {
    if (this.data.busy || this.data.pausing || this.data.finishing || !this.data.canCompleteAnswer) return;
    try { await this._room.completeAnswer(); }
    catch (e) { if (this._alive) this.setData({error: e.message}); }
  },
  async pause() { if (this.data.pausing || this.data.finishing) return; this.cancelConnecting(); this.setData({pausing: true}); try { await this._room.pause(); } catch (e) { this.setData({ error: e.message }); } finally { if (this._alive) {this.setData({pausing: false});this.syncUi();} } },
  async finish() {
    if (this.data.finishing || !await ui.confirm("结束本次面试？", "会保存已完成的回答和当前有效录音，并生成复盘报告。", "结束面试")) return;
    this.cancelConnecting(); this.setData({finishing: true, error: ""}); this.syncUi();
    try { await this._room.finish(); } catch (e) { this.setData({ error: e.message }); } finally { if (this._alive) {this.setData({finishing: false});this.syncUi();} }
  },
  async back() {
    if (this._leaving || this._backPending) return;
    this._backPending = true;
    try {
      const unfinished = !!this._id && !ended(this.data.interview);
      if (unfinished && !await ui.confirm("离开当前面试？", "离开当前页面将暂停面试，已记录的回答会保留。确定离开吗？", "暂停离开", "继续面试")) return;
      this._leaving = true; this._leaveGuard.set(false); this.cancelConnecting();
      try {
        await this._room.pause();
        const pages = getCurrentPages();
        if (pages.length > 1) wx.navigateBack({delta: 1});
        else wx.switchTab({url: "/pages/home/index"});
      } catch (error) {this._leaving = false; this.setData({error: error.message}); this.syncUi();}
    } finally {this._backPending = false;}
  },
  leaveTouchStart(event) {
    const touch = event.touches?.[0];
    if (touch) this._leaveTouch = {x: touch.clientX, y: touch.clientY};
  },
  leaveTouchEnd(event) {
    const start = this._leaveTouch, end = event.changedTouches?.[0]; this._leaveTouch = null;
    if (!start || !end || this._leavePrompt || (start.x > 32 && start.x < (this._windowWidth || 375) - 32)) return;
    if (Math.abs(end.clientX - start.x) < 90 || Math.abs(end.clientY - start.y) > 45) return;
    this._leavePrompt = this.back().finally(() => {this._leavePrompt = null;});
  },
  interrupt() { this._room.interruptQuestion(); },
  replayQuestion() { this._room.replayQuestion().catch(error => { if (this._alive) this.setData({ error: error.message }); }); },
  async continueThinking() { try { await this._room.continueThinking(); } catch (e) { if (this._alive) {this.setData({error: e.message});this.syncUi();} } },
  skipQuestion() { this._room.skipQuestion().catch(e => { this.setData({error: e.message}); this.syncUi(); }); },
  blockTouch() {},
  async settings() { try { await permissions.openPermissionSettings(this.data.permissionIssue); } catch (e) { api.showError(e); } },
  async refresh() { this.setData({ error: "", loading: true }); this.syncUi(); try { await this._room.load(); } catch (e) { this.setData({ error: e.message }); } finally { this.setData({ loading: false }); this.syncUi(); } },
  shareQuestion() { const row = this.data.interview, question = this.data.question; if (row && question && !this.data.loadingMask) sharing.create("CHALLENGE", { interview: row.id, turn: question.id }); },
  askFriend() { const row = this.data.interview, question = this.data.question; if (row && question && !this.data.loadingMask) sharing.create("HELP", { interview: row.id, turn: question.id }); },
}));
