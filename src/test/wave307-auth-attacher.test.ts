// Wave-307 coverage: attachSupabaseAuth (src/integrations/supabase/
// auth-attacher.ts) — the only auth middleware, forwarding the signed-in
// user's bearer token to server functions. The Start middleware factory
// and the Supabase client are fakes; the assertions are on the headers
// the real attacher hands to `next`.
import { beforeEach, describe, expect, it, vi } from "vitest";

type ClientFn = (ctx: {
  next: (options: { headers: Record<string, string> }) => Promise<string>;
}) => Promise<string>;

const h = vi.hoisted(() => ({
  session: null as { access_token: string } | null,
  clientFn: null as ClientFn | null,
  middlewareOptions: null as { type: string } | null,
}));

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: (options: { type: string }) => {
    h.middlewareOptions = options;
    return {
      client: (fn: ClientFn) => {
        h.clientFn = fn;
        return { kind: "function-middleware" };
      },
    };
  },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: h.session } }),
    },
  },
}));

import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

beforeEach(() => {
  h.session = null;
});

describe("attachSupabaseAuth", () => {
  it("registers as a function middleware", () => {
    expect(attachSupabaseAuth).toBeDefined();
    expect(h.middlewareOptions).toEqual({ type: "function" });
    expect(h.clientFn).toBeTypeOf("function");
  });

  it("forwards the session access token as a bearer header", async () => {
    h.session = { access_token: "session-token" };
    const seen: { headers: Record<string, string> }[] = [];
    const result = await h.clientFn?.({
      next: async (options) => {
        seen.push(options);
        return "continued";
      },
    });
    expect(result).toBe("continued");
    expect(seen).toEqual([{ headers: { Authorization: "Bearer session-token" } }]);
  });

  it("sends no Authorization header when signed out", async () => {
    const seen: { headers: Record<string, string> }[] = [];
    await h.clientFn?.({
      next: async (options) => {
        seen.push(options);
        return "continued";
      },
    });
    expect(seen).toEqual([{ headers: {} }]);
  });
});
