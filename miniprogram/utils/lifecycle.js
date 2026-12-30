const { parseDate } = require("./date.js");
function interviewLifetime(row, now = Date.now()) {
  const start = row?.started_at ? parseDate(row.started_at).getTime() : NaN;
  const end = row?.lifecycle_expires_at ? parseDate(row.lifecycle_expires_at).getTime() : start + 86400000;
  const expired = !!row?.lifecycle_expired || (Number.isFinite(end) && end <= now && ["IN_PROGRESS", "PAUSED"].includes(row.status));
  if (!Number.isFinite(end)) return {lifetimeText: "", lifetimeExpired: false, lifetimeRemaining: null};
  const date = new Date(end);
  const pad = value => String(value).padStart(2, "0");
  return {lifetimeExpired: expired, lifetimeRemaining: Math.max(0, Math.ceil((end - now) / 1000)),
    lifetimeText: expired ? "已满24小时，面试已超时结束" : `有效至 ${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())} · 暂停不延长24小时有效期`};
}
module.exports = {interviewLifetime};
