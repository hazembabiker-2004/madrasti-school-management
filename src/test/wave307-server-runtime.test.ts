// Wave-307 coverage: the server entry points the suite never executed —
// src/server.ts, src/start.ts, src/router.tsx and the Expo API stack
// (api-route + api-auth.server + supabase-auth-api.server), plus the
// error capture/page pair they fall back to. Everything is offline: the
// Supabase client, the TanStack server entry and the Start middleware
// factories are fakes that record how product code drives them, and the
// assertions are on the real responses (status, body, headers, CORS,
// version translation, auth answers) those paths produce.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";

type ClaimsResult = {
  data: { claims: { sub: string } } | null;
  error: { message: string } | null;
};
type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type MiddlewareFn = (ctx: { next: () => Promise<unknown> }) => Promise<unknown>;

const h = vi.hoisted(() => ({
  claims: {
    data: { claims: { sub: "user-1" } },
    error: null,
  } as ClaimsResult,
  createClientCalls: [] as {
    url: string;
    key: string;
    fetchFn: FetchFn | undefined;
    auth: Record<string, unknown> | undefined;
  }[],
  serverFetch: (async () => new Response("ok", { headers: { "content-type": "text/html" } })) as (
    request: Request,
    options: { context: { nonce: string } },
  ) => Promise<Response>,
  startContext: undefined as { nonce: string } | undefined,
  startOptions: null as {
    functionMiddleware: unknown[];
    requestMiddleware: unknown[];
  } | null,
  csrfFilter: null as ((ctx: { handlerType: string }) => boolean) | null,
  routerOptions: null as {
    routeTree: unknown;
    context: { queryClient: unknown };
    scrollRestoration: boolean;
    defaultPreloadStaleTime: number;
    ssr?: { nonce: string };
  } | null,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (
    url: string,
    key: string,
    options?: { global?: { fetch?: FetchFn }; auth?: Record<string, unknown> },
  ) => {
    h.createClientCalls.push({
      url,
      key,
      fetchFn: options?.global?.fetch,
      auth: options?.auth,
    });
    return { auth: { getClaims: async () => h.claims } };
  },
}));

vi.mock("@tanstack/react-start/server-entry", () => ({
  default: {
    fetch: (request: Request, options: { context: { nonce: string } }) =>
      h.serverFetch(request, options),
  },
}));

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({
    server: (fn: MiddlewareFn) => ({ kind: "server", fn }),
    client: (fn: MiddlewareFn) => ({ kind: "client", fn }),
  }),
  createCsrfMiddleware: (options: { filter: (ctx: { handlerType: string }) => boolean }) => {
    h.csrfFilter = options.filter;
    return { kind: "csrf" };
  },
  createStart: (factory: () => { functionMiddleware: unknown[]; requestMiddleware: unknown[] }) => {
    h.startOptions = factory();
    return { getOptions: factory };
  },
  getGlobalStartContext: () => {
    if (!h.startContext) throw new Error("No Start context found");
    return h.startContext;
  },
}));

vi.mock("@/integrations/supabase/auth-attacher", () => ({
  attachSupabaseAuth: { kind: "attach-supabase-auth" },
}));

vi.mock("@tanstack/react-router", () => ({
  createRouter: (options: typeof h.routerOptions) => {
    h.routerOptions = options;
    return { options };
  },
}));

vi.mock("@/routeTree.gen", () => ({ routeTree: { id: "root-route" } }));

import { ApiAuthError, authenticateApiRequest } from "@/lib/api-auth.server";
import {
  API_CONTRACT,
  apiDelete,
  apiError,
  apiGet,
  apiHandlers,
  apiPatch,
  apiPost,
  apiPut,
  withoutUndefined,
} from "@/lib/api-route";
import { consumeLastCapturedError, describeError } from "@/lib/error-capture";
import { renderErrorPage } from "@/lib/error-page";
import { authenticateApiRequest as authenticateSupabaseRequest } from "@/lib/supabase-auth-api.server";
import { getRouter } from "@/router";
import server from "@/server";
import { startInstance } from "@/start";

