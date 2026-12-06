const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
const ok = (options, data) =>
  options.success({ statusCode: 200, data: { code: "OK", data } });

test("OSS upload uses scoped signed raw PUT, without JWT or multipart boundary", async () => {
  const h = harness({
    request: (options) => {
      if (options.url.endsWith("/media/upload-url"))
        ok(options, { asset_id: "asset", method: "OSS_STS" });
      else if (options.url.endsWith("/direct-upload-url"))
        ok(options, {
          upload_url: "https://bucket.invalid/scoped?signature=x",
          method: "PUT",
          headers: { "Content-Type": "audio/mpeg" },
        });
      else if (options.method === "PUT") options.success({ statusCode: 200 });
      else ok(options, { status: "READY" });
    },
  });
  h.login();
  const { upload } = h.load("utils/upload");
  const result = await upload("/saved/recording.mp3", {
    filename: "answer.mp3",
    content_type: "audio/mpeg",
    media_type: "AUDIO",
    duration_ms: 1000,
  });
  assert.equal(result.asset_id, "asset");
  assert.equal(h.calls.length, 4);
  const put = h.calls.find((c) => c.method === "PUT");
  assert.equal(put.header.Authorization, undefined);
  assert.equal(put.header["Content-Type"], "audio/mpeg");
  assert.equal(put.data.byteLength, 16);
  assert(h.calls[3].url.endsWith("/media/asset/complete"));
});

test("reused same-name resume does not re-upload or complete accepted bytes", async () => {
  const h = harness({
    request: (options) =>
      ok(options, {
        asset_id: "existing",
        resume_id: "resume",
        method: "EXISTING",
        reused: true,
      }),
  });
  h.login();
  const result = await h
    .load("utils/upload")
    .upload("/resume.pdf", {
      filename: "resume.pdf",
      content_type: "application/pdf",
      media_type: "RESUME",
    });
  assert.equal(result.reused, true);
  assert.equal(h.calls.length, 1);
});

test("failed PUT never calls completion; an oversized resume never obtains a ticket", async () => {
  const h = harness({
    request: (options) =>
      options.method === "PUT"
        ? options.fail({})
        : ok(options, {
            asset_id: "a",
            method: "PUT",
            upload_url: "http://localhost:8000/upload",
            headers: {},
          }),
  });
  h.login();
  await assert.rejects(
    h.load("utils/upload").upload("/answer.mp3", { media_type: "AUDIO" }),
    /上传中断/,
  );
  assert.equal(h.calls.length, 2);
  const large = harness({ bytes: new ArrayBuffer(10 * 1024 * 1024 + 1) });
  large.login();
  await assert.rejects(
    large.load("utils/upload").upload("/resume.pdf", { media_type: "RESUME" }),
    /10MB/,
  );
  assert.equal(large.calls.length, 0);
});
