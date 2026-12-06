import { createRequestHandler } from "./server.mjs";

const handleRequest = createRequestHandler();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    let status = 200;
    const headers = new Headers();
    let body;
    await handleRequest({ method: request.method, url: url.pathname + url.search }, {
      setHeader: (name, value) => headers.set(name, value),
      writeHead(code, values) {
        status = code;
        for (const [name, value] of Object.entries(values)) headers.set(name, value);
      },
      end(value) { body = value; }
    });
    return new Response(request.method === "HEAD" ? null : body, { status, headers });
  }
};
