import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { inspectCoreDependencies } from "../support/core-dependency-inspection.js";

const projectDirectory = fileURLToPath(new URL("../../", import.meta.url));
const coreDirectory = resolve(projectDirectory, "src/core");

function coreCompilerOptions(): ts.CompilerOptions {
    const configPath = resolve(projectDirectory, "tsconfig.core.json");
    const config = ts.readConfigFile(configPath, ts.sys.readFile);

    if (config.error) {
        throw new Error(
            ts.flattenDiagnosticMessageText(config.error.messageText, "\n"),
        );
    }

    const parsed = ts.parseJsonConfigFileContent(
        config.config,
        ts.sys,
        dirname(configPath),
        undefined,
        configPath,
    );

    if (parsed.errors.length > 0) {
        throw new Error(
            parsed.errors
                .map((error) =>
                    ts.flattenDiagnosticMessageText(error.messageText, "\n"),
                )
                .join("\n"),
        );
    }

    return parsed.options;
}

describe("core boundaries", () => {
    it("should_keep_core_dependencies_inside_core", () => {
        //given
        const options = coreCompilerOptions();

        //when
        const violations = inspectCoreDependencies(coreDirectory, options);

        //then
        expect(violations).toEqual([]);
    });

    it("should_reject_node_globals_when_checking_core", () => {
        //given
        const options = coreCompilerOptions();
        const fixturePath = resolve(coreDirectory, "platform-global-probe.ts");
        const fixture = "export const platformVersion = process.version;";
        const host = ts.createCompilerHost(options);
        const readSource = host.getSourceFile.bind(host);
        const fileExists = host.fileExists.bind(host);

        host.fileExists = (fileName) =>
            resolve(fileName) === fixturePath || fileExists(fileName);
        host.getSourceFile = (
            fileName,
            languageVersion,
            onError,
            shouldCreateNewSourceFile,
        ) => {
            if (resolve(fileName) === fixturePath) {
                return ts.createSourceFile(
                    fileName,
                    fixture,
                    languageVersion,
                    true,
                );
            }

            return readSource(
                fileName,
                languageVersion,
                onError,
                shouldCreateNewSourceFile,
            );
        };

        //when
        const program = ts.createProgram([fixturePath], options, host);
        const diagnostics = ts
            .getPreEmitDiagnostics(program)
            .filter(
                (diagnostic) =>
                    diagnostic.file &&
                    resolve(diagnostic.file.fileName) === fixturePath,
            );

        //then
        expect(
            diagnostics.some((diagnostic) =>
                ts
                    .flattenDiagnosticMessageText(diagnostic.messageText, "\n")
                    .includes("Cannot find name 'process'"),
            ),
        ).toBe(true);
    });
});
