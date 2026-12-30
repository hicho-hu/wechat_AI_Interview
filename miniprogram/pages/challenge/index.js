const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js"),
  ui = require("../../utils/ui.js"),
  { leaveGuard } = require("../../utils/leaveGuard.js"),
  { PracticeVoice } = require("../../features/practice/voice.js"),
  { PracticeQuestionAudio } = require("../../features/practice/questionAudio.js"),
  { membershipView } = require("../../utils/membership.js"),
  { practiceClosingMessage } = require("../../features/conversation/closing.js");
Page(sharePage({
  data: {
    loading: true,
    session: null,
    text: "",
    busy: false,
    error: "",
    current: null,
    isBank: false,
    recording: false,
    voiceBusy: false,
    voiceError: "",
    recordSeconds: 0,
    voiceCaption: "",
    voiceNotice: "",
    voiceTranscript: "",
    voiceRetryable: false,
    closingMessage: "",
    showRecorder: false,
    playing: 0,
    audioLoading: 0,
    tab: "overview",
    explanation: null,
    explanationBusy: false,
    explanationError: "",
    isVip: false,
    avatarUrl: "",
    initial: "你",
  },
  onLoad(options) {
    this._alive = true;
    this.id = options.id || "";
    this.kind = options.kind === "bank" ? "bank" : "share";
    this.owner = api.session()?.user.uid;
    this._leaveGuard = leaveGuard();
    this.setData({ isBank: this.kind === "bank" });
    if (this.kind === "bank") {
      this.voice = new PracticeVoice(
        (value) => this.safe(value),
        (text, round) => this.appendVoice(text, round),
      );
      this.audio = new PracticeQuestionAudio(this.id, (value) => this.safe(value));
    }
  },
  path(suffix = "") {
    return (
      (this.kind === "bank"
        ? "/question-practice/sessions/"
        : "/share-challenges/") +
      encodeURIComponent(this.id) +
      suffix
    );
  },
  valid() {
    return this._alive && api.session()?.user.uid === this.owner;
  },
  safe(value) {
    if (this.valid()) this.setData(value);
  },
  async onShow() {
    this._visible = true;
    if (api.ensureLogin()) {
      if (this.owner !== api.session().user.uid) {
        this.owner = api.session().user.uid;
        this.safe({ text: "", session: null, current: null });
      }
      const user = api.session().user;
      this.safe({
        ...membershipView(user),
        avatarUrl: api.absoluteUrl(user.avatar_url),
        initial: (user.nickname || "你").slice(0, 1),
      });
      if (this._suspending) await this._suspending;
      await Promise.all([this.load(), this.refreshProfile()]);
    }
  },
  async refreshProfile() {
    try {
      const user = await api.request("/users/me");
      if (this.valid()) {
        api.updateUser(user);
        this.safe({
          ...membershipView(user),
          avatarUrl: api.absoluteUrl(user.avatar_url),
          initial: (user.nickname || "你").slice(0, 1),
        });
      }
    } catch (_) {}
  },
  onHide() {
    this._visible = false;
    clearTimeout(this.timer);
    clearTimeout(this.explanationTimer);
    this._suspending = this.voice?.suspend().catch(error => this.safe({ voiceError: error.message }));
    this.audio?.stop();
    this.safe({ showRecorder: false, playing: 0 });
    this.save();
    this._leaveGuard.set(false);
  },
  onUnload() {
    this._alive = false;
    this._visible = false;
    clearTimeout(this.timer);
    clearTimeout(this.explanationTimer);
    this.voice?.dispose();
    this.audio?.destroy();
    this._leaveGuard.set(false);
  },
  key() {
    return "interviewer.answer.challenge." + this.owner + "." + this.id;
  },
  save() {
    if (!this.valid()) return;
    if (!this.data.current) { wx.removeStorageSync(this.key()); return; }
    wx.setStorageSync(this.key(), { text: this.data.text, transcript: this.data.voiceTranscript, round: this.data.current.round_no });
  },
  applySession(session, completedHere = false) {
    if (!this.valid()) return;
    clearTimeout(this.timer);
    const previous = this.data.session;
    const open = session.status === "IN_PROGRESS";
    const current = open ? session.rounds.find(round => round.answer == null) || null : null;
    const draft = wx.getStorageSync(this.key());
    const changed = current?.round_no !== this.data.current?.round_no;
    const closed = ["FINISHING", "COMPLETED", "REPORT_FAILED"].includes(session.status);
    if (changed && this.data.current) this.voice?.cancel();
    this.setData({ session, current, closingMessage: this.data.isBank && closed ? session.closing_message || practiceClosingMessage : "",
      ...(draft?.round === current?.round_no && current ? { text: draft.text || "", voiceTranscript: draft.transcript || "" } : changed || !current ? { text: "", voiceTranscript: "" } : {}),
    });
    if (!current) wx.removeStorageSync(this.key());
    this._leaveGuard.set(open && this._visible);
    if (current && this._visible) this.voice?.restore(this.id, current.round_no);
    if (session.status === "FINISHING" && this._visible) this.timer = setTimeout(() => this.load(), 1800);
    if (this.data.isBank && closed && this._visible && (completedHere || previous?.status === "IN_PROGRESS") && !this.closingAnnounced) {
      this.closingAnnounced = true;
      void this.audio?.toggle("closing");
    }
  },
  async load() {
    clearTimeout(this.timer);
    const sequence = this.loadSequence = (this.loadSequence || 0) + 1;
    try {
      const session = await api.request(this.path());
      if (this.valid() && sequence === this.loadSequence) this.applySession(session);
    } catch (error) { if (sequence === this.loadSequence) this.safe({ error: error.message }); }
    finally { if (sequence === this.loadSequence) this.safe({ loading: false }); }
  },
  input(event) {
    this.safe({ text: (event.detail.value || "").slice(0, 100000) });
    this.save();
  },
  async submit(event) {
    if (
      this.data.busy ||
      this.data.voiceBusy ||
      this.data.voiceRetryable ||
      this.data.voiceTranscript ||
      this.data.recording ||
      !this.data.text.trim() ||
      !this.data.current
    )
      return;
    const body = {
      round_no: this.data.current.round_no,
      text: this.data.text.trim(),
      mode: "TEXT",
      end_session: event?.currentTarget?.dataset?.end === "yes",
    };
    this.safe({ busy: true, error: "" });
    this.audio?.stop();
    try {
      const session = await api.post(this.path("/answers"), body, {
        key: api.actionKey(
          "challenge-answer-" + this.owner + "-" + this.id,
          body,
        ),
        timeout: 180000,
      });
      if (!this.valid()) return;
      this.loadSequence = (this.loadSequence || 0) + 1;
      wx.removeStorageSync(this.key());
      this.applySession(session, true);
    } catch (error) {
      this.safe({ error: error.message });
      if (this.valid()) await this.load();
    } finally {
      this.safe({ busy: false });
    }
  },
  async finish() {
    if (
      this.data.busy ||
      this.data.voiceBusy ||
      this.data.voiceRetryable ||
      this.data.voiceTranscript ||
      this.data.recording ||
      (!this.data.text.trim() && !this.data.session?.rounds?.some(round => round.answer)) ||
      !(await ui.confirm(
        "结束本题作答？",
        "将根据已提交及当前输入的回答生成复盘报告。",
      ))
    )
      return;
    if (this.data.text.trim()) {
      await this.submit({ currentTarget: { dataset: { end: "yes" } } });
      return;
    }
    this.safe({ busy: true, error: "" });
    this.audio?.stop();
    try {
      const session = await api.post(
        this.path("/finish"),
        {},
        {
          key: api.actionKey("challenge-finish-" + this.owner + "-" + this.id), timeout: 180000,
        },
      );
      if (this.valid()) {
        if (session?.rounds) { this.loadSequence = (this.loadSequence || 0) + 1; this.applySession(session, true); }
        else await this.load();
      }
    } catch (error) {
      this.safe({ error: error.message });
    } finally {
      this.safe({ busy: false });
    }
  },
  async retry() {
    if (this.data.busy) return;
    this.safe({ busy: true, error: "" });
    try {
      if (this.kind === "bank")
        await api.post(this.path("/report/retry"), {}, { key: api.nonce() });
      else if (this.data.session?.report_task)
        await api.post("/tasks/" + this.data.session.report_task.id + "/retry");
      if (this.valid()) await this.load();
    } catch (error) {
      this.safe({ error: error.message });
    } finally {
      this.safe({ busy: false });
    }
  },
  openRecorder() {
    if (
      !this.data.current ||
      this.data.session.voice_enabled === false ||
      this.data.busy ||
      this.data.voiceBusy
    )
      return;
    this.audio?.stop();
    this.safe({ showRecorder: true, playing: 0, ...(this.data.voiceRetryable || this.data.voiceTranscript ? {} : { voiceError: "" }) });
  },
  async closeRecorder() {
    if (this.data.voiceBusy) return;
    if (this.data.recording) {
      if (!await ui.confirm("放弃这段录音？", "录音尚未完成转写，原有文字回答会保留。", "放弃录音")) return;
      this.voice?.cancel();
    }
    this.safe({ showRecorder: false });
  },
  async discardRecording() {
    if (this.data.voiceBusy || !this.data.voiceRetryable || !await ui.confirm("放弃这段录音？", "原有文字回答会保留。", "放弃录音")) return;
    this.voice?.cancel(); this.safe({ showRecorder: false });
  },
  async record() {
    if (!this.voice || !this.data.current || this.data.voiceBusy || this.data.voiceTranscript) return;
    if (this.data.recording) this.voice.stop();
    else if (this.data.voiceRetryable) await this.voice.retry();
    else await this.voice.start(this.id, this.data.current.round_no);
  },
  appendVoice(text, round) {
    if (!this.valid() || this.data.current?.round_no !== round) return;
    const addition = text.trim();
    if (!addition) return;
    const current = this.data.text;
    const joined = current + (current && !current.endsWith("\n") ? "\n" : "") + addition;
    if (joined.length > 100000) {
      this.setData({ voiceTranscript: addition, voiceError: "追加后将超过 100000 字符，请先精简回答。转写内容已保留。", showRecorder: true });
    } else this.setData({ text: joined, voiceTranscript: "", showRecorder: false, voiceError: "" });
    this.save();
  },
  appendRetainedVoice() { if (this.data.current && this.data.voiceTranscript) this.appendVoice(this.data.voiceTranscript, this.data.current.round_no); },
  async discardTranscript() {
    if (!this.data.voiceTranscript || !await ui.confirm("放弃这段待追加的转写？", "原有文字回答会保留。", "放弃转写")) return;
    this.safe({ voiceTranscript: "", voiceError: "", showRecorder: false }); this.save();
  },
  playClosing() { if (!this.data.showRecorder && this.data.closingMessage) return this.audio?.toggle("closing"); },
  async playQuestion(event) {
    if (!this.data.isBank || this.data.recording || this.data.voiceBusy || this.data.busy || this.data.showRecorder) return;
    const round = Number(event.currentTarget.dataset.round);
    if (Number.isInteger(round) && round > 0) await this.audio.toggle(round);
  },
  switchTab(event) {
    const tab = event.currentTarget.dataset.tab;
    this.safe({ tab });
    if (tab === "explanation") this.explain();
  },
  async explain() {
    if (this.data.explanationBusy || this.kind !== "bank") return;
    this.safe({
      tab: "explanation",
      explanationBusy: true,
      explanationError: "",
    });
    try {
      let result = await api.request(this.path("/explanation"));
      if (["NOT_REQUESTED", "FAILED"].includes(result.status))
        result = await api.post(
          this.path("/explanation"),
          {},
          {
            key: api.actionKey(
              "practice-explanation-" + this.owner + "-" + this.id,
            ),
            timeout: 30000,
          },
        );
      if (!this.valid()) return;
      this.setData({ explanation: result.explanation });
      if (result.status !== "READY" && this._visible) {
        this.explanationTimer = setTimeout(() => this.pollExplanation(), 1500);
        return;
      }
    } catch (error) {
      this.safe({ explanationError: error.message });
    } finally {
      this.safe({ explanationBusy: false });
    }
  },
  async pollExplanation() {
    if (!this.valid() || !this._visible) return;
    try {
      const result = await api.request(this.path("/explanation"));
      if (!this.valid()) return;
      if (result.status === "READY")
        this.setData({ explanation: result.explanation });
      else if (result.status === "FAILED")
        this.setData({ explanationError: "讲解生成失败，可点击重试。" });
      else
        this.explanationTimer = setTimeout(() => this.pollExplanation(), 1800);
    } catch (error) {
      this.safe({ explanationError: error.message });
    }
  },
  async regenerate() {
    if (this.kind !== "bank" || this.data.busy || this.data.session?.status !== "COMPLETED") return;
    this.safe({ busy: true, error: "" });
    try { const session = await api.post(this.path("/report/regenerate"), {}, { key: api.nonce(), timeout: 30000 }); if (this.valid()) this.applySession(session); }
    catch (error) { this.safe({ error: error.message }); }
    finally { this.safe({ busy: false }); }
  },
  async again() {
    if (this.data.busy || this.kind !== "bank") return;
    const row = this.data.session;
    if (!row) return;
    const body = {
      question_id: row.question_id,
      company_id: row.company_id,
      position_code: row.position_code,
      restart: true,
    };
    const fingerprint = JSON.stringify(body);
    if (this.againAttempt?.fingerprint !== fingerprint)
      this.againAttempt = { fingerprint, key: api.nonce() };
    this.safe({ busy: true, error: "" });
    try {
      const result = await api.post("/question-practice/sessions", body, {
        key: this.againAttempt.key,
      });
      if (this.valid()) {
        this.againAttempt = null;
        wx.redirectTo({
          url:
            "/pages/challenge/index?kind=bank&id=" +
            encodeURIComponent(result.id),
        });
      }
    } catch (error) {
      this.safe({ error: error.message });
    } finally {
      this.safe({ busy: false });
    }
  },
  fullInterview() {
    wx.navigateTo({ url: "/pages/setup/index" });
  },
  block() {},
}));
