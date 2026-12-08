(() => {
  const params = new URLSearchParams(location.search);
  const slug = params.get("slug") || "";
  const title = document.querySelector("#articleTitle");
  const summary = document.querySelector("#articleSummary");
  const body = document.querySelector("#articleBody");
  const meta = document.querySelector("#articleMeta");
  const state = document.querySelector("#articleState");
  const source = document.querySelector("#articleSource");
  const languageButton = document.querySelector("#articleLanguage");
  const back = document.querySelector("#articleBack");
  let language = "zh";
  let article = null;

  const labels = {
    zh: {back:"← 返回知識資源庫", loading:"正在載入文章…", missing:"找不到這篇文章，或文章尚未公開。", retry:"返回知識資源庫", beginner:"初學者", intermediate:"中級", advanced:"進階", source:"延伸參考資料 ↗"},
    en: {back:"← Back to the Library", loading:"Loading article…", missing:"This article could not be found or has not been published.", retry:"Return to the Library", beginner:"Beginner", intermediate:"Intermediate", advanced:"Advanced", source:"Further reading ↗"}
  };
  function value(zh, en) {
    return language === "zh" ? (zh || en || "") : (en || zh || "");
  }
  function appendBody(textValue) {
    body.replaceChildren();
    const text = String(textValue || "").replace(/\r\n?/g, "\n").trim();
    if (!text) {
      const p = document.createElement("p");
      p.textContent = language === "zh" ? "本文內容正在整理中。" : "This article is being prepared.";
      body.append(p);
      return;
    }
    text.split(/\n{2,}/).forEach(block => {
      const cleaned = block.trim();
      if (!cleaned) return;
      const lines = cleaned.split("\n");
      if (/^#{2,3}\s/.test(lines[0])) {
        const heading = document.createElement(lines[0].startsWith("###") ? "h3" : "h2");
        heading.textContent = lines.shift().replace(/^#{2,3}\s*/, "");
        body.append(heading);
      }
      if (lines.length || !/^#{2,3}\s/.test(cleaned)) {
        const p = document.createElement("p");
        p.textContent = lines.join("\n") || cleaned;
        body.append(p);
      }
    });
  }
  function render() {
    if (!article) return;
    document.documentElement.lang = language === "zh" ? "zh-Hant" : "en";
    document.title = value(article.title_zh, article.title_en) + " | UROBOT.HK";
    title.textContent = value(article.title_zh, article.title_en);
    summary.textContent = value(article.summary_zh, article.summary_en);
    meta.replaceChildren();
    [value(article.category_name_zh, article.category_name_en), labels[language][article.difficulty] || article.difficulty || "", String(article.resource_type || "article").replaceAll("_", " ")].filter(Boolean).forEach(item => {
      const span = document.createElement("span");
      span.textContent = item;
      meta.append(span);
    });
    appendBody(value(article.content_zh, article.content_en));
    if (article.source_url && /^https?:\/\//i.test(article.source_url)) {
      source.href = article.source_url;
      source.textContent = labels[language].source;
      source.hidden = false;
    } else {
      source.hidden = true;
    }
    back.textContent = labels[language].back;
    languageButton.textContent = language === "zh" ? "EN" : "繁中";
  }
  function showMissing() {
    title.textContent = language === "zh" ? "文章暫時無法顯示" : "Article unavailable";
    summary.textContent = "";
    body.replaceChildren();
    state.hidden = false;
    state.textContent = labels[language].missing + " ";
    const link = document.createElement("a");
    link.href = "/#library";
    link.textContent = labels[language].retry;
    state.append(link);
    back.textContent = labels[language].back;
    languageButton.textContent = language === "zh" ? "EN" : "繁中";
  }
  languageButton.addEventListener("click", () => {
    language = language === "zh" ? "en" : "zh";
    if (article) render(); else showMissing();
  });
  async function load() {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return showMissing();
    try {
      const response = await fetch("/api/resources/" + encodeURIComponent(slug), {cache:"no-store"});
      const result = await response.json();
      if (!response.ok || !result.ok || !result.data) return showMissing();
      article = result.data;
      state.hidden = true;
      render();
    } catch (error) {
      console.error("UROBOT.HK article:", error);
      showMissing();
    }
  }
  load();
})();
