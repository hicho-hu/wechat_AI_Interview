const api = require("../../utils/api.js");

class Utf8Decoder {
  constructor() { this.carry = new Uint8Array(0); }
  push(input, final = false) {
    const part = new Uint8Array(input || new ArrayBuffer(0));
    const bytes = new Uint8Array(this.carry.length + part.length);
    bytes.set(this.carry); bytes.set(part, this.carry.length);
    let out = "", i = 0;
    while (i < bytes.length) {
      const first = bytes[i];
      const count = first < 128 ? 1 : first >= 194 && first < 224 ? 2 : first < 240 && first >= 224 ? 3 : first >= 240 && first < 245 ? 4 : 0;
      if (!count) throw new Error("实时响应编码无效");
      if (i + count > bytes.length) break;
      let value = first & (count === 1 ? 127 : (1 << (7 - count)) - 1);
      for (let n = 1; n < count; n++) {
        if ((bytes[i + n] & 192) !== 128) throw new Error("实时响应编码无效");
        value = (value << 6) | (bytes[i + n] & 63);
      }
      if ((count === 2 && value < 128) || (count === 3 && value < 2048) || (count === 4 && value < 65536) || value > 1114111 || (value >= 55296 && value <= 57343)) throw new Error("实时响应编码无效");
      out += String.fromCodePoint(value); i += count;
    }
    this.carry = bytes.slice(i);
    if (final && this.carry.length) throw new Error("实时响应提前中断");
    return out;
  }
}

class EventParser {
  constructor(onEvent) { this.decoder = new Utf8Decoder(); this.buffer = ""; this.onEvent = onEvent; this.complete = false; }
  push(bytes, final = false) {
    this.buffer += this.decoder.push(bytes, final);
    this.buffer = this.buffer.replace(/\r\n/g, "\n");
    if (this.buffer.length > 2 * 1024 * 1024) throw new Error("实时响应超过限制");
    let boundary;
    while ((boundary = this.buffer.indexOf("\n\n")) >= 0) {
      const block = this.buffer.slice(0, boundary); this.buffer = this.buffer.slice(boundary + 2);
      const data = block.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
      if (!data) continue;
      const event = JSON.parse(data);
      if (!event || typeof event.type !== "string") throw new Error("实时响应格式无效");
      if (event.type === "complete" || event.type === "deferred") this.complete = true;
      this.onEvent(event);
    }
  }
}

function streamAnswer(interviewId, turnId, body, key, onEvent) {
  const owner = api.session();
  if (!owner) return { promise: Promise.reject(new Error("登录已过期，请重新登录")), abort() {} };
  let task, settled = false, status = 200, chunked = false, rejectAbort;
  const parser = new EventParser(onEvent);
  const promise = new Promise((resolve, reject) => {
    const fail = error => { if (!settled) { settled = true; reject(error instanceof Error ? error : new Error("实时连接中断，已提交的回答会继续保存")); } };
    rejectAbort = () => fail(new Error("实时连接已暂停，已提交的回答会继续保存"));
    try {
      task = wx.request({
        url: api.apiUrl("/interviews/" + encodeURIComponent(interviewId) + "/turns/" + encodeURIComponent(turnId) + "/submit-stream"),
        method: "POST", data: JSON.stringify(body), timeout: 60000,
        enableChunked: true, responseType: "arraybuffer", dataType: "other",
        header: { Authorization: "Bearer " + owner.token, "Content-Type": "application/json", Accept: "text/event-stream", "Idempotency-Key": key },
        success(response) {
          if (settled) return;
          try {
            status = response.statusCode;
            if (status < 200 || status >= 300) {
              const value = typeof response.data === "string" ? response.data : new Utf8Decoder().push(response.data, true);
              let detail; try { detail = JSON.parse(value); } catch (_) { detail = {}; }
              throw Object.assign(new Error(detail.message || "实时请求未完成"), { code: detail.code, status });
            }
            if (!chunked && response.data && response.data.byteLength) parser.push(response.data, true);
            else parser.push(new ArrayBuffer(0), true);
            if (!parser.complete) throw new Error("实时连接中断，正在恢复面试进度");
            settled = true; resolve();
          } catch (error) { fail(error); }
        },
        fail() { fail(new Error("实时连接中断，已提交的回答会继续保存")); },
      });
      if (task.onHeadersReceived) task.onHeadersReceived(header => { status = header.statusCode; });
      if (task.onChunkReceived) task.onChunkReceived(event => {
        if (settled || status < 200 || status >= 300) return;
        chunked = true;
        try {
          parser.push(event.data);
          if (parser.complete) { settled = true; resolve(); task.abort(); }
        } catch (error) { fail(error); task.abort(); }
      });
    } catch (error) { fail(error); }
  });
  return { promise, abort() { rejectAbort?.(); if (task) task.abort(); } };
}

