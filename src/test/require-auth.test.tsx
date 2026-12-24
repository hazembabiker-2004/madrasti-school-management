import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RequireAuth } from "@/components/app/RequireAuth";
import { sessionIdentityTracker } from "@/lib/auth-flow";

type SessionLike = { user: { id: string } } | null;

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  navigate: vi.fn(async () => undefined),
  listener: null as ((event: string, session: SessionLike) => void) | null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: auth.getSession,
      onAuthStateChange: (callback: (event: string, session: SessionLike) => void) => {
        auth.listener = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
  },
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => auth.navigate }));

vi.mock("@/components/app/states", () => ({
  LoadingState: () => <div>loading</div>,
}));

function session(userId: string | null): { data: { session: SessionLike } } {
  return { data: { session: userId ? { user: { id: userId } } : null } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function renderGate(queryClient: QueryClient) {
  return render(
    <QueryClientProvider client={queryClient}>
      <RequireAuth>
        <div>secret</div>
      </RequireAuth>
    </QueryClientProvider>,
  );
}

function seededClient(): QueryClient {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["ctx"], { user_id: "user-a" });
  return queryClient;
}

beforeEach(() => {
  auth.getSession.mockReset();
  auth.navigate.mockClear();
  auth.listener = null;
});

describe("RequireAuth cache identity (F1)", () => {
  // Runs first: the page-load tracker has observed nobody yet, so seeded
  // cache has an unconfirmed owner and must not be served to user-b.
  it("clears unconfirmed cache on the very first mount", async () => {
    const queryClient = seededClient();
    auth.getSession.mockResolvedValue(session("user-b"));
    renderGate(queryClient);
    await screen.findByText("secret");
    expect(queryClient.getQueryData(["ctx"])).toBeUndefined();
  });

  it("clears the previous account's cache when a remount sees a new user", async () => {
    sessionIdentityTracker.record("user-a");
    const queryClient = seededClient();
    auth.getSession.mockResolvedValue(session("user-b"));
    renderGate(queryClient);
    await screen.findByText("secret");
    expect(queryClient.getQueryData(["ctx"])).toBeUndefined();
  });

  it("keeps the cache when the same user remounts", async () => {
    sessionIdentityTracker.record("user-a");
    const queryClient = seededClient();
    auth.getSession.mockResolvedValue(session("user-a"));
    renderGate(queryClient);
    await screen.findByText("secret");
    expect(queryClient.getQueryData(["ctx"])).toEqual({ user_id: "user-a" });
  });

  it("redirects signed-out visitors to login without showing children", async () => {
    sessionIdentityTracker.record(null);
    auth.getSession.mockResolvedValue(session(null));
    renderGate(new QueryClient());
    await waitFor(() =>
      expect(auth.navigate).toHaveBeenCalledWith({ to: "/login", replace: true }),
    );
    expect(screen.queryByText("secret")).toBeNull();
  });
});

describe("RequireAuth observation races (F2)", () => {
  it("ignores a stale getSession snapshot after a sign-out event", async () => {
    sessionIdentityTracker.record("user-a");
    const queryClient = seededClient();
    const pending = deferred<ReturnType<typeof session>>();
    auth.getSession.mockReturnValue(pending.promise);
    renderGate(queryClient);
    act(() => auth.listener?.("SIGNED_OUT", null));
    await waitFor(() =>
      expect(auth.navigate).toHaveBeenCalledWith({ to: "/login", replace: true }),
    );
    expect(queryClient.getQueryData(["ctx"])).toBeUndefined();
    // The snapshot taken before sign-out resolves late with user-a: the
    // gate must stay closed instead of reviving without a session.
    await act(async () => pending.resolve(session("user-a")));
    expect(screen.queryByText("secret")).toBeNull();
    expect(auth.navigate).toHaveBeenCalledTimes(1);
  });

  it("ignores a stale signed-out snapshot after a sign-in event", async () => {
    sessionIdentityTracker.record(null);
    const pending = deferred<ReturnType<typeof session>>();
    auth.getSession.mockReturnValue(pending.promise);
    renderGate(new QueryClient());
    act(() => auth.listener?.("SIGNED_IN", { user: { id: "user-b" } }));
    await screen.findByText("secret");
    await act(async () => pending.resolve(session(null)));
    expect(screen.getByText("secret")).toBeTruthy();
    expect(auth.navigate).not.toHaveBeenCalled();
  });

  it("hides children immediately on sign-out, before cancellation finishes", async () => {
    sessionIdentityTracker.record("user-a");
    const queryClient = seededClient();
    auth.getSession.mockResolvedValue(session("user-a"));
    renderGate(queryClient);
    await screen.findByText("secret");
    const cancel = deferred<void>();
    vi.spyOn(queryClient, "cancelQueries").mockReturnValue(cancel.promise);
    act(() => auth.listener?.("SIGNED_OUT", null));
    // Cancellation is still pending, yet the previous account's screen is
    // already gone.
    expect(screen.queryByText("secret")).toBeNull();
    expect(screen.getByText("loading")).toBeTruthy();
    await act(async () => cancel.resolve());
    await waitFor(() =>
      expect(auth.navigate).toHaveBeenCalledWith({ to: "/login", replace: true }),
    );
    expect(queryClient.getQueryData(["ctx"])).toBeUndefined();
  });

  it("still clears when a duplicate event supersedes a pending clear", async () => {
    sessionIdentityTracker.record("user-a");
    const queryClient = seededClient();
    const cancel = deferred<void>();
    vi.spyOn(queryClient, "cancelQueries").mockReturnValue(cancel.promise);
    auth.getSession.mockResolvedValue(session("user-b"));
    renderGate(queryClient);
    // Duplicate observation of user-b while the first clear is cancelling:
    // children must stay hidden and the cache must still end up dropped.
    act(() => auth.listener?.("SIGNED_IN", { user: { id: "user-b" } }));
    expect(screen.queryByText("secret")).toBeNull();
    await act(async () => cancel.resolve());
    await screen.findByText("secret");
    expect(queryClient.getQueryData(["ctx"])).toBeUndefined();
  });

  it("clears and reopens when the account is swapped while mounted", async () => {
    sessionIdentityTracker.record("user-a");
    const queryClient = seededClient();
    auth.getSession.mockResolvedValue(session("user-a"));
    renderGate(queryClient);
    await screen.findByText("secret");
    act(() => auth.listener?.("SIGNED_IN", { user: { id: "user-b" } }));
    await waitFor(() => expect(queryClient.getQueryData(["ctx"])).toBeUndefined());
    await screen.findByText("secret");
    expect(sessionIdentityTracker.current()).toBe("user-b");
  });
});
