// Scores are compared only for the same saved job, configuration and rubric.
function sameTraining(a, b) {
  if (a.job_profile_id !== b.job_profile_id || a.mode !== b.mode) return false;
  const fields = [
    "duration_minutes",
    "difficulty",
    "question_count",
    "language",
    "interview_type",
    "allow_follow_up",
    "max_follow_ups",
    "max_clarifications",
  ];
  return fields.every((key) => (a.config || {})[key] === (b.config || {})[key]);
}
function comparable(report, baseline) {
  return (
    !!report &&
    !report.is_mock &&
    report.overall_score != null &&
    report.model === baseline.model &&
    report.prompt_version === baseline.prompt_version
  );
}
module.exports = { sameTraining, comparable };
