import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import ts from "typescript";

export interface WebViolation {
    readonly reference: string;
    readonly line: number;
}
export function inspectWebSource(
    source: ts.SourceFile,
    webSource: string,
    allowedPackages: readonly string[],
    host: ts.ModuleResolutionHost = ts.sys,
): readonly WebViolation[] {
    const violations: WebViolation[] = [];
    const localPath = (path: string) =>
        relative(resolve(webSource), resolve(path)).split(sep).join("/");
    const serverFile = localPath(source.fileName).startsWith("server/");
    const isServerRoute = (path: string) =>
        path === "app/auth/discord/callback/route.ts" ||
        path === "app/api/[...path]/route.ts";
    const routeFile = isServerRoute(localPath(source.fileName));
    const clientDirective = source.statements.some(
        (statement) =>
            ts.isExpressionStatement(statement) &&
            ts.isStringLiteral(statement.expression) &&
            statement.expression.text === "use client",
    );
    const guarded =
        serverFile &&
        !clientDirective &&
        source.statements.some(
            (statement) =>
                ts.isImportDeclaration(statement) &&
                ts.isStringLiteral(statement.moduleSpecifier) &&
                statement.moduleSpecifier.text === "server-only",
        );
    const inside = (target: string) => {
        const path = relative(resolve(webSource), resolve(target));

        return (
            path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)
        );
    };
    const record = (node: ts.Node, reference: string) =>
        violations.push({
            reference,
            line:
                source.getLineAndCharacterOfPosition(node.getStart(source))
                    .line + 1,
        });
    const check = (node: ts.Node, name: string) => {
        if (name === "server-only") {
            if (!guarded) {
                record(node, "server-only outside guarded server module");
            }

            return;
        }

        if (
            allowedPackages.some(
                (entry) => name === entry || name.startsWith(`${entry}/`),
            )
        ) {
            return;
        }

        if (
            (name.startsWith(".") || name.startsWith("@discordmusic/web/")) &&
            name.endsWith(".css")
        ) {
            const stylesheet = name.startsWith("@discordmusic/web/")
                ? resolve(webSource, name.slice("@discordmusic/web/".length))
                : resolve(dirname(source.fileName), name);

            if (inside(stylesheet) && host.fileExists(stylesheet)) {
                return;
            }
        }

        const module = ts.resolveModuleName(
            name,
            source.fileName,
            {
                module: ts.ModuleKind.ESNext,
                moduleResolution: ts.ModuleResolutionKind.Bundler,
                jsx: ts.JsxEmit.Preserve,
                paths: { "@discordmusic/web/*": [resolve(webSource, "*")] },
            },
            host,
        ).resolvedModule;

        if (
            module &&
            (localPath(module.resolvedFileName).startsWith("server/") ||
                isServerRoute(localPath(module.resolvedFileName))) &&
            !(guarded || (routeFile && !clientDirective))
        ) {
            record(node, "server import from browser module");
        }

        if (
            !module ||
            module.isExternalLibraryImport ||
            !inside(module.resolvedFileName)
        ) {
            record(node, name);
        }
    };
    const visit = (node: ts.Node) => {
        if (
            (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier &&
            ts.isStringLiteral(node.moduleSpecifier)
        ) {
            check(node.moduleSpecifier, node.moduleSpecifier.text);
        }

        if (
            ts.isImportTypeNode(node) &&
            ts.isLiteralTypeNode(node.argument) &&
            ts.isStringLiteral(node.argument.literal)
        ) {
            check(node.argument.literal, node.argument.literal.text);
        }

        if (
            ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword
        ) {
            const target = node.arguments[0];

            if (target && ts.isStringLiteral(target)) {
                check(target, target.text);
            } else {
                record(node, "computed import");
            }
        }

        if (ts.isImportEqualsDeclaration(node)) {
            record(node, "import equals");
        }

        if (
            ts.isIdentifier(node) &&
            [
                "process",
                "require",
                "Buffer",
                "__dirname",
                "__filename",
            ].includes(node.text)
        ) {
            if (!(node.text === "process" && guarded)) {
                record(node, node.text);
            }
        }

        ts.forEachChild(node, visit);
    };

    for (const directive of [
        ...source.typeReferenceDirectives,
        ...source.libReferenceDirectives,
        ...source.referencedFiles,
    ]) {
        violations.push({
            reference: directive.fileName,
            line: source.getLineAndCharacterOfPosition(directive.pos).line + 1,
        });
    }

    visit(source);

    if (serverFile && !guarded) {
        violations.push({ reference: "missing server-only guard", line: 1 });
    }

    if (routeFile && clientDirective) {
        violations.push({
            reference: "client directive on server route",
            line: 1,
        });
    }

    return violations;
}
