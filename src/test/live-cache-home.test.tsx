import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { ActionButton } from "@/components/app/ActionButton";
import { CacheFreshness, SectionSkeleton } from "@/components/app/states";
import { Skeleton } from "@/components/ui/skeleton";
import {
  bundlePart,
  dashboardBundleOptions,
  orgHomeBundleOptions,
  prefetchPlanForRole,
} from "@/lib/home-bundle";
import {
  cacheDisplayState,
  createRequestCounter,
  dedupeRequest,
  inFlightCount,
  purgeOtherScopes,
  roleFingerprint,
  sameScopePlaceholder,
  scopedQueryKey,
  type CacheScope,
} from "@/lib/live-cache";
import { ORG_PERMS, type PermRow } from "@/lib/org";
import { createQueryClient, shouldRetryQuery } from "@/lib/query-client";
import { useOrgPerms } from "@/lib/session";
import { syncQueueView } from "@/lib/sync-queue-view";

const scope: CacheScope = { userId: "user-1", orgId: "org-1", branchId: null, role: "teacher:1:x" };

function perm(key: string, branchIds: string[] = [], denied?: string[]): PermRow {
  return {
    permission_key: key,
    org_wide: branchIds.length === 0,
    branch_ids: branchIds,
    ...(denied ? { denied_branch_ids: denied } : {}),
  };
}

describe("unified cache isolation (user/school/branch/role)", () => {
  it("scopes every bundle key by user, school, branch and role", () => {
    const base = scopedQueryKey(scope, "org-home");
    expect(scopedQueryKey({ ...scope, userId: "user-2" }, "org-home")).not.toEqual(base);
    expect(scopedQueryKey({ ...scope, orgId: "org-2" }, "org-home")).not.toEqual(base);
    expect(scopedQueryKey({ ...scope, branchId: "branch-1" }, "org-home")).not.toEqual(base);
    expect(scopedQueryKey({ ...scope, role: "admin:1:y" }, "org-home")).not.toEqual(base);
  });

  it("role fingerprint changes when a branch is denied or granted", () => {
    const before = roleFingerprint("teacher", [perm(ORG_PERMS.attendanceView, ["b1"])]);
    const denied = roleFingerprint("teacher", [perm(ORG_PERMS.attendanceView, ["b1"], ["b1"])]);
    const wider = roleFingerprint("teacher", [perm(ORG_PERMS.attendanceView, ["b1", "b2"])]);
    expect(denied).not.toBe(before);
    expect(wider).not.toBe(before);
    expect(roleFingerprint("teacher", [perm(ORG_PERMS.attendanceView, ["b1"])])).toBe(before);
  });

  it("placeholder data never crosses the isolation boundary", () => {
    const placeholder = sameScopePlaceholder<string>(scope);
    expect(placeholder("saved", { queryKey: scopedQueryKey(scope, "org-home") })).toBe("saved");
    expect(
      placeholder("other-school", {
        queryKey: scopedQueryKey({ ...scope, orgId: "org-2" }, "org-home"),
      }),
    ).toBeUndefined();
    expect(
      placeholder("other-user", {
        queryKey: scopedQueryKey({ ...scope, userId: "user-2" }, "org-home"),
      }),
    ).toBeUndefined();
  });

  it("purges other scopes' bundles and keeps the current one", () => {
    const client = new QueryClient();
    client.setQueryData(scopedQueryKey(scope, "org-home"), { ok: true });
    client.setQueryData(scopedQueryKey({ ...scope, orgId: "org-2" }, "org-home"), { ok: true });
    client.setQueryData(["org", "org-2", "profile"], { ok: true });
    expect(purgeOtherScopes(client, scope)).toBe(1);
    expect(client.getQueryData(scopedQueryKey(scope, "org-home"))).toBeDefined();
    expect(
      client.getQueryData(scopedQueryKey({ ...scope, orgId: "org-2" }, "org-home")),
    ).toBeUndefined();
    // Per-domain keys carry their own organization segment: untouched.
    expect(client.getQueryData(["org", "org-2", "profile"])).toBeDefined();
  });

  it("home bundles are keyed by the full scope", () => {
    expect(dashboardBundleOptions(scope).queryKey).toEqual(scopedQueryKey(scope, "dashboard-home"));
    expect(orgHomeBundleOptions(scope, { branches: true, departments: false }).queryKey).toEqual(
      scopedQueryKey(scope, "org-home", "b", "-"),
    );
  });
});

