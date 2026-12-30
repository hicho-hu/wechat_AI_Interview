const api = require("../../utils/api.js");
const labels = {
  question_quality: "题目质量",
  followup_experience: "追问体验",
  pacing: "节奏安排",
  interaction: "交互流畅度",
  overall: "整体满意度",
};
Component({
  properties: {
    interviewId: { type: String, value: "" },
    practiceSessionId: { type: String, value: "" },
    ready: { type: Boolean, value: false },
  },
  data: {
    open: false,
    busy: false,
    error: "",
    comment: "",
    rows: Object.keys(labels).map((code) => ({
      code,
      label: labels[code],
      score: 0,
    })),
    stars: [1, 2, 3, 4, 5],
  },
  lifetimes: {
    attached() {
      this.alive = true;
      this.check();
    },
    detached() {
      this.alive = false;
    },
  },
  observers: {
    "ready,interviewId,practiceSessionId"() {
      if (this.alive) this.check();
    },
  },
  methods: {
    async check() {
      if (!this.properties.ready || !api.session()) return;
      const field = this.properties.practiceSessionId
          ? "practice_session_id"
          : "interview_id",
        id = this.properties.practiceSessionId || this.properties.interviewId;
      if (!id) return;
      const uid = api.session().user.uid,
        key = uid + ":" + field + ":" + id;
      if (this.checked === key) return;
      this.checked = key;
      this.scope = { uid, field, id, key };
      try {
        const result = await api.request(
          "/experience-feedback?" + field + "=" + encodeURIComponent(id),
        );
        if (
          this.alive &&
          this.scope?.key === key &&
          api.session()?.user.uid === uid &&
          !result.feedback &&
          !wx.getStorageSync("interviewer.experience-dismissed." + key)
        )
          this.setData({ open: true, rows: Object.keys(labels).map(code => ({ code, label: result.dimensions?.[code] || labels[code], score: 0 })), comment: "", error: "" });
      } catch (_) {
        if (this.scope?.key === key) this.checked = null;
      }
    },
    rate(event) {
      if (this.data.busy) return;
      const index = Number(event.currentTarget.dataset.index),
        score = Number(event.currentTarget.dataset.score);
      if (!this.data.rows[index] || score < 1 || score > 5) return;
      this.setData({ ["rows[" + index + "].score"]: score, error: "" });
    },
    input(event) {
      this.setData({ comment: event.detail.value });
    },
    close() {
      if (this.data.busy) return;
      if (this.scope)
        wx.setStorageSync(
          "interviewer.experience-dismissed." + this.scope.key,
          true,
        );
      this.setData({ open: false });
    },
    block() {},
    async submit() {
      if (this.data.busy || !this.scope) return;
      if (this.data.rows.some((row) => row.score < 1)) {
        this.setData({ error: "请给每个维度选择1至5颗星" });
        api.showError(new Error("请给每个维度选择1至5颗星"));
        return;
      }
      const scope = this.scope;
      if (api.session()?.user.uid !== scope.uid) return;
      const body = {
        [scope.field]: scope.id,
        ratings: Object.fromEntries(
          this.data.rows.map((row) => [row.code, row.score]),
        ),
        comment: this.data.comment.trim(),
      };
      const fingerprint = JSON.stringify(body);
      if (this.attempt?.fingerprint !== fingerprint)
        this.attempt = { fingerprint, key: api.nonce() };
      this.setData({ busy: true, error: "" });
      try {
        await api.post("/experience-feedback", body, { key: this.attempt.key });
        if (this.alive && this.scope?.key === scope.key && api.session()?.user.uid === scope.uid) {
          this.setData({ open: false });
          wx.showToast({ title: "感谢你的反馈", icon: "success" });
        }
      } catch (error) {
        if (this.alive && this.scope?.key === scope.key) { this.setData({ error: error.message }); api.showError(error); }
      } finally {
        if (this.alive && this.scope?.key === scope.key) this.setData({ busy: false });
      }
    },
  },
});
