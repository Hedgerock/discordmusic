import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

const execute = promisify(execFile);
const repository = new URL(
    "../../scripts/documentation/repository.mjs",
    import.meta.url,
).href;
const ruleModule = new URL(
    "../../scripts/documentation/rules.mjs",
    import.meta.url,
).href;
const { normalizedHash } = await import(ruleModule);
const cli = join(
    process.cwd(),
    "node_modules/markdownlint-cli2/markdownlint-cli2-bin.mjs",
);

describe("documentation command through the actual CLI configuration", () => {
    it("should_enforce_new_records_without_reformatting_frozen_history", async () => {
        //given
        const root = await mkdtemp(join(tmpdir(), "music-docs-cli-"));
        const history = "# Old report\n\n" + "x".repeat(150) + "\n";
        const files: Record<string, string> = {
            "README.md":
                "# Home\n\n[Docs](docs/README.md)\n\n[Fixtures](fixtures/audio/README.md)\n",
            "docs/README.md":
                "# Docs\n\n[Home](../README.md)\n\n[Old](legacy.md)\n",
            "fixtures/audio/README.md":
                "# Fixtures\n\n[Home](../../README.md)\n",
            "docs/legacy.md": history,
            "docs/rules/documentation-history.json": JSON.stringify({
                files: { "docs/legacy.md": normalizedHash(history) },
            }),
            "scripts/documentation/parents.json": "{}",
            ".markdownlint-cli2.mjs": `import { documentationConfig } from ${JSON.stringify(repository)};\nimport { fileURLToPath } from "node:url";\nexport default await documentationConfig(fileURLToPath(new URL(".", import.meta.url)));\n`,
        };

        try {
            for (const [name, text] of Object.entries(files)) {
                await mkdir(dirname(join(root, name)), { recursive: true });
                await writeFile(join(root, name), text);
            }

            //when
            const accepted = await execute(process.execPath, [cli], {
                cwd: root,
            });

            await mkdir(join(root, "docs/decisions/records"), {
                recursive: true,
            });
            await writeFile(
                join(root, "docs/decisions/records/ADR-9999-new.md"),
                "# New ADR\n\n<!-- markdownlint-disable -->\n\n" +
                    "x".repeat(150) +
                    "\n",
            );

            const rejected = await execute(process.execPath, [cli], {
                cwd: root,
            }).then(
                (result) => ({ code: 0, stdout: result.stdout }),
                (error: { code: number; stdout: string; stderr: string }) =>
                    error,
            );

            //then
            expect(accepted.stdout).toContain("Summary: 0 issues");
            expect(rejected).toMatchObject({
                code: 1,
                stderr: expect.stringContaining(
                    "ADR-9999-new.md:5:101 error MD013",
                ),
            });
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});