class LiveTranscription {
  constructor(interviewId, turnId, onCaption, onUnavailable = () => {}, onBoundary = () => {}, supplementToTurnId = null, options = {}) {
    this.queue = []; this.queuedBytes = 0; this.ready = false; this.ended = false; this.settled = false;
    this.onCaption = onCaption; this.onUnavailable = onUnavailable;
    this.result = new Promise(resolve => { this.resolve = resolve; });
    const owner = api.session();
    if (!owner || typeof wx.connectSocket !== "function") { this.fail(); return; }
    this.owner = owner.user.uid;
    try {
      this.socket = wx.connectSocket({ url: api.apiUrl(options.path || "/interviews/" + encodeURIComponent(interviewId) + "/live-transcription").replace(/^http/, "ws"), fail: () => this.fail() });
      this.timer = setTimeout(() => this.fail(), 10000);
      this.socket.onOpen(() => this.send(JSON.stringify({ token: owner.token, turn_id: turnId, protocol: options.protocol || 2, ...(supplementToTurnId ? {supplement_to_turn_id: supplementToTurnId} : {}) })));
      this.socket.onMessage(message => {
        if (this.settled) return;
        try {
          const event = JSON.parse(message.data);
          if (event.type === "ready") {
            clearTimeout(this.timer); this.ready = true;
            for (const frame of this.queue) this.send(frame);
            this.queue = []; this.queuedBytes = 0;
            if (this.ended) this.sendFinish();
          } else if (event.type === "caption" && typeof event.text === "string") this.onCaption(event.text, event.final === true);
          else if (event.type === "boundary" && event.turn_id === turnId && typeof event.text === "string") onBoundary(event.text, event);
          else if (event.type === "complete" && typeof event.transcript_id === "string" && typeof event.text === "string") {
            this.onCaption(event.text, true); this.settle({ transcriptId: event.transcript_id, text: event.text });
          } else if (event.type === "error") this.fail();
        } catch (_) { this.fail(); }
      });
      this.socket.onError(() => this.fail()); this.socket.onClose(() => this.fail());
    } catch (_) { this.fail(); }
  }
  send(data) {
    if (this.settled) return;
    if (api.session()?.user.uid !== this.owner) { this.fail(); return; }
    this.socket.send({ data, fail: () => this.fail() });
  }
  push(frame) {
    if (this.settled || this.ended || !frame.byteLength) return;
    const bytes = new Uint8Array(frame);
    for (let i = 0; i < bytes.length; i += 32000) {
      const part = bytes.slice(i, i + 32000).buffer;
      if (this.ready) this.send(part);
      else { this.queue.push(part); this.queuedBytes += part.byteLength; }
    }
    if (this.queuedBytes > 320000) this.fail();
  }
  finish() {
    if (!this.ended && !this.settled) { this.ended = true; if (this.ready) this.sendFinish(); }
    return this.result;
  }
  requestBoundary() { if (this.ready && !this.ended) this.send(JSON.stringify({ type: "boundary.check" })); }
  speechStarted() { if (this.ready && !this.ended) this.send(JSON.stringify({ type: "speech.started" })); }
  sendFinish() { this.send(JSON.stringify({ type: "finish" })); clearTimeout(this.timer); this.timer = setTimeout(() => this.fail(), 2500); }
  settle(value) {
    if (this.settled) return;
    this.settled = true; clearTimeout(this.timer); this.queue = [];
    this.resolve(value); if (this.socket) this.socket.close({ fail() {} });
  }
  fail() { if (!this.settled) { this.onUnavailable(); this.settle(null); } }
  dispose() { this.settle(null); }
}

module.exports = { Utf8Decoder, EventParser, streamAnswer, LiveTranscription };
