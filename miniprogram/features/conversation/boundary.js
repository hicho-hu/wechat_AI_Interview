// A pause starts a semantic check. It never commits an answer by itself.
class AnswerBoundary {
  constructor(check, onComplete, onState = () => {}) {
    this.check = check; this.onComplete = onComplete; this.onState = onState;
    this.revision = 0; this.text = ""; this.quiet = 0; this.done = false;
    this.waitingForText = false; this.checked = ""; this.verdict = null; this.final = false; this.holding = false;
  }
  caption(value, final = true) {
    const text = String(value || "").trim();
    this.final = final;
    if (text === this.text) { this.ready(); return; }
    this.text = text; this.revision++; this.waitingForText = false;
    this.checked = ""; this.verdict = null;
  }
  resume() {
    if (this.done) return;
    this.revision++; this.quiet = 0; this.verdict = null;
    this.waitingForText = true; this.checked = ""; this.holding = false; this.final = false;
    this.state("speaking");
  }
  activity() { this.quiet = 0; }
  state(value) { if (this.lastState !== value) { this.lastState = value; this.onState(value); } }
  hold() { this.holding = true; this.revision++; this.verdict = null; this.state("thinking"); }
  prediction(text, value) {
    if (this.done || this.holding || this.waitingForText || String(text).trim() !== this.text) return;
    if (value.available === true && value.complete === true && Number.isFinite(value.wait_ms) && value.wait_ms >= 400 && value.wait_ms <= 15000) {
      this.verdict = value; this.ready();
    }
  }
  pause(quietMs) {
    if (this.done) return;
    this.quiet = quietMs;
    if (quietMs >= 1500) this.state("thinking");
    if (this.ready()) return;
    if (quietMs < 400 || !this.text || !this.final || this.holding || this.waitingForText || this.pending || this.checked === this.text || this.verdict) return;
    const revision = this.revision, text = this.text;
    this.checked = text;
    const pending = Promise.resolve().then(() => this.check({ transcript: text, silence_ms: Math.min(180000, Math.round(quietMs)), revision }));
    this.pending = pending;
    pending.then(value => {
      if (this.done || revision !== this.revision) return;
      if (!value || value.revision !== revision || value.available !== true) { this.state("unavailable"); return; }
      if (value.complete !== true || !Number.isFinite(value.wait_ms) || value.wait_ms < 400 || value.wait_ms > 15000) return;
      this.verdict = value;
      this.ready();
    }).catch(() => {
      if (!this.done && revision === this.revision) this.state("unavailable");
    }).finally(() => { if (this.pending === pending) this.pending = null; });
  }
  ready() {
    if (this.done || this.holding || !this.final || !this.verdict || this.waitingForText || this.quiet < this.verdict.wait_ms) return false;
    this.done = true; this.onComplete(); return true;
  }
  dispose() { this.done = true; this.revision++; this.verdict = null; }
}
module.exports = { AnswerBoundary };
