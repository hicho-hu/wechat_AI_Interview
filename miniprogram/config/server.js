// Public API origins only. Never place AppSecret, model keys or cloud keys here.
// Trial and release use the production HTTPS origin; API paths are appended by api.js.
module.exports = {
  // Current development computer's Wi-Fi address; update if the network changes.
  develop: "http://192.168.0.190:8000",
  trial: "https://ai-ms.me",
  release: "https://ai-ms.me",
  web: {
    develop: "http://192.168.0.190:5173",
    trial: "https://ai-ms.me",
    release: "https://ai-ms.me",
  },
  enableDevLogin: true,
};
