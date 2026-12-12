import { lint } from "markdownlint-cli2/markdownlint/promise";

function descendants(tokens) {
    const result = [];
    const visited = new Set();

    function visit(token) {
        if (visited.has(token)) {
            return;
        }

        visited.add(token);
        result.push(token);

        for (const child of token.children ?? []) {
            visit(child);
        }
    }

    for (const token of tokens) {
        visit(token);
    }

    return result;
}

function label(value) {
    return value.trim().replace(/\s+/gu, " ").toLowerCase();
}

function destination(token, definitions) {
    const nodes = descendants(token.children ?? []);
    const inline = nodes.find(
        (node) => node.type === "resourceDestinationString",
    );

    if (inline) {
        return inline.text;
    }

    const reference = nodes.find((node) => node.type === "referenceString");
    const text = nodes.find((node) => node.type === "labelText");

    return definitions.get(label(reference?.text ?? text?.text ?? ""));
}

function headings(tokens) {
    const anchors = new Set(["top"]);

    for (const token of tokens.filter((node) =>
        ["atxHeading", "setextHeading"].includes(node.type),
    )) {
        const content = descendants(token.children ?? []).find((node) =>
            ["atxHeadingText", "setextHeadingText"].includes(node.type),
        );
        const slug = descendants(content?.children ?? [])
            .filter((node) =>
                ["data", "codeTextData", "characterEscapeValue"].includes(
                    node.type,
                ),
            )
            .map((node) => node.text)
            .join("")
            .toLowerCase()
            .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
            .replace(/ /gu, "-");
        let unique = slug;
        let suffix = 0;

        while (anchors.has(unique)) {
            suffix += 1;
            unique = `${slug}-${suffix}`;
        }

        anchors.add(unique);
    }

    for (const token of tokens.filter((node) =>
        ["htmlFlow", "htmlText"].includes(node.type),
    )) {
        for (const match of token.text.matchAll(/\bid=["']([^"']+)["']/gu)) {
            anchors.add(match[1]);
        }
    }

    return anchors;
}

export async function parseDocuments(documents) {
    const graph = new Map();

    await lint({
        strings: Object.fromEntries(documents),
        config: { default: false, "documentation-capture": true },
        customRules: [
            {
                names: ["documentation-capture"],
                description:
                    "Collect documentation structure using the lint parser",
                tags: ["project"],
                parser: "micromark",
                function(params) {
                    const tokens = descendants(params.parsers.micromark.tokens);
                    const definitions = new Map();

                    for (const token of tokens.filter(
                        (node) => node.type === "definition",
                    )) {
                        const nodes = descendants(token.children ?? []);
                        const key = nodes.find(
                            (node) => node.type === "definitionLabelString",
                        );
                        const value = nodes.find(
                            (node) =>
                                node.type === "definitionDestinationString",
                        );

                        if (key && value) {
                            definitions.set(label(key.text), value.text);
                        }
                    }

                    graph.set(params.name, {
                        text: documents.get(params.name),
                        anchors: headings(tokens),
                        links: tokens
                            .filter((token) =>
                                ["link", "image"].includes(token.type),
                            )
                            .map((token) => ({
                                line: token.startLine,
                                href: destination(token, definitions),
                            }))
                            .filter((link) => link.href !== undefined),
                        paragraphs: tokens
                            .filter((token) => token.type === "paragraph")
                            .map((token) => ({
                                line: token.startLine,
                                length: token.text.replace(/\s+/gu, " ").length,
                            })),
                    });
                },
            },
        ],
    });

    return graph;
}
