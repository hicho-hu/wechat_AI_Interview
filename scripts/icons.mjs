import { writeFileSync } from "node:fs";
const paths = {
  spark:
    '<path d="m12 3 2.8 6.2L21 12l-6.2 2.8L12 21l-2.8-6.2L3 12l6.2-2.8L12 3Z"/><path d="m20 2 .7 1.3L22 4l-1.3.7L20 6l-.7-1.3L18 4l1.3-.7L20 2Z"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>',
  video:
    '<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-4v12l-6-4Z"/>',
  message:
    '<path d="M21 14a4 4 0 0 1-4 4H9l-6 4V6a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v8Z"/><path d="M7 8h10M7 12h6"/>',
  home: '<path d="m3 10 9-8 9 8v10a2 2 0 0 1-2 2h-4v-8H9v8H5a2 2 0 0 1-2-2V10Z"/>',
  chart:
    '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 16v-4m5 4V7m5 9v-6"/>',
  user: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  file: '<path d="M14 2H5a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9l-7-7Z"/><path d="M14 2v7h7M7 13h10M7 17h7"/>',
  lock: '<rect x="4" y="10" width="16" height="12" rx="3"/><path d="M8 10V6a4 4 0 0 1 8 0v4M12 15v3"/>',
  leaf: '<path d="M20 3c-8-1-16 3-16 10a7 7 0 0 0 7 7c7 0 11-9 9-17Z"/><path d="M3 22 16 8M8 17v-6m0 6h6"/>',
  volume:
    '<path d="m11 3-6 5H2v8h3l6 5V3ZM15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  pause:
    '<rect x="5" y="3" width="4" height="18" rx="1"/><rect x="15" y="3" width="4" height="18" rx="1"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  arrow: '<path d="M3 12h18m-7-7 7 7-7 7"/>',
  target:
    '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  crown: '<path d="m2 5 5 4 5-6 5 6 5-4-3 14H5L2 5ZM5 22h14"/>',
  receipt:
    '<path d="m4 2 4 2 4-2 4 2 4-2v20l-4-2-4 2-4-2-4 2V2Z"/><path d="M8 8h8m-8 4h8m-8 4h4"/>',
  settings:
    '<path d="m9 2-1 3-3 1-2 4 2 2-1 3 3 4 3-1 2 3 4-1 1-3 3-1 1-4-2-2 1-3-3-3-3 1-1-2H9Z"/><circle cx="12" cy="12" r="3"/>',
  edit: '<path d="m15 3 6 6M3 21l6-1L21 8a3 3 0 0 0-5-5L4 15l-1 6Z"/>',
  upload:
    '<path d="M12 17V2m-6 6 6-6 6 6M3 16v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>',
};
let css =
  ":host{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;vertical-align:middle;line-height:1}.icon{display:block;background-position:center;background-repeat:no-repeat;background-size:contain;flex-shrink:0}.tone-muted{opacity:.5}.tone-light{filter:brightness(0) invert(1)}\n";
for (const [name, path] of Object.entries(paths)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#365438" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  css += `.icon-${name}{background-image:url("data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}")}\n`;
}
writeFileSync("miniprogram/components/app-icon/index.wxss", css);
console.log(`Generated ${Object.keys(paths).length} local vector icons.`);
