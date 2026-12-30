const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const { upload } = require("../../utils/upload.js");
const permissions = require("../../utils/permissions.js");
Page(sharePage({
  data: {
    items: [],
    hasAiResumes: false,
    loading: true,
    uploading: false,
    selecting: false,
    actionError: "",
    permissionIssue: null,
    error: "",
    message: "",
    hasMore: false,
    page: 0,
    total: 0,
  },
  onLoad() {
    this._alive = true;
  },
  onShow() {
    this._visible = true;
    if (api.ensureLogin()) this.load();
  },
  onHide() {
    this._visible = false;
    clearTimeout(this._timer);
  },
  onUnload() {
    this._alive = false;
    clearTimeout(this._timer);
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  onReachBottom() {
    if (this.data.hasMore) this.load(false);
  },
  async load(reset = true) {
    if (this._fetching) return;
    this._fetching = true;
    clearTimeout(this._timer);
    try {
      const page = reset ? 1 : this.data.page + 1;
      const data = await api.request("/resumes?page=" + page + "&page_size=20");
      const rows = data.items.map((r) => ({
        ...r,
        sizeLabel: (r.size_bytes / 1024).toFixed(0) + " KB",
        dateLabel: ui.dateText(r.created_at),
        statusLabel:
          r.parse_status === "READY"
            ? r.available
              ? "可用于面试"
              : "文件已过期"
            : r.parse_status === "FAILED"
              ? "解析失败"
              : "正在解析",
      }));
      const items = reset ? rows : [...this.data.items, ...rows];
      if (this._alive)
        this.setData({
          items,
          hasAiResumes: items.some((r) => r.available !== false && ["READY", "PENDING", "PROCESSING", "PARSING"].includes(r.parse_status)),
          total: data.total,
          page,
          hasMore: items.length < data.total,
          error: "",
        });
      if (
        this._visible &&
        items.some((r) => !["READY", "FAILED"].includes(r.parse_status))
      )
        this._timer = setTimeout(() => this.load(), 5000);
    } catch (e) {
      if (this._alive) this.setData({ error: e.message });
    } finally {
      this._fetching = false;
      if (this._alive) this.setData({ loading: false });
    }
  },
  refresh() {
    this.load();
  },
  async choose() {
    if (this.data.selecting || this.data.uploading || !api.ensureLogin())
      return;
    this.setData({
      selecting: true,
      actionError: "",
      permissionIssue: null,
      message: "",
    });
    try {
      const file = await permissions.chooseResumeFile();
      if (!file || !this._alive) return;
      const ext = file.extension;
      this.setData({
        selecting: false,
        uploading: true,
        message: "正在上传并解析简历…",
      });
      const ticket = await upload(file.path, {
        filename: file.name,
        content_type:
          ext === "pdf"
            ? "application/pdf"
            : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        media_type: "RESUME",
      });
      if (!this._alive) return;
      this.setData({
        message: ticket.reused
          ? "已使用同名简历，替换前请删除旧文件。"
          : "简历已上传，解析后即可使用。",
      });
      await this.load();
    } catch (e) {
      if (this._alive)
        this.setData({
          actionError: e.isNativePermissionError ? "" : e.message,
          permissionIssue: permissions.issue(e),
          message: "",
        });
    } finally {
      if (this._alive) this.setData({ selecting: false, uploading: false });
    }
  },
  async permissionSettings() {
    try {
      const resolved = await permissions.openPermissionSettings(
        this.data.permissionIssue,
      );
      if (resolved && this._alive) {
        this.setData({ permissionIssue: null });
        wx.showToast({ title: "授权已更新，请重新选择简历", icon: "none" });
      }
    } catch (error) {
      api.showError(error);
    }
  },
  async remove(e) {
    const row = this.data.items[e.currentTarget.dataset.index];
    if (
      !(await ui.confirm(
        "删除这份简历？",
        "简历及原始文件将不可访问。已生成的历史面试报告仍会保留。",
        "删除简历",
      ))
    )
      return;
    try {
      await api.request("/resumes/" + row.id, { method: "DELETE" });
      await this.load();
    } catch (error) {
      api.showError(error);
    }
  },
  async retry(e) {
    const row = this.data.items[e.currentTarget.dataset.index];
    if (!row.task_id) return;
    try {
      await api.post("/tasks/" + row.task_id + "/retry");
      await this.load();
    } catch (error) {
      api.showError(error);
    }
  },
  async preview(e) {
    const row = this.data.items[e.currentTarget.dataset.index];
    try {
      const current = await api.request("/resumes/" + row.id);
      if (!current.download_url) throw new Error("文件已过期或不可访问");
      const file = await new Promise((resolve, reject) =>
        wx.downloadFile({
          url: api.absoluteUrl(current.download_url),
          success: (r) =>
            r.statusCode === 200
              ? resolve(r.tempFilePath)
              : reject(new Error("文件下载失败")),
          fail: () => reject(new Error("文件下载失败，请重试")),
        }),
      );
      wx.openDocument({
        filePath: file,
        fileType: row.filename.split(".").pop().toLowerCase(),
        showMenu: false,
        fail: () =>
          api.showError(new Error("无法预览此文件，请重新导出为 PDF 后上传")),
      });
    } catch (error) {
      api.showError(error);
    }
  },
}));
