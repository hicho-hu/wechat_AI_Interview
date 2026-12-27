const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const sharing = require("../../utils/sharing.js");
Page(sharePage({
  data: { welcomeOffer: sharing.WELCOME_OFFER, loggedIn: false, token: "", snapshot: null, loading: true, busy: false, error: "", advice: "", notice: "" },
  onLoad(options) { this._alive = true; this.setData({ token: options.s || (options.scene ? decodeURIComponent(options.scene) : "") }); },
  onUnload() { this._alive = false; },
  async onShow() {
    this.setData({loggedIn: !!api.session()});
    if (!this.data.token) { wx.switchTab({ url: "/pages/home/index" }); return; }
    try {
      const snapshot = await api.request("/shares/" + encodeURIComponent(this.data.token), { auth: false });
      if (!this._alive) return;
      this.setData({ snapshot: { ...snapshot, title: sharing.title(snapshot.title, snapshot.scene), description: sharing.description(snapshot) }, error: "" });
      sharing.visit(this.data.token, snapshot).catch(() => {});
    } catch (e) { if (this._alive) this.setData({ error: e.message }); }
    finally { if (this._alive) this.setData({ loading: false }); }
  },
  home() { wx.switchTab({ url: "/pages/home/index" }); },
  login() { api.ensureLogin(); },
  async challenge() {
    if (!api.ensureLogin() || this.data.busy) return;
    this.setData({ busy: true, error: "" });
    try {
      const snapshot = this.data.snapshot, bank = snapshot.scene === "BANK";
      const path = bank ? "/question-practice/sessions" : "/shares/" + this.data.token + "/challenges";
      const body = bank ? { question_id: snapshot.question_id, company_id: snapshot.company_id, position_code: snapshot.position_code } : {};
      const session = await api.post(path, body, { key: api.actionKey("shared-challenge-" + this.data.token, body) });
      wx.navigateTo({ url: "/pages/challenge/index?id=" + encodeURIComponent(session.id) + "&kind=" + (bank ? "bank" : "share") });
    } catch (e) {
      this.setData({ error: e.message });
      if (["QUESTION_UNLOCK_REQUIRED", "QUESTION_VIP_REQUIRED"].includes(e.code)) wx.showModal({ title: "解锁更多面试题", content: e.message, confirmText: "查看权益", success: r => { if (r.confirm) wx.navigateTo({ url: "/pages/membership/index" }); } });
    } finally { if (this._alive) this.setData({ busy: false }); }
  },
  input(event) { this.setData({ advice: event.detail.value }); },
  async sendAdvice() {
    if (this.data.busy || this.data.advice.trim().length < 5) return;
    this.setData({ busy: true });
    try { await api.post("/shares/" + this.data.token + "/replies", { visitor_id: sharing.visitorId(), content: this.data.advice.trim() }, { auth: false }); this.setData({ notice: "建议已送达，仅分享人可以查看。", advice: "" }); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  onShareAppMessage() { return sharing.card({ ...this.data.snapshot, path: "/pages/share/index?s=" + encodeURIComponent(this.data.token) }); },
  onShareTimeline() { return { title: this.data.snapshot?.title || "天天AI面试", query: "s=" + encodeURIComponent(this.data.token), imageUrl: "/assets/brand/tiantian-ai-interview.png" }; },
}));
