const API = "/api";
let currentLanguage = "zh";
let categories = [];
let selectedResource = null;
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
const searchInput = document.querySelector("#searchInput");
const statusFilter = document.querySelector("#statusFilter");
const categoryFilter = document.querySelector("#categoryFilter");
const newArticleButton = document.querySelector("#newArticleButton");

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
  const response = await fetch(API + path, { ...options, headers, credentials: "same-origin", cache: "no-store" });
  const result = await response.json().catch(() => ({ ok: false, error: "Unexpected server response" }));
  if (!response.ok || result.ok !== true) throw new Error(result.error || "Request failed");
  return result;
}
function showDashboard(user) {
  authPanel.hidden = true;
  dashboard.hidden = false;
  welcomeText.textContent = t("已登入：" + (user.display_name || user.email), "Signed in: " + (user.display_name || user.email));
  loadCategories().then(loadResources);
}
function showLogin() {
  dashboard.hidden = true; authPanel.hidden = false; bootstrapForm.hidden = true; loginForm.hidden = false;
  authTitle.textContent = t("管理員登入", "Administrator sign in");
  authIntro.textContent = t("請使用獲授權的管理員帳戶登入。", "Sign in with an authorised administrator account.");
}
function showBootstrap() {
  dashboard.hidden = true; authPanel.hidden = false; loginForm.hidden = true; bootstrapForm.hidden = false;
  authTitle.textContent = t("首次管理員設定", "Initial administrator setup");
  authIntro.textContent = t("建立第一個管理員帳戶。此初始化程序只可成功執行一次。", "Create the first administrator account. This setup can only succeed once.");
}
async function loadCategories() {
  const result = await api("/categories");
  categories = result.data || [];
  categoryFilter.replaceChildren(new Option(t("所有分類", "All categories"), ""));
  categories.forEach(c => categoryFilter.add(new Option(currentLanguage === "zh" ? c.name_zh : c.name_en, String(c.id))));
}
async function loadResources() {
  resourceList.replaceChildren();
  previewPanel.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "muted";
  loading.textContent = t("正在載入文章…", "Loading articles…");
  resourceList.append(loading);
  try {
    const params = new URLSearchParams();
    if (statusFilter.value) params.set("status", statusFilter.value);
    if (categoryFilter.value) params.set("category_id", categoryFilter.value);
    if (searchInput.value.trim()) params.set("q", searchInput.value.trim());
    const result = await api("/admin/resources?" + params.toString());
    resourceList.replaceChildren();
    resourceCount.textContent = String(result.total);
    if (!result.data.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = t("找不到符合條件的文章。", "No matching articles found.");
      resourceList.append(empty);
      return;
    }
    result.data.forEach(resource => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "resource-row" + (selectedResource === resource.id ? " selected" : "");
      const title = document.createElement("strong");
      title.textContent = currentLanguage === "zh" ? (resource.title_zh || resource.title_en) : (resource.title_en || resource.title_zh);
      const meta = document.createElement("span");
      const categoryName = currentLanguage === "zh" ? resource.category_name_zh : resource.category_name_en;
      const statusText = resource.status === "published" ? t("已發布", "Published") : resource.status === "archived" ? t("已封存", "Archived") : t("草稿", "Draft");
      meta.textContent = "#" + resource.id + " · " + (categoryName || "") + " · " + statusText;
      button.append(title, meta);
      button.addEventListener("click", () => loadEditor(resource.id));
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
function field(label, name, value, type = "text", rows = 0) {
  const wrap = document.createElement("label");
  wrap.className = "editor-field";
  const caption = document.createElement("span");
  caption.textContent = label;
  let input;
  if (rows) {
    input = document.createElement("textarea");
    input.rows = rows;
  } else {
    input = document.createElement("input");
    input.type = type;
  }
  input.name = name;
  input.value = value || "";
  wrap.append(caption, input);
  return wrap;
}
function selectField(label, name, options, value) {
  const wrap = document.createElement("label");
  wrap.className = "editor-field";
  const caption = document.createElement("span");
  caption.textContent = label;
  const select = document.createElement("select");
  select.name = name;
  options.forEach(([text, val]) => select.add(new Option(text, val)));
  select.value = String(value ?? "");
  wrap.append(caption, select);
  return wrap;
}
async function loadEditor(id) {
  selectedResource = Number(id);
  previewPanel.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "muted";
  loading.textContent = t("正在載入文章…", "Loading article…");
  previewPanel.append(loading);
  try {
    const result = await api("/admin/resources/" + encodeURIComponent(id));
    renderEditor(result.data, false);
  } catch (error) {
    previewPanel.replaceChildren();
    const message = document.createElement("p");
    message.className = "message error"; message.textContent = error.message; previewPanel.append(message);
  }
}
function openNewArticle() {
  selectedResource = "new";
  renderEditor({
    title_zh: "", title_en: "", slug: "", summary_zh: "", summary_en: "",
    content_zh: "", content_en: "", category_id: categories[0]?.id || "",
    difficulty: "beginner", language: "both", resource_type: "article",
    source_url: "", is_featured: 0, status: "draft"
  }, true);
}
function renderEditor(r, isNew) {
  previewPanel.replaceChildren();
  const heading = document.createElement("div");
  heading.className = "editor-heading";
  const title = document.createElement("h2");
  title.textContent = isNew ? t("新增文章", "New article") : t("編輯文章 #" + r.id, "Edit article #" + r.id);
  const status = document.createElement("span");
  status.className = "status-pill";
  status.textContent = r.status === "published" ? t("已發布", "Published") : r.status === "archived" ? t("已封存", "Archived") : t("草稿", "Draft");
  heading.append(title, status);
  const form = document.createElement("form");
  form.id = "resourceEditor";
  form.className = "resource-editor";
  form.append(
    field(t("中文標題", "Chinese title"), "title_zh", r.title_zh),
    field(t("英文標題", "English title"), "title_en", r.title_en),
    field(t("網址代稱（slug）", "URL slug"), "slug", r.slug),
    field(t("中文摘要", "Chinese summary"), "summary_zh", r.summary_zh, "text", 3),
    field(t("英文摘要", "English summary"), "summary_en", r.summary_en, "text", 3),
    field(t("中文正文", "Chinese content"), "content_zh", r.content_zh, "text", 10),
    field(t("英文正文", "English content"), "content_en", r.content_en, "text", 10)
  );
  form.append(
    selectField(t("分類", "Category"), "category_id", categories.map(c => [currentLanguage === "zh" ? c.name_zh : c.name_en, String(c.id)]), r.category_id),
    selectField(t("難度", "Difficulty"), "difficulty", [[t("初級", "Beginner"), "beginner"], [t("中級", "Intermediate"), "intermediate"], [t("進階", "Advanced"), "advanced"]], r.difficulty),
    selectField(t("語言", "Language"), "language", [[t("中英雙語", "Chinese + English"), "both"], [t("中文", "Chinese"), "zh"], [t("英文", "English"), "en"]], r.language),
    selectField(t("內容類型", "Resource type"), "resource_type", [["Article", "article"], ["Tutorial", "tutorial"], ["Paper", "paper"], ["Video", "video"], ["Course", "course"]], r.resource_type || "article"),
    field(t("參考來源網址", "Reference URL"), "source_url", r.source_url, "url")
  );
  const featuredWrap = document.createElement("label");
  featuredWrap.className = "featured-field";
  const featured = document.createElement("input");
  featured.type = "checkbox"; featured.name = "is_featured"; featured.checked = Number(r.is_featured) === 1;
  featuredWrap.append(featured, document.createTextNode(t("設為精選文章", "Feature this resource")));
  form.append(featuredWrap);
  const actions = document.createElement("div");
  actions.className = "editor-actions";
  const save = document.createElement("button");
  save.type = "submit"; save.className = "primary-button"; save.textContent = isNew ? t("儲存草稿", "Save draft") : t("儲存變更", "Save changes");
  const preview = document.createElement("button");
  preview.type = "button"; preview.className = "secondary-button"; preview.textContent = t("預覽文章", "Preview");
  actions.append(save, preview);
  if (!isNew && r.status !== "archived") {
    const publish = document.createElement("button");
    publish.type = "button"; publish.className = "secondary-button";
    publish.textContent = r.status === "published" ? t("撤回發布", "Unpublish") : t("發布文章", "Publish");
    actions.append(publish);
    publish.addEventListener("click", async () => {
      const action = r.status === "published" ? "unpublish" : "publish";
      const confirmText = action === "publish"
        ? t("確定發布這篇文章？發布後公眾網站將可以閱讀。", "Publish this article? It will become visible on the public website.")
        : t("確定撤回發布？文章將重新變成草稿。", "Unpublish this article and return it to drafts?");
      if (!window.confirm(confirmText)) return;
      try {
        const data = Object.fromEntries(new FormData(form).entries());
        data.is_featured = featured.checked;
        await api("/admin/resources/" + r.id + "/update", { method: "POST", body: JSON.stringify(data) });
        await api("/admin/resources/" + r.id + "/" + action, { method: "POST", body: "{}" });
        await loadResources();
        await loadEditor(r.id);
        window.alert(action === "publish" ? t("文章已發布。", "Article published.") : t("文章已撤回並轉為草稿。", "Article unpublished and moved to drafts."));
      } catch (error) { window.alert(error.message); }
    });
  }
  if (!isNew) {
    if (r.status === "archived") {
      const restore = document.createElement("button");
      restore.type = "button"; restore.className = "secondary-button";
      restore.textContent = t("還原文章", "Restore article");
      actions.append(restore);
      restore.addEventListener("click", async () => {
        if (!window.confirm(t("確定還原這篇文章？還原後會成為草稿，不會自動公開。", "Restore this article? It will return as a draft and will not be published automatically."))) return;
        try {
          await api("/admin/resources/" + r.id + "/restore", { method: "POST", body: "{}" });
          selectedResource = null;
          await loadResources();
          window.alert(t("文章已還原為草稿。", "Article restored as a draft."));
        } catch (error) { window.alert(error.message); }
      });
    } else {
      const archive = document.createElement("button");
      archive.type = "button"; archive.className = "secondary-button";
      archive.textContent = t("移至回收區", "Move to recycle bin");
      actions.append(archive);
      archive.addEventListener("click", async () => {
        if (!window.confirm(t("確定將這篇文章移至回收區？文章會立即從公開網站隱藏，之後仍可還原。", "Move this article to the recycle bin? It will immediately disappear from the public website and can be restored later."))) return;
        try {
          await api("/admin/resources/" + r.id + "/archive", { method: "POST", body: "{}" });
          selectedResource = null;
          await loadResources();
          window.alert(t("文章已移至回收區。", "Article moved to the recycle bin."));
        } catch (error) { window.alert(error.message); }
      });
    }
  }
  form.append(actions);
  const slugInput = form.elements.namedItem("slug");
  const englishTitleInput = form.elements.namedItem("title_en");
  if (isNew) {
    let slugTouched = false;
    slugInput.addEventListener("input", () => { slugTouched = true; });
    englishTitleInput.addEventListener("input", () => {
      if (!slugTouched) slugInput.value = englishTitleInput.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 150);
    });
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    data.is_featured = featured.checked;
    save.disabled = true;
    try {
      const result = await api(isNew ? "/admin/resources" : "/admin/resources/" + r.id + "/update", {
        method: "POST", body: JSON.stringify(data)
      });
      const savedId = isNew ? result.id : r.id;
      setMessage(isNew ? t("新文章已儲存為草稿。", "New article saved as a draft.") : t("文章已儲存。", "Article saved."), false);
      selectedResource = Number(savedId);
      await loadResources();
      await loadEditor(savedId);
    } catch (error) { window.alert(error.message); }
    finally { save.disabled = false; }
  });
  preview.addEventListener("click", () => showArticlePreview(isNew ? null : r.id, form, r.status));
  previewPanel.append(heading, form);
}
async function showArticlePreview(id, form, status = "draft") {
  const data = Object.fromEntries(new FormData(form).entries());
  previewPanel.replaceChildren();
  const back = document.createElement("button");
  back.type = "button"; back.className = "secondary-button";
  back.textContent = t("返回編輯", "Back to editor");
  back.addEventListener("click", () => renderEditor({ ...data, id, status, is_featured: form.elements.namedItem("is_featured").checked ? 1 : 0 }, !id));
  const article = document.createElement("div");
  article.className = "article-preview";
  const zhTitle = document.createElement("h2"); zhTitle.textContent = data.title_zh;
  const zhSummary = document.createElement("p"); zhSummary.className = "summary"; zhSummary.textContent = data.summary_zh;
  const zhContent = document.createElement("div"); zhContent.className = "article-content"; zhContent.textContent = data.content_zh;
  const divider = document.createElement("hr");
  const enTitle = document.createElement("h2"); enTitle.textContent = data.title_en;
  const enSummary = document.createElement("p"); enSummary.className = "summary"; enSummary.textContent = data.summary_en;
  const enContent = document.createElement("div"); enContent.className = "article-content"; enContent.textContent = data.content_en;
  article.append(zhTitle, zhSummary, zhContent, divider, enTitle, enSummary, enContent);
  previewPanel.append(back, article);
}
bootstrapForm.addEventListener("submit", async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(bootstrapForm).entries());
  const button = bootstrapForm.querySelector("button");
  button.disabled = true; setMessage(t("正在建立管理員帳戶…", "Creating administrator…"), false);
  try {
    const result = await api("/auth/bootstrap", { method: "POST", body: JSON.stringify(data) });
    setMessage(t("管理員帳戶已建立。", "Administrator account created."), false);
    showDashboard(result.user);
  } catch (error) { setMessage(error.message); }
  finally { button.disabled = false; }
});
loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(loginForm).entries());
  const button = loginForm.querySelector("button");
  button.disabled = true; setMessage(t("正在驗證…", "Verifying…"), false);
  try {
    const result = await api("/auth/login", { method: "POST", body: JSON.stringify(data) });
    loginForm.reset(); showDashboard(result.user);
  } catch (error) { setMessage(error.message); }
  finally { button.disabled = false; }
});
document.querySelector("#logoutButton").addEventListener("click", async () => {
  try { await api("/auth/logout", { method: "POST", body: "{}" }); }
  finally { showLogin(); setMessage(t("已安全登出。", "You have signed out."), false); }
});
document.querySelector("#languageToggle").addEventListener("click", () => {
  setLanguage(currentLanguage === "zh" ? "en" : "zh");
  if (!dashboard.hidden) { loadCategories().then(loadResources); }
});
newArticleButton.addEventListener("click", openNewArticle);
statusFilter.addEventListener("change", loadResources);
categoryFilter.addEventListener("change", loadResources);
let searchTimer;
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadResources, 250);
});
async function init() {
  try {
    const status = await api("/auth/status");
    if (status.bootstrap_available) showBootstrap(); else showLogin();
    try { const session = await api("/auth/me"); showDashboard(session.user); } catch {}
  } catch {
    showLogin();
    setMessage(t("暫時無法連接伺服器，請稍後再試。", "Unable to connect to the server. Please try again later."));
  }
  setLanguage(currentLanguage);
}
init();
