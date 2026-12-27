const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  { harness } = require("./helpers.cjs");
function page(h) {
  const def = h.load("pages/resumes/index");
  return {
    ...def,
    data: structuredClone(def.data),
    setData(value) {
      Object.assign(this.data, value);
    },
  };
}
test("resume upload still requires login before choosing a WeChat chat file", async () => {
  let selected = 0;
  const h = harness({
      wx: {
        chooseMessageFile() {
          selected++;
        },
      },
    }),
    p = page(h);
  p.onLoad();
  await p.choose();
  assert.equal(selected, 0);
  assert.equal(h.calls[0].navigation, "/pages/login/index");
  p.onUnload();
});
test("the resume page uploads the selected chat document without opening an H5 import page", async () => {
  let selected = 0;
  const h = harness({
    request: (o) =>
      o.success({
        statusCode: 200,
        data: { code: "OK", data: { items: [], total: 0 } },
      }),
    wx: {
      getPrivacySetting: (o) => o.success({ needAuthorization: false }),
      chooseMessageFile: (o) => {
        selected++;
        o.success({
          tempFiles: [
            {
              name: "面试简历.pdf",
              path: "wxfile://chat-resume.pdf",
              size: 1024,
            },
          ],
        });
      },
    },
  });
  h.login();
  const uploads = [];
  h.load("utils/upload").upload = async (file, meta) => {
    uploads.push({ file, meta });
    return { asset_id: "resume" };
  };
  const p = page(h);
  p.onLoad();
  await p.choose();
  assert.equal(selected, 1);
  assert.equal(uploads[0].meta.media_type, "RESUME");
  assert.equal(uploads[0].meta.filename, "面试简历.pdf");
  assert.equal(uploads[0].file, "wxfile://chat-resume.pdf");
  assert(!h.calls.some((c) => c.navigation));
  assert.equal(p.data.uploading, false);
  assert.equal(p.chooseLocal, undefined);
  p.onUnload();
});
test("the local document import route is no longer registered", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "../miniprogram/app.json"), "utf8"),
  );
  assert(!manifest.pages.includes("pages/resume-import/index"));
});