describe("instant display with honest background refresh", () => {
  it("classifies fresh, refreshing and stale without inventing freshness", () => {
    const now = 1_000_000;
    expect(cacheDisplayState({ hasData: false, dataUpdatedAt: 0, isFetching: true, now })).toBe(
      "loading",
    );
    expect(
      cacheDisplayState({ hasData: true, dataUpdatedAt: now - 5_000, isFetching: false, now }),
    ).toBe("instant-fresh");
    expect(
      cacheDisplayState({ hasData: true, dataUpdatedAt: now - 5_000, isFetching: true, now }),
    ).toBe("instant-refreshing");
    expect(
      cacheDisplayState({ hasData: true, dataUpdatedAt: now - 3_600_000, isFetching: false, now }),
    ).toBe("instant-stale");
  });

  it("query defaults show cache instantly and refresh stale data in background", () => {
    const defaults = createQueryClient().getDefaultOptions().queries;
    expect(defaults?.staleTime).toBe(30_000);
    expect(defaults?.gcTime).toBe(30 * 60_000);
    expect(defaults?.networkMode).toBe("always");
    expect(defaults?.refetchOnWindowFocus).toBe(true);
    expect(defaults?.refetchOnReconnect).toBe(true);
  });

  it("never retries a cancelled request", () => {
    const aborted = new Error("cancelled");
    aborted.name = "AbortError";
    expect(shouldRetryQuery(0, aborted)).toBe(false);
    expect(shouldRetryQuery(0, new TypeError("fetch failed"))).toBe(true);
  });

  it("freshness stamp names the real saved time only when it matters", () => {
    const { rerender } = render(
      <CacheFreshness dataUpdatedAt={Date.now() - 3_600_000} isFetching={false} />,
    );
    expect(screen.getByRole("status").textContent).toContain("محفوظة من");
    rerender(<CacheFreshness dataUpdatedAt={Date.now()} isFetching={false} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("deduplication and reference-counted cancellation", () => {
  it("concurrent callers share one request and the counter sees one", async () => {
    const counter = createRequestCounter();
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      counter.count("shared");
      await new Promise((resolve) => setTimeout(resolve, 10));
      return "rows";
    };
    const [a, b] = await Promise.all([
      dedupeRequest("user-1/org-1/profile", fetcher),
      dedupeRequest("user-1/org-1/profile", fetcher),
    ]);
    expect([a, b]).toEqual(["rows", "rows"]);
    expect(calls).toBe(1);
    expect(counter.total()).toBe(1);
    expect(inFlightCount()).toBe(0);
  });

  it("one caller cancelling does not kill the shared request", async () => {
    const first = new AbortController();
    let underlyingAborted = false;
    const fetcher = (signal: AbortSignal) =>
      new Promise<string>((resolve) => {
        signal.addEventListener("abort", () => {
          underlyingAborted = true;
        });
        setTimeout(() => resolve("rows"), 20);
      });
    const cancelled = dedupeRequest("user-1/org-1/branches", fetcher, first.signal);
    const survivor = dedupeRequest("user-1/org-1/branches", fetcher);
    first.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
    await expect(survivor).resolves.toBe("rows");
    expect(underlyingAborted).toBe(false);
  });

  it("the last waiter leaving aborts the underlying request", async () => {
    const only = new AbortController();
    let underlyingAborted = false;
    const fetcher = (signal: AbortSignal) =>
      new Promise<string>(() => {
        signal.addEventListener("abort", () => {
          underlyingAborted = true;
        });
      });
    const pending = dedupeRequest("user-1/org-1/departments", fetcher, only.signal);
    only.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(underlyingAborted).toBe(true);
    await waitFor(() => expect(inFlightCount()).toBe(0));
  });

  it("a null key (identity unknown) never deduplicates", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return calls;
    };
    await Promise.all([dedupeRequest(null, fetcher), dedupeRequest(null, fetcher)]);
    expect(calls).toBe(2);
  });
});

describe("home bundle parts and role prefetch", () => {
  it("a failed part is honest, cancellation still propagates", () => {
    expect(bundlePart({ status: "fulfilled", value: 3 })).toEqual({ ok: true, data: 3 });
    expect(bundlePart({ status: "rejected", reason: new Error("no") })).toEqual({
      ok: false,
      unavailable: false,
    });
    const aborted = new Error("cancelled");
    aborted.name = "AbortError";
    expect(() => bundlePart({ status: "rejected", reason: aborted })).toThrow("cancelled");
  });

  it("prefetch plan follows the role's first daily destinations only", () => {
    const teacher = [
      perm(ORG_PERMS.attendanceRecord),
      perm(ORG_PERMS.attendanceView),
      perm(ORG_PERMS.timetableView),
      perm(ORG_PERMS.gradesView),
    ];
    expect(prefetchPlanForRole(teacher)).toEqual(["attendance", "timetable"]);
    const finance = [perm(ORG_PERMS.financeView), perm(ORG_PERMS.reportsView)];
    expect(prefetchPlanForRole(finance)).toEqual(["fees", "reports"]);
    // Notifications-only is the family shape: no staff shortcuts,
    // and the family home itself is already the destination.
    expect(prefetchPlanForRole([perm(ORG_PERMS.notificationsView)])).toEqual([]);
    expect(
      prefetchPlanForRole([perm(ORG_PERMS.studentsView), perm(ORG_PERMS.notificationsView)]),
    ).toEqual(["students", "notifications"]);
    expect(prefetchPlanForRole([])).toEqual([]);
  });
});

describe("baseline request fixes", () => {
  it("useOrgPerms with no organization starts no request at all", () => {
    const client = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useOrgPerms(""), { wrapper });
    expect(result.current.rows).toEqual([]);
    expect(result.current.loading).toBe(false);
    const query = client.getQueryCache().find({ queryKey: ["perms", ""] });
    expect(query?.state.fetchStatus).toBe("idle");
    expect(query?.state.data).toBeUndefined();
  });
});

describe("live action button", () => {
  it("double tap runs the action once, then stamps success", async () => {
    let calls = 0;
    let release: (() => void) | undefined;
    const onAction = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          calls += 1;
          release = resolve;
        }),
    );
    render(<ActionButton onAction={onAction}>احفظ الحضور</ActionButton>);
    const button = screen.getByRole("button", { name: /احفظ الحضور|جارٍ التنفيذ/ });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(calls).toBe(1);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    release?.();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("تم بنجاح"));
    expect(button).toHaveAttribute("data-action-phase", "success");
    expect(button).not.toBeDisabled();
  });

  it("failure shows the error stage and allows a fresh attempt", async () => {
    let attempts = 0;
    const onAction = () => {
      attempts += 1;
      return attempts === 1 ? Promise.reject(new Error("offline")) : Promise.resolve();
    };
    render(<ActionButton onAction={onAction}>أرسل</ActionButton>);
    const button = screen.getByRole("button", { name: /أرسل/ });
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("data-action-phase", "error"));
    expect(screen.getByRole("status")).toHaveTextContent("تعذّر التنفيذ");
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("data-action-phase", "success"));
    expect(attempts).toBe(2);
  });
});

