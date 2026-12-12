import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { format, resolveConfig } from "prettier";
import { afterEach, describe, expect, it } from "vitest";

const promiseModule = "markdownlint-cli2/markdownlint/promise";
const { lint } = await import(promiseModule);
const directory = new URL("../../scripts/documentation/", import.meta.url);
const { parseDocuments } = await import(new URL("graph.mjs", directory).href);
const { createDocumentationRules, normalizedHash } = await import(
    new URL("rules.mjs", directory).href
);
const { documentationConfig } = await import(
    new URL("repository.mjs", directory).href
);
const temporaryRoots: string[] = [];

interface LintError {
    ruleNames: string[];
    lineNumber: number;
}

afterEach(async () => {
    for (const root of temporaryRoots.splice(0)) {
        await rm(root, { recursive: true, force: true });
    }
});

async function fixture(changes: Record<string, string> = {}) {
    const root = await mkdtemp(join(tmpdir(), "music-docs-"));
    const documents = new Map(
        Object.entries({
            "README.md": "# Home\n\n[Docs](docs/README.md)\n",
            "docs/README.md":
                "# Docs\n\n[Home](../README.md)\n\n[Guide](guide.md)\n",
            "docs/guide.md": "# Guide\n\n[Index](README.md)\n\nShort text.\n",
            ...changes,
        }),
    );

    temporaryRoots.push(root);

    for (const [name, text] of documents) {
        await mkdir(dirname(join(root, name)), { recursive: true });
        await writeFile(join(root, name), text);
    }

    return { root, documents };
}

async function inspect(
    sample: Awaited<ReturnType<typeof fixture>>,
    frozen: Record<string, string> = {},
): Promise<Record<string, LintError[]>> {
    const graph = await parseDocuments(sample.documents);

    return lint({
        strings: Object.fromEntries(sample.documents),
        noInlineConfig: true,
        config: {
            default: false,
            DOC001: true,
            DOC002: true,
            DOC003: true,
            DOC004: true,
            MD013: {
                line_length: 100,
                strict: true,
                code_blocks: false,
                tables: true,
            },
        },
        customRules: createDocumentationRules({ ...sample, graph, frozen }),
    });
}

function codes(errors: Record<string, LintError[]>, name = "docs/guide.md") {
    return (errors[name] ?? []).map((error) => error.ruleNames[0]);
}