// Fabricated ref; the real expected ref lives in deployment env.
const EXPECTED = "aaaaaaaaaaaaaaaaaaaa";
const GOOD_URL = `https://${EXPECTED}.supabase.co`;
const PUBLISHABLE = "sb_publishable_example";
const TOKEN = "header.payload.signature";

function stubServerEnv() {
  vi.stubEnv("SUPABASE_URL", GOOD_URL);
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", PUBLISHABLE);
  vi.stubEnv("SUPABASE_PROJECT_REF", EXPECTED);
}

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`https://madrasti.example${path}`, init);
}

function bearer(token = TOKEN): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

/** Run `run` while capturing one console level, asserting the log happened. */
async function captureConsole<T>(
  level: "error" | "warn",
  run: () => Promise<T>,
): Promise<{ result: T; calls: unknown[][] }> {
  const original = console[level];
  const calls: unknown[][] = [];
  console[level] = (...args: unknown[]) => {
    calls.push(args);
  };
  try {
    return { result: await run(), calls };
  } finally {
    console[level] = original;
  }
}

beforeEach(() => {
  h.claims = { data: { claims: { sub: "user-1" } }, error: null };
  h.createClientCalls = [];
  h.serverFetch = async () => new Response("ok", { headers: { "content-type": "text/html" } });
  h.startContext = undefined;
  consumeLastCapturedError();
  stubServerEnv();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("renderErrorPage", () => {
  it("is a standalone Arabic RTL page with reload and home actions", () => {
    const html = renderErrorPage();
    expect(html).toContain('lang="ar" dir="rtl"');
    expect(html).toContain("لم تُحمَّل الصفحة");
    // Retry is a same-URL anchor: production CSP refuses inline handlers.
    expect(html).toContain('href=""');
    expect(html).not.toContain("onclick");
    expect(html).toContain('href="/"');
    // No external assets: it must render when the bundle itself failed.
    expect(html).not.toMatch(/src=|href="https?:/);
  });
});

describe("describeError / consumeLastCapturedError", () => {
  it("keeps message, status and the cause chain, newest first", () => {
    const root = new Error("db down");
    const wrapped = new Error("request failed", { cause: root }) as Error & {
      statusCode: number;
    };
    wrapped.statusCode = 503;
    const text = describeError(wrapped);
    expect(text).toContain("request failed");
    expect(text).toContain("(status 503)");
    expect(text).toContain("caused by:");
    expect(text).toContain("db down");
  });

  it("describes non-Error values and caps runaway descriptions", () => {
    expect(describeError("plain string")).toBe("plain string");
    expect(describeError({ code: "PGRST116" })).toBe('{"code":"PGRST116"}');
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(describeError(circular)).toBe("[object Object]");
    expect(describeError(new Error("x".repeat(20_000))).length).toBeLessThanOrEqual(8_000);
    expect(describeError(null)).toBe("");
  });

  it("records window errors and unhandled rejections once, within the TTL", () => {
    const boom = new Error("window boom");
    window.dispatchEvent(new ErrorEvent("error", { error: boom }));
    expect(consumeLastCapturedError()).toBe(boom);
    expect(consumeLastCapturedError()).toBeUndefined();

    const rejection = new Event("unhandledrejection");
    Object.defineProperty(rejection, "reason", { value: "rejected value" });
    window.dispatchEvent(rejection);
    expect(consumeLastCapturedError()).toBe("rejected value");
  });

  it("drops a captured error older than five seconds", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("stale") }));
    now.mockReturnValue(1_000_000 + 5_001);
    expect(consumeLastCapturedError()).toBeUndefined();
  });
});

