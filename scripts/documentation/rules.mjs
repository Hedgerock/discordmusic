import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

export function normalizedHash(text) {
    return createHash("sha256")
        .update(text.replace(/\r\n/gu, "\n"))
        .digest("hex");
}

export function parentDocument(name, parents = {}) {
    if (name === "README.md") {
        return "docs/README.md";
    }

    if (parents[name]) {
        return parents[name];
    }

    if (name.startsWith("docs/decisions/records/")) {
        return "docs/decisions/README.md";
    }

    if (name === "fixtures/audio/README.md") {
        return "README.md";
    }

    const directory = path.posix.dirname(name);

    return name.endsWith("/README.md")
        ? path.posix.join(path.posix.dirname(directory), "README.md")
        : `${directory}/README.md`;
}

function localTarget(name, href) {
    if (/^[a-z][a-z0-9+.-]*:/iu.test(href) || href.startsWith("//")) {
        return undefined;
    }

    const [pathname, fragment] = href.split("#", 2);
    const decoded = decodeURIComponent(pathname);
    const file = decoded
        ? path.posix.normalize(
              path.posix.join(path.posix.dirname(name), decoded),
          )
        : name;

    if (decoded.startsWith("/") || file === ".." || file.startsWith("../")) {
        throw new Error("Local links must stay inside the repository");
    }

    return {
        file,
        anchor:
            fragment === undefined ? undefined : decodeURIComponent(fragment),
    };
}

function existsWithExactCase(root, name) {
    let directory = root;

    for (const part of name.split("/")) {
        if (!existsSync(directory) || !readdirSync(directory).includes(part)) {
            return false;
        }

        directory = path.join(directory, part);
    }

    return true;
}

export function createDocumentationRules({
    root,
    graph,
    parents = {},
    frozen = {},
}) {
    const relative = (name) =>
        path.relative(root, path.resolve(root, name)).split(path.sep).join("/");
    const targets = new Map();

    function linksTo(name, target, maximumLine = Infinity) {
        return graph.get(name)?.links.some((link) => {
            try {
                return (
                    link.line <= maximumLine &&
                    localTarget(name, link.href)?.file === target
                );
            } catch {
                return false;
            }
        });
    }

    return [
        {
            names: ["DOC001", "documentation-size"],
            description:
                "Documentation files contain at most 300 physical lines",
            tags: ["project"],
            parser: "none",
            function(params, onError) {
                const text = graph.get(relative(params.name)).text;
                const count =
                    text.split(/\r?\n/u).length - (text.endsWith("\n") ? 1 : 0);

                if (count > 300) {
                    onError({
                        lineNumber: 301,
                        detail: `${count} lines; maximum 300`,
                    });
                }
            },
        },
        {
            names: ["DOC002", "documentation-navigation"],
            description:
                "Documentation has parent navigation and valid local links",
            tags: ["project"],
            parser: "none",
            function(params, onError) {
                const name = relative(params.name);
                const parent = parentDocument(name, parents);

                if (!linksTo(name, parent, 10)) {
                    onError({
                        lineNumber: 1,
                        detail: `Add a parent link within the first 10 lines: ${parent}`,
                    });
                }

                if (!linksTo(parent, name)) {
                    onError({
                        lineNumber: 1,
                        detail: `Parent index must link to this document: ${parent}`,
                    });
                }

                for (const link of graph.get(name)?.links ?? []) {
                    try {
                        const target = localTarget(name, link.href);

                        if (!target) {
                            continue;
                        }

                        if (!targets.has(target.file)) {
                            targets.set(
                                target.file,
                                existsWithExactCase(root, target.file),
                            );
                        }

                        if (!targets.get(target.file)) {
                            onError({
                                lineNumber: link.line,
                                detail: `Missing local target or incorrect case: ${target.file}`,
                            });
                        } else if (
                            target.anchor &&
                            graph.has(target.file) &&
                            !graph.get(target.file).anchors.has(target.anchor)
                        ) {
                            onError({
                                lineNumber: link.line,
                                detail: `Missing heading: ${target.file}#${target.anchor}`,
                            });
                        }
                    } catch (error) {
                        onError({
                            lineNumber: link.line,
                            detail: error.message,
                        });
                    }
                }
            },
        },
        {
            names: ["DOC003", "documentation-paragraph"],
            description: "Prose paragraphs contain at most 800 characters",
            tags: ["project"],
            parser: "none",
            function(params, onError) {
                for (const paragraph of graph.get(relative(params.name))
                    ?.paragraphs ?? []) {
                    if (paragraph.length > 800) {
                        onError({
                            lineNumber: paragraph.line,
                            detail: `${paragraph.length} characters; maximum 800`,
                        });
                    }
                }
            },
        },
        {
            names: ["DOC004", "documentation-history"],
            description: "Recorded historical documents remain immutable",
            tags: ["project"],
            parser: "none",
            function(params, onError) {
                const name = relative(params.name);
                const expected = frozen[name];

                if (
                    expected &&
                    normalizedHash(graph.get(name).text) !== expected
                ) {
                    onError({
                        lineNumber: 1,
                        detail: "Historical content changed; publish a new ADR or report",
                    });
                }
            },
        },
    ];
}
