import { resolve, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { inspectCoreSource } from "../support/core-dependency-inspection.js";
import { inspectWebSource } from "../support/web-dependency-inspection.js";

const root = resolve("virtual-source-alias-fixture");
const core = resolve(root, "src/core");
const web = resolve(root, "apps/web/src");
const files = new Map([
    [resolve(core, "local.ts"), "export interface Value {}"],
    [resolve(root, "src/app/host.ts"), "export interface Value {}"],
    [resolve(web, "api/local.ts"), "export interface Value {}"],
    [resolve(web, "server/private.ts"), "export interface Value {}"],
    [resolve(web, "styles/globals.css"), "body {}"],
]);
const host: ts.ModuleResolutionHost = {
    getCurrentDirectory: () => root,
    fileExists: (filename) => files.has(resolve(filename)),
    readFile: (filename) => files.get(resolve(filename)),
    directoryExists: (directory) =>
        [...files.keys()].some((filename) =>
            filename.startsWith(resolve(directory) + sep),
        ),
};
const options: ts.CompilerOptions = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    paths: { "@discordmusic/*": [resolve(root, "src/*")] },
};

describe("source aliases retain dependency boundaries", () => {
    it("should_allow_core_aliases_when_the_resolved_file_stays_inside_core", () => {
        //given
        const source = ts.createSourceFile(
            resolve(core, "entry.ts"),
            'import type { Value } from "@discordmusic/core/local.js";',
            ts.ScriptTarget.Latest,
            true,
        );
        //when
        const violations = inspectCoreSource(source, core, options, host);

        //then
        expect(violations).toEqual([]);
    });

    it("should_reject_host_aliases_when_the_import_origin_is_core", () => {
        //given
        const source = ts.createSourceFile(
            resolve(core, "entry.ts"),
            'import type { Value } from "@discordmusic/app/host.js";',
            ts.ScriptTarget.Latest,
            true,
        );
        //when
        const violations = inspectCoreSource(source, core, options, host);

        //then
        expect(violations).toEqual([
            expect.objectContaining({
                reason: "module",
                reference: "@discordmusic/app/host.js",
            }),
        ]);
    });

    it.each([
        {
            name: "local_module",
            text: 'import type { Value } from "@discordmusic/web/api/local";',
            accepted: true,
        },
        {
            name: "local_stylesheet",
            text: 'import "@discordmusic/web/styles/globals.css";',
            accepted: true,
        },
        {
            name: "server_module",
            text: 'import type { Value } from "@discordmusic/web/server/private";',
            accepted: false,
        },
        {
            name: "backend_module",
            text: 'import type { Value } from "@discordmusic/app/host.js";',
            accepted: false,
        },
        {
            name: "escaping_stylesheet",
            text: 'import "@discordmusic/web/../../../../private.css";',
            accepted: false,
        },
    ])(
        "should_enforce_the_web_boundary_when_alias_targets_$name",
        ({ text, accepted }) => {
            //given
            const source = ts.createSourceFile(
                resolve(web, "app/page.tsx"),
                text,
                ts.ScriptTarget.Latest,
                true,
                ts.ScriptKind.TSX,
            );
            //when
            const violations = inspectWebSource(
                source,
                web,
                ["react", "next"],
                host,
            );

            //then
            expect(violations.length === 0).toBe(accepted);
        },
    );
});
