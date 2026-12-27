import { resolve } from "node:path";

import { ESLint } from "eslint";
import { format, resolveConfig } from "prettier";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const engine = new ESLint({ cwd: root, fix: true });
const filePath = resolve(root, "apps/web/src/app/style-rule-fixture.tsx");

async function fix(source: string, filename = filePath) {
    const [result] = await engine.lintText(source, { filePath: filename });

    expect(result!.messages).toEqual([]);

    return format(result!.output ?? source, {
        ...(await resolveConfig(filename)),
        filepath: filename,
    });
}

describe("project code style", () => {
    it("should_add_control_blocks_and_separate_returns_when_a_compact_function_is_fixed", async () => {
        //given
        const source =
            "export function choose(value: boolean) { const first = 1; const second = 2; if (value) return first; return second; }";
        //when
        const output = await fix(source);

        //then
        expect(output).toContain(
            "const first = 1;\n    const second = 2;\n\n    if (value) {\n        return first;\n    }\n\n    return second;",
        );
        expect(await fix(output)).toBe(output);
    });

    it("should_separate_hooks_and_preserve_trailing_comments_when_a_client_module_is_fixed", async () => {
        //given
        const source =
            '"use client";\nimport { useState } from "react";\nexport function Example() {\nconst [count] = useState(0); // initial count\nconst [label] = useState("x");\nreturn {count,label};\n}';
        //when
        const output = await fix(source);

        //then
        expect(output).toContain('"use client";\n\nimport');
        expect(output).toContain(
            "const [count] = useState(0); // initial count\n\n    const [label]",
        );
        expect(await fix(output)).toBe(output);
    });

    it("should_separate_namespaced_and_custom_hooks_when_they_are_neighbouring_declarations", async () => {
        //given
        const source =
            'import * as React from "react";\nfunction useValue() { return React.useState(1); }\nexport function Example() { const first = React.useRef(0); const [second] = useValue(); return {first,second}; }';
        //when
        const output = await fix(source);

        //then
        expect(output).toContain(
            "const first = React.useRef(0);\n\n    const [second] = useValue();",
        );
    });

    it("should_sort_builtin_and_external_groups_but_keep_local_order_when_imports_are_fixed", async () => {
        //given
        const source =
            'import second from "./z";\nimport path from "node:path";\nimport z from "z-package";\nimport first from "./a";\nimport fs from "node:fs";\nimport a from "a-package";\nexport const result = [second,path,z,first,fs,a];';
        //when
        const output = await fix(source);

        //then
        expect(output.indexOf('"node:fs"')).toBeLessThan(
            output.indexOf('"node:path"'),
        );
        expect(output.indexOf('"a-package"')).toBeLessThan(
            output.indexOf('"z-package"'),
        );
        expect(output.indexOf('"@discordmusic/web/app/z"')).toBeLessThan(
            output.indexOf('"@discordmusic/web/app/a"'),
        );
        expect(output).toContain('"node:path";\n\nimport');
        expect(await fix(output)).toBe(output);
    });

    it("should_preserve_side_effect_barriers_and_reexports_when_imports_are_sorted", async () => {
        //given
        const source =
            '#!/usr/bin/env node\nimport z from "z-package";\nimport "setup";\nimport a from "a-package";\nexport { z } from "z-package";\nexport { a } from "a-package";\nexport const values = [z,a];';
        //when
        const output = await fix(
            source,
            resolve(root, "scripts/style-rule-fixture.mjs"),
        );

        //then
        expect(output.startsWith("#!/usr/bin/env node\n")).toBe(true);
        expect(output.indexOf("import z")).toBeLessThan(
            output.indexOf('import "setup"'),
        );
        expect(output.indexOf('import "setup"')).toBeLessThan(
            output.indexOf("import a"),
        );
        expect(output.indexOf("export { z }")).toBeLessThan(
            output.indexOf("export { a }"),
        );
    });

    it("should_sort_named_imports_by_local_names_when_aliases_are_present", async () => {
        //given
        const source =
            'import { a as z, z as a } from "example"; export const values = [z,a];';
        //when
        const output = await fix(source);

        //then
        expect(output).toContain('import { z as a, a as z } from "example";');
    });

    it("should_keep_literal_contents_when_formatting_server_directives_and_templates", async () => {
        //given
        const source =
            '"use server";\nexport async function value() { return `first\n  unchanged ${1}\nlast`; }';
        //when
        const output = await fix(source);

        //then
        expect(output).toContain('"use server";\n\nexport');
        expect(output).toContain("`first\n  unchanged ${1}\nlast`");
    });

    it("should_use_two_spaces_for_yaml_when_the_shared_formatter_is_applied", async () => {
        //given
        const filename = resolve(root, "style-fixture.yaml");
        //when
        const output = await format("parent:\n child:\n  value: true\n", {
            ...(await resolveConfig(filename)),
            filepath: filename,
        });

        //then
        expect(output).toBe("parent:\n  child:\n    value: true\n");
    });

    it("should_ignore_generated_artifacts_when_the_style_gate_is_evaluated", async () => {
        //given
        const paths = [
            "dist/test.js",
            "node_modules/pkg/test.js",
            "apps/web/.next/test.js",
            "apps/web/.architecture/test.js",
            "tools/browsers/test.js",
            "profiles/results/test.json",
            "package-lock.json",
        ];
        //when
        const ignored = await Promise.all(
            paths.map((path) => engine.isPathIgnored(resolve(root, path))),
        );

        //then
        expect(ignored.every(Boolean)).toBe(true);
    });
});

