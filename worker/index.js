const SITE_ORIGIN = "https://urobot-hk.pages.dev";
const PREVIEW_DOMAIN = ".urobot-hk.pages.dev";
const SESSION_COOKIE = "urobot_session";
const SESSION_HOURS = 12;
// Cloudflare Workers WebCrypto currently supports at most 100,000 PBKDF2 iterations.
const PASSWORD_ITERATIONS = 100000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 5;

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (origin === SITE_ORIGIN) return true;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "https:" &&
      parsed.hostname.endsWith(PREVIEW_DOMAIN) &&
      parsed.hostname !== "urobot-hk.pages.dev";
  } catch {
    return false;
  }
}

function json(data, status = 200, origin = "", extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
    ...extraHeaders
  });
  if (isAllowedOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomToken(size = 32) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return base64url(new Uint8Array(digest));
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function makePasswordHash(password) {
  const salt = randomToken(16);
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]
  );
  const saltB64 = salt.replace(/-/g, "+").replace(/_/g, "/");
  const saltBytes = Uint8Array.from(
    atob(saltB64 + "=".repeat((4 - saltB64.length % 4) % 4)),
    c => c.charCodeAt(0)
  );
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", salt: saltBytes,
    iterations: PASSWORD_ITERATIONS
  }, key, 256);
  return `pbkdf2-sha256$${PASSWORD_ITERATIONS}$${salt}$${base64url(new Uint8Array(bits))}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 100000) return false;
  const saltText = parts[2];
  const saltB64 = saltText.replace(/-/g, "+").replace(/_/g, "/");
  const saltBytes = Uint8Array.from(atob(saltB64 + "=".repeat((4 - saltB64.length % 4) % 4)), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations
  }, key, 256);
  return safeEqual(base64url(new Uint8Array(bits)), parts[3]);
}

function getCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const item = raw.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}

function sessionCookie(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function trustedMutation(request, origin) {
  return isAllowedOrigin(origin) &&
    request.headers.get("X-Requested-With") === "urobot-admin";
}

async function readJson(request) {
  try {
    const value = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

async function currentUser(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || token.length < 32) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(`
    SELECT s.id AS session_id, s.expires_at,
           u.id, u.email, u.display_name, u.role, u.is_active
    FROM auth_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).bind(tokenHash).first();
  if (!row || row.is_active !== 1 || Date.parse(row.expires_at) <= Date.now()) {
    if (row?.session_id) {
      await env.DB.prepare("DELETE FROM auth_sessions WHERE id = ?").bind(row.session_id).run();
    }
    return null;
  }
  await env.DB.prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), row.session_id).run();
  return row;
}

async function createSession(userId, env) {
  await env.DB.prepare("DELETE FROM auth_sessions WHERE expires_at < ?")
    .bind(new Date().toISOString()).run();
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000).toISOString();
  await env.DB.prepare(
    "INSERT INTO auth_sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)"
  ).bind(userId, tokenHash, expiresAt).run();
  return token;
}

