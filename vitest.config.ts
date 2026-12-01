import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    allowOnly: !process.env.CI,
    passWithNoTests: false,
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
          environment: "node",
          restoreMocks: true,
          maxWorkers: 2,
        },
      },
    ],
  },
});
