import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sourceRoots = [
    [resolve(root, "apps/web/src"), "@discordmusic/web/"],
    [resolve(root, "src"), "@discordmusic/"],
];

function hookCall(expression) {
    if (!expression || expression.type !== "CallExpression") {
        return false;
    }

    const callee = expression.callee;
    const name =
        callee.type === "Identifier"
            ? callee.name
            : callee.type === "MemberExpression" &&
                !callee.computed &&
                callee.property.type === "Identifier"
              ? callee.property.name
              : "";

    return /^use(?:[A-Z0-9]|$)/.test(name);
}

function hookStatement(statement) {
    if (statement.type === "ExpressionStatement") {
        return hookCall(statement.expression);
    }

    return (
        statement.type === "VariableDeclaration" &&
        statement.declarations.some((declaration) => hookCall(declaration.init))
    );
}

const hooks = {
    meta: {
        type: "layout",
        fixable: "whitespace",
        schema: [],
        messages: {
            separate:
                "Separate each hook statement from its neighbouring statements with a blank line.",
        },
    },
    create(context) {
        function inspect(node) {
            for (let index = 1; index < node.body.length; index++) {
                const previous = node.body[index - 1];
                const current = node.body[index];

                if (!hookStatement(previous) && !hookStatement(current)) {
                    continue;
                }

                // A blank line among attached comments also counts as deliberate separation.
                const between = context.sourceCode.text.slice(
                    previous.range[1],
                    current.range[0],
                );

                if (/\r?\n[\t ]*\r?\n/.test(between)) {
                    continue;
                }

                context.report({
                    node: current,
                    messageId: "separate",
                    fix(fixer) {
                        const trailing = context.sourceCode
                            .getCommentsAfter(previous)
                            .filter(
                                (comment) =>
                                    comment.loc.start.line ===
                                    previous.loc.end.line,
                            )
                            .at(-1);

                        return fixer.insertTextAfter(
                            trailing ?? previous,
                            "\n",
                        );
                    },
                });
            }
        }

        return { Program: inspect, BlockStatement: inspect };
    },
};

const aliases = {
    meta: {
        type: "suggestion",
        fixable: "code",
        schema: [],
        messages: { canonical: "Use the project source alias {{alias}}." },
    },
    create(context) {
        function inspect(source) {
            if (
                !source ||
                typeof source.value !== "string" ||
                !source.value.startsWith(".")
            ) {
                return;
            }

            const target = resolve(dirname(context.filename), source.value);

            for (const [directory, prefix] of sourceRoots) {
                const remainder = relative(directory, target);

                if (
                    !remainder ||
                    remainder === ".." ||
                    remainder.startsWith(`..${sep}`) ||
                    /^[A-Za-z]:/.test(remainder)
                ) {
                    continue;
                }

                const alias = prefix + remainder.split(sep).join("/");

                context.report({
                    node: source,
                    messageId: "canonical",
                    data: { alias },
                    fix: (fixer) =>
                        fixer.replaceText(source, JSON.stringify(alias)),
                });

                return;
            }
        }

        return {
            ImportDeclaration: (node) => inspect(node.source),
            ExportNamedDeclaration: (node) => inspect(node.source),
            ExportAllDeclaration: (node) => inspect(node.source),
            ImportExpression: (node) => inspect(node.source),
        };
    },
};

const imports = {
    meta: {
        type: "layout",
        fixable: "code",
        schema: [],
        messages: {
            ordered:
                "Group imports as Node.js, dependencies, then project modules; preserve local order and side-effect barriers.",
        },
    },
    create(context) {
        const code = context.sourceCode;
        const group = (node) =>
            node.source.value.startsWith("node:")
                ? 0
                : /^(?:\.|@discordmusic\/)/.test(node.source.value)
                  ? 2
                  : 1;

        function inspect(nodes) {
            if (!nodes.length) {
                return;
            }

            const sorted = [...nodes].sort(
                (a, b) =>
                    group(a) - group(b) ||
                    (group(a) === 2
                        ? 0
                        : a.source.value.localeCompare(b.source.value, "en", {
                              sensitivity: "base",
                          })),
            );
            const text = sorted
                .map((node, index) => {
                    if (!index) {
                        return code.getText(node);
                    }

                    const previous = sorted[index - 1];
                    const originalGap = code.text.slice(
                        previous.range[1],
                        node.range[0],
                    );
                    const gap =
                        group(previous) !== group(node)
                            ? "\n\n"
                            : group(node) === 2 &&
                                nodes.indexOf(node) ===
                                    nodes.indexOf(previous) + 1 &&
                                /^\s*$/.test(originalGap) &&
                                originalGap.includes("\n")
                              ? originalGap
                              : "\n";

                    return gap + code.getText(node);
                })
                .join("");
            const range = [nodes[0].range[0], nodes.at(-1).range[1]];

            if (code.text.slice(...range) === text) {
                return;
            }

            context.report({
                node: nodes[0],
                messageId: "ordered",
                fix: (fixer) => fixer.replaceTextRange(range, text),
            });
        }

        return {
            Program(node) {
                let partition = [];

                for (const statement of node.body) {
                    const barrier =
                        statement.type !== "ImportDeclaration" ||
                        !statement.specifiers.length ||
                        code.getCommentsBefore(statement).length ||
                        code.getCommentsAfter(statement).length;

                    if (barrier) {
                        inspect(partition);
                        partition = [];
                    } else {
                        partition.push(statement);
                    }
                }

                inspect(partition);
            },
        };
    },
};

export default {
    rules: {
        "hook-spacing": hooks,
        "source-aliases": aliases,
        "import-groups": imports,
    },
};
