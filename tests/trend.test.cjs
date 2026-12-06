const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
test("trend excludes a different saved job, mode, training configuration or scoring rubric", () => {
  const { sameTraining, comparable } = harness().load("utils/trend");
  const row = {
    job_profile_id: "job",
    mode: "VOICE",
    config: {
      difficulty: "MEDIUM",
      language: "zh-CN",
      duration_minutes: 15,
      question_count: 8,
    },
  };
  assert(sameTraining(row, structuredClone(row)));
  assert(!sameTraining(row, { ...row, job_profile_id: "another-job" }));
  assert(!sameTraining(row, { ...row, mode: "VIDEO" }));
  assert(
    !sameTraining(row, {
      ...row,
      config: { ...row.config, difficulty: "HARD" },
    }),
  );
  const baseline = {
    overall_score: 72,
    model: "model-a",
    prompt_version: "rubric-1",
    is_mock: false,
  };
  assert(comparable(baseline, baseline));
  assert(!comparable({ ...baseline, is_mock: true }, baseline));
  assert(!comparable({ ...baseline, overall_score: null }, baseline));
  assert(!comparable({ ...baseline, model: "model-b" }, baseline));
  assert(!comparable({ ...baseline, prompt_version: "rubric-2" }, baseline));
});
