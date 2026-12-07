const API = "/api";
let currentLanguage = "zh";
const authPanel = document.querySelector("#authPanel");
const authTitle = document.querySelector("#authTitle");
const authIntro = document.querySelector("#authIntro");
const authMessage = document.querySelector("#authMessage");
const bootstrapForm = document.querySelector("#bootstrapForm");
const loginForm = document.querySelector("#loginForm");
const dashboard = document.querySelector("#dashboard");
const resourceList = document.querySelector("#resourceList");
const previewPanel = document.querySelector("#previewPanel");
const resourceCount = document.querySelector("#resourceCount");
const welcomeText = document.querySelector("#welcomeText");

function t(zh, en) { return currentLanguage === "zh" ? zh : en; }
function setLanguage(next) {
  currentLanguage = next;
  document.documentElement.lang = next === "zh" ? "zh-Hant" : "en";
  document.querySelectorAll("[data-zh][data-en]").forEach(el => {
    el.textContent = next === "zh" ? el.dataset.zh : el.dataset.en;
  });
  document.querySelector("#languageToggle").textContent = next === "zh" ? "EN" : "繁中";
  if (dashboard.hidden) {
    authTitle.textContent = bootstrapForm.hidden ? t("管理員登入", "Administrator sign in") : t("首次管理員設定", "Initial administrator setup");
    authIntro.textContent = bootstrapForm.hidden
      ? t("請使用獲授權的管理員帳戶登入。", "Sign in with an authorised administrator account.")
      : t("建立第一個管理員帳戶。此初始化程序只可成功執行一次。", "Create the first administrator account. This setup can only succeed once.");
  }
}
function setMessage(message, isError = true) {
  authMessage.textContent = message;
  authMessage.classList.toggle("error", isError);
  authMessage.classList.toggle("success", !isError);
}
async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.method && options.method !== "GET") {
    headers.set("Content-Type", "application/json");
    headers.set("X-Requested-With", "urobot-admin");
  }
  const response = await fetch(API + path, {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store"
  });
  const result = await response.json().catch(() => ({ ok: false, error: "Unexpected server response" }));
  if (!response.ok || result.ok !== true) throw new Error(result.error || "Request failed");
  return result;
}
function showDashboard(user) {
  authPanel.hidden = true;
  dashboard.hidden = false;
  welcomeText.textContent = t(
    "已登入：" + (user.display_name || user.email),
    "Signed in: " + (user.display_name || user.email)
  );
  loadDrafts();
}
function showLogin() {
  dashboard.hidden = true;
  authPanel.hidden = false;
  bootstrapForm.hidden = true;
  loginForm.hidden = false;
  authTitle.textContent = t("管理員登入", "Administrator sign in");
  authIntro.textContent = t("請使用獲授權的管理員帳戶登入。", "Sign in with an authorised administrator account.");
}
function showBootstrap() {
  dashboard.hidden = true;
  authPanel.hidden = false;
  loginForm.hidden = true;
  bootstrapForm.hidden = false;
  authTitle.textContent = t("首次管理員設定", "Initial administrator setup");
  authIntro.textContent = t("建立第一個管理員帳戶。此初始化程序只可成功執行一次。", "Create the first administrator account. This setup can only succeed once.");
}
async function loadDrafts() {
  resourceList.replaceChildren();
  previewPanel.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "muted";
  loading.textContent = t("正在載入草稿…", "Loading drafts…");
  resourceList.append(loading);
  try {
    const result = await api("/admin/resources?status=draft");
    resourceList.replaceChildren();
    resourceCount.textContent = String(result.total);
    if (!result.data.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = t("目前沒有草稿文章。", "There are no draft articles.");
      resourceList.append(empty);
      return;
    }
    result.data.forEach(resource => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "resource-row";
      const title = document.createElement("strong");
      title.textContent = currentLanguage === "zh"
        ? (resource.title_zh || resource.title_en)
        : (resource.title_en || resource.title_zh);
      const meta = document.createElement("span");
      meta.textContent = "#" + resource.id + " · " + (currentLanguage === "zh" ? resource.category_name_zh : resource.category_name_en);
      button.append(title, meta);
      button.addEventListener("click", () => loadPreview(resource.id));
      resourceList.append(button);
    });
  } catch (error) {
    resourceList.replaceChildren();
    const message = document.createElement("p");
    message.className = "message error";
    message.textContent = error.message;
    resourceList.append(message);
  }
}
function addPreviewText(parent, tag, value, className) {
  if (!value) return;
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  parent.append(element);
}
async function loadPreview(id) {
  previewPanel.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "muted";
  loading.textContent = t("正在載入文章…", "Loading article…");
  previewPanel.append(loading);
  try {
    const result = await api("/admin/resources/" + encodeURIComponent(id));
    const r = result.data;
    previewPanel.replaceChildren();
    const meta = document.createElement("div");
    meta.className = "eyebrow";
    meta.textContent = "DRAFT · #" + r.id + " · " + (r.category_name_zh || r.category_name_en || "");
    previewPanel.append(meta);
    addPreviewText(previewPanel, "h2", r.title_zh || r.title_en);
    addPreviewText(previewPanel, "p", r.summary_zh, "summary");
    addPreviewText(previewPanel, "div", r.content_zh, "article-content");
    const divider = document.createElement("hr");
    previewPanel.append(divider);
    addPreviewText(previewPanel, "h3", r.title_en || "English");
    addPreviewText(previewPanel, "p", r.summary_en, "summary");
    addPreviewText(previewPanel, "div", r.content_en, "article-content");
    if (r.source_url && /^https?:\/\//i.test(r.source_url)) {
      const link = document.createElement("a");
      link.href = r.source_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.className = "source-link";
      link.textContent = t("參考來源 ↗", "Reference source ↗");
      previewPanel.append(link);
    }
  } catch (error) {
    previewPanel.replaceChildren();
    addPreviewText(previewPanel, "p", error.message, "message error");
  }
}
bootstrapForm.addEventListener("submit", async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(bootstrapForm).entries());
  const button = bootstrapForm.querySelector("button");
  button.disabled = true;
  setMessage(t("正在建立管理員帳戶…", "Creating administrator…"), false);
  try {
    const result = await api("/auth/bootstrap", { method: "POST", body: JSON.stringify(data) });
    setMessage(t("管理員帳戶已建立。", "Administrator account created."), false);
    showDashboard(result.user);
  } catch (error) {
    setMessage(error.message);
  } finally {
    button.disabled = false;
  }
});
loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(loginForm).entries());
  const button = loginForm.querySelector("button");
  button.disabled = true;
  setMessage(t("正在驗證…", "Verifying…"), false);
  try {
    const result = await api("/auth/login", { method: "POST", body: JSON.stringify(data) });
    loginForm.reset();
    showDashboard(result.user);
  } catch (error) {
    setMessage(error.message);
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#logoutButton").addEventListener("click", async () => {
  try {
    await api("/auth/logout", { method: "POST", body: "{}" });
  } finally {
    showLogin();
    setMessage(t("已安全登出。", "You have signed out."), false);
  }
});
document.querySelector("#languageToggle").addEventListener("click", () => {
  setLanguage(currentLanguage === "zh" ? "en" : "zh");
  if (!dashboard.hidden) loadDrafts();
});
async function init() {
  try {
    const status = await api("/auth/status");
    if (status.bootstrap_available) showBootstrap();
    else showLogin();
    try {
      const session = await api("/auth/me");
      showDashboard(session.user);
    } catch {}
  } catch (error) {
    showLogin();
    setMessage(t("暫時無法連接伺服器，請稍後再試。", "Unable to connect to the server. Please try again later."));
  }
  setLanguage(currentLanguage);
}
init();
