const api = require("../../utils/api.js");
const sharing = require("../../utils/sharing.js");
Page({
  data: { positions: [], position: "", companies: [], company: null, questions: [], page: 1, total: 0, busy: false, error: "" },
  async onShow() {
    if (!api.ensureLogin()) return;
    try { const positions = await api.request("/question-bank/positions", { auth: false }); this.setData({ positions }); }
    catch (e) { this.setData({ error: e.message }); }
  },
  async position(event) {
    this.setData({ position: event.currentTarget.dataset.code, company: null, questions: [], error: "" });
    try { const companies = await api.request("/question-practice/companies?position_code=" + encodeURIComponent(this.data.position)); this.setData({ companies }); }
    catch (e) { this.setData({ error: e.message }); }
  },
  async company(event) {
    this.setData({ company: this.data.companies[event.currentTarget.dataset.index], questions: [], page: 1, error: "" }); await this.load();
  },
  async load() {
    if (this.data.busy || !this.data.company) return;
    this.setData({ busy: true });
    try {
      const result = await api.request("/question-practice/companies/" + this.data.company.id + "/questions?position_code=" + encodeURIComponent(this.data.position) + "&page=" + this.data.page);
      this.setData({ questions: this.data.page === 1 ? result.items : [...this.data.questions, ...result.items], total: result.total, error: "" });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  async more() { if (!this.data.busy) { this.setData({ page: this.data.page + 1 }); await this.load(); } },
  membership() { wx.navigateTo({ url: "/pages/membership/index" }); },
  share(event) {
    const question = this.data.questions[event.currentTarget.dataset.index];
    if (question.masked) { this.membership(); return; }
    sharing.create("BANK", { question: question.id, company: this.data.company.id, position: this.data.position });
  },
  async answer(event) {
    if (this.data.busy) return;
    const question = this.data.questions[event.currentTarget.dataset.index];
    if (question.masked) { this.membership(); return; }
    this.setData({ busy: true, error: "" });
    try {
      const body = { question_id: question.id, company_id: this.data.company.id, position_code: this.data.position, restart: true };
      if (!this._attempt || this._attempt.question !== question.id) this._attempt = { question: question.id, key: api.nonce() };
      const result = await api.post("/question-practice/sessions", body, { key: this._attempt.key });
      this._attempt = null;
      wx.navigateTo({ url: "/pages/challenge/index?kind=bank&id=" + encodeURIComponent(result.id) });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
});
