const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const { leaveGuard } = require("../../utils/leaveGuard.js");
Page({
  data: { loading: true, session: null, text: "", busy: false, error: "", current: null },
  onLoad(options) { this._alive = true; this.id = options.id || ""; this.kind = options.kind === "bank" ? "bank" : "share"; this._leaveGuard = leaveGuard(); },
  path(suffix = "") { return (this.kind === "bank" ? "/question-practice/sessions/" : "/share-challenges/") + encodeURIComponent(this.id) + suffix; },
  async onShow() { this._visible = true; if (api.ensureLogin()) await this.load(); },
  onHide() { this._visible = false; clearTimeout(this.timer); this.save(); this._leaveGuard.set(false); },
  onUnload() { this._alive = false; this._visible = false; clearTimeout(this.timer); this._leaveGuard.set(false); },
  key() { return "interviewer.answer.challenge." + api.session()?.user.uid + "." + this.id; },
  save() { if (api.session()) wx.setStorageSync(this.key(), { text: this.data.text, round: this.data.current?.round_no }); },
  async load() {
    clearTimeout(this.timer);
    try {
      const session = await api.request(this.path()); if (!this._alive) return;
      const current = session.rounds.find(round => round.answer == null) || null, draft = wx.getStorageSync(this.key());
      this.setData({ session, current, ...(draft?.round === current?.round_no ? { text: draft.text || "" } : {}) });
      this._leaveGuard.set(session.status === "IN_PROGRESS");
      if (["FINISHING", "REPORT_FAILED"].includes(session.status) && session.status === "FINISHING" && this._visible) this.timer = setTimeout(() => this.load(), 1800);
    } catch (e) { if (this._alive) this.setData({ error: e.message }); }
    finally { if (this._alive) this.setData({ loading: false }); }
  },
  input(event) { this.setData({ text: event.detail.value }); this.save(); },
  async submit(event) {
    if (this.data.busy || !this.data.text.trim() || !this.data.current) return;
    const body = { round_no: this.data.current.round_no, text: this.data.text.trim(), mode: "TEXT", end_session: event?.currentTarget?.dataset?.end === "yes" };
    this.setData({ busy: true, error: "" });
    try {
      const session = await api.post(this.path("/answers"), body, { key: api.actionKey("challenge-answer-" + this.id, body), timeout: 90000 });
      if (!this._alive) return;
      wx.removeStorageSync(this.key()); this.setData({ text: "", session, current: null }); await this.load();
    } catch (e) { if (this._alive) { this.setData({ error: e.message }); await this.load(); } }
    finally { if (this._alive) this.setData({ busy: false }); }
  },
  async finish() {
    if (this.data.busy || !await ui.confirm("结束本题作答？", "将根据已提交的回答生成六维复盘。")) return;
    if (this.data.text.trim()) { await this.submit({ currentTarget: { dataset: { end: "yes" } } }); return; }
    this.setData({ busy: true });
    try { await api.post(this.path("/finish"), {}, { key: api.actionKey("challenge-finish-" + this.id) }); await this.load(); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  async retry() { const task = this.data.session?.report_task; if (!task) return; try { await api.post("/tasks/" + task.id + "/retry"); await this.load(); } catch (e) { this.setData({ error: e.message }); } },
  fullInterview() { wx.navigateTo({ url: "/pages/setup/index" }); },
});
