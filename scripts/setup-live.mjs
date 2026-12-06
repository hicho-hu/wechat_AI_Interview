// Validate the native setup controller against the real API using synthetic data.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
const { harness } = require("../tests/helpers.cjs");
const created = new Set();
const h = harness({
  request(options) {
    fetch(options.url, {
      method: options.method,
      headers: options.header,
      body:
        options.data === undefined ? undefined : JSON.stringify(options.data),
      signal: AbortSignal.timeout(options.timeout || 30000),
    })
      .then(async (response) => {
        const data = await response.json();
        if (
          options.method === "POST" &&
          options.url.endsWith("/job-profiles") &&
          data.code === "OK"
        )
          created.add(data.data.id);
        options.success({ statusCode: response.status, data });
      })
      .catch((error) => options.fail({ errMsg: error.message }));
  },
});
h.storage.set(
  "interviewer.apiBaseUrl",
  process.env.API_BASE_URL || "http://localhost:8000",
);
const api = h.load("utils/api.js");
const { grant } = h.load("utils/consent.js");
let page;
async function waitForSavedJobs() {
  const end = Date.now() + 40000;
  while (page.data.pickerJobsLoading) {
    if (Date.now() > end) throw new Error("Saved job loading timed out");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(page.data.pickerJobsError, "");
}
try {
  const login = await api.post(
    "/auth/dev-login",
    { identity: "mini-setup-live-" + api.nonce(), nickname: "合成岗位联调" },
    { auth: false },
  );
  api.saveSession(login);
  await grant(["PRIVACY", "TERMS", "AI_PROCESSING"]);
  const definition = h.load("pages/setup/index.js");
  page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch, callback) {
      Object.assign(this.data, patch);
      if (callback) callback();
    },
  };
  page.onLoad({});
  page.openJobPicker();
  await waitForSavedJobs();
  for (const name of ["Python", "前端开发"]) {
    page.setData({ pickerSearch: name });
    page.refreshPickerRows();
    const role = page.data.pickerRows.find((item) => item.name === name);
    assert(role);
    page.toggleFunction({ currentTarget: { dataset: { code: role.code } } });
  }
  page.confirmFunctions();
  assert.equal(page.data.title, "Python、前端开发");
  assert(page.data.jd.includes("【Python】"));
  assert(page.data.jd.includes("【前端开发】"));
  const edited =
    page.data.jd +
    "\n合成自动化测试要求：请围绕系统设计与团队协作生成练习重点。";
  page.input({
    currentTarget: { dataset: { field: "jd" } },
    detail: { value: edited },
  });
  await page.next();
  assert.equal(page.data.step, 2, page.data.error);
  assert.equal(page.data.job.status, "READY");
  assert.equal(page.data.job.jd_text, edited);
  const id = page.data.job.id;
  page.back();
  page._savedJobsLoaded = false;
  page.openJobPicker();
  await waitForSavedJobs();
  assert(page.data.pickerSavedJobs.some((item) => item.id === id));
  page.chooseSavedJob({ currentTarget: { dataset: { id } } });
  const posts = () =>
    h.calls.filter(
      (call) => call.method === "POST" && call.url.endsWith("/job-profiles"),
    ).length;
  const before = posts();
  await page.next();
  assert.equal(page.data.step, 2, page.data.error);
  assert.equal(page.data.job.id, id);
  assert.equal(posts(), before);
  await mkdir("artifacts", { recursive: true });
  await writeFile(
    "artifacts/setup-live-result.json",
    JSON.stringify(
      {
        passed: true,
        at: new Date().toISOString(),
        checks: [
          "real saved-job list",
          "multi-role title/JD fill",
          "manual edit submitted unchanged",
          "server JD parsing READY",
          "saved JD/level reuse",
          "unchanged job ID avoids duplicate creation",
        ],
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS: native role selection → JD merge/edit → actual API parsing → saved job reuse without duplicate creation.",
  );
} finally {
  if (page) page.onUnload();
  for (const id of created)
    await api
      .request("/job-profiles/" + id, { method: "DELETE" })
      .catch((error) => console.error("Synthetic job cleanup:", error.message));
  if (api.session())
    await api
      .request("/users/me/data", { method: "DELETE" })
      .catch((error) =>
        console.error("Synthetic account cleanup:", error.message),
      );
}
