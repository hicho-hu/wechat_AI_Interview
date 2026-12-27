const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const { authorizeMedia } = require("../../utils/consent.js");
const permissions = require("../../utils/permissions.js");
const {
  jobFunctionGroups,
  jobFunctionSource,
  filterJobFunctions,
  restoreFunctions,
} = require("../../features/jobs/catalog.js");
const {
  generateJobDescription,
  mergeJobDescription,
} = require("../../features/jobs/description.js");
const categories = [
  { code: "ALL", name: "全部职能" },
  ...jobFunctionGroups.map((group) => ({ code: group.code, name: group.name })),
];
const levelLabels = {
  JUNIOR: "初级 / 应届",
  MIDDLE: "中级",
  SENIOR: "高级",
  EXPERT: "专家",
};
const pickerBatchSize = 40;
Page(sharePage({
  data: {
    step: 1,
    title: "",
    jd: "",
    seniority: "MIDDLE",
    mode: "VOICE",
    duration: 15,
    difficulty: "MEDIUM",
    count: 8,
    type: "COMPREHENSIVE",
    language: "zh-CN",
    followUp: true,
    mediaAccepted: false,
    busy: false,
    progress: "",
    error: "",
    permissionIssue: null,
    job: null,
    jobDetailsOpen: false,
    selectedFunctions: [],
    jdOrigin: "",
    pickerOpen: false,
    pickerSearch: "",
    pickerCategoryIndex: 0,
    pickerCategoryNames: categories.map((item) => item.name),
    pickerCategory: "ALL",
    pickerMiddleIndex: 0,
    pickerMiddleNames: ["全部细分职能"],
    pickerMiddle: "",
    pickerSelection: [],
    pickerRows: [],
    pickerSavedJobs: [],
    pickerTotal: 0,
    pickerHasMore: false,
    pickerScrollTop: 0,
    pickerJobsLoading: false,
    pickerJobsError: "",
    pickerSource: jobFunctionSource.name,
    resumes: [],
    resumeIndex: 0,
    resumeNames: ["不关联简历"],
    levels: [
      { value: "JUNIOR", label: "初级 / 应届" },
      { value: "MIDDLE", label: "中级" },
      { value: "SENIOR", label: "高级" },
      { value: "EXPERT", label: "专家" },
    ],
    modes: [
      { value: "TEXT", name: "文字", icon: "message", desc: "整理思路" },
      { value: "VOICE", name: "语音", icon: "mic", desc: "自然表达" },
      { value: "VIDEO", name: "视频", icon: "video", desc: "适应现场" },
    ],
    durations: [15, 30, 45],
    counts: [5, 8, 12],
    difficulties: [
      { value: "EASY", label: "循序渐进" },
      { value: "MEDIUM", label: "贴近实战" },
      { value: "HARD", label: "挑战进阶" },
    ],
    types: [
      { value: "COMPREHENSIVE", label: "综合面试" },
      { value: "TECHNICAL", label: "专业技术" },
      { value: "BEHAVIORAL", label: "行为面试" },
    ],
  },
  onLoad(options) {
    this._alive = true;
    this._formRevision = 0;
    this._generatedJD = "";
    this._savedJobs = [];
    this._pickerMiddleOptions = [];
    this._createId = api.nonce();
    if (["TEXT", "VOICE", "VIDEO"].includes(options.mode))
      this.setData({ mode: options.mode });
    const draft = wx.getStorageSync("interviewer.draft.setup");
    if (draft && !options.job) {
      this._generatedJD =
        typeof draft.generatedJD === "string" ? draft.generatedJD : "";
      this.setData({
        title: draft.title || "",
        jd: draft.jd || "",
        seniority: draft.seniority || "MIDDLE",
        selectedFunctions: restoreFunctions(
          Array.isArray(draft.selectedFunctions) ? draft.selectedFunctions : [],
        ),
        jdOrigin: draft.jdOrigin || "",
      });
      if (draft.jobId) this.loadJob(draft.jobId, true);
    }
    if (options.job) this.loadJob(options.job);
  },
  onShow() {
    if (api.session()) this.loadResumes();
  },
  onUnload() {
    this._alive = false;
    clearTimeout(this._pickerSearchTimer);
  },
  async loadJob(id, preserveDraft = false) {
    const revision = this._formRevision;
    try {
      const job = await api.request("/job-profiles/" + encodeURIComponent(id));
      if (!this._alive || revision !== this._formRevision) return;
      if (preserveDraft) {
        const matches =
          job.job_title === this.data.title.trim() &&
          job.jd_text === this.data.jd.trim() &&
          job.seniority === this.data.seniority;
        this.setData({ job: matches ? job : null });
      } else {
        this._generatedJD = job.jd_text;
        this.setData({
          title: job.job_title,
          jd: job.jd_text,
          seniority: job.seniority,
          job,
          selectedFunctions: [],
          jdOrigin: "SAVED",
        });
      }
      this.saveDraft();
    } catch (e) {
      if (this._alive && revision === this._formRevision) api.showError(e);
    }
  },
  openJobPicker() {
    if (this.data.busy) return;
    if (wx.hideKeyboard) wx.hideKeyboard();
    this.setData({
      pickerOpen: true,
      pickerSelection: this.data.selectedFunctions.map((item) => ({ ...item })),
    });
    this.updatePickerMiddles();
    this.refreshPickerRows();
    if (api.session()) this.loadSavedJobs();
  },
  closeJobPicker() {
    clearTimeout(this._pickerSearchTimer);
    this.setData({ pickerOpen: false });
  },
  stopTouchMove() {},
  async loadSavedJobs() {
    if (this._savedJobsRequest || !api.session()) return;
    this.setData({ pickerJobsLoading: true, pickerJobsError: "" });
    this._savedJobsRequest = true;
    try {
      const result = await api.request("/job-profiles?page_size=100");
      if (!this._alive) return;
      this._savedJobs = result.items;
      this._savedJobsLoaded = true;
      if (this.data.pickerOpen) this.refreshPickerRows();
    } catch (e) {
      if (this._alive)
        this.setData({
          pickerJobsError: "我的岗位暂未加载，可重试或继续选择通用岗位。",
        });
    } finally {
      this._savedJobsRequest = false;
      if (this._alive) this.setData({ pickerJobsLoading: false });
    }
  },
  updatePickerMiddles() {
    const groups = jobFunctionGroups.filter(
      (item) =>
        this.data.pickerCategory === "ALL" ||
        item.code === this.data.pickerCategory,
    );
    this._pickerMiddleOptions = [
      { code: "", name: "全部细分职能" },
      ...new Map(
        groups
          .reduce((all, group) => all.concat(group.children), [])
          .map((item) => [item.code, { code: item.code, name: item.name }]),
      ).values(),
    ];
    const index = this._pickerMiddleOptions.findIndex(
      (item) => item.code === this.data.pickerMiddle,
    );
    this.setData({
      pickerMiddleNames: this._pickerMiddleOptions.map((item) => item.name),
      pickerMiddleIndex: Math.max(0, index),
      pickerMiddle: index < 0 ? "" : this.data.pickerMiddle,
    });
  },
  pickerCategoryChange(e) {
    const index = Number(e.detail.value);
    if (!categories[index]) return;
    this.setData({
      pickerCategoryIndex: index,
      pickerCategory: categories[index].code,
      pickerMiddle: "",
    });
    this.updatePickerMiddles();
    this.refreshPickerRows();
  },
  pickerMiddleChange(e) {
    const index = Number(e.detail.value);
    const middle = this._pickerMiddleOptions[index];
    if (!middle) return;
    this.setData({ pickerMiddleIndex: index, pickerMiddle: middle.code });
    this.refreshPickerRows();
  },
  pickerSearchInput(e) {
    this.setData({ pickerSearch: e.detail.value });
    clearTimeout(this._pickerSearchTimer);
    this._pickerSearchTimer = setTimeout(() => {
      if (this._alive && this.data.pickerOpen) this.refreshPickerRows();
    }, 150);
  },
  pickerSearchConfirm() {
    clearTimeout(this._pickerSearchTimer);
    this.refreshPickerRows();
    if (wx.hideKeyboard) wx.hideKeyboard();
  },
  refreshPickerRows(reset = true) {
    const query = this.data.pickerSearch.trim().toLocaleLowerCase();
    this._pickerMatches = filterJobFunctions({
      categoryCode:
        this.data.pickerCategory === "ALL"
          ? undefined
          : this.data.pickerCategory,
      subcategoryCode: this.data.pickerMiddle || undefined,
      search: query,
    });
    this._pickerVisibleCount = reset
      ? pickerBatchSize
      : this._pickerVisibleCount + pickerBatchSize;
    const selected = new Set(
      this.data.pickerSelection.map((item) => item.code),
    );
    const pickerRows = this._pickerMatches
      .slice(0, this._pickerVisibleCount)
      .map((item) => ({ ...item, selected: selected.has(item.code) }));
    const pickerSavedJobs = this._savedJobs
      .filter((item) =>
        `${item.job_title} ${item.jd_text}`.toLocaleLowerCase().includes(query),
      )
      .map((item) => ({
        id: item.id,
        title: item.job_title,
        preview: item.jd_text.slice(0, 110),
        level: levelLabels[item.seniority] || item.seniority,
      }));
    this.setData(
      {
        pickerRows,
        pickerSavedJobs,
        pickerTotal: this._pickerMatches.length,
        pickerHasMore: this._pickerMatches.length > pickerRows.length,
        ...(reset ? { pickerScrollTop: this._pickerScrollTop || 0 } : {}),
      },
      () => {
        if (reset && this._alive && this.data.pickerOpen) {
          this._pickerScrollTop = 0;
          this.setData({ pickerScrollTop: 0 });
        }
      },
    );
  },
  pickerScrolled(e) {
    this._pickerScrollTop = e.detail.scrollTop;
  },
  loadMoreFunctions() {
    if (this.data.pickerHasMore) this.refreshPickerRows(false);
  },
  toggleFunction(e) {
    const code = e.currentTarget.dataset.code;
    const current = this.data.pickerSelection;
    let next;
    if (current.some((item) => item.code === code))
      next = current.filter((item) => item.code !== code);
    else {
      if (current.length >= 3) {
        api.showError(new Error("最多选择三个岗位"));
        return;
      }
      const item = (this._pickerMatches || []).find(
        (role) => role.code === code,
      );
      if (!item) return;
      next = [...current, item];
    }
    const selected = new Set(next.map((item) => item.code));
    this.setData({
      pickerSelection: next,
      pickerRows: this.data.pickerRows.map((item) => ({
        ...item,
        selected: selected.has(item.code),
      })),
    });
  },
  chooseSavedJob(e) {
    const item = this._savedJobs.find(
      (job) => job.id === e.currentTarget.dataset.id,
    );
    if (!item) return;
    this._formRevision++;
    this._generatedJD = item.jd_text;
    this.setData({
      title: item.job_title,
      jd: item.jd_text,
      seniority: item.seniority,
      job: item,
      selectedFunctions: [],
      jdOrigin: "SAVED",
      pickerOpen: false,
      error: "",
    });
    this.saveDraft();
  },
  confirmFunctions() {
    const items = this.data.pickerSelection;
    if (!items.length || this.data.pickerJobsLoading) return;
    const generated = generateJobDescription(items, this._savedJobs);
    const jd = mergeJobDescription(this.data.jd, this._generatedJD, generated);
    const title = items.map((item) => item.name).join("、");
    if (title.length > 100 || jd.length > 30000) {
      api.showError(
        new Error(
          title.length > 100
            ? "所选岗位名称合计超过 100 字，请减少岗位。"
            : "聚合后的 JD 超过 30000 字，请先精简现有内容。",
        ),
      );
      return;
    }
    this._formRevision++;
    this._generatedJD = generated;
    this.setData({
      title,
      jd,
      selectedFunctions: items.map((item) => ({ ...item })),
      jdOrigin: "GENERATED",
      job: null,
      pickerOpen: false,
      error: "",
    });
    this.saveDraft();
  },
  useCustomJob() {
    this._formRevision++;
    this.setData({
      title: this.data.title || this.data.pickerSearch.trim(),
      job: null,
      pickerOpen: false,
    });
    this.saveDraft();
  },
  async loadResumes() {
    try {
      const data = await api.request("/resumes?page_size=100");
      const resumes = data.items.filter(
        (r) => r.parse_status === "READY" && r.available,
      );
      const selected = this.data.resumes[this.data.resumeIndex - 1];
      const nextIndex = selected
        ? resumes.findIndex((r) => r.id === selected.id) + 1
        : 0;
      this.setData({
        resumes,
        resumeNames: ["不关联简历", ...resumes.map((r) => r.filename)],
        resumeIndex: Math.max(0, nextIndex),
      });
    } catch (e) {
      this.setData({ error: e.message });
    }
  },
  input(e) {
    if (this.data.busy) return;
    const field = e.currentTarget.dataset.field;
    this._formRevision++;
    this.setData({ [field]: e.detail.value, job: null });
    this.saveDraft();
  },
  select(e) {
    if (this.data.busy) return;
    const { field, value } = e.currentTarget.dataset;
    if (field === "seniority") this._formRevision++;
    this.setData({
      [field]: ["duration", "count"].includes(field) ? Number(value) : value,
      ...(field === "seniority" ? { job: null } : {}),
      ...(field === "mode" ? { permissionIssue: null } : {}),
    });
    this.saveDraft();
  },
  saveDraft() {
    wx.setStorageSync("interviewer.draft.setup", {
      title: this.data.title,
      jd: this.data.jd,
      seniority: this.data.seniority,
      generatedJD: this._generatedJD,
      selectedFunctions: this.data.selectedFunctions,
      jdOrigin: this.data.jdOrigin,
      jobId: this.data.job ? this.data.job.id : "",
    });
  },
  toggleMedia() {
    if (this.data.busy) return;
    this.setData({ mediaAccepted: !this.data.mediaAccepted });
  },
  toggleFollow(e) {
    if (this.data.busy) return;
    this.setData({ followUp: e.detail.value });
  },
  resume(e) {
    if (this.data.busy) return;
    this.setData({ resumeIndex: Number(e.detail.value) });
  },
  resumes() {
    if (api.ensureLogin()) wx.navigateTo({ url: "/pages/resumes/index" });
  },
  toggleJobDetails() {
    this.setData({ jobDetailsOpen: !this.data.jobDetailsOpen });
  },
  async settings() {
    try {
      const resolved = await permissions.openPermissionSettings(
        this.data.permissionIssue,
      );
      if (resolved && this._alive) {
        this.setData({ permissionIssue: null });
        wx.showToast({ title: "权限已更新，请重新点击开始", icon: "none" });
      }
    } catch (error) {
      api.showError(error);
    }
  },
  back() {
    this.setData({ step: 1, error: "", permissionIssue: null });
  },
  async next() {
    if (this.data.busy || !api.ensureLogin()) return;
    const title = this.data.title.trim();
    const jd = this.data.jd.trim();
    if (!title) {
      api.showError(new Error("请输入目标岗位名称"));
      return;
    }
    if (jd && jd.length < 10) {
      api.showError(new Error("岗位描述至少输入 10 个字，或留空使用通用能力"));
      return;
    }
    this.setData({ busy: true, error: "", progress: "正在提取岗位能力…" });
    try {
      let job = this.data.job;
      if (!job) {
        job = await api.post("/job-profiles", {
          job_title: title,
          jd_text:
            jd ||
            `仅提供岗位名称：${title}。未提供招聘JD，请基于此岗位的通用能力进行模拟，不假设具体公司要求。`,
          seniority: this.data.seniority,
        });
        if (!this._alive) return;
        this.setData({ job });
        this.saveDraft();
      } else {
        job = await api.request("/job-profiles/" + job.id);
        if (this._alive) this.setData({ job });
      }
      const end = Date.now() + 120000;
      let retried = false;
      while (job.status !== "READY") {
        if (!this._alive) return;
        if (job.status === "FAILED") {
          if (retried || !job.task_id)
            throw new Error("岗位解析失败，请修改内容后重试");
          retried = true;
          this.setData({ progress: "正在重试岗位解析…" });
          await api.post("/tasks/" + job.task_id + "/retry");
        }
        if (Date.now() > end) throw new Error("岗位仍在解析，请稍后点击继续");
        await new Promise((resolve) => setTimeout(resolve, 2000));
        job = await api.request("/job-profiles/" + job.id);
        if (this._alive) this.setData({ job });
      }
      if (this._alive) {
        this.setData({ job, step: 2 });
        this.saveDraft();
      }
    } catch (e) {
      if (this._alive) this.setData({ error: e.message });
    } finally {
      if (this._alive) this.setData({ busy: false });
    }
  },
  async start() {
    if (this.data.busy || !api.ensureLogin()) return;
    if (this.data.mode !== "TEXT" && !this.data.mediaAccepted) {
      api.showError(new Error("请先同意本次录音或录像的处理说明"));
      return;
    }
    this.setData({
      busy: true,
      progress: "正在准备你的面试…",
      error: "",
      permissionIssue: null,
    });
    try {
      await authorizeMedia(this.data.mode);
      if (!this._alive) return;
      const resume = this.data.resumes[this.data.resumeIndex - 1];
      const payload = {
        job_profile_id: this.data.job.id,
        resume_asset_id: resume ? resume.id : null,
        config: {
          mode: this.data.mode,
          duration_minutes: this.data.duration,
          difficulty: this.data.difficulty,
          question_count: this.data.count,
          language: "zh-CN",
          interview_type: this.data.type,
          allow_follow_up: this.data.followUp,
        },
      };
      const result = await api.post("/interviews", payload, {
        key: api.actionKey("create-" + this._createId, payload),
      });
      if (!this._alive) return;
      wx.removeStorageSync("interviewer.draft.setup");
      wx.redirectTo({ url: "/pages/" + (this.data.mode === "TEXT" ? "session" : "conversation") + "/index?id=" + result.interview_id });
    } catch (e) {
      if (this._alive)
        this.setData({
          error: e.isNativePermissionError ? "" : e.message,
          permissionIssue: permissions.issue(e),
        });
    } finally {
      if (this._alive) this.setData({ busy: false });
    }
  },
}));
