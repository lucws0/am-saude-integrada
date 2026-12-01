import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    files: ["src/app/**/*.{ts,tsx}", "src/**/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex:
                "(@prisma/|^pg$|shared/database|database/generated|shared/auth/policies|shared/crypto|shared/audit|shared/storage|workers/|prisma/seed)",
              message: "Apresentação deve usar casos de uso, nunca o cliente do banco.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([
    "src/shared/database/generated/**",
    ".next/**",
    "out/**",
    "playwright-report/**",
    "test-results/**",
    "coverage/**",
    "next-env.d.ts",
    ".local/**",
    "infra/local/node_modules/**",
  ]),
]);
