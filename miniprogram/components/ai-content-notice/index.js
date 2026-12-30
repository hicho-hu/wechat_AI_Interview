const { AI_CONTENT_NOTICE, AI_CONTENT_HINT } = require("../../data/aiDisclosure.js");
Component({
  properties: { compact: { type: Boolean, value: false } },
  data: { title: AI_CONTENT_NOTICE, detail: AI_CONTENT_HINT },
});
