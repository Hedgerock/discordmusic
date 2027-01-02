import { resolve } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { inspectWebSource } from "../support/web-dependency-inspection.js";

describe("web module dependency policy", () => {
    it.each([
        "import { createHttpServer } from '../../../../src/app/create-http-server.js';",
        "import type { Client } from 'discord.js';",
        "export * from 'node:fs';",
        "type NodeModule = typeof import('node:http');",
        "const token = process.env.DISCORD_TOKEN;",
        "const data = require('node:fs');",
        "const loader = import(variable);",
        '/// <reference types="node" />',
    ])("should_reject_when_frontend_source_uses_%s", (text) => {
        //given
        const root = resolve("apps/web/src");
        const source = ts.createSourceFile(
            resolve(root, "example.tsx"),
            text,
            ts.ScriptTarget.Latest,
            true,
        );
        //when
        const violations = inspectWebSource(source, root, ["react", "next"]);

        //then
        expect(violations.length).toBeGreaterThan(0);
    });

    it("should_allow_when_framework_imports_are_declared_web_dependencies", () => {
        //given
        const root = resolve("apps/web/src");
        const source = ts.createSourceFile(
            resolve(root, "example.tsx"),
            "import type { ReactNode } from 'react'; import type { Metadata } from 'next';",
            ts.ScriptTarget.Latest,
            true,
        );
        //when
        const violations = inspectWebSource(source, root, ["react", "next"]);

        //then
        expect(violations).toEqual([]);
    });
    it.each([
        "import 'server-only'; const secret = process.env.PRIVATE;",
        "'use client'; import 'server-only'; const secret = process.env.PRIVATE;",
    ])(
        "should_reject_when_browser_module_attempts_to_mark_itself_server_only",
        (text) => {
            //given
            const root = resolve("apps/web/src");
            const source = ts.createSourceFile(
                resolve(root, "example.ts"),
                text,
                ts.ScriptTarget.Latest,
                true,
            );
            //when
            const result = inspectWebSource(source, root, ["react", "next"]);

            //then
            expect(result.length).toBeGreaterThan(0);
        },
    );
    it("should_allow_server_environment_only_when_server_module_has_guard", () => {
        //given
        const root = resolve("apps/web/src");
        const source = ts.createSourceFile(
            resolve(root, "server/callback.ts"),
            "import 'server-only'; const origin = process.env.WEB_API_ORIGIN;",
            ts.ScriptTarget.Latest,
            true,
        );
        //when
        const result = inspectWebSource(source, root, ["react", "next"]);

        //then
        expect(result).toEqual([]);
    });
    it.each([
        "import 'server-only'; import { readFile } from 'node:fs';",
        "import 'server-only'; import type { Client } from 'discord.js';",
        "const origin = process.env.WEB_API_ORIGIN;",
    ])(
        "should_reject_forbidden_capability_when_module_is_in_server_directory",
        (text) => {
            //given
            const root = resolve("apps/web/src");
            const source = ts.createSourceFile(
                resolve(root, "server/example.ts"),
                text,
                ts.ScriptTarget.Latest,
                true,
            );
            //when
            const result = inspectWebSource(source, root, ["react", "next"]);

            //then
            expect(result.length).toBeGreaterThan(0);
        },
    );
    it.each([
        "./server/auth-callback",
        "./server/api-proxy",
        "./app/api/[...path]/route",
    ])("should_reject_server_import_when_browser_reexports_%s", (path) => {
        //given
        const root = resolve("apps/web/src");
        const source = ts.createSourceFile(
            resolve(root, "example.ts"),
            `export * from '${path}';`,
            ts.ScriptTarget.Latest,
            true,
        );
        //when
        const result = inspectWebSource(source, root, ["react", "next"]);

        //then
        expect(result).toContainEqual({
            reference: "server import from browser module",
            line: 1,
        });
    });
});