describe("sync queue slips and live skeleton", () => {
  it("draws at most five slips and states the overflow honestly", () => {
    const view = syncQueueView(
      { queue: { pending: 9, failed: 1, conflict: 2, total: 12 }, syncing: true },
      12,
    );
    expect(view.slips).toHaveLength(5);
    expect(view.slips[0]?.state).toBe("sending");
    expect(view.overflow).toBe(7);
    expect(view.stamp).toEqual({ done: 3, total: 12, percent: 25 });
  });

  it("no peak, no invented stamp; parked slips keep their state", () => {
    const view = syncQueueView(
      { queue: { pending: 0, failed: 1, conflict: 1, total: 2 }, syncing: false },
      0,
    );
    expect(view.stamp).toBeNull();
    expect(view.slips.map((slip) => slip.state)).toEqual(["failed", "conflict"]);
  });

  it("skeleton is a ruled register line, announced once", () => {
    const { container } = render(
      <>
        <Skeleton className="h-4 w-24" />
        <SectionSkeleton label="جارٍ جلب الحضور…" cards={1} />
      </>,
    );
    expect(container.querySelector(".madrasti-skeleton")).not.toBeNull();
    expect(container.querySelector(".live-skeleton-group")).not.toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("جارٍ جلب الحضور…");
  });
});
