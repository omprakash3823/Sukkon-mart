import pg from "pg";
import { config } from "./config.js";

pg.types.setTypeParser(20, Number); // bigint (SUM/COUNT) -> number; paise totals stay far below 2^53
pg.types.setTypeParser(1700, Number);

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
pool.on("error", (e) => console.error("idle db client error", e));

export type Row = Record<string, any>;
type Runner = Pick<pg.PoolClient, "query">;

/** snake_case columns -> camelCase API keys, recursively. */
function camel(v: any): any {
  if (Array.isArray(v)) return v.map(camel);
  if (v && typeof v === "object" && !(v instanceof Date)) {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()), camel(x)]),
    );
  }
  return v;
}

export class Db {
  constructor(private runner: Runner) {}
  async many(sql: string, params: unknown[] = []): Promise<Row[]> {
    return camel((await this.runner.query(sql, params)).rows);
  }
  async one(sql: string, params: unknown[] = []): Promise<Row | undefined> {
    return (await this.many(sql, params))[0];
  }
  async run(sql: string, params: unknown[] = []): Promise<number> {
    return (await this.runner.query(sql, params)).rowCount ?? 0;
  }
}

export const db = new Db(pool);

export async function tx<T>(fn: (t: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(new Db(client));
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
