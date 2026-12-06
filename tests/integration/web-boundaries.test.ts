import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { inspectWebSource } from "../support/web-dependency-inspection.js";

describe("actual web source boundary", () => {
    it("should_keep_browser_source_isolated_when_workspace_imports_are_inspected", () => {
        //given
        const root = resolve("apps/web/src");
        const manifest = JSON.parse(
            readFileSync("apps/web/package.json", "utf8"),
        ) as {
            dependencies: Record<string, string>;
        };
        const files = ts.sys.readDirectory(root, [".ts", ".tsx"]);

        expect(files.length).toBeGreaterThan(0);
        //when
        const violations = files.flatMap((path) =>
            inspectWebSource(
                ts.createSourceFile(
                    path,
                    readFileSync(path, "utf8"),
                    ts.ScriptTarget.Latest,
                    true,
                ),
                root,
                Object.keys(manifest.dependencies),
            ),
        );

        //then
        expect(violations).toEqual([]);
    });
});
