const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  vm = require("node:vm"),
  { harness } = require("./helpers.cjs");
const stamp = Date.UTC(2026, 11, 25, 13, 51, 31, 805);
for (const value of [
  "2026-12-25 13:51:31.805628+00:00",
  "2026-12-25T13:51:31.805Z",
  "2026-12-25 13:51:31.805628",
  "2026-12-25T21:51:31.805+08:00",
  "2026-12-25 21:51:31.805+0800",
  "2026-12-25T08:51:31.805-05:00",
  "2026/12/25 13:51:31.805",
])
  test("timestamp retains its UTC instant: " + value, () => {
    const { parseDate } = harness().load("utils/date");
    assert.equal(parseDate(value).getTime(), stamp);
  });
test("API date parsing never passes a date string to the iOS Date constructor", () => {
  class IOSDate extends Date {
    constructor(value) {
      assert.notEqual(
        typeof value,
        "string",
        "native Date(string) must not be used",
      );
      super(value);
    }
  }
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(
      path.resolve(__dirname, "../miniprogram/utils/date.js"),
      "utf8",
    ),
    { module, Date: IOSDate },
  );
  assert.equal(
    module.exports.parseDate("2026-12-25 13:51:31.805628+00:00").getTime(),
    stamp,
  );
  assert.equal(module.exports.parseDate(new Date(stamp)).getTime(), stamp);
  assert.equal(module.exports.parseDate(stamp).getTime(), stamp);
});
test("invalid dates and incomplete API values never crash list rendering", () => {
  const h = harness(),
    { parseDate } = h.load("utils/date"),
    { dateText } = h.load("utils/ui");
  for (const value of [
    null,
    undefined,
    "",
    {},
    "not-a-date",
    "2026-02-30 13:00:00",
    "2026-12-25 24:00:00",
    "2026-12-25T13:51:31+24:00",
  ]) {
    assert(Number.isNaN(parseDate(value).getTime()));
    assert.equal(dateText(value), "");
  }
  assert.equal(parseDate("2024-02-29").getTime(), Date.UTC(2024, 1, 29));
  assert(Number.isNaN(parseDate("2026-02-29").getTime()));
});
test("resume dates and VIP expiry use the same safe timestamp parser", () => {
  const h = harness(),
    { dateText } = h.load("utils/ui"),
    { membershipView } = h.load("utils/membership");
  const raw = "2026-12-25 13:51:31.805628+00:00",
    iso = "2026-12-25T13:51:31.805Z";
  assert(dateText(raw));
  assert.equal(dateText(raw), dateText(iso));
  const user = (expires_at) => ({
    membership: { active: true, level: "VIP", expires_at },
  });
  assert.equal(
    membershipView(user(raw)).vipExpiry,
    membershipView(user(iso)).vipExpiry,
  );
  assert.equal(membershipView(user("bad-date")).vipExpiry, "");
});
