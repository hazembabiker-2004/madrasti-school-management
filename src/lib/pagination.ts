/**
 * PostgREST pagination helpers (g4-03).
 *
 * Supabase's Data API caps every response at `max_rows` (default 1000) with
 * no error: `.limit(5000)` silently returns the first 1000 rows. Any list
 * that must be complete therefore has to page with `.range(from, to)` in
 * slices of at most {@link POSTGREST_MAX_ROWS}, over a deterministic order
 * that ends in a unique tiebreaker (e.g. `.order("created_at").order("id")`),
 * or rows can repeat/vanish between pages.
 *
 * Usage with a Supabase query builder:
 *
 * ```ts
 * const rows = await fetchAllRows((from, to) =>
 *   supabase
 *     .from("student_invoices")
 *     .select("id, status, total")
 *     .eq("organization_id", orgId)
 *     .order("created_at", { ascending: false })
 *     .order("id", { ascending: false })
 *     .range(from, to),
 * );
 * ```
 *
 * The Expo app carries the same contract; when it grows data screens it must
 * page the same way instead of raising `.limit(...)` above the cap.
 */

/** Default PostgREST `max_rows` cap: one response never exceeds this. */
export const POSTGREST_MAX_ROWS = 1000;

/**
 * Hard safety ceiling for {@link fetchAllRows}. Fetching "everything" past
 * this many rows is a design error (use server-side aggregation or real
 * server pagination); exceeding it throws instead of truncating silently.
 */
export const FETCH_ALL_MAX_ROWS = 50_000;

export interface PageResult<T> {
  data: T[] | null;
  error: unknown;
}

export type FetchPage<T> = (from: number, to: number) => PromiseLike<PageResult<T>>;

export interface FetchAllOptions {
  /** Rows per request, 1..POSTGREST_MAX_ROWS. Defaults to the cap. */
  pageSize?: number;
  /** Safety ceiling; exceeding it throws. Defaults to FETCH_ALL_MAX_ROWS. */
  maxRows?: number;
}

export class PaginationCapError extends Error {
  readonly maxRows: number;
  constructor(maxRows: number) {
    super(
      `fetchAllRows exceeded its safety ceiling of ${maxRows} rows. ` +
        "Use server-side aggregation or server pagination for lists this large; " +
        "refusing to return a silently truncated result.",
    );
    this.name = "PaginationCapError";
    this.maxRows = maxRows;
  }
}

function assertPageSize(pageSize: number): void {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > POSTGREST_MAX_ROWS) {
    throw new RangeError(
      `pageSize must be an integer between 1 and ${POSTGREST_MAX_ROWS} (the PostgREST max_rows cap); got ${pageSize}.`,
    );
  }
}

/**
 * Fetch every row of a query by paging `.range()` slices until a short page
 * arrives. The caller's query MUST have a deterministic order ending in a
 * unique tiebreaker. Throws on the first page error, and throws
 * {@link PaginationCapError} rather than truncating past `maxRows`.
 */
export async function fetchAllRows<T>(
  fetchPage: FetchPage<T>,
  options: FetchAllOptions = {},
): Promise<T[]> {
  const pageSize = options.pageSize ?? POSTGREST_MAX_ROWS;
  const maxRows = options.maxRows ?? FETCH_ALL_MAX_ROWS;
  assertPageSize(pageSize);
  if (!Number.isInteger(maxRows) || maxRows < 1) {
    throw new RangeError(`maxRows must be a positive integer; got ${maxRows}.`);
  }
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (rows.length > maxRows) throw new PaginationCapError(maxRows);
    if (page.length < pageSize) return rows;
  }
}

/** Inclusive `.range(from, to)` bounds for a 1-based page. */
export function rangeForPage(page: number, pageSize: number): { from: number; to: number } {
  assertPageSize(pageSize);
  if (!Number.isInteger(page) || page < 1) {
    throw new RangeError(`page must be a positive integer; got ${page}.`);
  }
  const from = (page - 1) * pageSize;
  return { from, to: from + pageSize - 1 };
}

/** Number of pages for a server-side `count: "exact"` total (0 rows -> 0). */
export function pageCount(total: number, pageSize: number): number {
  assertPageSize(pageSize);
  if (!Number.isInteger(total) || total < 0) {
    throw new RangeError(`total must be a non-negative integer; got ${total}.`);
  }
  return Math.ceil(total / pageSize);
}