describe("shared web modules", () => {
    it.each([
        ["api/fixture.ts", "features/player/playback-panel"],
        ["i18n/fixture.ts", "app/page"],
        ["ui/fixture.tsx", "features/room/room-picker"],
    ])("should_keep_%s_independent_of_%s", async (path, target) => {
        //given
        const options = { filePath: resolve(root, "apps/web/src", path) };

        //when
        const [allowed] = await engine.lintText(
            'import "@discordmusic/web/i18n/locale";',
            options,
        );
        const [blocked] = await engine.lintText(
            `import "@discordmusic/web/${target}";`,
            options,
        );

        //then
        expect(allowed!.messages).toEqual([]);
        expect(blocked!.messages.map((message) => message.ruleId)).toEqual([
            "no-restricted-imports",
        ]);
    });
});

describe("web source size limits", () => {
    it.each([
        ["app/size-fixture.tsx", 200],
        ["hooks/use-size-fixture.ts", 250],
        ["features/player/size-fixture.tsx", 200],
        ["features/room/hooks/use-size-fixture.ts", 250],
    ] as const)(
        "should_enforce_function_size_in_%s_at_%i_code_lines",
        async (path, max) => {
            //given
            const filename = resolve(root, "apps/web/src", path);
            const inspect = async (length: number) => {
                const source = [
                    "export function example(){",
                    "",
                    "// explanation",
                    ...Array<string>(length - 2).fill("Math.random();"),
                    "}",
                ].join("\n");
                const [result] = await engine.lintText(source, {
                    filePath: filename,
                });

                return result!.messages.map((message) => message.ruleId);
            };

            //when & then
            expect(await inspect(max)).toEqual([]);
            expect(await inspect(max + 1)).toEqual(["max-lines-per-function"]);
        },
    );

    it.each([
        filePath,
        resolve(root, "apps/web/src/features/queue/hooks/use-size-fixture.ts"),
    ])(
        "should_include_comments_in_the_physical_file_limit_for_%s",
        async (filename) => {
            //given
            const source = "// explanation\n".repeat(350);

            //when
            const [allowed] = await engine.lintText(source, {
                filePath: filename,
            });
            const [tooLong] = await engine.lintText(source + "// more\n", {
                filePath: filename,
            });

            //then
            expect(allowed!.messages).toEqual([]);
            expect(tooLong!.messages.map((message) => message.ruleId)).toEqual([
                "max-lines",
            ]);
        },
    );
});