describe("supabase-auth-api.server authenticateApiRequest", () => {
  it("answers null without a token unless anonymous is allowed", async () => {
    await expect(authenticateSupabaseRequest(request("/api"))).resolves.toBeNull();
    const anon = await authenticateSupabaseRequest(request("/api"), true);
    expect(anon?.userId).toBeNull();
    await expect(anon?.getDataAccessToken()).resolves.toBeNull();
    // No token means no Supabase client is even created.
    expect(h.createClientCalls).toHaveLength(0);
  });

  it("rejects malformed bearer values without calling Supabase", async () => {
    for (const header of ["Token abc", "Bearer not-a-jwt", "Bearer a.b", "Bearer "]) {
      const req = request("/api", { headers: { Authorization: header } });
      await expect(authenticateSupabaseRequest(req)).resolves.toBeNull();
    }
    expect(h.createClientCalls).toHaveLength(0);
  });

  it("resolves the user id from verified claims and scopes the client to the token", async () => {
    const identity = await authenticateSupabaseRequest(request("/api", { headers: bearer() }));
    expect(identity?.userId).toBe("user-1");
    await expect(identity?.getDataAccessToken()).resolves.toBe(TOKEN);
    expect(h.createClientCalls).toHaveLength(1);
    expect(h.createClientCalls[0]?.url).toBe(GOOD_URL);
    expect(h.createClientCalls[0]?.auth).toMatchObject({
      persistSession: false,
      autoRefreshToken: false,
    });
  });

  it("falls back to anonymous only for public operations when claims fail", async () => {
    h.claims = { data: null, error: { message: "bad token" } };
    await expect(
      authenticateSupabaseRequest(request("/api", { headers: bearer() })),
    ).resolves.toBeNull();
    const anon = await authenticateSupabaseRequest(request("/api", { headers: bearer() }), true);
    expect(anon?.userId).toBeNull();
    // The (unverified) token is still what a public handler would forward.
    await expect(anon?.getDataAccessToken()).resolves.toBe(TOKEN);
  });

  it("fails fast when the server environment is missing", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");
    await expect(
      authenticateSupabaseRequest(request("/api", { headers: bearer() })),
    ).rejects.toThrow(/Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY/);
  });
});

describe("api-auth.server authenticateApiRequest", () => {
  it("throws ApiAuthError when sign-in is required and absent", async () => {
    await expect(authenticateApiRequest(request("/api"))).rejects.toBeInstanceOf(ApiAuthError);
    await expect(authenticateApiRequest(request("/api"))).rejects.toThrow("Sign-in required");
  });

  it("returns the anonymous identity for public operations", async () => {
    const identity = await authenticateApiRequest(request("/api"), true);
    expect(identity.userId).toBeNull();
  });

  it("returns the verified identity through the Supabase binding", async () => {
    const identity = await authenticateApiRequest(request("/api", { headers: bearer() }));
    expect(identity.userId).toBe("user-1");
  });
});

describe("api-route declarations", () => {
  it("withoutUndefined drops only undefined keys", () => {
    expect(withoutUndefined({ a: 1, b: undefined, c: null, d: 0, e: "" })).toEqual({
      a: 1,
      c: null,
      d: 0,
      e: "",
    });
  });

  it("apiError carries its status and name", () => {
    const error = apiError(404, "Not found");
    expect(error.status).toBe(404);
    expect(error.name).toBe("ApiRouteError");
    expect(error.message).toBe("Not found");
  });

  it("every verb helper declares its method", () => {
    const output = z.object({ ok: z.boolean() });
    const handler = () => ({ ok: true });
    expect(apiGet({ name: "g", output, handler }).method).toBe("GET");
    expect(apiPost({ name: "p", output, handler }).method).toBe("POST");
    expect(apiPut({ name: "u", output, handler }).method).toBe("PUT");
    expect(apiPatch({ name: "a", output, handler }).method).toBe("PATCH");
    expect(apiDelete({ name: "d", output, handler }).method).toBe("DELETE");
  });

  it("withPrevious rejects malformed version chains at declaration time", () => {
    const output = z.object({ ok: z.boolean() });
    const base = () => apiGet({ name: "op", output, handler: () => ({ ok: true }) });
    expect(() => base().withPrevious({ until: 0, retired: true })).toThrow(/whole number/);
    expect(() => base().withPrevious({ until: 1.5, retired: true })).toThrow(/whole number/);
    expect(() =>
      base()
        .withPrevious({ until: 2, output, down: (value) => value })
        .withPrevious({ until: 2, retired: true }),
    ).toThrow(/must be below 2/);
    expect(() =>
      base().withPrevious({ until: 1, input: z.object({}), up: undefined as never }),
    ).toThrow(/input and up together/);
    expect(() => base().withPrevious({ until: 1, output, down: undefined as never })).toThrow(
      /output and down together/,
    );
    expect(() => base().withPrevious({ until: 1 })).toThrow(/neither an input nor an output/);
  });

  it("apiHandlers refuses a duplicated method and exposes the contract", () => {
    const output = z.object({ ok: z.boolean() });
    const entry = apiGet({ name: "g", output, handler: () => ({ ok: true }) });
    expect(() => apiHandlers(entry, entry)).toThrow(/GET is declared twice/);
    const handlers = apiHandlers(entry);
    expect(handlers[API_CONTRACT]).toEqual([entry]);
    expect(Object.keys(handlers).sort()).toEqual(["GET", "OPTIONS"]);
  });
});

