import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    globalSetup: ["./tests/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://waai:waai@localhost:5432/waai_test",
      UPLOAD_DIR: "./storage/test-uploads",
      SEED_ADMIN_PASSWORD: "TestAdmin!2026",
      SEED_ADMIN_EMAIL: "admin@test.local",
    },
  },
});