async function recordFailedLogin(email, env) {
  const now = new Date();
  const existing = await env.DB.prepare(
    "SELECT attempts, window_started_at FROM auth_login_attempts WHERE email = ?"
  ).bind(email).first();
  const freshWindow = !existing || now.getTime() - Date.parse(existing.window_started_at) > LOGIN_WINDOW_MS;
  const attempts = freshWindow ? 1 : Number(existing.attempts || 0) + 1;
  const started = freshWindow ? now.toISOString() : existing.window_started_at;
  const lockedUntil = attempts >= LOGIN_MAX_ATTEMPTS
    ? new Date(now.getTime() + LOGIN_WINDOW_MS).toISOString()
    : null;
  await env.DB.prepare(`
    INSERT INTO auth_login_attempts (email, attempts, window_started_at, locked_until, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET
      attempts = excluded.attempts,
      window_started_at = excluded.window_started_at,
      locked_until = excluded.locked_until,
      updated_at = excluded.updated_at
  `).bind(email, attempts, started, lockedUntil, now.toISOString()).run();
  return attempts >= LOGIN_MAX_ATTEMPTS;
}

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const origin = request.headers.get("Origin") || "";

  if (request.method === "OPTIONS") {
    const headers = new Headers({
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Requested-With",
      "Access-Control-Max-Age": "600",
      "Vary": "Origin"
    });
    if (isAllowedOrigin(origin)) {
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Access-Control-Allow-Credentials", "true");
    } else if (origin) {
      return new Response(null, { status: 403, headers });
    }
    return new Response(null, { status: 204, headers });
  }

  if (!["GET", "POST"].includes(request.method)) {
    return json({ ok: false, error: "Method not allowed" }, 405, origin);
  }

  try {
    if (path === "/api/health" && request.method === "GET") {
      const result = await env.DB.prepare("SELECT 1 AS connected").first();
      return json({
        ok: true, service: "UROBOT.HK API", version: "3.0.0",
        database: result?.connected === 1 ? "connected" : "error",
        timestamp: new Date().toISOString()
      }, 200, origin);
    }

    if (path === "/api/auth/status" && request.method === "GET") {
      const admin = await env.DB.prepare(
        "SELECT COUNT(*) AS total FROM users WHERE role = 'admin'"
      ).first();
      return json({ ok: true, bootstrap_available: Number(admin?.total || 0) === 0 }, 200, origin);
    }

    if (path === "/api/auth/bootstrap" && request.method === "POST") {
      if (!trustedMutation(request, origin)) return json({ ok: false, error: "Forbidden" }, 403, origin);
      if (!env.ADMIN_BOOTSTRAP_TOKEN) return json({ ok: false, error: "Admin setup is not configured" }, 503, origin);
      const body = await readJson(request);
      const token = String(body?.setup_token || "");
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      const displayName = String(body?.display_name || "").trim().slice(0, 80);
      if (!safeEqual(token, env.ADMIN_BOOTSTRAP_TOKEN)) return json({ ok: false, error: "Invalid setup token" }, 403, origin);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 200) {
        return json({ ok: false, error: "Enter a valid email and a password of at least 12 characters" }, 400, origin);
      }
      const existing = await env.DB.prepare(
        "SELECT COUNT(*) AS total FROM users WHERE role = 'admin'"
      ).first();
      if (Number(existing?.total || 0) !== 0) return json({ ok: false, error: "Admin setup has already been completed" }, 409, origin);
      const passwordHash = await makePasswordHash(password);
      const insert = await env.DB.prepare(`
        INSERT INTO users (email, display_name, password_hash, role, is_active)
        VALUES (?, ?, ?, 'admin', 1)
      `).bind(email, displayName, passwordHash).run();
      const userId = insert.meta?.last_row_id;
      if (!userId) return json({ ok: false, error: "Could not create administrator" }, 500, origin);
      const session = await createSession(userId, env);
      return json({ ok: true, user: { email, display_name: displayName, role: "admin" } }, 201, origin, {
        "Set-Cookie": sessionCookie(session, SESSION_HOURS * 60 * 60)
      });
    }

    if (path === "/api/auth/login" && request.method === "POST") {
      if (!trustedMutation(request, origin)) return json({ ok: false, error: "Forbidden" }, 403, origin);
      const body = await readJson(request);
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      if (!email || !password || email.length > 254 || password.length > 200) {
        return json({ ok: false, error: "Invalid email or password" }, 400, origin);
      }
      const attempt = await env.DB.prepare(
        "SELECT attempts, window_started_at, locked_until FROM auth_login_attempts WHERE email = ?"
      ).bind(email).first();
      if (attempt?.locked_until && Date.parse(attempt.locked_until) > Date.now()) {
        return json({ ok: false, error: "Too many attempts. Try again in 15 minutes." }, 429, origin);
      }
      const user = await env.DB.prepare(
        "SELECT id, email, display_name, password_hash, role, is_active FROM users WHERE email = ?"
      ).bind(email).first();
      const valid = user && user.is_active === 1 && user.role === "admin" &&
        await verifyPassword(password, user.password_hash);
      if (!valid) {
        const locked = await recordFailedLogin(email, env);
        return json({ ok: false, error: locked
          ? "Too many attempts. Try again in 15 minutes."
          : "Invalid email or password" }, locked ? 429 : 401, origin);
      }
      await env.DB.prepare("DELETE FROM auth_login_attempts WHERE email = ?").bind(email).run();
      const session = await createSession(user.id, env);
      return json({ ok: true, user: { email: user.email, display_name: user.display_name, role: user.role } }, 200, origin, {
        "Set-Cookie": sessionCookie(session, SESSION_HOURS * 60 * 60)
      });
    }

    if (path === "/api/auth/me" && request.method === "GET") {
      const user = await currentUser(request, env);
      if (!user || user.role !== "admin") return json({ ok: false, error: "Unauthorized" }, 401, origin);
      return json({ ok: true, user: { email: user.email, display_name: user.display_name, role: user.role } }, 200, origin);
    }

    if (path === "/api/auth/logout" && request.method === "POST") {
      if (!trustedMutation(request, origin)) return json({ ok: false, error: "Forbidden" }, 403, origin);
      const token = getCookie(request, SESSION_COOKIE);
      if (token) {
        await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash = ?")
          .bind(await sha256(token)).run();
      }
      return json({ ok: true }, 200, origin, {
        "Set-Cookie": sessionCookie("", 0)
      });
    }

    if (path === "/api/categories" && request.method === "GET") {
      const result = await env.DB.prepare(`
        SELECT id, name_zh, name_en, slug, description_zh, description_en,
               parent_id, sort_order
        FROM categories WHERE is_active = 1
        ORDER BY sort_order ASC, id ASC
      `).all();
      return json({ ok: true, total: result.results.length, data: result.results }, 200, origin);
    }

    if (path === "/api/resources" && request.method === "GET") {
      const keyword = (url.searchParams.get("q") || "").trim();
      const category = url.searchParams.get("category_id");
      const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "20", 10) || 20, 1), 50);
      const offset = Math.max(parseInt(url.searchParams.get("offset") || "0", 10) || 0, 0);
      let where = " FROM resources WHERE status = 'published' ";
      const params = [];
      if (keyword) {
        where += " AND (title_zh LIKE ? OR title_en LIKE ? OR summary_zh LIKE ? OR summary_en LIKE ?) ";
        const term = `%${keyword}%`;
        params.push(term, term, term, term);
      }
      if (category !== null) {
        const categoryId = Number(category);
        if (!Number.isInteger(categoryId) || categoryId < 1) return json({ ok: false, error: "Invalid category_id" }, 400, origin);
        where += " AND category_id = ?";
        params.push(categoryId);
      }
      const count = await env.DB.prepare(`SELECT COUNT(*) AS total ${where}`).bind(...params).first();
      const result = await env.DB.prepare(`
        SELECT id, title_zh, title_en, slug, summary_zh, summary_en,
               resource_type, source_url, thumbnail_key, category_id,
               difficulty, language, is_featured, created_at
        ${where}
        ORDER BY is_featured DESC, created_at DESC
        LIMIT ? OFFSET ?
      `).bind(...params, limit, offset).all();
      return json({ ok: true, total: count?.total || 0, limit, offset, data: result.results }, 200, origin);
    }


    const publicResourceMatch = path.match(/^\/api\/resources\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
    if (publicResourceMatch && request.method === "GET") {
      const slug = publicResourceMatch[1];
      const resource = await env.DB.prepare(`
        SELECT r.id, r.title_zh, r.title_en, r.slug, r.summary_zh, r.summary_en,
               r.content_zh, r.content_en, r.resource_type, r.source_url,
               r.category_id, r.difficulty, r.language, r.is_featured, r.created_at,
               c.name_zh AS category_name_zh, c.name_en AS category_name_en,
               c.slug AS category_slug
        FROM resources r
        LEFT JOIN categories c ON c.id = r.category_id
        WHERE r.slug = ? AND r.status = 'published'
        LIMIT 1
      `).bind(slug).first();
      if (!resource) return json({ ok: false, error: "Resource not found" }, 404, origin);
      return json({ ok: true, data: resource }, 200, origin);
    }

    if (path === "/api/admin/resources" && request.method === "POST") {
      if (!trustedMutation(request, origin)) return json({ ok: false, error: "Forbidden" }, 403, origin);
      const user = await currentUser(request, env);
      if (!user || user.role !== "admin") return json({ ok: false, error: "Unauthorized" }, 401, origin);
      const body = await readJson(request);
      if (!body) return json({ ok: false, error: "Invalid request body" }, 400, origin);

      const titleZh = String(body.title_zh || "").trim();
      const titleEn = String(body.title_en || "").trim().slice(0, 200);
      const categoryId = Number(body.category_id);
      const difficulty = String(body.difficulty || "beginner");
      const language = String(body.language || "both");
      const sourceUrl = String(body.source_url || "").trim().slice(0, 2000);
      if (!titleZh || titleZh.length > 200) {
        return json({ ok: false, error: "請填寫中文標題（最多 200 字）。" }, 400, origin);
      }
      if (!Number.isInteger(categoryId) || categoryId < 1 ||
          !["beginner", "intermediate", "advanced"].includes(difficulty) ||
          !["both", "zh", "en"].includes(language)) {
        return json({ ok: false, error: "分類、程度或語言設定無效。" }, 400, origin);
      }
      if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
        return json({ ok: false, error: "參考來源必須使用 http:// 或 https:// 網址。" }, 400, origin);
      }
      const category = await env.DB.prepare(
        "SELECT id FROM categories WHERE id = ? AND is_active = 1"
      ).bind(categoryId).first();
      if (!category) return json({ ok: false, error: "找不到所選分類。" }, 400, origin);

      const slugSource = String(body.slug || titleEn || "new-article").trim().toLowerCase();
      let slug = slugSource.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 150) || "new-article";
      const baseSlug = slug;
      let suffix = 2;
      while (await env.DB.prepare("SELECT id FROM resources WHERE slug = ?").bind(slug).first()) {
        const tail = "-" + suffix++;
        slug = baseSlug.slice(0, 180 - tail.length) + tail;
      }

      const result = await env.DB.prepare(`
        INSERT INTO resources (
          title_zh, title_en, slug, summary_zh, summary_en,
          content_zh, content_en, resource_type, source_url,
          category_id, difficulty, language, is_featured, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')
      `).bind(
        titleZh, titleEn, slug,
        String(body.summary_zh || "").slice(0, 1000),
        String(body.summary_en || "").slice(0, 1000),
        String(body.content_zh || ""),
        String(body.content_en || ""),
        String(body.resource_type || "article").trim().slice(0, 40) || "article",
        sourceUrl, categoryId, difficulty, language, body.is_featured ? 1 : 0
      ).run();
      const id = result.meta?.last_row_id;
      if (!id) return json({ ok: false, error: "Could not create article" }, 500, origin);
      return json({ ok: true, id, slug, status: "draft" }, 201, origin);
    }

    if (path === "/api/admin/resources" && request.method === "GET") {
      const user = await currentUser(request, env);
      if (!user || user.role !== "admin") return json({ ok: false, error: "Unauthorized" }, 401, origin);
      const status = url.searchParams.get("status");
      const categoryId = url.searchParams.get("category_id");
      const keyword = (url.searchParams.get("q") || "").trim().slice(0, 120);
      const conditions = [];
      const params = [];
      if (["draft", "published", "archived"].includes(status)) {
        conditions.push("r.status = ?");
        params.push(status);
      }
      if (categoryId && /^\d+$/.test(categoryId)) {
        conditions.push("r.category_id = ?");
        params.push(Number(categoryId));
      }
      if (keyword) {
        conditions.push("(r.title_zh LIKE ? OR r.title_en LIKE ? OR r.summary_zh LIKE ? OR r.summary_en LIKE ?)");
        const term = "%" + keyword + "%";
        params.push(term, term, term, term);
      }
      const filter = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
      const result = await env.DB.prepare(`
        SELECT r.id, r.title_zh, r.title_en, r.slug, r.summary_zh, r.summary_en,
               r.resource_type, r.source_url, r.category_id,
               c.name_zh AS category_name_zh, c.name_en AS category_name_en,
               r.difficulty, r.language, r.status, r.is_featured,
               r.created_at, r.updated_at
        FROM resources r LEFT JOIN categories c ON c.id = r.category_id
        ${filter}
        ORDER BY r.updated_at DESC, r.id DESC
        LIMIT 200
      `).bind(...params).all();
      return json({ ok: true, total: result.results.length, data: result.results }, 200, origin);
    }

    const updateMatch = path.match(/^\/api\/admin\/resources\/(\d+)\/update$/);
    if (updateMatch && request.method === "POST") {
      if (!trustedMutation(request, origin)) return json({ ok: false, error: "Forbidden" }, 403, origin);
      const user = await currentUser(request, env);
      if (!user || user.role !== "admin") return json({ ok: false, error: "Unauthorized" }, 401, origin);
      const body = await readJson(request);
      if (!body) return json({ ok: false, error: "Invalid request body" }, 400, origin);
      const id = Number(updateMatch[1]);
      const titleZh = String(body.title_zh || "").trim();
      const slug = String(body.slug || "").trim().toLowerCase();
      if (!titleZh || titleZh.length > 200 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 180) {
        return json({ ok: false, error: "請填寫中文標題及有效網址代稱（只可使用英文小寫、數字及連字號）。" }, 400, origin);
      }
      const fields = {
        title_en: String(body.title_en || "").trim().slice(0, 200),
        summary_zh: String(body.summary_zh || "").trim().slice(0, 1000),
        summary_en: String(body.summary_en || "").trim().slice(0, 1000),
        content_zh: String(body.content_zh || ""),
        content_en: String(body.content_en || ""),
        resource_type: String(body.resource_type || "article").trim().slice(0, 40),
        source_url: String(body.source_url || "").trim().slice(0, 2000),
        category_id: Number(body.category_id),
        difficulty: String(body.difficulty || "beginner"),
        language: String(body.language || "both"),
        is_featured: body.is_featured ? 1 : 0
      };
      if (!Number.isInteger(fields.category_id) || fields.category_id < 1 ||
          !["beginner", "intermediate", "advanced"].includes(fields.difficulty) ||
          !["both", "zh", "en"].includes(fields.language)) {
        return json({ ok: false, error: "分類、程度或語言設定無效。" }, 400, origin);
      }
      if (fields.source_url && !/^https?:\/\//i.test(fields.source_url)) {
        return json({ ok: false, error: "參考來源必須使用 http:// 或 https:// 網址。" }, 400, origin);
      }
      const existing = await env.DB.prepare("SELECT id FROM resources WHERE id = ?").bind(id).first();
      if (!existing) return json({ ok: false, error: "Resource not found" }, 404, origin);
      await env.DB.prepare(`
        UPDATE resources SET title_zh = ?, title_en = ?, slug = ?,
          summary_zh = ?, summary_en = ?, content_zh = ?, content_en = ?,
          resource_type = ?, source_url = ?, category_id = ?, difficulty = ?,
          language = ?, is_featured = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).bind(titleZh, fields.title_en, slug, fields.summary_zh, fields.summary_en,
        fields.content_zh, fields.content_en, fields.resource_type, fields.source_url,
        fields.category_id, fields.difficulty, fields.language, fields.is_featured, id).run();
      return json({ ok: true, message: "Draft saved", id }, 200, origin);
    }

    const publishMatch = path.match(/^\/api\/admin\/resources\/(\d+)\/publish$/);
    if (publishMatch && request.method === "POST") {
      if (!trustedMutation(request, origin)) return json({ ok: false, error: "Forbidden" }, 403, origin);
      const user = await currentUser(request, env);
      if (!user || user.role !== "admin") return json({ ok: false, error: "Unauthorized" }, 401, origin);
      const id = Number(publishMatch[1]);
      const resource = await env.DB.prepare(
        "SELECT title_zh, content_zh FROM resources WHERE id = ?"
      ).bind(id).first();
      if (!resource) return json({ ok: false, error: "Resource not found" }, 404, origin);
      if (!String(resource.title_zh || "").trim() || !String(resource.content_zh || "").trim()) {
        return json({ ok: false, error: "發布前必須填寫中文標題及正文。" }, 400, origin);
      }
      await env.DB.prepare("UPDATE resources SET status = 'published', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(id).run();
      return json({ ok: true, message: "Resource published", id, status: "published" }, 200, origin);
    }

    const unpublishMatch = path.match(/^\/api\/admin\/resources\/(\d+)\/unpublish$/);
    if (unpublishMatch && request.method === "POST") {
      if (!trustedMutation(request, origin)) return json({ ok: false, error: "Forbidden" }, 403, origin);
      const user = await currentUser(request, env);
      if (!user || user.role !== "admin") return json({ ok: false, error: "Unauthorized" }, 401, origin);
      const id = Number(unpublishMatch[1]);
      const result = await env.DB.prepare("UPDATE resources SET status = 'draft', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(id).run();
      if (!result.meta?.changes) return json({ ok: false, error: "Resource not found" }, 404, origin);
      return json({ ok: true, message: "Resource moved to drafts", id, status: "draft" }, 200, origin);
    }

    const archiveMatch = path.match(/^\\/api\\/admin\\/resources\\/(\\d+)\\/archive$/);
    if (archiveMatch && request.method === "POST") {
      if (!trustedMutation(request, origin)) return json({ ok: false, error: "Forbidden" }, 403, origin);
      const user = await currentUser(request, env);
      if (!user || user.role !== "admin") return json({ ok: false, error: "Unauthorized" }, 401, origin);
      const id = Number(archiveMatch[1]);
      const result = await env.DB.prepare(
        "UPDATE resources SET status = 'archived', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'archived'"
      ).bind(id).run();
      if (!result.meta?.changes) return json({ ok: false, error: "Resource not found or already in recycle bin" }, 404, origin);
      return json({ ok: true, message: "Resource moved to recycle bin", id, status: "archived" }, 200, origin);
    }

    const restoreMatch = path.match(/^\\/api\\/admin\\/resources\\/(\\d+)\\/restore$/);
    if (restoreMatch && request.method === "POST") {
      if (!trustedMutation(request, origin)) return json({ ok: false, error: "Forbidden" }, 403, origin);
      const user = await currentUser(request, env);
      if (!user || user.role !== "admin") return json({ ok: false, error: "Unauthorized" }, 401, origin);
      const id = Number(restoreMatch[1]);
      const result = await env.DB.prepare(
        "UPDATE resources SET status = 'draft', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'archived'"
      ).bind(id).run();
      if (!result.meta?.changes) return json({ ok: false, error: "Archived resource not found" }, 404, origin);
      return json({ ok: true, message: "Resource restored as draft", id, status: "draft" }, 200, origin);
    }

    const detailMatch = path.match(/^\/api\/admin\/resources\/(\d+)$/);
    if (detailMatch && request.method === "GET") {
      const user = await currentUser(request, env);
      if (!user || user.role !== "admin") return json({ ok: false, error: "Unauthorized" }, 401, origin);
      const resource = await env.DB.prepare(`
        SELECT r.*, c.name_zh AS category_name_zh, c.name_en AS category_name_en
        FROM resources r LEFT JOIN categories c ON c.id = r.category_id
        WHERE r.id = ?
      `).bind(Number(detailMatch[1])).first();
      if (!resource) return json({ ok: false, error: "Resource not found" }, 404, origin);
      return json({ ok: true, data: resource }, 200, origin);
    }

    return json({
      ok: true, service: "UROBOT.HK API", version: "3.0.0",
      endpoints: ["/api/health", "/api/categories", "/api/resources", "/api/auth/status", "/api/auth/login", "/api/auth/me", "/api/auth/logout", "/api/admin/resources"]
    }, 200, origin);
  } catch (error) {
    console.error("UROBOT API Error:", error);
    return json({ ok: false, error: "Internal server error" }, 500, origin);
  }
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  }
};
