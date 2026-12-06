const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
function logic() {
  const h = harness();
  const catalog = h.load("features/jobs/catalog.js");
  const jd = h.load("features/jobs/description.js");
  return {
    ...catalog,
    ...jd,
    role: (name) =>
      catalog
        .filterJobFunctions({ search: name })
        .find((item) => item.name === name),
  };
}
test("native catalog retains all Web categories, subcategories and deduplicated roles", () => {
  const { jobFunctionGroups, filterJobFunctions } = logic();
  assert.equal(jobFunctionGroups.length, 26);
  assert.equal(
    jobFunctionGroups.reduce((n, group) => n + group.children.length, 0),
    130,
  );
  const all = filterJobFunctions();
  assert.equal(all.length, 1058);
  assert.equal(new Set(all.map((item) => item.code)).size, 1058);
  assert.equal(filterJobFunctions({ search: " pYtHoN " })[0].name, "Python");
  assert(
    filterJobFunctions({ categoryCode: "9F25", search: "农业" }).some(
      (item) => item.name === "农业技术员",
    ),
  );
  for (const subcategoryCode of ["7900", "2600"])
    assert(
      filterJobFunctions({ categoryCode: "9F02", subcategoryCode }).some(
        (item) => item.code === "A0LB",
      ),
    );
  assert.equal(
    filterJobFunctions({ categoryCode: "9F04", subcategoryCode: "0100" })
      .length,
    0,
  );
});
test("multi-role JD includes each role once, deduplicates common requirements and supports nontechnical roles", () => {
  const { role, generateJobDescription } = logic();
  const result = generateJobDescription([
    role("Python"),
    role("前端开发"),
    role("Python"),
  ]);
  assert(result.includes("【Python】"));
  assert(result.includes("【前端开发】"));
  assert(result.includes("HTML、CSS"));
  assert(result.includes("Python、常用 Web 框架"));
  assert.equal(result.match(/【Python】/g).length, 1);
  assert.equal(result.match(/团队协作/g).length, 1);
  assert(generateJobDescription([role("会计师")]).includes("会计准则"));
  const agriculture = generateJobDescription([role("农业技术员")]);
  assert(!agriculture.includes("后端服务"));
  assert(!agriculture.includes("Python"));
});
test("JD generation prefers an exact saved description and merges individual saved role descriptions", () => {
  const { role, generateJobDescription } = logic();
  const saved = [
    { job_title: "Python", jd_text: "已有 Python 工作职责与技术要求" },
    { job_title: "前端开发", jd_text: "已有前端工作职责与技术要求" },
  ];
  assert.equal(
    generateJobDescription([role("Python")], saved),
    saved[0].jd_text,
  );
  const result = generateJobDescription(
    [role("Python"), role("前端开发")],
    saved,
  );
  assert(result.includes(saved[0].jd_text));
  assert(result.includes(saved[1].jd_text));
  assert.equal(
    generateJobDescription(
      [role("Python"), role("前端开发")],
      [{ job_title: "Python、前端开发", jd_text: "保存的跨岗位完整 JD" }],
    ),
    "保存的跨岗位完整 JD",
  );
});
test("changing role templates preserves manual additions, edits and deleted common lines without duplication", () => {
  const { role, generateJobDescription, mergeJobDescription } = logic();
  const previous = generateJobDescription([role("Python")]);
  const next = generateJobDescription([role("前端开发")]);
  const current =
    previous
      .split("\n")
      .filter((line) => !line.includes("团队协作"))
      .join("\n")
      .replace(
        "• 熟悉 Python、常用 Web 框架、依赖管理及异步编程。",
        "• 熟悉 Python 及金融支付业务。",
      ) + "\n必须熟悉无障碍规范。";
  const result = mergeJobDescription(current, previous, next);
  assert(result.includes("HTML、CSS"));
  assert(result.includes("熟悉 Python 及金融支付业务"));
  assert(result.includes("必须熟悉无障碍规范"));
  assert(!result.includes("【Python】"));
  assert(!result.includes("团队协作"));
  assert.equal(mergeJobDescription(result, next, next), result);
});
