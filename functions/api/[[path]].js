const API_ORIGIN = "https://urobot-api.bape.workers.dev";

export async function onRequest({ request }) {
  const incoming = new URL(request.url);
  const target = new URL(API_ORIGIN);
  target.pathname = incoming.pathname;
  target.search = incoming.search;

  const headers = new Headers(request.headers);
  headers.delete("host");

  const upstreamRequest = new Request(target.toString(), {
    method: request.method,
    headers,
    body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
    redirect: "manual"
  });

  const upstream = await fetch(upstreamRequest);
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.set("Cache-Control", "no-store");

  // The Worker deliberately omits a cookie Domain attribute. Because this
  // response is returned through Pages, the HttpOnly cookie belongs to the
  // Pages origin and avoids third-party-cookie restrictions.
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  });
}
