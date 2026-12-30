// Supplementary browser layout inspection of WXML/WXSS, not a WeChat runtime.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
const root = resolve("miniprogram");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const escape = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
function evaluate(expression, scope) {
  try {
    return Function("scope", `with(scope) { return (${expression}); }`)(scope);
  } catch {
    return undefined;
  }
}
function value(source, scope) {
  if (typeof source !== "string") return source;
  const exact = source.match(/^{{([^{}]*)}}$/);
  if (exact) return evaluate(exact[1], scope);
  return source.replace(
    /{{([\s\S]*?)}}/g,
    (_, expression) => evaluate(expression, scope) ?? "",
  );
}
function parse(source) {
  const document = { children: [] };
  const stack = [document];
  let i = 0;
  while (i < source.length) {
    if (source.startsWith("<!--", i)) {
      i = source.indexOf("-->", i) + 3;
      continue;
    }
    if (source[i] !== "<") {
      const end = source.indexOf("<", i);
      const text = source.slice(i, end < 0 ? source.length : end);
      // WXML removes formatting whitespace at text boundaries.
      if (text.trim())
        stack.at(-1).children.push({ text: text.trim().replace(/\s+/g, " ") });
      i = end < 0 ? source.length : end;
      continue;
    }
    let end = i + 1;
    let quote = "";
    for (; end < source.length; end++) {
      const char = source[end];
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "'") quote = char;
      else if (char === ">") break;
    }
    const token = source.slice(i + 1, end);
    i = end + 1;
    if (token.startsWith("/")) {
      stack.pop();
      continue;
    }
    const tag = token.match(/^([\w-]+)/)?.[1];
    if (!tag) continue;
    const attributes = {};
    for (const match of token
      .slice(tag.length)
      .matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g))
      attributes[match[1]] = match[2] ?? match[3] ?? true;
    const node = { tag, attributes, children: [] };
    stack.at(-1).children.push(node);
    if (!/\/\s*$/.test(token)) stack.push(node);
  }
  return document.children;
}
function renderNode(node, scope, inLoop = false) {
  if (node.text !== undefined) return escape(value(node.text, scope));
  const a = node.attributes;
  if (a["wx:for"] && !inLoop) {
    const list = value(a["wx:for"], scope) || [];
    return Object.entries(list)
      .map(([index, item]) =>
        renderNode(
          node,
          {
            ...scope,
            [a["wx:for-item"] || "item"]: item,
            [a["wx:for-index"] || "index"]: Number(index),
          },
          true,
        ),
      )
      .join("");
  }
  if (node.tag === "block") return renderChildren(node.children, scope);
  const attrs = Object.entries(a)
    .filter(([key]) => !key.startsWith("wx:") && !/^(?:bind|catch)/.test(key))
    .map(([key, source]) => {
      if (source === true) return key;
      const result = value(source, scope);
      if (key === "disabled" && !result) return "";
      return `${key}="${escape(result)}"`;
    })
    .join(" ");
  if (node.tag === "app-icon") return `<app-icon ${attrs}></app-icon>`;
  if (node.tag === "state-card") return `<state-card ${attrs}></state-card>`;
  const tag =
    { image: "img", camera: "camera-preview", switch: "toggle-switch" }[
      node.tag
    ] || node.tag;
  if (tag === "input") return `<input ${attrs}>`;
  if (tag === "img") {
    const source = value(a.src, scope);
    if (typeof source === "string" && source.startsWith("/assets/")) {
      const file = resolve(root, "." + source);
      if (file.startsWith(root + "/assets/")) {
        const encoded = readFileSync(file).toString("base64");
        return `<img ${attrs.replace(/src="[^"]*"/, 'src="data:image/png;base64,' + encoded + '"')}>`;
      }
    }
    return `<img ${attrs}>`;
  }
  if (tag === "textarea")
    return `<textarea ${attrs}>${escape(value(a.value || "", scope))}</textarea>`;
  return `<${tag} ${attrs}>${renderChildren(node.children, scope)}</${tag}>`;
}
function renderChildren(nodes, scope) {
  let chain = null;
  let output = "";
  for (const node of nodes) {
    const a = node.attributes || {};
    if ("wx:if" in a) {
      const show = !!value(a["wx:if"], scope);
      chain = show;
      if (!show) continue;
    } else if ("wx:elif" in a) {
      if (chain) continue;
      const show = !!value(a["wx:elif"], scope);
      chain = show;
      if (!show) continue;
    } else if ("wx:else" in a) {
      if (chain) continue;
      chain = true;
    } else chain = null;
    output += renderNode(node, scope);
  }
  return output;
}
function css(source) {
  return source
    .replace(/(-?(?:\d*\.)?\d+)rpx/g, (_, n) => `calc(${n} * var(--rpx))`)
    .replace(/env\(safe-area-inset-bottom\)/g, "var(--safe-bottom)")
    .replace(/(^|[}\s,])page(?=[\s{,:.#])/g, "$1wx-page");
}
const native = `
html,body{margin:0;padding:0;min-height:100%;font-size:16px}
wx-page,view,scroll-view,picker,camera-preview{display:block}text{display:inline}
button{appearance:none;position:relative;display:block;box-sizing:border-box;overflow:hidden;cursor:pointer;text-align:center;text-decoration:none;border:0;border-radius:5px;font-family:inherit;line-height:2.55555556;background:#f8f8f8;color:#000}
/* Defaults found in the installed official WeChat WebView SDK's style:v2. */
button{border-radius:4px;font-size:17px;font-weight:700;line-height:1.41176471;padding:8px 24px}
button:not([size=mini]){margin-left:auto;margin-right:auto;width:184px}
button.wx-button-type-default{width:184px;margin-left:auto;margin-right:auto;color:#06ae56;background-color:#f2f2f2}
button.wx-button-type-default.wx-button-disabled{color:rgba(0,0,0,.18);background-color:#fafafa}
input{display:block;height:1.4rem;min-height:1.4rem;overflow:hidden;white-space:nowrap;border:0;font:inherit}
textarea{display:block;resize:none;font:inherit;border:0}scroll-view[scroll-x]{overflow-x:auto}scroll-view[scroll-y]{overflow-y:auto}
picker{display:block}camera-preview,video{background:#dfe8d7}toggle-switch{display:block;width:48px;height:28px;border-radius:20px;background:#50764b;flex-shrink:0}
toggle-switch::after{content:'';display:block;width:24px;height:24px;background:#fff;border-radius:50%;margin:2px 0 0 22px}
`;
export function renderPage(
  name,
  data,
  { width, safeBottom = 0, tab = -1 } = {},
) {
  const components = {
    "app-icon": {
      template: read("components/app-icon/index.wxml"),
      style: css(read("components/app-icon/index.wxss")),
    },
    "legal-footer": {
      template: read("components/legal-footer/index.wxml"),
      style: css(read("components/legal-footer/index.wxss")),
    },
    "ai-content-notice": { template: read("components/ai-content-notice/index.wxml"), style: css(read("components/ai-content-notice/index.wxss")) },
    "experience-feedback": { template: read("components/experience-feedback/index.wxml"), style: css(read("components/experience-feedback/index.wxss")) },
    "state-card": {
      template: read("components/state-card/index.wxml"),
      style: css(read("components/state-card/index.wxss")),
    },
    "custom-tab-bar": {
      template: read("custom-tab-bar/index.wxml"),
      style: css(read("custom-tab-bar/index.wxss")),
    },
  };
  const body = renderChildren(parse(read(`pages/${name}/index.wxml`)), data);
  let tabDefinition;
  runInNewContext(read("custom-tab-bar/index.js"), {
    Component: (definition) => {
      tabDefinition = definition;
    },
  });
  const tabData = { ...tabDefinition.data, selected: tab };
  const attached = [];
  function addComponent(tag, scope) {
    return (
      `<style>${native}${components[tag].style}</style>` +
      renderChildren(parse(components[tag].template), scope)
    );
  }
  // All components use a shadow root to preserve their isolated WXSS scopes.
  const componentScript = `
    const componentContent = ${JSON.stringify(components)};
    const nativeStyle = ${JSON.stringify(native)};
    const iconHtml = ${JSON.stringify(components["app-icon"].template)};
    for(const host of document.querySelectorAll('app-icon')) {
      const size=Number(host.getAttribute('size')||24), name=host.getAttribute('name')||'spark', tone=host.getAttribute('tone')||'dark';
      host.style.display='contents';
      const root=host.attachShadow({mode:'open'});root.innerHTML='<style>'+componentContent['app-icon'].style+'</style><view class="icon icon-'+name+' tone-'+tone+'" style="width:calc('+size+' * var(--rpx));height:calc('+size+' * var(--rpx))"></view>';
    }
  `;
  let content = body;
  content = content.replace(/<ai-content-notice([^>]*)><\/ai-content-notice>/g, (_, attrs) => {
    const source = read("data/aiDisclosure.js");
    const title = JSON.parse(source.match(/const AI_CONTENT_NOTICE\s*=\s*("[^"\n]*");/)[1]);
    const detail = JSON.parse(source.match(/const AI_CONTENT_HINT\s*=\s*("[^"\n]*");/)[1]);
    const id = "ai-disclosure-" + attached.length;
    attached.push({id, html: addComponent("ai-content-notice", {title, detail, compact: /\bcompact(?:="true")?(?:\s|$)/.test(attrs)})});
    return `<ai-content-notice id="${id}"></ai-content-notice>`;
  });
  content = content.replace(/<experience-feedback[^>]*><\/experience-feedback>/g, () => {
    const id = "experience-feedback-" + attached.length;
    if (data.experienceFeedback) attached.push({ id, html: addComponent("experience-feedback", data.experienceFeedback) });
    return data.experienceFeedback ? `<experience-feedback id="${id}"></experience-feedback>` : '<experience-feedback></experience-feedback>';
  });
  // State-card scopes are static props; render before mounting shadow roots.
  content = content.replace(
    /<state-card\s+([^>]*)><\/state-card>/g,
    (_, attrs) => {
      const props = {};
      for (const m of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) props[m[1]] = m[2];
      props.loading =
        /(?:^|\s)loading(?:\s|$)/.test(attrs) || props.loading === "true";
      const id = "state-" + attached.length;
      attached.push({ id, html: addComponent("state-card", props) });
      return `<state-card id="${id}"></state-card>`;
    },
  );
  content = content.replace(/<legal-footer[^>]*><\/legal-footer>/g, () => {
    const id = "legal-" + attached.length;
    const encoded = read("data/legal.js").match(
      /^const operator = ("[^\n]*");/,
    )[1];
    attached.push({
      id,
      html: addComponent("legal-footer", {
        operator: JSON.parse(encoded),
        year: new Date().getFullYear(),
      }),
    });
    return `<legal-footer id="${id}"></legal-footer>`;
  });
  if (tab >= 0) {
    attached.push({
      id: "tabs",
      html: addComponent("custom-tab-bar", tabData),
    });
    content += '<custom-tab-bar id="tabs"></custom-tab-bar>';
  }
  const mount = `for(const item of ${JSON.stringify(attached)})document.getElementById(item.id).attachShadow({mode:'open'}).innerHTML=item.html;`;
  const buttonDefaults = `
    for (const b of [...document.querySelectorAll('button'), ...Array.from(document.querySelectorAll('state-card,experience-feedback')).filter(h=>h.shadowRoot).flatMap(h=>Array.from(h.shadowRoot.querySelectorAll('button')))]) {
      b.classList.add('wx-button-type-default');
      if (b.disabled) b.classList.add('wx-button-disabled');
    }
  `;
  const iconAll = componentScript.replace(
    "document.querySelectorAll('app-icon')",
    "[...document.querySelectorAll('app-icon'),...Array.from(document.querySelectorAll('state-card,custom-tab-bar')).flatMap(h=>Array.from(h.shadowRoot.querySelectorAll('app-icon')))]",
  );
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--rpx:${width / 750}px;--safe-bottom:${safeBottom}px}${native}${css(read("app.wxss"))}${css(read(`pages/${name}/index.wxss`))}</style></head><body><wx-page>${css(content)}</wx-page><script>(()=>{${mount}${buttonDefaults}${iconAll}})();</script></body></html>`;
}
