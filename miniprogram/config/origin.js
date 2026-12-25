// Configuration accepts an origin or an accidentally pasted API base path.
// API consumers append /api/v1; web links always use the website origin.
function normalizeOrigin(value) {
  return String(value || "").trim().replace(/\/+$/, "").replace(/\/api(?:\/v1)?$/i, "");
}
module.exports = { normalizeOrigin };
