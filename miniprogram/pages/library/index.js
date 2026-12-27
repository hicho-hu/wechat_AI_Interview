const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js"),
  ui = require("../../utils/ui.js"),
  sharing = require("../../utils/sharing.js"),
  vip = require("../../features/practice/vip.js");
const brandCodes = new Set([
  "ALIBABA",
  "TENCENT",
  "BYTEDANCE",
  "BAIDU",
  "JD",
  "HUAWEI",
  "MEITUAN",
]);
function companyView(c) {
  return {
    ...c,
    name: c.name || c.display_name,
    initial: (c.name || c.display_name || "企").slice(0, 1),
    logo: c.logo_url?.startsWith("https://")
      ? c.logo_url
      : brandCodes.has(c.code)
        ? "/assets/companies/" +
          c.code.toLowerCase() +
          (c.code === "BYTEDANCE" || c.code === "MEITUAN" ? ".svg" : ".png")
        : "",
  };
}
Page(sharePage({
  data: {
    positions: [],
    position: "",
    positionName: "",
    companies: [],
    company: null,
    questions: [],
    page: 1,
    total: 0,
    busy: false,
    error: "",
    loggedIn: false,
    tab: "companies",
    quota: null,
    history: [],
    historyTotal: 0,
    historyPage: 1,
    showVip: false,
    vipProducts: [],
    vipLoading: false,
    purchasing: "",
  },
  onLoad() {
    this.alive = true;
    this.revision = 0;
    this.owner = api.session()?.user.uid;
  },
  async onShow() {
    ui.selectTab(this, 1);
    const uid = api.session()?.user.uid;
    if (uid !== this.owner) {
      this.owner = uid;
      this.revision++;
      this.setData({
        company: null,
        companies: [],
        questions: [],
        history: [],
        quota: null,
      });
    }
    this.setData({ loggedIn: !!uid });
    await this.refresh();
  },
  onUnload() {
    this.alive = false;
    this.revision++;
  },
  valid(revision) {
    return (
      this.alive &&
      revision === this.revision &&
      api.session()?.user.uid === this.owner
    );
  },
  async refresh() {
    const revision = ++this.revision;
    this.setData({ busy: true, error: "" });
    try {
      const positions = await api.request("/question-bank/positions", {
        auth: false,
      });
      if (!this.valid(revision)) return;
      this.setData({ positions });
      if (this.owner) {
        const quota = await api.request("/question-practice/entitlements");
        if (!this.valid(revision)) return;
        this.setData({ quota });
        if (this.data.tab === "history") {
          await this.loadHistory(true);
          return;
        }
        if (positions.some((p) => p.code === this.data.position))
          await this.loadCompanies(revision);
      }
    } catch (error) {
      if (this.valid(revision)) this.setData({ error: error.message });
    } finally {
      if (this.valid(revision)) this.setData({ busy: false });
    }
  },
  login() {
    wx.navigateTo({ url: "/pages/login/index" });
  },
  async position(event) {
    const code = event.currentTarget.dataset.code;
    if (code === this.data.position && this.data.company) return;
    if (!api.ensureLogin()) return;
    const revision = ++this.revision;
    this.setData({
      position: code,
      positionName:
        this.data.positions.find((p) => p.code === code)?.name || code,
      company: null,
      companies: [],
      questions: [],
      page: 1,
      total: 0,
      busy: true,
      error: "",
    });
    try {
      await this.loadCompanies(revision);
    } catch (error) {
      if (this.valid(revision)) this.setData({ error: error.message });
    } finally {
      if (this.valid(revision)) this.setData({ busy: false });
    }
  },
  async loadCompanies(revision) {
    const companies = (
      await api.request(
        "/question-practice/companies?position_code=" +
          encodeURIComponent(this.data.position),
      )
    ).map(companyView);
    if (!this.valid(revision)) return;
    const company =
      companies.find((c) => c.id === this.data.company?.id) ||
      companies[0] ||
      null;
    this.setData({ companies, company, page: 1, questions: [] });
    if (company) await this.loadQuestions(revision, 1);
  },
  async company(event) {
    if (this.data.busy) return;
    const company =
      this.data.companies[Number(event.currentTarget.dataset.index)];
    if (!company) return;
    const revision = ++this.revision;
    this.setData({ company, questions: [], page: 1, busy: true, error: "" });
    try {
      await this.loadQuestions(revision, 1);
    } catch (error) {
      if (this.valid(revision)) this.setData({ error: error.message });
    } finally {
      if (this.valid(revision)) this.setData({ busy: false });
    }
  },
  async loadQuestions(revision, page) {
    const result = await api.request(
      "/question-practice/companies/" +
        this.data.company.id +
        "/questions?position_code=" +
        encodeURIComponent(this.data.position) +
        "&page=" +
        page,
    );
    if (!this.valid(revision)) return;
    this.setData({
      questions:
        page === 1 ? result.items : [...this.data.questions, ...result.items],
      page,
      total: result.total,
      quota: result.entitlements || this.data.quota,
    });
  },
  async more() {
    if (this.data.busy || this.data.questions.length >= this.data.total) return;
    const revision = this.revision;
    this.setData({ busy: true });
    try {
      await this.loadQuestions(revision, this.data.page + 1);
    } catch (error) {
      if (this.valid(revision)) this.setData({ error: error.message });
    } finally {
      if (this.valid(revision)) this.setData({ busy: false });
    }
  },
  async switchSection(event) {
    const tab = event.currentTarget.dataset.tab;
    if (tab === this.data.tab) return;
    this.setData({ tab, error: "" });
    if (tab === "history") {
      if (api.ensureLogin()) await this.loadHistory(true);
    } else await this.refresh();
  },
  async loadHistory(reset = false) {
    if (!this.owner) return;
    const revision = this.revision,
      page = reset ? 1 : this.data.historyPage + 1;
    this.setData({ busy: true });
    try {
      const result = await api.request(
        "/question-practice/sessions?page=" + page,
      );
      if (!this.valid(revision)) return;
      const items = result.items.map((s) => ({
        ...s,
        questionText:
          typeof s.question === "string"
            ? s.question
            : s.question?.question_text || s.rounds?.[0]?.question || "面试题",
        companyName: s.company?.name || s.company?.display_name || "",
        dateLabel: ui.dateText(s.created_at),
        score:
          s.report?.overall_score == null
            ? "—"
            : Math.round(s.report.overall_score),
      }));
      this.setData({
        history: reset ? items : [...this.data.history, ...items],
        historyPage: page,
        historyTotal: result.total,
      });
    } catch (error) {
      if (this.valid(revision)) this.setData({ error: error.message });
    } finally {
      if (this.valid(revision)) this.setData({ busy: false });
    }
  },
  historyMore() {
    if (!this.data.busy && this.data.history.length < this.data.historyTotal)
      this.loadHistory();
  },
  historyOpen(event) {
    const row = this.data.history[Number(event.currentTarget.dataset.index)];
    if (row)
      wx.navigateTo({
        url:
          "/pages/challenge/index?kind=bank&id=" + encodeURIComponent(row.id),
      });
  },
  async answer(event) {
    if (this.data.busy) return;
    const index = Number(event.currentTarget.dataset.index),
      history = event.currentTarget.dataset.history === "yes",
      question = history
        ? this.data.history[index]
        : this.data.questions[index];
    if (!question) return;
    if (!history && question.masked) {
      await this.openVip();
      return;
    }
    const body = {
      question_id: history ? question.question_id : question.id,
      company_id: history ? question.company_id : this.data.company.id,
      position_code: history ? question.position_code : this.data.position,
      restart: true,
    };
    if (!api.ensureLogin()) return;
    const fingerprint = JSON.stringify(body);
    if (this.attempt?.fingerprint !== fingerprint)
      this.attempt = { fingerprint, key: api.nonce() };
    this.setData({ busy: true, error: "" });
    try {
      const session = await api.post("/question-practice/sessions", body, {
        key: this.attempt.key,
      });
      if (!this.alive || api.session()?.user.uid !== this.owner) return;
      this.attempt = null;
      wx.navigateTo({
        url:
          "/pages/challenge/index?kind=bank&id=" +
          encodeURIComponent(session.id),
      });
    } catch (error) {
      if (
        ["QUESTION_VIP_REQUIRED", "QUESTION_UNLOCK_REQUIRED"].includes(
          error.code,
        )
      )
        await this.openVip();
      else this.setData({ error: error.message });
    } finally {
      if (this.alive) this.setData({ busy: false });
    }
  },
  share(event) {
    const q = this.data.questions[Number(event.currentTarget.dataset.index)];
    if (!q || q.masked) return;
    sharing.create("BANK", {
      question: q.id,
      company: this.data.company.id,
      position: this.data.position,
    });
  },
  async openVip() {
    if (!api.ensureLogin()) return;
    this.setData({ showVip: true, vipLoading: true, error: "" });
    try {
      this.vipSettings = await vip.load();
      if (this.alive) this.setData({ vipProducts: this.vipSettings.items });
    } catch (error) {
      if (this.alive) this.setData({ error: error.message });
    } finally {
      if (this.alive) this.setData({ vipLoading: false });
    }
  },
  closeVip() {
    if (!this.data.purchasing) this.setData({ showVip: false });
  },
  block() {},
  async buyVip(event) {
    if (this.data.purchasing) return;
    const product = this.data.vipProducts.find(
      (p) => p.code === event.currentTarget.dataset.code,
    );
    if (!product) return;
    this.setData({ purchasing: product.code, error: "" });
    try {
      this.purchaseState = this.purchaseState || {};
      if (await vip.purchase(this.purchaseState, product, this.vipSettings)) {
        if (!this.alive) return;
        this.setData({ showVip: false });
        await this.refresh();
        wx.showToast({ title: "VIP权益已生效", icon: "success" });
      }
    } catch (error) {
      if (this.alive) this.setData({ error: error.message });
    } finally {
      if (this.alive) this.setData({ purchasing: "" });
    }
  },
  membership() {
    wx.navigateTo({ url: "/pages/membership/index" });
  },
  logoFailed(event) {
    const index = Number(event.currentTarget.dataset.index);
    if (this.data.companies[index])
      this.setData({ ["companies[" + index + "].logo"]: "" });
  },
}));
