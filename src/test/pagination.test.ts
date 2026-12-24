import { describe, expect, it, vi } from "vitest";
import {
  FETCH_ALL_MAX_ROWS,
  POSTGREST_MAX_ROWS,
  PaginationCapError,
  fetchAllRows,
  pageCount,
  rangeForPage,
  type FetchPage,
} from "@/lib/pagination";

/** Fake PostgREST: honours range but never returns more than max_rows. */
function fakeTable(total: number): {
  fetchPage: FetchPage<number>;
  calls: Array<[number, number]>;
} {
  const calls: Array<[number, number]> = [];
  const fetchPage: FetchPage<number> = async (from, to) => {
    calls.push([from, to]);
    const end = Math.min(to, from + POSTGREST_MAX_ROWS - 1, total - 1);
    const data = from > end ? [] : Array.from({ length: end - from + 1 }, (_, i) => from + i);
    return { data, error: null };
  };
  return { fetchPage, calls };
}

describe("fetchAllRows", () => {
  it("returns every row past the 1000-row PostgREST cap (2501 rows)", async () => {
    const { fetchPage, calls } = fakeTable(2501);
    const rows = await fetchAllRows(fetchPage);
    expect(rows).toHaveLength(2501);
    expect(rows[0]).toBe(0);
    expect(rows[2500]).toBe(2500);
    expect(new Set(rows).size).toBe(2501);
    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("handles an exact multiple of the page size with one empty probe page", async () => {
    const { fetchPage, calls } = fakeTable(2000);
    const rows = await fetchAllRows(fetchPage);
    expect(rows).toHaveLength(2000);
    expect(calls).toHaveLength(3);
  });

  it("returns [] for an empty table in a single request", async () => {
    const { fetchPage, calls } = fakeTable(0);
    await expect(fetchAllRows(fetchPage)).resolves.toEqual([]);
    expect(calls).toEqual([[0, 999]]);
  });

  it("supports a smaller page size", async () => {
    const { fetchPage, calls } = fakeTable(45);
    const rows = await fetchAllRows(fetchPage, { pageSize: 20 });
    expect(rows).toHaveLength(45);
    expect(calls).toEqual([
      [0, 19],
      [20, 39],
      [40, 59],
    ]);
  });

  it("rejects a page size above the PostgREST cap instead of trusting .limit()", async () => {
    const { fetchPage } = fakeTable(10);
    await expect(fetchAllRows(fetchPage, { pageSize: 5000 })).rejects.toThrow(RangeError);
    await expect(fetchAllRows(fetchPage, { pageSize: 0 })).rejects.toThrow(RangeError);
    await expect(fetchAllRows(fetchPage, { pageSize: 1.5 })).rejects.toThrow(RangeError);
  });

  it("propagates the first page error and stops paging", async () => {
    const boom = new Error("boom");
    const fetchPage = vi.fn<FetchPage<number>>(async (from) =>
      from === 0
        ? { data: Array.from({ length: 1000 }, (_, i) => i), error: null }
        : { data: null, error: boom },
    );
    await expect(fetchAllRows(fetchPage)).rejects.toBe(boom);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it("throws PaginationCapError past the safety ceiling instead of truncating", async () => {
    const { fetchPage } = fakeTable(5000);
    await expect(fetchAllRows(fetchPage, { maxRows: 2500 })).rejects.toBeInstanceOf(
      PaginationCapError,
    );
    expect(FETCH_ALL_MAX_ROWS).toBeGreaterThan(POSTGREST_MAX_ROWS);
  });

  it("treats null data with no error as an empty page", async () => {
    const fetchPage: FetchPage<number> = async () => ({ data: null, error: null });
    await expect(fetchAllRows(fetchPage)).resolves.toEqual([]);
  });
});

describe("rangeForPage / pageCount", () => {
  it("computes inclusive range bounds for 1-based pages", () => {
    expect(rangeForPage(1, 20)).toEqual({ from: 0, to: 19 });
    expect(rangeForPage(3, 20)).toEqual({ from: 40, to: 59 });
    expect(() => rangeForPage(0, 20)).toThrow(RangeError);
    expect(() => rangeForPage(1, 2000)).toThrow(RangeError);
  });

  it("computes page counts from an exact total", () => {
    expect(pageCount(0, 20)).toBe(0);
    expect(pageCount(1, 20)).toBe(1);
    expect(pageCount(1001, 20)).toBe(51);
    expect(() => pageCount(-1, 20)).toThrow(RangeError);
  });
});
