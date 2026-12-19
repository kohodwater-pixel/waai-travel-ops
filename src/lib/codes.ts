import { sql } from "drizzle-orm";
import { db, type Tx } from "@/db";

const PREFIX: Record<string, string> = {
  customer: "C", request: "R", quote: "Q", booking: "B", invoice: "INV", inquiry: "S",
};

/** Atomic, gap-free per-kind counter → e.g. R-2026-00042 */
export async function nextCode(kind: keyof typeof PREFIX, exec: typeof db | Tx = db): Promise<string> {
  const year = new Date().getFullYear();
  const key = `${kind}-${year}`;
  const res = await exec.execute<{ value: number }>(sql`
    INSERT INTO counters (key, value) VALUES (${key}, 1)
    ON CONFLICT (key) DO UPDATE SET value = counters.value + 1
    RETURNING value`);
  const n = Number(res.rows[0].value);
  return `${PREFIX[kind]}-${year}-${String(n).padStart(5, "0")}`;
}
