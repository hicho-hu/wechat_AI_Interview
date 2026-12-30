// Acoustic activity never takes the floor away from an audible question.
// Normal listening resumes automatically after playback and a short echo tail.
class PlaybackGuard {
  constructor(now = () => Date.now()) { this.now = now; this.interrupt(); }
  start() { this.playing = true; this.until = Infinity; }
  finish() { this.playing = false; this.until = this.now() + 120; }
  interrupt() { this.playing = false; this.until = 0; }
  get blocked() { return this.playing || this.now() < this.until; }
}
module.exports = { PlaybackGuard };
