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
    for (const fixture of (process.argv.includes("--feedback-only") ? scenarios.filter(item => item.name === "report-feedback") : scenarios)) {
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
      if (fixture.name.includes("-member-")) {
        const count = await page.locator(".vip-corner").count();
        if (fixture.data.isVip ? count < 1 : count !== 0)
          throw new Error(
            "VIP avatar identity does not match server membership",
          );
      }
      const disclosure = await page.locator('ai-content-notice').count();
      if (typeof fixture.aiNotice === 'boolean' && (disclosure > 0) !== fixture.aiNotice)
        throw new Error('AI标识与实际内容状态不一致: ' + fixture.name);
      if (disclosure) {
        const valid = await page.locator('ai-content-notice').evaluateAll(nodes => nodes.every(node => {
          const title = node.shadowRoot?.querySelector('.ai-content-title');
          if (!title) return false;
          const box = title.getBoundingClientRect();
          return title.textContent === '本服务内容由AI生成' && parseFloat(getComputedStyle(title).fontSize) >= 11.9 && box.width > 0 && box.height > 0 && box.right <= innerWidth + 1;
        }));
        if (!valid) throw new Error('AI标识不可读或超出屏幕: ' + fixture.page);
      }
      if (fixture.name === "report-feedback" && !(await page.locator("experience-feedback").evaluate(node => !!node.shadowRoot?.querySelector(".feedback-dialog"))))
        throw new Error("评价弹框测试未渲染实际组件");
      const measurements = await page.evaluate(() => {
        const errors = [];
        const width = innerWidth;
        const feedback = document.querySelector("experience-feedback")?.shadowRoot;
        if (feedback) {
          const dialog = feedback.querySelector(".feedback-dialog").getBoundingClientRect();
          const ratings = Array.from(feedback.querySelectorAll(".rating-row"));
          if (ratings.length !== 5) errors.push("体验评价缺少评分维度");
          for (const rating of ratings) {
            const label = rating.querySelector(".rating-label");
            const stars = Array.from(rating.querySelectorAll("button.star"));
            const bounds = stars.map(star => star.getBoundingClientRect());
            const labelBox = label.getBoundingClientRect();
            if (stars.length !== 5 || bounds.some((box,index) => box.left < labelBox.right || box.right > dialog.right || box.width > 55 || box.width < 20 || (index && box.left < bounds[index-1].right)))
              errors.push("星级评价按钮溢出或遮挡: " + label.textContent);
            if (labelBox.height > parseFloat(getComputedStyle(label).lineHeight) + 2) errors.push("评价维度标题被挤成多行");
            if (bounds.some(box => Math.abs((box.top + box.bottom) / 2 - (labelBox.top + labelBox.bottom) / 2) > 2)) errors.push("评价星级与标题未对齐");
          }
        }
        for (const camera of document.querySelectorAll(".camera-preview")) {
          const rect = camera.getBoundingClientRect();
          if (rect.width && Math.abs(rect.width / rect.height - 9 / 16) > 0.02)
            errors.push("视频预览没有保持竖屏9:16");
        }
        const spinner = document.querySelector(".preparing-spinner");
        if (
          spinner &&
          getComputedStyle(spinner).animationName !== "preparing-spin"
        )
          errors.push("准备遮罩缺少转圈动画");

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
          if (p.display === "flex" && !p.flexDirection.startsWith("column"))
            continue;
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
        for (const row of document.querySelectorAll(".between,.row")) {
          const label = [...row.children].find((e) =>
            e.classList.contains("label"),
          );
          const button = [...row.children].find((e) => e.tagName === "BUTTON");
          if (!label || !button) continue;
          const a = label.getBoundingClientRect(),
            b = button.getBoundingClientRect();
          if (Math.abs((a.top + a.bottom - b.top - b.bottom) / 2) > 1)
            errors.push("同排标题与按钮未居中: " + row.className);
        }
        for (const button of document.querySelectorAll(
          "button.primary:not([disabled])",
        )) {
          if (getComputedStyle(button).backgroundColor !== "rgb(33, 77, 56)")
            errors.push("微信默认样式覆盖主按钮颜色");
        }
        const recording = document.querySelector(
          "button.record-button.is-recording",
        );
        if (
          recording &&
          getComputedStyle(recording).backgroundColor !== "rgb(183, 101, 77)"
        )
          errors.push("录制状态样式未生效");
        for (const button of document.querySelectorAll(
          "button.more,button.contact-company",
        )) {
          const a = button.getBoundingClientRect(),
            b = button.parentElement.getBoundingClientRect();
          if (Math.abs(a.left + a.right - b.left - b.right) > 2)
            errors.push("独立操作按钮未居中: " + button.className);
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
        const homeLogo = document.querySelector(".hero-logo");
        if (homeLogo) {
          const r = homeLogo.getBoundingClientRect();
          const c = document
            .querySelector("button.hero-button")
            .getBoundingClientRect();
          if (
            Math.abs(r.width - r.height) > 1 ||
            getComputedStyle(homeLogo).transform !== "none"
          )
            errors.push("首页品牌图未正向等比展示");
          if (r.bottom > c.top) errors.push("首页品牌图遮挡开始按钮");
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
