// Browser geometry checks complement WCC compilation and native device testing.
import { pathToFileURL } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { renderPage } from "./ui/render.mjs";
import { scenarios } from "./ui/fixtures.mjs";
const modulePath =
  process.env.PLAYWRIGHT_MODULE ||
  "/Users/huichao/WebProjects/web_AI_interview/node_modules/playwright-core/index.mjs";
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const baseline = process.argv.includes("--baseline");
const artifactDir = "artifacts/ui-" + (baseline ? "before" : "after");
await mkdir(artifactDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const results = [];
try {
  for (const width of baseline ? [375] : [320, 375, 430]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 320 ? 640 : 844 },
      deviceScaleFactor: 1,
    });
    await page.route("https://**/*", (route) => route.abort());
    for (const fixture of scenarios) {
      await page.setContent(
        renderPage(fixture.page, fixture.data, {
          width,
          tab: fixture.tab,
          safeBottom: width === 320 ? 0 : 34,
        }),
      );
      await page.evaluate(() => document.fonts.ready);
      if (fixture.data.report) {
        const meta = await page.locator(".report-meta").textContent();
        if (!meta.includes(fixture.data.interview.job_title))
          throw new Error("Supplementary renderer lost report metadata");
        if (fixture.data.tab === "overview") {
          const count = await page.locator(".dimension .evidence").count();
          if (fixture.data.evidenceOpen ? count === 0 : count !== 0)
            throw new Error("评分依据的展开状态与页面数据不一致");
        }
      }
      const measurements = await page.evaluate(() => {
        const errors = [];
        const width = innerWidth;
        if (document.documentElement.scrollWidth > width + 1)
          errors.push(
            "页面横向溢出: " + document.documentElement.scrollWidth + "px",
          );
        for (const field of document.querySelectorAll("input.field")) {
          const s = getComputedStyle(field);
          const content =
            field.clientHeight -
            parseFloat(s.paddingTop) -
            parseFloat(s.paddingBottom);
          if (content < parseFloat(s.fontSize) * 1.2)
            errors.push("输入框文字空间不足: " + content + "px");
        }
        for (const button of document.querySelectorAll(
          "button.primary,button.secondary:not(.small-button)",
        )) {
          const parent = button.parentElement;
          const p = getComputedStyle(parent);
          const available =
            parent.clientWidth -
            parseFloat(p.paddingLeft) -
            parseFloat(p.paddingRight);
          if (Math.abs(button.getBoundingClientRect().width - available) > 2)
            errors.push("主按钮未撑满内容区: " + button.className);
        }
        for (const group of document.querySelectorAll(".chips")) {
          const buttons = [...group.querySelectorAll("button.chip")];
          if (
            buttons.length === 3 &&
            new Set(
              buttons.map((b) => Math.round(b.getBoundingClientRect().top)),
            ).size > 1
          )
            errors.push("三项选择按钮未能并排");
        }
        for (const element of document.querySelectorAll(
          ".card,.between,.row,.mode-card,.mode-option,.field,.tag,.nickname,.product",
        )) {
          if (element.closest("scroll-view[scroll-x]")) continue;
          const rect = element.getBoundingClientRect();
          if (!rect.width || !rect.height) continue;
          if (rect.left < -1 || rect.right > width + 1)
            errors.push("元素超出屏幕: " + element.className);
        }
        for (const button of document.querySelectorAll(
          "button.link,button.ghost,button.chip,button.small-button",
        )) {
          const rect = button.getBoundingClientRect();
          const parent = button.parentElement.getBoundingClientRect();
          if (rect.right > parent.right + 1 || rect.left < parent.left - 1)
            errors.push("次级按钮溢出父容器: " + button.className);
        }
        const fixed =
          document.querySelector(".fixed-action") ||
          document
            .querySelector("custom-tab-bar")
            ?.shadowRoot.querySelector(".tab-bar");
        const root = document.querySelector(".page");
        if (
          fixed &&
          root &&
          parseFloat(getComputedStyle(root).paddingBottom) <
            fixed.getBoundingClientRect().height + 4
        )
          errors.push("底部留白不足以容纳固定操作栏");
        const hero = document.querySelector(".hero");
        if (hero) {
          const copy = document
              .querySelector(".hero-description")
              .getBoundingClientRect(),
            art = document.querySelector(".hero-art").getBoundingClientRect();
          if (
            copy.right > art.left &&
            copy.top < art.bottom &&
            copy.bottom > art.top
          )
            errors.push("首页说明文字与装饰图区域重叠");
        }
        const panel = document.querySelector(".job-picker-panel");
        if (panel) {
          const rect = panel.getBoundingClientRect();
          const list = panel
            .querySelector(".job-picker-results")
            .getBoundingClientRect();
          const footer = panel
            .querySelector(".job-picker-footer")
            .getBoundingClientRect();
          if (rect.top < -1 || rect.bottom > innerHeight + 1)
            errors.push("岗位选择面板超出屏幕");
          if (list.height < 80) errors.push("岗位选择列表可视高度不足");
          if (list.bottom > footer.top + 1) errors.push("岗位列表与确认栏重叠");
          if (footer.bottom > innerHeight + 1)
            errors.push("岗位确认按钮超出屏幕");
        }
        return [...new Set(errors)];
      });
      results.push({ name: fixture.name, width, errors: measurements });
      await page.screenshot({
        path: `${artifactDir}/${fixture.name}-${width}.png`,
        fullPage: !fixture.data.pickerOpen,
      });
    }
    await page.close();
  }
} finally {
  await browser.close();
}
await writeFile(
  `${artifactDir}/result.json`,
  JSON.stringify({ supplementaryBrowserCheck: true, results }, null, 2),
);
const failed = results.filter((r) => r.errors.length);
for (const result of failed)
  console.log(`${result.name} @ ${result.width}: ${result.errors.join("；")}`);
console.log(
  `${results.length - failed.length}/${results.length} browser layout scenarios passed. Screenshots: ${artifactDir}/`,
);
if (!baseline && failed.length) process.exitCode = 1;
