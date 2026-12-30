const { startErrorMonitor, stopErrorMonitor } = require("./errorToast.js");
const sharing = require("./sharing.js");
// Wrap the page definition, never the native Page/setData implementations.
// This avoids recursive SDK hooks and keeps every existing lifecycle intact.
function sharePage(definition, options = {}) {
  const load = definition.onLoad,
    show = definition.onShow,
    ready = definition.onReady,
    hide = definition.onHide,
    unload = definition.onUnload;
  const share = definition.onShareAppMessage,
    timeline = definition.onShareTimeline;
  return {
    ...definition,
    onLoad(options) {
      sharing.enter(options || {}).catch(() => {});
      const result = load?.call(this, options || {});
      startErrorMonitor(this);
      return result;
    },
    onShow(...args) {
      sharing.showMenu(!!timeline);
      if (this._shareReady && options.preload !== false)
        sharing.prepareInvitation().catch(() => {});
      const result = show?.apply(this, args);
      startErrorMonitor(this);
      return result;
    },
    onReady(...args) {
      this._shareReady = true;
      sharing.showMenu(!!timeline);
      if (options.preload !== false)
        sharing.prepareInvitation().catch(() => {});
      return ready?.apply(this, args);
    },
    onHide(...args) {
      stopErrorMonitor(this);
      return hide?.apply(this, args);
    },
    onUnload(...args) {
      stopErrorMonitor(this);
      return unload?.apply(this, args);
    },
    onShareAppMessage(event) {
      return sharing.menuCard(share?.call(this, event));
    },
    ...(timeline
      ? {
          onShareTimeline(...args) {
            return sharing.timeline(
              timeline.apply(this, args),
              this.data?.snapshot?.scene || this.data?.scene,
            );
          },
        }
      : {}),
  };
}
module.exports = { sharePage };
