const api = require("../../utils/api.js"),
  ui = require("../../utils/ui.js"),
  { leaveGuard } = require("../../utils/leaveGuard.js"),
  { PracticeVoice } = require("../../features/practice/voice.js"),
  { membershipView } = require("../../utils/membership.js");
Page({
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
      this.audio = wx.createInnerAudioContext();
      this.audio.obeyMuteSwitch = false;
      this.audio.onEnded(() => this.safe({ playing: 0 }));
      this.audio.onError(() =>
        this.safe({
          playing: 0,
          error: "题目语音暂时不可用，可继续阅读题目并作答",
        }),
      );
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
    this.voice?.cancel();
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
    if (this.valid())
      wx.setStorageSync(this.key(), {
        text: this.data.text,
        round: this.data.current?.round_no,
      });
  },
  async load() {
    clearTimeout(this.timer);
    try {
      const session = await api.request(this.path());
      if (!this.valid()) return;
      const current =
          session.rounds.find((round) => round.answer == null) || null,
        draft = wx.getStorageSync(this.key()),
        changed = current?.round_no !== this.data.current?.round_no;
      this.setData({
        session,
        current,
        ...(draft?.round === current?.round_no
          ? { text: draft.text || "" }
          : changed
            ? { text: "" }
            : {}),
      });
      this._leaveGuard.set(session.status === "IN_PROGRESS");
      if (session.status === "FINISHING" && this._visible)
        this.timer = setTimeout(() => this.load(), 1800);
    } catch (error) {
      this.safe({ error: error.message });
    } finally {
      this.safe({ loading: false });
    }
  },
  input(event) {
    this.safe({ text: (event.detail.value || "").slice(0, 100000) });
    this.save();
  },
  async submit(event) {
    if (
      this.data.busy ||
      this.data.voiceBusy ||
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
        timeout: 90000,
      });
      if (!this.valid()) return;
      wx.removeStorageSync(this.key());
      this.setData({ text: "", session, current: null });
      await this.load();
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
      this.data.recording ||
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
    try {
      await api.post(
        this.path("/finish"),
        {},
        {
          key: api.actionKey("challenge-finish-" + this.owner + "-" + this.id),
        },
      );
      if (this.valid()) await this.load();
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
    this.safe({ showRecorder: true, playing: 0, voiceError: "" });
  },
  closeRecorder() {
    if (this.data.voiceBusy) return;
    this.voice?.cancel();
    this.safe({ showRecorder: false });
  },
  async record() {
    if (!this.voice || !this.data.current || this.data.voiceBusy) return;
    if (this.data.recording) this.voice.stop();
    else await this.voice.start(this.id, this.data.current.round_no);
  },
  appendVoice(text, round) {
    if (!this.valid() || this.data.current?.round_no !== round) return;
    const joined = this.data.text + (this.data.text.trim() ? "\n" : "") + text;
    this.setData({
      text: joined.slice(0, 100000),
      showRecorder: false,
      ...(joined.length > 100000
        ? { error: "文本已达100000字符上限，语音内容仅追加可容纳部分。" }
        : {}),
    });
    this.save();
  },
  async playQuestion(event) {
    if (!this.data.isBank || this.data.recording) return;
    const round = Number(event.currentTarget.dataset.round);
    if (this.data.playing === round) {
      this.audio.stop();
      this.safe({ playing: 0 });
      return;
    }
    if (this.data.audioLoading) return;
    this.safe({ audioLoading: round, error: "" });
    try {
      const result = await api.post(
        this.path("/rounds/" + round + "/audio"),
        {},
        { timeout: 30000 },
      );
      if (!this.valid() || !this._visible) return;
      if (!result.download_url)
        throw new Error("本题语音尚未准备好，请稍后再试");
      this.audio.stop();
      this.audio.src = api.absoluteUrl(result.download_url);
      this.audio.play();
      this.safe({ playing: round });
    } catch (error) {
      this.safe({ error: error.message });
    } finally {
      this.safe({ audioLoading: 0 });
    }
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
});
