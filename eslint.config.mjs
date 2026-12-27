import js from "@eslint/js";
import stylistic from "@stylistic/eslint-plugin";
import perfectionist from "eslint-plugin-perfectionist";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

import projectStyle from "./scripts/eslint/project-style.mjs";

const declarations = ["const", "let", "var"];
const controls = ["if", "for", "while", "do", "switch", "try"];

export default defineConfig(
    globalIgnores([
        "dist/**",
        "coverage/**",
        "profiles/results/**",
        ".vitest/**",
        ".idea/**",
        "node_modules/**",
        "tools/ffmpeg/**",
        "**/.next/**",
        "**/.architecture/**",
        "tools/browsers/**",
        "apps/web/next-env.d.ts",
        "package-lock.json",
    ]),
    {
        files: ["**/*.{mjs,ts,tsx}"],
        extends: [js.configs.recommended, tseslint.configs.recommended],
        plugins: {
            "@stylistic": stylistic,
            perfectionist,
            "project-style": projectStyle,
        },
        languageOptions: { globals: globals.node },
        rules: {
            curly: ["error", "all"],
            "@stylistic/brace-style": [
                "error",
                "1tbs",
                { allowSingleLine: false },
            ],
            "@stylistic/padding-line-between-statements": [
                "error",
                { blankLine: "always", prev: "import", next: "*" },
                { blankLine: "any", prev: "import", next: "import" },
                { blankLine: "always", prev: declarations, next: "*" },
                { blankLine: "any", prev: declarations, next: declarations },
                { blankLine: "always", prev: controls, next: "*" },
                { blankLine: "always", prev: "*", next: controls },
                { blankLine: "always", prev: "*", next: ["return", "throw"] },
                { blankLine: "always", prev: "directive", next: "*" },
                { blankLine: "any", prev: "directive", next: "directive" },
            ],
            "project-style/import-groups": "error",
            "perfectionist/sort-named-imports": [
                "error",
                {
                    type: "alphabetical",
                    order: "asc",
                    ignoreCase: true,
                    ignoreAlias: false,
                },
            ],
            "project-style/source-aliases": "error",
        },
    },
    {
        files: ["apps/web/src/**/*.{ts,tsx}"],
        languageOptions: { globals: globals.browser },
        rules: { "project-style/hook-spacing": "error" },
    },
    {
        files: ["apps/web/src/{api,i18n,ui}/**/*.{ts,tsx}"],
        rules: {
            "no-restricted-imports": [
                "error",
                {
                    patterns: [
                        {
                            group: [
                                "@discordmusic/web/app/**",
                                "@discordmusic/web/features/**",
                            ],
                            message:
                                "Shared web modules must be independent of routes and features.",
                        },
                    ],
                },
            ],
        },
    },
    {
        files: ["apps/web/src/**/*.tsx", "apps/web/src/**/hooks/**/*.ts"],
        rules: {
            "max-lines": ["error", { max: 350 }],
        },
    },
    {
        files: ["apps/web/src/**/hooks/**/*.ts"],
        rules: {
            "max-lines-per-function": [
                "error",
                { max: 250, skipBlankLines: true, skipComments: true },
            ],
        },
    },
    {
        files: ["apps/web/src/**/*.tsx"],
        rules: {
            "max-lines-per-function": [
                "error",
                { max: 200, skipBlankLines: true, skipComments: true },
            ],
        },
    },
);
