import { execSync } from "child_process";

/** Rebuilds the test database schema from the real migrations before the run. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://waai:waai@localhost:5432/waai_test";
  execSync(`psql "${url}" -q -c "drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;"`, { stdio: "inherit" });
  execSync("npx drizzle-kit migrate", { stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });
}