describe("api-route runtime", () => {
  const echo = () =>
    apiHandlers(
      apiGet({
        name: "echo",
        public: true,
        input: z.object({ q: z.string(), n: z.number().optional() }),
        output: z.object({ q: z.string(), userId: z.string().nullable() }),
        handler: ({ input, userId }) => ({ q: input.q, userId, secret: "stripped" }),
      }),
    );

  it("answers OPTIONS with CORS for the declared methods", async () => {
    const response = await echo().OPTIONS?.({ request: request("/api/echo") });
    expect(response?.status).toBe(204);
    expect(response?.headers.get("access-control-allow-origin")).toBe("*");
    expect(response?.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(response?.headers.get("access-control-allow-headers")).toContain("API-Version");
  });

  it("parses ?input= JSON, strips undeclared output keys, allows anonymous", async () => {
    const input = encodeURIComponent(JSON.stringify({ q: "طالب", n: 3 }));
    const response = await echo().GET?.({ request: request(`/api/echo?input=${input}`) });
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ q: "طالب", userId: null });
  });

  it("merges path params over the query input", async () => {
    const handlers = apiHandlers(
      apiGet({
        name: "byId",
        public: true,
        input: z.object({ id: z.string(), tab: z.string().optional() }),
        output: z.object({ id: z.string(), tab: z.string().nullable() }),
        handler: ({ input }) => ({ id: input.id, tab: input.tab ?? null }),
      }),
    );
    const input = encodeURIComponent(JSON.stringify({ id: "from-query", tab: "grades" }));
    const response = await handlers.GET?.({
      request: request(`/api/byId?input=${input}`),
      params: { id: "from-path" },
    });
    await expect(response?.json()).resolves.toEqual({ id: "from-path", tab: "grades" });
  });

  it("answers 400 for invalid JSON, schema-invalid input and non-object input with params", async () => {
    const badJson = await echo().GET?.({ request: request("/api/echo?input=%7Bnope") });
    expect(badJson?.status).toBe(400);
    await expect(badJson?.json()).resolves.toMatchObject({ error: "Input is not valid JSON" });

    const wrongType = encodeURIComponent(JSON.stringify({ q: 42 }));
    const invalid = await echo().GET?.({ request: request(`/api/echo?input=${wrongType}`) });
    expect(invalid?.status).toBe(400);
    const invalidBody = (await invalid?.json()) as { error: string; issues: unknown[] };
    expect(invalidBody.error).toBe("Invalid input");
    expect(invalidBody.issues.length).toBeGreaterThan(0);

    const scalar = encodeURIComponent(JSON.stringify("text"));
    const nonObject = await echo().GET?.({
      request: request(`/api/echo?input=${scalar}`),
      params: { id: "1" },
    });
    expect(nonObject?.status).toBe(400);
    await expect(nonObject?.json()).resolves.toMatchObject({
      error: "Input must be a JSON object",
    });
  });

  it("reads a POST body, and an empty body as no input", async () => {
    const handlers = apiHandlers(
      apiPost({
        name: "create",
        public: true,
        input: z.object({ name: z.string() }),
        output: z.object({ name: z.string() }),
        handler: ({ input }) => ({ name: input.name }),
      }),
      apiDelete({
        name: "remove",
        public: true,
        output: z.object({ removed: z.boolean() }),
        handler: () => ({ removed: true }),
      }),
    );
    const created = await handlers.POST?.({
      request: request("/api/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "مدرسة النيل" }),
      }),
    });
    expect(created?.status).toBe(200);
    await expect(created?.json()).resolves.toEqual({ name: "مدرسة النيل" });

    const removed = await handlers.DELETE?.({
      request: request("/api/remove", { method: "DELETE" }),
    });
    await expect(removed?.json()).resolves.toEqual({ removed: true });
  });

  it("answers 413 when the declared body size exceeds the cap", async () => {
    const handlers = apiHandlers(
      apiPost({
        name: "big",
        public: true,
        input: z.object({ name: z.string() }),
        output: z.object({ ok: z.boolean() }),
        handler: () => ({ ok: true }),
      }),
    );
    const response = await handlers.POST?.({
      request: request("/api/big", {
        method: "POST",
        headers: { "content-length": String(2 << 20) },
        body: "{}",
      }),
    });
    expect(response?.status).toBe(413);
    await expect(response?.json()).resolves.toMatchObject({ error: "Request body too large" });
  });

  it("requires sign-in for non-public operations and passes the user id through", async () => {
    const handlers = apiHandlers(
      apiGet({
        name: "me",
        output: z.object({ userId: z.string() }),
        handler: ({ userId }) => ({ userId }),
      }),
    );
    const denied = await handlers.GET?.({ request: request("/api/me") });
    expect(denied?.status).toBe(401);
    await expect(denied?.json()).resolves.toMatchObject({ error: "Sign-in required" });

    const allowed = await handlers.GET?.({
      request: request("/api/me", { headers: bearer() }),
    });
    expect(allowed?.status).toBe(200);
    await expect(allowed?.json()).resolves.toEqual({ userId: "user-1" });
  });

  it("translates older API versions up on input and down on output", async () => {
    const entry = apiGet({
      name: "distance",
      public: true,
      input: z.object({ meters: z.number() }),
      output: z.object({ meters: z.number() }),
      handler: ({ input }) => ({ meters: input.meters }),
    }).withPrevious({
      until: 2,
      input: z.object({ km: z.number() }),
      up: (input) => ({ meters: input.km * 1000 }),
      output: z.object({ km: z.number() }),
      down: (output) => ({ km: output.meters / 1000 }),
    });
    const handlers = apiHandlers(entry);
    const input = encodeURIComponent(JSON.stringify({ km: 1.5 }));
    const old = await handlers.GET?.({
      request: request(`/api/distance?input=${input}`, { headers: { "API-Version": "2" } }),
    });
    await expect(old?.json()).resolves.toEqual({ km: 1.5 });

    const currentInput = encodeURIComponent(JSON.stringify({ meters: 250 }));
    const current = await handlers.GET?.({
      request: request(`/api/distance?input=${currentInput}`, {
        headers: { "API-Version": "3.1" },
      }),
    });
    await expect(current?.json()).resolves.toEqual({ meters: 250 });
  });

  it("answers 426 for retired versions, after the sign-in check", async () => {
    const entry = apiGet({
      name: "legacy",
      output: z.object({ ok: z.boolean() }),
      handler: () => ({ ok: true }),
    })
      .withPrevious({
        until: 2,
        output: z.object({ ok: z.boolean() }),
        down: (value) => value,
      })
      .withPrevious({ until: 1, retired: true });
    const handlers = apiHandlers(entry);

    const anonymous = await handlers.GET?.({
      request: request("/api/legacy", { headers: { "API-Version": "1" } }),
    });
    expect(anonymous?.status).toBe(401);

    const retired = await handlers.GET?.({
      request: request("/api/legacy", { headers: { ...bearer(), "API-Version": "1" } }),
    });
    expect(retired?.status).toBe(426);
    await expect(retired?.json()).resolves.toMatchObject({ error: "Update required" });

    // A missing/unreadable API-Version counts as 1, so it is retired too.
    const unreadable = await handlers.GET?.({
      request: request("/api/legacy", { headers: { ...bearer(), "API-Version": "banana" } }),
    });
    expect(unreadable?.status).toBe(426);
  });

  it("maps handler errors: apiError status, Supabase codes, and unknown as 500", async () => {
    const failing = (error: unknown) =>
      apiHandlers(
        apiGet({
          name: "fail",
          public: true,
          output: z.object({ ok: z.boolean() }),
          handler: () => {
            throw error;
          },
        }),
      ).GET?.({ request: request("/api/fail") });

    const notFound = await failing(apiError(404, "No such student"));
    expect(notFound?.status).toBe(404);
    await expect(notFound?.json()).resolves.toMatchObject({ error: "No such student" });

    const { result: conflict, calls: warnCalls } = await captureConsole("warn", async () =>
      failing({ code: "23505", message: "duplicate key value violates unique constraint" }),
    );
    expect(conflict?.status).toBe(409);
    // The PostgREST detail stays in the server log, off the wire.
    await expect(conflict?.json()).resolves.toMatchObject({ error: "Already exists" });
    expect(warnCalls).toHaveLength(1);

    const { result: forbidden } = await captureConsole("warn", async () =>
      failing({ code: "42501", message: "permission denied" }),
    );
    expect(forbidden?.status).toBe(403);

    const { result: unknown, calls: errorCalls } = await captureConsole("error", async () =>
      failing(new Error("kaboom with internals")),
    );
    expect(unknown?.status).toBe(500);
    await expect(unknown?.json()).resolves.toMatchObject({ error: "Internal error" });
    expect(errorCalls).toHaveLength(1);
  });

  it("answers 500 (and logs) when the handler output breaks its schema", async () => {
    const handlers = apiHandlers(
      apiGet({
        name: "broken",
        public: true,
        output: z.object({ count: z.number() }),
        handler: () => ({ count: "many" }) as never,
      }),
    );
    const { result, calls } = await captureConsole("error", async () =>
      handlers.GET?.({ request: request("/api/broken") }),
    );
    expect(result?.status).toBe(500);
    await expect(result?.json()).resolves.toMatchObject({ error: "Internal error" });
    expect(String(calls[0]?.[0])).toContain("output does not match its schema");
  });

  it("scopes the handler Supabase client fetch to the caller's token", async () => {
    const handlers = apiHandlers(
      apiGet({
        name: "scoped",
        output: z.object({ ok: z.boolean() }),
        handler: () => ({ ok: true }),
      }),
    );
    await handlers.GET?.({ request: request("/api/scoped", { headers: bearer() }) });
    // Last client created is the handler's database client.
    const fetchFn = h.createClientCalls.at(-1)?.fetchFn;
    expect(fetchFn).toBeTypeOf("function");

    const seen: { input: unknown; headers: Headers }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ input, headers: new Headers(init?.headers) });
      return new Response("[]", { headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      await fetchFn?.(`${GOOD_URL}/rest/v1/students`, {
        headers: { Authorization: `Bearer ${PUBLISHABLE}` },
      });
    } finally {
      globalThis.fetch = realFetch;
    }
    // The opaque publishable key is not a bearer token; the caller's is.
    expect(seen[0]?.headers.get("apikey")).toBe(PUBLISHABLE);
    expect(seen[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
  });
});

