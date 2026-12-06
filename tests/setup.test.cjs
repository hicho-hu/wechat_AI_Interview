const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const ok = (options, data) =>
  options.success({ statusCode: 200, data: { code: "OK", data } });
function setup(options = {}) {
  const h = harness(options);
  if (options.auth) h.login();
  if (options.seed) options.seed(h);
  const definition = h.load("pages/setup/index.js");
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch, callback) {
      Object.assign(this.data, patch);
      if (callback) callback();
    },
  };
  for (const [key, fn] of Object.entries(definition))
    if (typeof fn === "function") page[key] = fn.bind(page);
  page.onLoad({});
  const catalog = h.load("features/jobs/catalog.js");
  function choose(name) {
    page.setData({ pickerSearch: name });
    page.refreshPickerRows();
    const item = page.data.pickerRows.find((role) => role.name === name);
    assert(item, name);
    page.toggleFunction({ currentTarget: { dataset: { code: item.code } } });
    return item;
  }
  return { h, page, choose, catalog };
}
test("picker selection is transactional, limited to three and can be removed across filters", () => {
  const { h, page, choose } = setup();
  page.setData({ title: "原岗位", jd: "原始岗位职责和经验要求，需要保留" });
  page.openJobPicker();
  const python = choose("Python");
  choose("前端开发");
  choose("AI产品经理");
  choose("会计师");
  assert.equal(page.data.pickerSelection.length, 3);
  assert(h.toasts.includes("最多选择三个岗位"));
  page.toggleFunction({ currentTarget: { dataset: { code: python.code } } });
  assert.equal(page.data.pickerSelection.length, 2);
  page.closeJobPicker();
  assert.equal(page.data.title, "原岗位");
  assert.equal(page.data.jd, "原始岗位职责和经验要求，需要保留");
  assert.equal(page.data.selectedFunctions.length, 0);
  page.openJobPicker();
  assert.equal(page.data.pickerSelection.length, 0);
  page.onUnload();
});
test("confirming functions fills title and JD while retaining an existing manual description", () => {
  const { h, page, choose } = setup();
  page.setData({ jd: "需要熟悉支付业务与无障碍规范。" });
  page.openJobPicker();
  choose("Python");
  choose("前端开发");
  page.confirmFunctions();
  assert.equal(page.data.title, "Python、前端开发");
  assert.equal(page.data.pickerOpen, false);
  assert(page.data.jd.includes("HTML、CSS"));
  assert(page.data.jd.includes("需要熟悉支付业务与无障碍规范。"));
  assert.equal(page.data.job, null);
  assert.equal(page.data.jdOrigin, "GENERATED");
  assert.equal(
    h.storage.get("interviewer.draft.setup").selectedFunctions.length,
    2,
  );
  page.onUnload();
});
test("changing roles after editing JD preserves changes and invalidates the old parsed job", () => {
  const { page, choose } = setup();
  page.openJobPicker();
  const python = choose("Python");
  page.confirmFunctions();
  const jd =
    page.data.jd
      .split("\n")
      .filter((line) => !line.includes("团队协作"))
      .join("\n") + "\n必须掌握无障碍规范。";
  page.input({
    currentTarget: { dataset: { field: "jd" } },
    detail: { value: jd },
  });
  page.setData({ job: { id: "old", status: "READY" } });
  page.openJobPicker();
  page.toggleFunction({ currentTarget: { dataset: { code: python.code } } });
  choose("前端开发");
  page.confirmFunctions();
  assert.equal(page.data.title, "前端开发");
  assert.equal(page.data.job, null);
  assert(page.data.jd.includes("必须掌握无障碍规范"));
  assert(!page.data.jd.includes("团队协作"));
  assert(!page.data.jd.includes("【Python】"));
  page.onUnload();
});
test("saved job selection restores JD and level and reuses its server ID until the payload changes", async () => {
  const saved = {
    id: "saved",
    job_title: "Python",
    jd_text: "这是用户保存的完整 Python 岗位职责和经验要求。",
    seniority: "SENIOR",
    status: "READY",
  };
  const { h, page } = setup({
    auth: true,
    request(options) {
      if (options.method === "POST")
        ok(options, { ...saved, ...options.data, id: "new" });
      else ok(options, saved);
    },
  });
  page._savedJobs = [saved];
  page.chooseSavedJob({ currentTarget: { dataset: { id: "saved" } } });
  assert.equal(page.data.seniority, "SENIOR");
  assert.equal(page.data.jd, saved.jd_text);
  await page.next();
  assert.equal(page.data.step, 2);
  assert.equal(page.data.job.id, "saved");
  assert.equal(h.calls.filter((call) => call.method === "POST").length, 0);
  page.back();
  page.input({
    currentTarget: { dataset: { field: "jd" } },
    detail: { value: saved.jd_text + "补充新的目标要求。" },
  });
  await page.next();
  assert.equal(page.data.job.id, "new");
  assert.equal(h.calls.filter((call) => call.method === "POST").length, 1);
  assert(
    h.calls
      .find((call) => call.method === "POST")
      .data.jd_text.includes("补充新的目标要求"),
  );
  page.onUnload();
});
test("restoring a parsed draft keeps the original generated baseline and manual JD edits", async () => {
  const h0 = harness();
  const python = h0
    .load("features/jobs/catalog.js")
    .filterJobFunctions({ search: "Python" })[0];
  const generated = h0
    .load("features/jobs/description.js")
    .generateJobDescription([python]);
  const edited = generated + "\n必须熟悉无障碍规范。";
  const { page, choose } = setup({
    auth: true,
    seed(h) {
      h.storage.set("interviewer.draft.setup", {
        title: "Python",
        jd: edited,
        seniority: "MIDDLE",
        generatedJD: generated,
        selectedFunctions: [python],
        jobId: "draft-job",
        jdOrigin: "GENERATED",
      });
    },
    request(options) {
      ok(
        options,
        options.url.includes("?")
          ? { items: [] }
          : {
              id: "draft-job",
              job_title: "Python",
              jd_text: edited,
              seniority: "MIDDLE",
              status: "READY",
            },
      );
    },
  });
  await tick();
  assert.equal(page._generatedJD, generated);
  assert.equal(page.data.selectedFunctions.length, 1);
  page.openJobPicker();
  await tick();
  page.toggleFunction({ currentTarget: { dataset: { code: python.code } } });
  choose("前端开发");
  page.confirmFunctions();
  assert(page.data.jd.includes("必须熟悉无障碍规范"));
  assert(!page.data.jd.includes("【Python】"));
  page.onUnload();
});
test("an old draft response cannot overwrite newer edits", async () => {
  let pending;
  const { page } = setup({
    auth: true,
    seed(h) {
      h.storage.set("interviewer.draft.setup", {
        title: "旧岗位",
        jd: "旧岗位职责和经验要求",
        jobId: "old",
      });
    },
    request(options) {
      pending = options;
    },
  });
  page.input({
    currentTarget: { dataset: { field: "title" } },
    detail: { value: "新的自定义岗位" },
  });
  ok(pending, {
    id: "old",
    job_title: "旧岗位",
    jd_text: "旧岗位职责和经验要求",
    seniority: "MIDDLE",
    status: "READY",
  });
  await tick();
  assert.equal(page.data.title, "新的自定义岗位");
  assert.equal(page.data.job, null);
  page.onUnload();
});
test("picker filtering and paging avoid rendering all 1058 roles and reset invalid subcategories", () => {
  const { page, catalog } = setup();
  page.openJobPicker();
  assert.equal(page.data.pickerRows.length, 40);
  assert.equal(page.data.pickerTotal, 1058);
  page.loadMoreFunctions();
  assert.equal(page.data.pickerRows.length, 80);
  const techIndex =
    catalog.jobFunctionGroups.findIndex((group) => group.code === "9F02") + 1;
  page.pickerCategoryChange({ detail: { value: techIndex } });
  assert(page.data.pickerRows.every((item) => item.categoryCode === "9F02"));
  assert.equal(page.data.pickerRows.length, 40);
  page.pickerMiddleChange({ detail: { value: 1 } });
  const oldMiddle = page.data.pickerMiddle;
  const financeIndex =
    catalog.jobFunctionGroups.findIndex((group) => group.code === "9F04") + 1;
  page.pickerCategoryChange({ detail: { value: financeIndex } });
  assert.equal(page.data.pickerMiddle, "");
  assert.notEqual(oldMiddle, "");
  assert(page.data.pickerRows.every((item) => item.categoryCode === "9F04"));
  page.onUnload();
});
test("failed saved-job loading still permits catalog-generated JD and custom jobs", async () => {
  const { page, choose } = setup({
    auth: true,
    request(options) {
      options.fail({ errMsg: "request:fail" });
    },
  });
  page.openJobPicker();
  await tick();
  assert.equal(page.data.pickerJobsLoading, false);
  assert(page.data.pickerJobsError);
  choose("Python");
  page.confirmFunctions();
  assert.equal(page.data.title, "Python");
  assert(page.data.jd.includes("Python"));
  page.setData({ title: "", pickerSearch: "我的自定义岗位" });
  page.useCustomJob();
  assert.equal(page.data.title, "我的自定义岗位");
  assert(page.data.jd.includes("Python"));
  page.onUnload();
});
test("an oversized merged JD is rejected without changing the current form", () => {
  const { h, page, choose } = setup();
  const jd = "需".repeat(30000);
  page.setData({ title: "原岗位", jd });
  page.openJobPicker();
  choose("Python");
  page.confirmFunctions();
  assert.equal(page.data.title, "原岗位");
  assert.equal(page.data.jd, jd);
  assert.equal(page.data.pickerOpen, true);
  assert(h.toasts.some((message) => message.includes("30000")));
  page.onUnload();
});

test("pending parsing keeps the submitted job and visible form consistent", async () => {
  let pending;
  const { page } = setup({
    auth: true,
    request(options) {
      pending = options;
    },
  });
  page.setData({
    title: "Python",
    jd: "负责 Python 服务开发、事务设计和缓存优化。",
  });
  const next = page.next();
  assert.equal(page.data.busy, true);
  page.input({
    currentTarget: { dataset: { field: "title" } },
    detail: { value: "另一个岗位" },
  });
  page.select({
    currentTarget: { dataset: { field: "seniority", value: "EXPERT" } },
  });
  assert.equal(page.data.title, "Python");
  assert.equal(page.data.seniority, "MIDDLE");
  ok(pending, {
    id: "ready",
    job_title: "Python",
    jd_text: page.data.jd,
    seniority: "MIDDLE",
    status: "READY",
  });
  await next;
  assert.equal(page.data.step, 2);
  assert.equal(page.data.job.job_title, page.data.title);
  page.onUnload();
});