describe("documentation style and navigation", () => {
    it("should_accept_300_lines_and_reject_301_when_counting_code_and_blank_lines", async () => {
        //given
        const base = "# Guide\n\n[Index](README.md)\n\n```text\n";
        const sample = await fixture({
            "docs/guide.md": base + "x\n".repeat(294) + "```\n",
        });
        //when
        const accepted = await inspect(sample);

        sample.documents.set(
            "docs/guide.md",
            sample.documents.get("docs/guide.md") + "\n",
        );

        const rejected = await inspect(sample);

        //then
        expect(codes(accepted)).not.toContain("DOC001");
        expect(codes(rejected)).toContain("DOC001");
    });

    it("should_reject_a_long_line_but_accept_copyable_code_and_reference_destinations", async () => {
        //given
        const sample = await fixture({
            "docs/guide.md":
                "# Guide\n\n[Index](README.md)\n\n" + "a".repeat(101) + "\n",
        });
        //when
        const rejected = await inspect(sample);

        sample.documents.set(
            "docs/guide.md",
            "# Guide\n\n[Index](README.md)\n\n[Site][site]\n\n```text\n" +
                "a".repeat(150) +
                "\n```\n\n[site]: https://example.test/" +
                "a".repeat(150) +
                "\n",
        );

        const accepted = await inspect(sample);

        //then
        expect(codes(rejected)).toContain("MD013");
        expect(codes(accepted)).not.toContain("MD013");
    });

    it("should_reject_oversized_paragraphs_when_they_are_wrapped_into_short_lines", async () => {
        //given
        const sample = await fixture({
            "docs/guide.md":
                "# Guide\n\n[Index](README.md)\n\n" +
                "A short sentence.\n".repeat(50),
        });
        //when
        const errors = await inspect(sample);

        //then
        expect(codes(errors)).toContain("DOC003");
        expect(codes(errors)).not.toContain("MD013");
    });

    it("should_require_both_navigation_directions_when_a_document_is_decomposed", async () => {
        //given
        const missingParent = await fixture({
            "docs/guide.md": "# Guide\n\nText.\n",
        });
        const missingChild = await fixture({
            "docs/README.md": "# Docs\n\n[Home](../README.md)\n",
        });
        //when
        const first = await inspect(missingParent);
        const second = await inspect(missingChild);

        //then
        expect(codes(first)).toContain("DOC002");
        expect(codes(second)).toContain("DOC002");
    });

    it("should_resolve_reference_links_and_encoded_paths_but_ignore_fenced_examples", async () => {
        //given
        const sample = await fixture({
            "docs/guide.md":
                "# Guide\n\n[Index][index]\n\n[Space](space%20name.md#target)\n\n```md\n[Not a link](missing.md)\n```\n\n[index]: README.md\n",
            "docs/space name.md": "# Target\n\n[Index](README.md)\n",
            "docs/README.md":
                "# Docs\n\n[Home](../README.md)\n\n[Guide](guide.md)\n\n[Space](space%20name.md)\n",
        });
        //when
        const errors = await inspect(sample);

        //then
        expect(Object.values(errors).flat()).toEqual([]);
    });

    it.each(["missing.md", "Guide.md", "../../outside.md", "guide.md#missing"])(
        "should_reject_an_invalid_local_target_when_destination_is_%s",
        async (href) => {
            //given
            const sample = await fixture({
                "docs/guide.md": `# Guide\n\n[Index](README.md)\n\n[Target](${href})\n`,
            });
            //when
            const errors = await inspect(sample);

            //then
            expect(codes(errors)).toContain("DOC002");
        },
    );

    it("should_preserve_old_heading_anchors_when_a_gateway_links_to_new_parts", async () => {
        //given
        const sample = await fixture({
            "docs/guide.md":
                "# Guide\n\n[Index](README.md)\n\n## Existing `API` heading\n\n[Part](part.md)\n",
            "docs/part.md":
                "# Part\n\n[Index](README.md)\n\n[Old anchor](guide.md#existing-api-heading)\n",
            "docs/README.md":
                "# Docs\n\n[Home](../README.md)\n\n[Guide](guide.md)\n\n[Part](part.md)\n",
        });
        //when
        const errors = await inspect(sample);

        //then
        expect(Object.values(errors).flat()).toEqual([]);
    });

    it("should_reject_an_archive_edit_but_accept_only_line_ending_normalization", async () => {
        //given
        const sample = await fixture();
        const original = sample.documents.get("docs/guide.md")!;
        const frozen = { "docs/guide.md": normalizedHash(original) };

        sample.documents.set(
            "docs/guide.md",
            original.replaceAll("\n", "\r\n"),
        );
        //when
        const accepted = await inspect(sample, frozen);

        sample.documents.set("docs/guide.md", original + "Changed.\n");

        const rejected = await inspect(sample, frozen);

        //then
        expect(codes(accepted)).not.toContain("DOC004");
        expect(codes(rejected)).toContain("DOC004");
    });

    it("should_fail_configuration_when_a_recorded_archive_file_is_deleted", async () => {
        //given
        const sample = await fixture();

        await mkdir(join(sample.root, "docs/rules"), { recursive: true });
        await mkdir(join(sample.root, "scripts/documentation"), {
            recursive: true,
        });
        await writeFile(
            join(sample.root, "docs/rules/documentation-history.json"),
            JSON.stringify({ files: { "docs/deleted.md": "hash" } }),
        );
        await writeFile(
            join(sample.root, "scripts/documentation/parents.json"),
            "{}",
        );
        //when
        const configure = documentationConfig(sample.root);

        //then
        await expect(configure).rejects.toThrow(
            "Historical document is missing: docs/deleted.md",
        );
    });

    it("should_not_grandfather_a_new_adr_or_honor_an_inline_disable_comment", async () => {
        //given
        const name = "docs/decisions/records/ADR-9999-new.md";
        const sample = await fixture({
            [name]:
                "# New ADR\n\n<!-- markdownlint-disable -->\n\n" +
                "x".repeat(101) +
                "\n",
        });
        //when
        const errors = await inspect(sample);

        //then
        expect(codes(errors, name)).toContain("MD013");
        expect(codes(errors, name)).toContain("DOC002");
    });

    it("should_wrap_prose_idempotently_when_the_project_formatter_reads_markdown", async () => {
        //given
        const filepath = join(
            process.cwd(),
            "docs/rules/documentation-style.md",
        );
        const options = { ...(await resolveConfig(filepath)), filepath };
        const source =
            "# Guide\n\n" +
            "Readable sentence with a few words. ".repeat(12) +
            "\n";
        //when
        const formatted = await format(source, options);

        //then
        expect(
            formatted
                .trimEnd()
                .split("\n")
                .every((line) => line.length <= 80),
        ).toBe(true);
        expect(await format(formatted, options)).toBe(formatted);
        expect(await readFile(filepath, "utf8")).toContain("300");
    });
});
