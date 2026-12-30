// Both clients use the same backend verdict and timing policy. An ASR sentence
// ending or a short acoustic pause never submits an interview answer on its own.
class AnswerBoundary {
  revision = 0;
  text = '';
  quiet = 0;
  done = false;
  final = false;
  holding = false;
  waitingForText = false;
  checked = '';
  captionQuiet = 0;
  retryAt = 0;
  failures = 0;
  verdict = null;
  pending = null;
  lastState = '';
  constructor(check, onComplete, onState = () => {}) {
    this.check = check; this.onComplete = onComplete; this.onState = onState;
  }
  caption(value, final = true) {
    const text = String(value || "").trim();
    this.final = final;
    if (text === this.text) {
      this.ready();
      return;
    }
    this.text = text;
    this.captionQuiet = this.quiet;
    this.retryAt = this.failures = 0;
    this.revision++;
    this.pending = null;
    this.waitingForText = false;
    this.checked = '';
    this.verdict = null;
  }
  resume() {
    if (this.done) return;
    this.revision++;
    this.pending = null;
    this.quiet = 0;
    this.verdict = null;
    this.waitingForText = true;
    this.checked = '';
    this.retryAt = this.failures = this.captionQuiet = 0;
    this.holding = false;
    this.final = false;
    this.state('speaking');
  }
  activity() {
    // Invalidate an in-flight verdict on the first voiced frame after a pause.
    if (this.quiet >= 400) this.resume();
    this.quiet = 0;
  }
  get needsTranscript() {
    return !this.holding && (!this.text || this.waitingForText);
  }
  checkpoint() { return this.revision; }
  invalidateTranscript() {
    if (this.done) return;
    this.revision++;
    this.pending = null;
    this.waitingForText = true;
    this.verdict = null;
    this.checked = '';
  }
  recover(revision, value) {
    if (this.done || this.holding || revision !== this.revision || !value.transcript?.trim()) return false;
    this.waitingForText = false;
    this.caption(value.transcript, true);
    this.prediction(value.transcript, value);
    return true;
  }
  stable() {
    return this.final || (this.quiet >= 1200 && this.quiet - this.captionQuiet >= 600);
  }
  state(value) {
    if (this.lastState !== value) {
      this.lastState = value;
      this.onState(value);
    }
  }
  hold() {
    this.holding = true;
    this.revision++;
    this.pending = null;
    this.verdict = null;
    this.state('thinking');
  }
  prediction(text, value) {
    if (this.done || this.holding || this.waitingForText || text.trim() !== this.text) return;
    if (
      value.available === true &&
      value.complete === true &&
      Number.isFinite(value.wait_ms) &&
      value.wait_ms >= 400 &&
      value.wait_ms <= 15000
    ) {
      this.verdict = value;
      this.ready();
    }
  }
  pause(quietMs) {
    if (this.done) return;
    this.quiet = quietMs;
    if (quietMs >= 1500) this.state('thinking');
    if (this.ready()) return;
    if (
      quietMs < 400 ||
      !this.text ||
      !this.stable() ||
      this.holding ||
      this.waitingForText ||
      this.pending ||
      (this.checked === this.text && (!this.retryAt || quietMs < this.retryAt)) ||
      this.verdict
    )
      return;
    const revision = this.revision,
      text = this.text;
    this.checked = text;
    const pending = Promise.resolve().then(() =>
      this.check({ transcript: Array.from(text).slice(-6000).join(""), silence_ms: Math.min(180000, Math.round(quietMs)), revision }),
    );
    this.pending = pending;
    pending
      .then((value) => {
        if (this.done || revision !== this.revision) return;
        if (!value || value.revision !== revision || value.available !== true) {
          this.retry();
          return;
        }
        this.failures = 0;
        // A negative verdict is provisional. The candidate may have naturally
        // stopped without using an explicit closing phrase; check again after
        // more silence instead of permanently latching the first verdict.
        if (value.complete !== true) {
          this.retryAt = this.quiet + Math.min(10000, Math.max(2500, this.quiet));
          return;
        }
        this.retryAt = 0;
        if (
          value.complete !== true ||
          !Number.isFinite(value.wait_ms) ||
          value.wait_ms < 400 ||
          value.wait_ms > 15000
        )
          return;
        this.verdict = value;
        this.ready();
      })
      .catch(() => {
        if (!this.done && revision === this.revision) this.retry();
      })
      .finally(() => {
        if (this.pending === pending) this.pending = null;
      });
  }
  retry() {
    this.failures++;
    this.retryAt = this.quiet + Math.min(20000, 1500 * 2 ** Math.min(4, this.failures - 1));
    this.state('unavailable');
  }
  ready() {
    if (
      this.done ||
      this.holding ||
      !this.stable() ||
      !this.verdict ||
      this.waitingForText ||
      this.quiet < this.verdict.wait_ms
    )
      return false;
    this.done = true;
    this.onComplete();
    return true;
  }
  dispose() {
    this.done = true;
    this.revision++;
    this.pending = null;
    this.verdict = null;
  }
}

module.exports = { AnswerBoundary };
