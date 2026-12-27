const { sharePage } = require("../../utils/sharePage.js");
const { copyText } = require("../../utils/clipboard.js");
const videoQueue = require("../../features/conversation/videoQueue.js");
const sharing = require("../../utils/sharing.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const { sameTraining, comparable } = require("../../utils/trend.js");
Page(sharePage({
  data: {
    id: "",
    interview: null,
    report: null,
    loading: true,
    pending: false,
    retryable: false,
    error: "",
    busy: false,
    tab: "overview",
    reviews: [],
    expanded: "",
    playing: "",
    videoUrl: "",
    feedback: "",
    feedbackOpen: false,
    evidenceOpen: false,
    trend: [],
    trendLoading: false,
  },
  toggleEvidence() {
    this.setData({ evidenceOpen: !this.data.evidenceOpen });
  },
  onLoad(options) {
    this._alive = true;
    this.setData({ id: options.id || "" });
    this._audio = wx.createInnerAudioContext();
    this._audio.obeyMuteSwitch = false;
    this._audio.onEnded(() => this.setData({ playing: "" }));
    this._audio.onError(() => {
      this.setData({ playing: "" });
      api.showError(new Error("回放暂不可用，原始媒体可能已过期"));
    });
  },
  onShow() {
    this._visible = true;
    if (api.ensureLogin()) {
      this.load();
      if (this._unwatchVideo) this._unwatchVideo();
      this._unwatchVideo = videoQueue.watch(videoPending => { if (this._alive && this._visible) this.setData({ videoPending }); });
      videoQueue.drain().then(result => { if (this._alive) this.setData({ videoPending: result.pending }); }).catch(() => {});
    }
  },
  onHide() {
    this._visible = false;
    clearTimeout(this._timer);
    this._audio.stop();
    this.setData({ playing: "", videoUrl: "" });
  },
  onUnload() {
    if (this._unwatchVideo) this._unwatchVideo();
    this._alive = false;
    clearTimeout(this._timer);
    this._audio.destroy();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  async load() {
    if (this._loading) return;
    this._loading = true;
    clearTimeout(this._timer);
    let pending = false;
    try {
      const [row, data, turns] = await Promise.all([
        api.request("/interviews/" + this.data.id),
        api.request("/interviews/" + this.data.id + "/report"),
        api.request("/interviews/" + this.data.id + "/turns"),
      ]);
      if (!this._alive) return;
      pending = data.status === "FINISHING";
      const report = data.report
        ? {
            ...data.report,
            scoreLabel:
              data.report.overall_score == null
                ? "—"
                : Math.round(data.report.overall_score),
            dimensions: data.report.dimensions.map((d) => ({
              ...d,
              scoreLabel: d.score == null ? "未评分" : Math.round(d.score),
              width: d.score == null ? 0 : Math.min(100, Math.max(0, d.score)),
            })),
          }
        : null;
      const turnMap = Object.fromEntries(turns.items.map((t) => [t.id, t]));
      const reviews = report
        ? report.reviews.map((r, index) => ({
            ...r,
            no: index + 1,
            turn: turnMap[r.turn_id] || {},
          }))
        : [];
      this.setData({
        report,
        interview: {
          ...ui.interviewView(row),
          durationLabel: ui.clock(row.elapsed_seconds),
          answered: turns.items.filter((t) => t.transcript).length,
        },
        reviews,
        pending,
        retryable: data.retryable,
        error:
          data.status === "REPORT_FAILED"
            ? "报告生成暂未完成，面试回答已保存，请重试。"
            : "",
      });
      if (
        report &&
        !report.is_mock &&
        this._trendFor !== report.id + ":" + report.version
      ) {
        this._trendFor = report.id + ":" + report.version;
        this.loadTrend(row, report);
      }
    } catch (e) {
      if (this._alive) this.setData({ error: e.message });
    } finally {
      this._loading = false;
      if (this._alive) this.setData({ loading: false });
      if (this._alive && this._visible && pending)
        this._timer = setTimeout(() => this.load(), 6000);
    }
  },
  async loadTrend(row, baseline) {
    this.setData({ trendLoading: true });
    try {
      const history = await api.request(
        "/interviews?status=COMPLETED&page_size=100&job_profile_id=" +
          encodeURIComponent(row.job_profile_id),
      );
      const candidates = history.items
        .filter((item) => sameTraining(item, row) && item.overall_score != null)
        .slice(0, 6);
      const reports = await Promise.all(
        candidates.map(async (item) => {
          try {
            const data =
              item.id === row.id
                ? { report: baseline }
                : await api.request("/interviews/" + item.id + "/report");
            return { item, report: data.report };
          } catch (_) {
            return { item, report: null };
          }
        }),
      );
      const trend = reports
        .filter((result) => comparable(result.report, baseline))
        .reverse()
        .map(({ item, report }) => ({
          id: item.id,
          score: Math.round(report.overall_score),
          height: Math.max(0, Math.min(100, report.overall_score)) * 2,
          date: ui.dateText(item.created_at).split(" ")[0],
        }));
      if (this._alive) this.setData({ trend });
    } catch (_) {
      /* A trend lookup never blocks the saved interview report. */
    } finally {
      if (this._alive) this.setData({ trendLoading: false });
    }
  },
  selectTab(e) {
    this.setData({ tab: e.currentTarget.dataset.tab });
  },
  expand(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ expanded: this.data.expanded === id ? "" : id });
  },
  async retry() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    try {
      await api.post("/interviews/" + this.data.id + "/retry");
      await this.load();
    } catch (e) {
      api.showError(e);
    } finally {
      this.setData({ busy: false });
    }
  },
  retrain() {
    if (this.data.interview)
      wx.navigateTo({
        url:
          "/pages/setup/index?job=" +
          this.data.interview.job_profile_id +
          "&mode=" +
          this.data.interview.mode,
      });
  },
  async replay(e) {
    const review = this.data.reviews[e.currentTarget.dataset.index];
    let asset = review.turn.answer_media;
    if (this.data.interview.mode === "VIDEO") {
      try {
        const files = await api.request("/media?interview_id=" + encodeURIComponent(this.data.id) + "&turn_id=" + encodeURIComponent(review.turn_id));
        asset = files.items.find(item => item.media_type === "VIDEO" && item.status === "READY") || asset;
      } catch (_) { /* Saved audio remains available while video uploads. */ }
    }
    if (!asset) return;
    if (this.data.playing === asset.id) {
      this._audio.stop();
      this.setData({ playing: "", videoUrl: "" });
      return;
    }
    try {
      const current = await api.request("/media/" + asset.id);
      if (!current.download_url)
        throw new Error("原始媒体已过期或删除，转写文字仍可阅读");
      this._audio.stop();
      if (current.media_type === "VIDEO")
        this.setData({
          videoUrl: api.absoluteUrl(current.download_url),
          playing: asset.id,
        });
      else {
        this.setData({ videoUrl: "", playing: asset.id });
        this._audio.src = api.absoluteUrl(current.download_url);
        this._audio.play();
      }
    } catch (e) {
      api.showError(e);
    }
  },
  toggleFeedback() {
    this.setData({ feedbackOpen: !this.data.feedbackOpen });
  },
  inputFeedback(e) {
    this.setData({ feedback: e.detail.value });
  },
  async sendFeedback() {
    if (this.data.busy || !this.data.feedback.trim()) return;
    this.setData({ busy: true });
    try {
      await api.post("/feedback", {
        interview_id: this.data.id,
        category: "REPORT",
        content: this.data.feedback.trim(),
      });
      this.setData({ feedback: "", feedbackOpen: false });
      wx.showToast({ title: "反馈已提交", icon: "success" });
    } catch (e) {
      api.showError(e);
    } finally {
      this.setData({ busy: false });
    }
  },
  async copy() {
    const r = this.data.report;
    if (!r) return;
    const parts = [
      "天天AI面试 · 面试复盘",
      this.data.interview.job_title,
      r.disclaimer,
      r.is_mock
        ? "当前为模拟 AI，未进行真实能力评分。"
        : "训练评分：" + r.scoreLabel,
      r.job_match_feedback,
      ...r.dimensions.map(
        (d) => d.name + "：" + d.scoreLabel + "\n" + d.feedback,
      ),
      ...this.data.reviews.map((v) =>
        [
          v.turn.question,
          "回答：" + (v.turn.transcript || ""),
          "点评：" + v.summary,
          "建议：" + v.suggestions.join("；"),
          "参考思路：" + v.reference_approach,
        ].join("\n"),
      ),
      "下次练习：",
      ...r.recommendations,
    ];
    const text = parts.join("\n\n");
    try { await copyText(text); this.setData({ copyFallback: "", copyHint: "" }); }
    catch (_) { this.setData({ copyFallback: text, copyHint: "复制暂不可用，请长按下方文本复制。" }); }

  },
  shareReport() { sharing.create("REPORT", { interview: this.data.id }); },
  shareChallenge(event) {
    const review = this.data.reviews[event?.currentTarget?.dataset?.index || 0];
    if (review) sharing.create("CHALLENGE", { interview: this.data.id, turn: review.turn_id });
  },
}));
