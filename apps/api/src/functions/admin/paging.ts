import { and, isNull, or, sql, type Column, type SQL } from "drizzle-orm";

// Keep Postgres microseconds in the cursor. A JS Date would round the boundary
// down to milliseconds and skip records inside that millisecond.
export function cursorTime(column: Column) {
  return sql<string | null>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

/** Strictly after a key ordered by timestamp DESC NULLS LAST, then the given tie-breaker. */
export function afterNewest(column: Column, at: string | null, tie: SQL) {
  if (at === null) return and(isNull(column), tie);
  return or(isNull(column), sql`${column} < ${at}::timestamptz`, and(sql`${column} = ${at}::timestamptz`, tie));
}
