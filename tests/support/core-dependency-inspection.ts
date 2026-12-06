import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import ts from "typescript";

export interface CoreDependencyViolation {
    readonly file: string;
    readonly line: number;
    readonly column: number;
    readonly reference: string;
    readonly reason: "module" | "dynamic-load" | "environment-reference";
}

function isInsideCore(coreDirectory: string, fileName: string): boolean {
    const path = relative(resolve(coreDirectory), resolve(fileName));

    return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

export function inspectCoreSource(
    sourceFile: ts.SourceFile,
    coreDirectory: string,
    compilerOptions: ts.CompilerOptions,
    moduleHost: ts.ModuleResolutionHost = ts.sys,
): readonly CoreDependencyViolation[] {
    const violations: CoreDependencyViolation[] = [];

    function record(
        position: number,
        reference: string,
        reason: CoreDependencyViolation["reason"],
    ): void {
        const location = sourceFile.getLineAndCharacterOfPosition(position);

        violations.push({
            file: resolve(sourceFile.fileName),
            line: location.line + 1,
            column: location.character + 1,
            reference,
            reason,
        });
    }

    function checkModule(moduleName: string, position: number): void {
        const module = ts.resolveModuleName(
            moduleName,
            sourceFile.fileName,
            compilerOptions,
            moduleHost,
            undefined,
            undefined,
            ts.ModuleKind.ESNext,
        ).resolvedModule;

        if (
            !module ||
            module.isExternalLibraryImport ||
            !isInsideCore(coreDirectory, module.resolvedFileName)
        ) {
            record(position, moduleName, "module");
        }
    }

    for (const directive of [
        ...sourceFile.typeReferenceDirectives,
        ...sourceFile.libReferenceDirectives,
    ]) {
        record(directive.pos, directive.fileName, "environment-reference");
    }

    for (const directive of sourceFile.referencedFiles) {
        const target = resolve(
            dirname(sourceFile.fileName),
            directive.fileName,
        );

        if (
            !isInsideCore(coreDirectory, target) ||
            !moduleHost.fileExists(target)
        ) {
            record(directive.pos, directive.fileName, "module");
        }
    }

    function visit(node: ts.Node): void {
        if (
            (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier &&
            ts.isStringLiteral(node.moduleSpecifier)
        ) {
            checkModule(
                node.moduleSpecifier.text,
                node.moduleSpecifier.getStart(sourceFile),
            );
        }

        if (
            ts.isImportTypeNode(node) &&
            ts.isLiteralTypeNode(node.argument) &&
            ts.isStringLiteral(node.argument.literal)
        ) {
            checkModule(
                node.argument.literal.text,
                node.argument.literal.getStart(sourceFile),
            );
        }

        if (
            ts.isImportEqualsDeclaration(node) ||
            (ts.isCallExpression(node) &&
                (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                    (ts.isIdentifier(node.expression) &&
                        node.expression.text === "require")))
        ) {
            record(
                node.getStart(sourceFile),
                node.getText(sourceFile),
                "dynamic-load",
            );
        }

        ts.forEachChild(node, visit);
    }

    visit(sourceFile);

    return violations;
}

export function inspectCoreDependencies(
    coreDirectory: string,
    compilerOptions: ts.CompilerOptions,
): readonly CoreDependencyViolation[] {
    if (!ts.sys.directoryExists(coreDirectory)) {
        throw new Error("Core source directory is missing");
    }

    const sourceFiles = ts.sys
        .readDirectory(coreDirectory, [".ts", ".mts", ".cts", ".tsx"])
        .sort();

    if (sourceFiles.length === 0) {
        throw new Error("Core source files are missing");
    }

    return sourceFiles.flatMap((fileName) => {
        const text = ts.sys.readFile(fileName);

        if (text === undefined) {
            throw new Error(`Cannot read core source: ${fileName}`);
        }

        const source = ts.createSourceFile(
            fileName,
            text,
            ts.ScriptTarget.Latest,
            true,
        );

        return inspectCoreSource(source, coreDirectory, compilerOptions);
    });
}
