// Exercise the actual mini program request/upload adapters against a running API.
// All generated users, files, JD and answers are synthetic. Successful runs clean up.
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir, unlink } from "node:fs/promises";
import assert from "node:assert/strict";
import { resolve } from "node:path";
const require = createRequire(import.meta.url);
const storage = new Map();
storage.set(
  "interviewer.apiBaseUrl",
  process.env.API_BASE_URL || "http://localhost:8000",
);
globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: "develop" } }),
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, data) => storage.set(key, data),
  removeStorageSync: (key) => storage.delete(key),
  getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
  getFileSystemManager: () => ({
    readFile: (options) =>
      readFile(options.filePath)
        .then((b) =>
          options.success({
            data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
          }),
        )
        .catch(options.fail),
    unlink: (options) => unlink(options.filePath).catch(() => {}),
  }),
  request: (options) => {
    const isBytes = options.data instanceof ArrayBuffer;
    fetch(options.url, {
      method: options.method,
      headers: options.header,
      body:
        options.data === undefined
          ? undefined
          : isBytes
            ? options.data
            : JSON.stringify(options.data),
      signal: AbortSignal.timeout(options.timeout || 30000),
    })
      .then(async (response) => {
        const body = await response.text();
        let data;
        try {
          data = JSON.parse(body);
        } catch {
          data = body;
        }
        options.success({
          statusCode: response.status,
          data,
          header: Object.fromEntries(response.headers),
        });
      })
      .catch((error) => options.fail({ errMsg: error.message }));
  },
};
const api = require("../miniprogram/utils/api");
const { grant } = require("../miniprogram/utils/consent");
const { upload } = require("../miniprogram/utils/upload");
const waitFor = async (get, ready, description) => {
  const end = Date.now() + 180000;
  while (Date.now() < end) {
    const value = await get();
    if (ready(value)) return value;
    if (["FAILED", "REPORT_FAILED"].includes(value.status))
      throw new Error(
        description + " failed: " + (value.failure_code || value.error_code),
      );
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(description + " timed out");
};
function pdf(text) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = `BT /F1 12 Tf 50 700 Td (${text}) Tj ET`;
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  let data = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(data));
    data += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const offset = Buffer.byteLength(data);
  data += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((o) => String(o).padStart(10, "0") + " 00000 n \n")
    .join(
      "",
    )}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  return data;
}
await mkdir("artifacts", { recursive: true });
const checks = [];
const interviews = [];
let job;
let resume;
let order;
try {
  const login = await api.post(
    "/auth/dev-login",
    { identity: "mini-integration-" + api.nonce(), nickname: "小程序合成测试" },
    { auth: false },
  );
  api.saveSession(login);
  checks.push("dev login");
  await grant(["PRIVACY", "TERMS", "AI_PROCESSING", "MICROPHONE", "CAMERA"]);
  checks.push("versioned consents");
  const file = resolve("artifacts/synthetic-resume.pdf");
  await writeFile(
    file,
    pdf(
      "SYNTHETIC TEST ONLY. Python developer. Built an API with SQL transactions and Redis caching.",
    ),
  );
  resume = await upload(file, {
    filename: "synthetic-mini-resume.pdf",
    content_type: "application/pdf",
    media_type: "RESUME",
  });
  const resumeRow = await api.request("/resumes/" + resume.resume_id);
  assert.equal(resumeRow.parse_status, "READY");
  checks.push("resume raw PUT + completion + parse");
  const reused = await upload(file, {
    filename: "synthetic-mini-resume.pdf",
    content_type: "application/pdf",
    media_type: "RESUME",
  });
  assert(reused.reused);
  checks.push("resume deduplication");
  job = await api.post("/job-profiles", {
    job_title: "合成测试 Python 后端工程师",
    jd_text:
      "仅用于自动化测试：负责 Python API 开发、MySQL 事务设计和 Redis 缓存优化；与团队协作排查性能问题。",
    seniority: "MIDDLE",
  });
  await waitFor(
    () => api.request("/job-profiles/" + job.id),
    (j) => j.status === "READY",
    "JD parsing",
  );
  checks.push("JD parsing");
  const config = {
    mode: "TEXT",
    question_count: 1,
    duration_minutes: 15,
    allow_follow_up: false,
    max_follow_ups: 0,
  };
  const payload = {
    job_profile_id: job.id,
    resume_asset_id: resume.resume_id,
    config,
  };
  const key = api.actionKey("integration-create", payload);
  const created = await api.post("/interviews", payload, { key });
  interviews.push(created.interview_id);
  assert.equal(
    (await api.post("/interviews", payload, { key })).interview_id,
    created.interview_id,
  );
  checks.push("idempotent creation");
  let row = await waitFor(
    () => api.request("/interviews/" + created.interview_id),
    (i) => i.status === "READY",
    "Interview plan",
  );
  row = await api.post("/interviews/" + row.id + "/start");
  assert.equal(
    (await api.post("/interviews/" + row.id + "/pause")).status,
    "PAUSED",
  );
  assert.equal(
    (await api.post("/interviews/" + row.id + "/resume")).status,
    "IN_PROGRESS",
  );
  checks.push("start / pause / resume");
  const answer = {
    text: "这是合成自动化测试回答。我负责 Python API 的缓存优化，先通过日志测量耗时，再排查数据库重复查询，设计 Redis 缓存失效策略，并通过压测对比优化前后的响应时间。实际数值需以真实项目记录为准，本测试不声明任何真实业绩。",
  };
  const turnId = row.current_question.id;
  const answerKey = api.actionKey("integration-answer-" + turnId, answer);
  const result = await api.post(
    "/interviews/" + row.id + "/turns/" + turnId + "/submit",
    answer,
    { key: answerKey },
  );
  assert.equal(
    (
      await api.post(
        "/interviews/" + row.id + "/turns/" + turnId + "/submit",
        answer,
        { key: answerKey },
      )
    ).task_id,
    result.task_id,
  );
  checks.push("idempotent answer");
  await waitFor(
    () => api.request("/tasks/" + result.task_id),
    (t) => t.status === "SUCCEEDED",
    "Answer processing",
  );
  row = await api.request("/interviews/" + row.id);
  if (row.status === "IN_PROGRESS")
    await api.post(
      "/interviews/" + row.id + "/finish",
      { reason: "USER" },
      { key: api.actionKey("integration-finish-" + row.id) },
    );
  const report = await waitFor(
    () => api.request("/interviews/" + row.id + "/report"),
    (r) => !!r.report && r.status === "COMPLETED",
    "Report",
  );
  assert.equal(report.report.dimensions.length, 6);
  assert(report.report.reviews.length >= 1);
  if (report.report.is_mock) assert.equal(report.report.overall_score, null);
  checks.push("report / six dimensions / evidence reviews");
  assert(
    (await api.request("/interviews?page_size=100")).items.some(
      (i) => i.id === row.id,
    ),
  );
  checks.push("history restore");
  const products = await api.request("/billing/products");
  if (products.mock_payment_enabled && products.items.length) {
    order = await api.post(
      "/billing/orders",
      { product_code: products.items[0].code },
      { key: api.actionKey("integration-order") },
    );
    assert.equal(
      (
        await api.post(
          "/billing/orders/" + order.id + "/dev-pay",
          {},
          { key: api.actionKey("integration-pay-" + order.id) },
        )
      ).status,
      "PAID",
    );
    assert.equal(
      (
        await api.post(
          "/billing/orders/" + order.id + "/refund",
          {},
          { key: api.actionKey("integration-refund-" + order.id) },
        )
      ).status,
      "REFUNDED",
    );
    checks.push("mock purchase / refund");
  }
  console.log("PASS: " + checks.join(" → "));
  await writeFile(
    "artifacts/integration-result.json",
    JSON.stringify(
      {
        passed: true,
        at: new Date().toISOString(),
        api: storage.get("interviewer.apiBaseUrl"),
        checks,
        mockReport: report.report.is_mock,
      },
      null,
      2,
    ),
  );
} finally {
  for (const id of interviews)
    await api
      .request("/interviews/" + id, { method: "DELETE" })
      .catch((e) => console.error("Synthetic interview cleanup:", e.message));
  if (resume)
    await api
      .request("/resumes/" + resume.resume_id, { method: "DELETE" })
      .catch((e) => console.error("Synthetic resume cleanup:", e.message));
  if (job)
    await api
      .request("/job-profiles/" + job.id, { method: "DELETE" })
      .catch((e) => console.error("Synthetic JD cleanup:", e.message));
  if (api.session())
    await api
      .request("/users/me/data", { method: "DELETE" })
      .catch((e) => console.error("Synthetic account cleanup:", e.message));
}
