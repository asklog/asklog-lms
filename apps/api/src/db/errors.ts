/** Whether a query failed on the named unique index or constraint (drizzle wraps the driver's error as its cause). */
export function violatesUnique(error: unknown, constraint: string): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const pg = e as { code?: string; constraint_name?: string };
    if (pg.code === "23505" && pg.constraint_name === constraint) return true;
  }
  return false;
}
