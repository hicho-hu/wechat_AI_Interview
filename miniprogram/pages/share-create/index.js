const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const sharing = require("../../utils/sharing.js");
const { copyText } = require("../../utils/clipboard.js");
const { poster, savePoster } = require("../../utils/sharePoster.js");
Page(sharePage({
  data: { scene: "INVITE", showScore: false, showNickname: false, showDimensions: false, snapshot: null, busy: false, error: "", posterUrl: "", replies: [], copyFallback: "", copyHint: "" },
  onLoad(options) { if (options.s) { wx.redirectTo({ url: "/pages/share/index?s=" + encodeURIComponent(options.s) }); return; } this._alive = true; this._createNonce = api.nonce(); this.options = options; this.setData({ scene: options.scene || "INVITE" }); },
  onUnload() { this._alive = false; },
  async onShow() { if (api.ensureLogin() && !this.data.snapshot) await this.prepare(); },
  option(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value, snapshot: null, posterUrl: "" }); },
  async prepare() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: "" });
    try {
      const body = { scene: this.data.scene, show_score: this.data.showScore, show_nickname: this.data.showNickname, show_dimensions: this.data.showDimensions,
        ...(this.options.interview ? { interview_id: this.options.interview } : {}), ...(this.options.turn ? { turn_id: this.options.turn } : {}),
        ...(this.options.question ? { question_id: this.options.question } : {}), ...(this.options.company ? { company_id: this.options.company } : {}), ...(this.options.position ? { position_code: this.options.position } : {}) };
      const snapshot = await api.post("/shares", body, { key: api.actionKey("share-" + this._createNonce, body) });
      if (this._alive) this.setData({ snapshot: { ...snapshot, title: sharing.title(snapshot.title, snapshot.scene), description: sharing.description(snapshot) } });
    } catch (e) { if (this._alive) this.setData({ error: e.message }); }
    finally { if (this._alive) this.setData({ busy: false }); }
  },
  onShareAppMessage() { return sharing.card(this.data.snapshot); },
  onShareTimeline() { return { title: this.data.snapshot?.title || "天天AI面试", query: "s=" + encodeURIComponent(this.data.snapshot?.token || ""), imageUrl: "/assets/brand/tiantian-ai-interview.png" }; },
  async copy() {
    const snapshot = this.data.snapshot; if (!snapshot) return;
    const text = sharing.copyContent(snapshot);
    try { await copyText(text); wx.showToast({ title: "文案已复制", icon: "success" }); }
    catch (_) { this.setData({ copyFallback: text, copyHint: "可长按下方文案复制" }); }
  },
  async makePoster() {
    if (this.data.busy || !this.data.snapshot) return;
    this.setData({ busy: true, error: "" });
    try { const url = await poster(this, this.data.snapshot); if (this._alive) this.setData({ posterUrl: url }); }
    catch (e) { if (this._alive) this.setData({ error: e.message }); }
    finally { if (this._alive) this.setData({ busy: false }); }
  },
  async savePoster() { try { await savePoster(this.data.posterUrl); wx.showToast({ title: "已保存到相册", icon: "success" }); } catch (e) { this.setData({ error: e.message }); } },
  async previewPoster() { if (this.data.posterUrl) wx.previewImage({ urls: [this.data.posterUrl] }); },
  async withdraw() { if (!this.data.snapshot) return; try { await api.post("/shares/" + this.data.snapshot.token + "/revoke"); this._createNonce = api.nonce(); this.setData({ snapshot: null, posterUrl: "", error: "分享已撤回，已发送的卡片将无法访问。" }); } catch (e) { this.setData({ error: e.message }); } },
  async checkReplies() { try { const result = await api.request("/shares/" + this.data.snapshot.token + "/manage"); this.setData({ replies: result.replies }); } catch (e) { this.setData({ error: e.message }); } },
}));