describe("src/server.ts fetch", () => {
  it("passes the handler response through with security headers", async () => {
    let seenNonce = "";
    h.serverFetch = async (_request, options) => {
      seenNonce = options.context.nonce;
      return new Response("<html>ok</html>", { headers: { "content-type": "text/html" } });
    };
    const response = await server.fetch(request("/"), undefined, undefined);
    // The nonce handed to SSR is the nonce the CSP header admits, and
    // production script-src carries no 'unsafe-inline'.
    expect(seenNonce).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain(`script-src 'self' 'nonce-${seenNonce}'`);
    expect(csp.split("; ").find((d) => d.startsWith("script-src "))).not.toContain(
      "'unsafe-inline'",
    );
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toContain("ok");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("normalizes an h3-swallowed SSR error into the Arabic error page", async () => {
    h.serverFetch = async () =>
      Response.json({ unhandled: true, message: "HTTPError" }, { status: 500 });
    const { result, calls } = await captureConsole("error", async () =>
      server.fetch(request("/"), undefined, undefined),
    );
    expect(result.status).toBe(500);
    expect(result.headers.get("content-type")).toContain("text/html");
    await expect(result.text()).resolves.toContain("لم تُحمَّل الصفحة");
    expect(calls).toHaveLength(1);
    expect(result.headers.get("x-frame-options")).toBe("DENY");
  });

  it("leaves other 500 responses untouched apart from security headers", async () => {
    h.serverFetch = async () => Response.json({ error: "domain failure" }, { status: 500 });
    const json = await server.fetch(request("/api/x"), undefined, undefined);
    expect(json.status).toBe(500);
    await expect(json.json()).resolves.toMatchObject({ error: "domain failure" });

    h.serverFetch = async () =>
      new Response("plain failure", { status: 502, headers: { "content-type": "text/plain" } });
    const plain = await server.fetch(request("/"), undefined, undefined);
    expect(plain.status).toBe(502);
    await expect(plain.text()).resolves.toBe("plain failure");
  });

  it("answers the error page when the handler itself throws", async () => {
    h.serverFetch = async () => {
      throw new Error("entry exploded");
    };
    const { result, calls } = await captureConsole("error", async () =>
      server.fetch(request("/"), undefined, undefined),
    );
    expect(result.status).toBe(500);
    await expect(result.text()).resolves.toContain("لم تُحمَّل الصفحة");
    expect(calls).toHaveLength(1);
  });
});

describe("src/start.ts middleware wiring", () => {
  it("registers auth as function middleware and error+CSRF as request middleware", () => {
    expect(startInstance).toBeDefined();
    expect(h.startOptions?.functionMiddleware).toEqual([{ kind: "attach-supabase-auth" }]);
    expect(h.startOptions?.requestMiddleware).toHaveLength(2);
    expect(h.csrfFilter?.({ handlerType: "serverFn" })).toBe(true);
    expect(h.csrfFilter?.({ handlerType: "route" })).toBe(false);
  });

  it("error middleware passes success through and rethrows status errors", async () => {
    const [errorMiddleware] = h.startOptions?.requestMiddleware as { fn: MiddlewareFn }[];
    await expect(
      errorMiddleware?.fn({ next: async () => new Response("fine") }),
    ).resolves.toBeInstanceOf(Response);

    const statusError = Object.assign(new Error("not found"), { statusCode: 404 });
    await expect(
      errorMiddleware?.fn({
        next: async () => {
          throw statusError;
        },
      }),
    ).rejects.toBe(statusError);
  });

  it("error middleware turns unexpected throws into the error page", async () => {
    const [errorMiddleware] = h.startOptions?.requestMiddleware as { fn: MiddlewareFn }[];
    const { result, calls } = await captureConsole("error", async () =>
      errorMiddleware?.fn({
        next: async () => {
          throw new Error("unexpected");
        },
      }),
    );
    const response = result as Response;
    expect(response.status).toBe(500);
    await expect(response.text()).resolves.toContain("لم تُحمَّل الصفحة");
    expect(calls).toHaveLength(1);
  });
});

describe("src/router.tsx getRouter", () => {
  it("builds a router over the route tree with a fresh query client", () => {
    const first = getRouter();
    expect(first).toBeDefined();
    expect(h.routerOptions?.routeTree).toEqual({ id: "root-route" });
    expect(h.routerOptions?.scrollRestoration).toBe(true);
    expect(h.routerOptions?.defaultPreloadStaleTime).toBe(0);
    const firstClient = h.routerOptions?.context.queryClient;
    expect(firstClient).toBeDefined();

    getRouter();
    // One client per router: no cache shared between SSR requests.
    expect(h.routerOptions?.context.queryClient).not.toBe(firstClient);
    // Outside a Start request there is no nonce to stamp.
    expect(h.routerOptions?.ssr).toBeUndefined();
  });

  it("stamps the request-context nonce as the router SSR nonce", () => {
    h.startContext = { nonce: "abcdefghijklmnop" };
    getRouter();
    expect(h.routerOptions?.ssr).toEqual({ nonce: "abcdefghijklmnop" });
    h.startContext = { nonce: "bad nonce!" };
    getRouter();
    expect(h.routerOptions?.ssr).toBeUndefined();
  });
});
