import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { parseDocuments } from "./graph.mjs";
import { createDocumentationRules } from "./rules.mjs";

export function documentationFiles(root) {
    const files = ["README.md", "fixtures/audio/README.md"];

    function visit(directory) {
        for (const entry of readdirSync(path.join(root, directory), {
            withFileTypes: true,
        })) {
            const name = `${directory}/${entry.name}`;

            if (entry.isDirectory()) {
                visit(name);
            } else if (entry.name.endsWith(".md")) {
                files.push(name);
            }
        }
    }

    visit("docs");

    return files.sort();
}

export async function documentationConfig(root) {
    const history = JSON.parse(
        readFileSync(
            path.join(root, "docs/rules/documentation-history.json"),
            "utf8",
        ),
    );
    const parents = JSON.parse(
        readFileSync(
            path.join(root, "scripts/documentation/parents.json"),
            "utf8",
        ),
    );
    const files = documentationFiles(root);

    for (const name of Object.keys(history.files)) {
        if (!files.includes(name)) {
            throw new Error(`Historical document is missing: ${name}`);
        }
    }

    const graph = await parseDocuments(
        new Map(
            files.map((name) => [
                name,
                readFileSync(path.join(root, name), "utf8"),
            ]),
        ),
    );

    return {
        globs: ["README.md", "docs/**/*.md", "fixtures/audio/README.md"],
        noInlineConfig: true,
        config: {
            default: true,
            MD013: {
                line_length: 100,
                strict: true,
                code_blocks: false,
                tables: true,
            },
            MD024: { siblings_only: true },
            MD033: false,
            MD060: { style: "aligned" },
        },
        customRules: createDocumentationRules({
            root,
            graph,
            parents,
            frozen: history.files,
        }),
        overrides: [
            {
                filter: Object.keys(history.files),
                combine: "replace",
                config: { default: false, DOC004: true },
            },
        ],
    };
}
