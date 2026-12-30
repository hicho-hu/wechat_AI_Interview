const { AI_CONTENT_NOTICE } = require("../../data/aiDisclosure.js");
const { closingMessage } = require("../../features/conversation/closing.js");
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
    playingTurn: "",
    playingKind: "",
    videoUrl: "",
    videoPending: 0,
    retryingVideo: false,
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
    this._audio = null;
  },
  onShow() {
    this._visible = true;
    if (api.ensureLogin()) {
      this.load();
      if (this._unwatchVideo) this._unwatchVideo();
      this._unwatchVideo = videoQueue.watch(videoPending => { if (this._alive && this._visible) this.setData({ videoPending }); }, this.data.id);
      videoQueue.drain().catch(() => {});
    }
  },
  onHide() {
    this._visible = false;
    clearTimeout(this._timer);
    this.clearPlayback();
  },
  onUnload() {
    if (this._unwatchVideo) this._unwatchVideo();
    this._alive = false;
    clearTimeout(this._timer);
    this._playbackRevision = (this._playbackRevision || 0) + 1;
    this.stopPlaybackAudio();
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
      const report = data.report && !pending
        ? {
            ...data.report,
            dateLabel: ui.dateText(data.report.created_at || row.created_at),
            scoreLabel:
              data.report.overall_score == null
                ? "—"
                : data.report.overall_score,
            dimensions: data.report.dimensions.map((d) => ({
              ...d,
              scoreLabel: d.score == null ? "无法判断" : d.score,
              width: d.score == null ? 0 : Math.min(100, Math.max(0, d.score)),
            })),
          }
        : null;
      const turnMap = Object.fromEntries(turns.items.map((t) => [t.id, t]));
      const snapshots = report?.original_turns || turns.items.map(turn => ({ turn_id: turn.id, question: turn.question, answer: turn.transcript }));
      const reviewMap = Object.fromEntries((report?.reviews || []).map(review => [review.turn_id, review]));
      const reviews = report ? snapshots.map((snapshot, index) => {
        const review = reviewMap[snapshot.turn_id];
        return { ...(review || { turn_id: snapshot.turn_id, summary: "本轮证据不足，无法判断。", strengths: [], weaknesses: [], suggestions: [], evidence: [], reference_approach: "" }),
          hasReview: !!review, no: index + 1,
          turn: { ...turnMap[snapshot.turn_id], question: snapshot.question, transcript: snapshot.answer },
        };
      }) : [];
      this.setData({
        report,
        interview: {
          ...ui.interviewView(row),
          durationLabel: ui.clock(row.elapsed_seconds),
          answered: snapshots.filter(turn => turn.answer).length,
          closingMessage: row.closing_message || closingMessage(row.config?.language),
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
          score: report.overall_score,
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
  async regenerate() {
    if (this.data.busy || this.data.interview?.status !== "COMPLETED") return;
    if (!await ui.confirm("重新生成复盘？", "将根据原有作答重新生成报告。", "重新生成")) return;
    this.setData({ busy: true });
    try { await api.post("/interviews/" + this.data.id + "/report/regenerate", {}, { key: api.actionKey("regenerate-" + this.data.id + "-" + this.data.report.version) }); await this.load(); }
    catch (error) { api.showError(error); }
    finally { if (this._alive) this.setData({ busy: false }); }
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
  stopPlaybackAudio() {
    const audio = this._audio;
    this._audio = null;
    if (audio) { audio.stop(); audio.destroy(); }
  },
  clearPlayback() {
    this._playbackRevision = (this._playbackRevision || 0) + 1;
    this._playbackQueue = []; this.stopPlaybackAudio();
    if (this._alive) this.setData({ playing: "", playingTurn: "", playingKind: "", videoUrl: "" });
  },
  async retryVideoUploads() {
    if (this.data.retryingVideo) return;
    this.setData({ retryingVideo: true });
    try {
      await videoQueue.drain();
      if (this._alive) this.setData({ videoPending: videoQueue.pending(this.data.id) });
    } catch (error) { if (this._alive) api.showError(error); }
    finally { if (this._alive) this.setData({ retryingVideo: false }); }
  },
  async replay(e) {
    const review = this.data.reviews[e.currentTarget.dataset.index];
    if (!review?.turn.answer_media) return;
    const kind = e.currentTarget.dataset.audioOnly ? "audio" : "original";
    const same = this.data.playingTurn === review.turn_id && this.data.playingKind === kind;
    this.clearPlayback();
    if (same) return;
    const revision = this._playbackRevision;
    this.setData({playingTurn: review.turn_id, playingKind: kind});
    let assets = review.turn.answer_media_segments?.length ? review.turn.answer_media_segments : [review.turn.answer_media];
    if (kind === "audio") assets = assets.filter(asset => asset.media_type === "AUDIO");
    if (kind !== "audio" && this.data.interview.mode === "VIDEO") {
      try {
        const videos = [];
        for (let page = 1; page <= 3; page++) {
          const files = await api.request("/media?interview_id=" + encodeURIComponent(this.data.id) + "&turn_id=" + encodeURIComponent(review.turn_id) + "&media_type=VIDEO&page_size=100&page=" + page);
          videos.push(...files.items.filter(item => item.media_type === "VIDEO" && item.status === "READY"));
          if (files.items.length < 100 || page * 100 >= files.total) break;
        }
        if (videos.length) assets = videos.sort((a, b) => (a.audio_offset_ms || 0) - (b.audio_offset_ms || 0));
      } catch (_) { /* Full answer audio remains available while clips upload. */ }
    }
    if (!this._alive || revision !== this._playbackRevision) return;
    this._playbackQueue = assets.slice();
    await this.nextVideo();
  },
  async nextVideo(event) {
    if (event?.currentTarget?.dataset?.asset && event.currentTarget.dataset.asset !== this.data.playing) return;
    this.stopPlaybackAudio();
    const revision = this._playbackRevision, asset = this._playbackQueue?.shift();
    if (!asset) { this.clearPlayback(); return; }
    try {
      const current = await api.request("/media/" + asset.id);
      if (!this._alive || revision !== this._playbackRevision) return;
      if (!current.download_url) throw new Error("原始媒体已过期或删除，转写文字仍可阅读");
      this.setData({playing: asset.id, videoUrl: current.media_type === "VIDEO" ? api.absoluteUrl(current.download_url) : ""});
      if (current.media_type !== "VIDEO") {
        const audio = wx.createInnerAudioContext(); this._audio = audio;
        audio.obeyMuteSwitch = false;
        const isCurrent = () => this._alive && this._audio === audio && revision === this._playbackRevision;
        audio.onEnded(() => { if (isCurrent()) this.nextVideo(); });
        audio.onError(() => { if (isCurrent()) this.replayError(); });
        audio.src = api.absoluteUrl(current.download_url); audio.play();
      }
    } catch (error) { if (this._alive && revision === this._playbackRevision) { this.clearPlayback(); api.showError(error); } }
  },
  replayError(event) {
    if (event?.currentTarget?.dataset?.asset && event.currentTarget.dataset.asset !== this.data.playing) return;
    this.clearPlayback();
    api.showError(new Error("回放暂不可用，请重试；回答文字仍可查阅"));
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
      r.disclaimer && r.disclaimer.includes(AI_CONTENT_NOTICE)
        ? r.disclaimer
        : AI_CONTENT_NOTICE + "。" + (r.disclaimer || "AI点评与建议仅供学习和面试练习参考。"),
      r.is_mock
        ? "当前为模拟 AI，未进行真实能力评分。"
        : "训练评分：" + r.scoreLabel,
      r.job_match_feedback,
      ...r.dimensions.map(
        (d) => d.name + "：" + d.scoreLabel + "\n" + d.feedback + (d.evidence?.length ? "\n评分证据：" + d.evidence.join("；") : ""),
      ),
      ...this.data.reviews.map((v) =>
        [
          v.turn.question,
          "回答：" + (v.turn.transcript || ""),
          "点评：" + v.summary,
          "回答亮点：" + v.strengths.join("；"),
          "待改进：" + v.weaknesses.join("；"),
          "回答证据：" + v.evidence.join("；"),
          "建议：" + v.suggestions.join("；"),
          "参考思路：" + v.reference_approach,
        ].join("\n"),
      ),
      "优势：", ...r.strengths,
      "待改进：", ...r.gaps,
      "下次练习：", ...r.recommendations,
      "推荐练习题：", ...r.practice_questions,
      this.data.interview.closingMessage || "",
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
