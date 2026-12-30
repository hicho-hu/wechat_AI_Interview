// Camera frames and microphone have separate owners. Do not start camera.startRecord.
let encoderTail = Promise.resolve();
function bounded(value, ms, message) {
  let timer;
  return Promise.race([Promise.resolve(value), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}
const shader = (gl, type, source) => {
  const value = gl.createShader(type); gl.shaderSource(value, source); gl.compileShader(value);
  if (!gl.getShaderParameter(value, gl.COMPILE_STATUS)) throw new Error("摄像头画面处理不可用");
  return value;
};
class NativeVideoCapture {
  static supported() { return typeof wx.createOffscreenCanvas === "function" && typeof wx.createMediaRecorder === "function"; }
  constructor(camera, onError) { this.camera = camera; this.onError = onError; }
  start() {
    if (this.starting) return this.starting;
    const previous = encoderTail;
    encoderTail = new Promise(resolve => { this.releaseEncoder = resolve; });
    this.starting = (async () => {
      // Some phones have one native video encoder. The microphone never waits
      // for the preceding turn's export or for this encoder lease.
      await previous;
      if (this.stopRequested) { this.release(); return; }
      try { await this.startNative(); }
      catch (error) { await this.destroyNative(); this.release(); throw error; }
    })();
    return this.starting;
  }
  release() { if (this.releaseEncoder) { this.releaseEncoder(); this.releaseEncoder = null; } }
  async startNative() {
    if (!NativeVideoCapture.supported() || !this.camera.onCameraFrame) throw new Error("当前微信不支持连续视频采集，请更新微信后重试");
    this.canvas = wx.createOffscreenCanvas({ type: "webgl", width: 360, height: 640 });
    const gl = this.gl = this.canvas.getContext("webgl");
    if (!gl) throw new Error("当前手机无法创建视频画面，请重试或更新微信");
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl, gl.VERTEX_SHADER, "attribute vec2 p; varying vec2 uv; void main(){gl_Position=vec4(p,0.,1.);uv=vec2(1.-(p.x+1.)*.5,1.-(p.y+1.)*.5);}"));
    gl.attachShader(program, shader(gl, gl.FRAGMENT_SHADER, "precision mediump float; varying vec2 uv; uniform sampler2D image; uniform vec2 scale; void main(){vec2 v=(uv-.5)/scale+.5; gl_FragColor=(v.x<0.||v.x>1.||v.y<0.||v.y>1.)?vec4(0.,0.,0.,1.):texture2D(image,v);}"));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("视频画面初始化失败");
    gl.useProgram(program); this.program = program;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "p"); gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    gl.viewport(0, 0, 360, 640); gl.clearColor(0,0,0,1); gl.clear(gl.COLOR_BUFFER_BIT);
    this.recorder = wx.createMediaRecorder(this.canvas, { width: 360, height: 640, fps: 10, videoBitsPerSecond: 500, gop: 10, duration: 120 });
    this.result = new Promise((resolve, reject) => { this.resolve = resolve; this.reject = reject; });
    // Keep a handled promise even if the native encoder fails before stop().
    this.result.catch(() => {});
    this.recorder.on("stop", result => {
      this.nativeStopped = true; this.running = false; clearInterval(this.watchdog);
      if (this.listener) this.listener.stop();
      clearTimeout(this.stopTimer);
      if (!result.tempFilePath) this.reject(new Error("视频导出失败，回答录音已保留"));
      else this.resolve({ path: result.tempFilePath, duration: Math.round(result.duration), size: result.fileSize });
    });
    this.recorder.on("error", () => this.fail(new Error("本轮视频编码中断")));
    await bounded(this.recorder.start(), 3000, "视频编码启动超时");
    this.running = true; this.startedAt = Date.now(); this.lastFrame = 0; this.frameCount = 0;
    this.listener = this.camera.onCameraFrame(frame => {
      if (!this.running || this.stopRequested || Date.now() - this.lastFrame < 100 || this.drawing) return;
      this.lastFrame = Date.now(); this.drawing = true;
      try {
        const ratio = frame.width / frame.height, target = 360 / 640, pixels = new Uint8Array(frame.data).slice();
        const result = this.recorder.requestFrame(() => {
          try {
            gl.uniform2f(gl.getUniformLocation(program, "scale"), ratio < target ? ratio / target : 1, ratio < target ? 1 : target / ratio);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, frame.width, frame.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.flush(); this.frameCount++;
          } catch (_) { this.fail(new Error("视频画面编码失败")); }
          finally { this.drawing = false; }
        });
        if (result?.catch) result.catch(() => { this.drawing = false; this.fail(new Error("视频画面编码失败")); });
      } catch (_) { this.drawing = false; this.fail(new Error("视频画面采集失败")); }
    });
    await bounded(new Promise((resolve, reject) => this.listener.start({ success: resolve, fail: reject })), 3000, "摄像头帧启动超时");
    this.lastFrameAt = Date.now();
    this.watchdog = setInterval(() => {
      if (this.running && Date.now() - (this.lastFrame || this.lastFrameAt) > 4000) this.fail(new Error("摄像头画面已中断"));
    }, 1500);
  }
  fail(error) {
    if (this.failed || this.stopRequested) return;
    this.failed = true; this.running = false; clearInterval(this.watchdog);
    this.onError(error);
  }
  stop() {
    if (this.stopping) return this.stopping;
    this.stopRequested = true;
    this.stopping = (async () => {
      if (this.starting) await this.starting.catch(() => {});
      return this.stopNative();
    })().finally(() => this.release());
    return this.stopping;
  }
  async stopNative() {
    if (!this.recorder) return null;
    clearInterval(this.watchdog);
    this.running = false; if (this.listener) this.listener.stop();
    this.stopTimer = setTimeout(() => this.reject(new Error("视频保存超时，录音已保留")), 12000);
    try {
      if (!this.nativeStopped) await bounded(this.recorder.stop(), 12000, "视频导出超时");
      const result = await this.result;
      if (!this.frameCount) throw new Error("摄像头未返回有效画面，请检查摄像头权限");
      return result;
    } finally {
      clearTimeout(this.stopTimer);
      await this.destroyNative();
    }
  }
  async destroyNative() {
    clearInterval(this.watchdog); clearTimeout(this.stopTimer); this.running = false;
    try { if (this.listener) this.listener.stop(); } catch (_) {}
    const native = this.recorder; this.recorder = null;
    if (native) { try { await bounded(native.destroy(), 2000, "视频资源释放超时"); } catch (_) {} }
    const extension = this.gl?.getExtension("WEBGL_lose_context"); if (extension) extension.loseContext();
  }
}
// Each native encoder owns only a short clip. Rotation never ends the answer,
// microphone, ASR or semantic turn manager.
class VideoCapture {
  static supported() { return NativeVideoCapture.supported(); }
  constructor(camera, onError, audioOffsetMs = 0) { this.camera = camera; this.onError = onError; this.audioOffsetMs = audioOffsetMs; this.segments = []; }
  start() {
    if (!this.starting) {
      this.startedAt = Date.now();
      this.starting = this.startSegment();
    }
    return this.starting;
  }
  async startSegment() {
    if (this.closed) return;
    this.native = new NativeVideoCapture(this.camera, this.onError);
    await this.native.start();
    if (!this.closed) { this.timer = setTimeout(() => this.rotate().catch(error => this.onError(error)), 60000); this.timer?.unref?.(); }
  }
  async saveSegment() {
    const native = this.native;
    if (!native) return;
    this.native = null;
    const stoppedAt = Date.now();
    const result = await native.stop();
    if (result && native.startedAt != null) {
      const offsetMs = this.audioOffsetMs + native.startedAt - this.startedAt;
      const durationMs = Math.max(1, stoppedAt - native.startedAt);
      this.segments.push({...result, offsetMs, durationMs});
    }
  }
  rotate() {
    if (this.rotating || this.closed) return this.rotating || Promise.resolve();
    clearTimeout(this.timer);
    this.rotating = this.saveSegment().then(() => this.startSegment()).finally(() => {this.rotating = null;});
    return this.rotating;
  }
  stop() {
    if (this.stopping) return this.stopping;
    this.closed = true; clearTimeout(this.timer);
    this.stopping = (async () => {
      await this.starting?.catch(() => {});
      await this.rotating?.catch(() => {});
      try { await this.saveSegment(); }
      catch (error) { if (!this.segments.length) throw error; this.onError(error); }
      if (!this.segments.length) return null;
      return {...this.segments[0], segmented: true, segments: this.segments};
    })();
    return this.stopping;
  }
}
module.exports = { VideoCapture };
