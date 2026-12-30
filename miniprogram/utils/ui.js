const { interviewLifetime } = require("./lifecycle.js");
const { parseDate } = require("./date.js");
const modes = { TEXT: "文字面试", VOICE: "语音面试", VIDEO: "视频面试" };
const statuses = {
  DRAFT: "准备中",
  PREPARING: "准备中",
  READY: "待开始",
  IN_PROGRESS: "面试中",
  PAUSED: "已暂停",
  FINISHING: "生成报告中",
  COMPLETED: "已完成",
  REPORT_FAILED: "报告待重试",
  FAILED: "准备失败",
  CANCELLED: "已取消",
};
function dateText(value) {
  const d = parseDate(value);
  return Number.isNaN(d.getTime())
    ? ""
    : `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function clock(seconds) {
  const n = Math.max(0, Math.floor(seconds || 0));
  return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
}
function interviewView(row) {
  return {
    ...row,
    modeLabel: modes[row.mode] || row.mode,
    statusLabel: row.lifecycle_expired ? "已超时结束" : statuses[row.status] || row.status,
    ...interviewLifetime(row),
    dateLabel: dateText(row.created_at),
    scoreLabel: row.overall_score == null ? "—" : Math.round(row.overall_score),
    reportable: ["COMPLETED", "FINISHING", "REPORT_FAILED"].includes(
      row.status,
    ),
    resumable: ![
      "COMPLETED",
      "FINISHING",
      "REPORT_FAILED",
      "CANCELLED",
    ].includes(row.status),
  };
}
function openInterview(row) {
  wx.navigateTo({
    url: `/pages/${["COMPLETED", "FINISHING", "REPORT_FAILED"].includes(row.status) ? "report" : row.mode === "TEXT" ? "session" : "conversation"}/index?id=${encodeURIComponent(row.id)}`,
  });
}
function selectTab(page, index) {
  if (typeof page.getTabBar === "function" && page.getTabBar())
    page.getTabBar().setData({ selected: index });
}
function confirm(title, content, confirmText = "确定", cancelText = "取消") {
  return new Promise((resolve) =>
    wx.showModal({
      title,
      content,
      confirmText: Array.from(confirmText).slice(0, 4).join(""),
      cancelText,
      confirmColor: "#22664e",
      success: (r) => resolve(r.confirm),
      fail: () => resolve(false),
    }),
  );
}
module.exports = {
  modes,
  statuses,
  dateText,
  clock,
  interviewView,
  openInterview,
  selectTab,
  confirm,
};
