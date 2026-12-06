import { dirname, resolve, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import {
    inspectCoreDependencies,
    inspectCoreSource,
} from "../support/core-dependency-inspection.js";

const coreDirectory = resolve("virtual-core-boundary-fixture/core");
const sourcePath = resolve(coreDirectory, "example.ts");
const compilerOptions: ts.CompilerOptions = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
};

function inspect(sourceText: string) {
    const files = new Map([
        [sourcePath, sourceText],
        [resolve(coreDirectory, "local.ts"), "export interface Local {}"],
        [
            resolve(coreDirectory, "../app/app.ts"),
            "export interface External {}",
        ],
        [
            resolve(coreDirectory, "../adapters/adapter.ts"),
            "export interface External {}",
        ],
        [
            resolve(coreDirectory, "node_modules/nested-external/index.d.ts"),
            "export interface External {}",
        ],
    ]);
    const host: ts.ModuleResolutionHost = {
        fileExists: (fileName) => files.has(resolve(fileName)),
        readFile: (fileName) => files.get(resolve(fileName)),
        directoryExists: (directory) => {
            const prefix = resolve(directory) + sep;

            return [...files.keys()].some((fileName) =>
                fileName.startsWith(prefix),
            );
        },
    };
    const sourceFile = ts.createSourceFile(
        sourcePath,
        sourceText,
        ts.ScriptTarget.Latest,
        true,
    );

    return inspectCoreSource(sourceFile, coreDirectory, compilerOptions, host);
}

describe("core dependency inspection", () => {
    it("should_allow_dependencies_when_they_resolve_inside_core", () => {
        //given
        const source = [
            "import type { Local } from './local.js';",
            "export type { Local } from './local.js';",
            "type LocalReference = import('./local.js').Local;",
        ].join("\n");

        //when
        const violations = inspect(source);

        //then
        expect(violations).toEqual([]);
    });

    it.each([
        {
            label: "type_import_targets_app",
            source: "import type { External } from '../app/app.js';",
            reason: "module",
        },
        {
            label: "runtime_import_targets_adapter",
            source: "import { External } from '../adapters/adapter.js';",
            reason: "module",
        },
        {
            label: "type_reexport_targets_app",
            source: "export type { External } from '../app/app.js';",
            reason: "module",
        },
        {
            label: "import_type_targets_adapter",
            source: "type ExternalReference = import('../adapters/adapter.js').External;",
            reason: "module",
        },
        {
            label: "import_targets_node_api",
            source: "import { readFile } from 'node:fs';",
            reason: "module",
        },
        {
            label: "import_targets_external_package",
            source: "import { describe } from 'vitest';",
            reason: "module",
        },
        {
            label: "external_package_is_located_inside_core",
            source: "import type { External } from 'nested-external';",
            reason: "module",
        },
        {
            label: "local_module_cannot_be_resolved",
            source: "import './missing.js';",
            reason: "module",
        },
        {
            label: "dynamic_import_is_used",
            source: "void import('./local.js');",
            reason: "dynamic-load",
        },
        {
            label: "require_is_used",
            source: "require('./local.js');",
            reason: "dynamic-load",
        },
        {
            label: "import_equals_is_used",
            source: "import external = require('../app/app.js');",
            reason: "dynamic-load",
        },
        {
            label: "node_types_are_referenced",
            source: '/// <reference types="node" />',
            reason: "environment-reference",
        },
        {
            label: "platform_library_is_referenced",
            source: '/// <reference lib="dom" />',
            reason: "environment-reference",
        },
        {
            label: "reference_path_targets_app",
            source: '/// <reference path="../app/app.ts" />',
            reason: "module",
        },
    ])("should_report_violation_when_$label", ({ source, reason }) => {
        //given
        const sourceText = source;

        //when
        const violations = inspect(sourceText);

        //then
        expect(violations).toHaveLength(1);
        expect(violations[0]).toMatchObject({
            file: sourcePath,
            reason,
            line: 1,
        });
    });

    it("should_fail_when_core_source_directory_is_missing", () => {
        //given
        const missingDirectory = resolve(
            dirname(coreDirectory),
            "missing-core",
        );

        //when & then
        expect(() =>
            inspectCoreDependencies(missingDirectory, compilerOptions),
        ).toThrow("Core source directory is missing");
    });

    it("should_fail_when_core_source_directory_is_empty", () => {
        //given
        const directoryExists = vi
            .spyOn(ts.sys, "directoryExists")
            .mockReturnValue(true);
        const readDirectory = vi
            .spyOn(ts.sys, "readDirectory")
            .mockReturnValue([]);

        try {
            //when & then
            expect(() =>
                inspectCoreDependencies(coreDirectory, compilerOptions),
            ).toThrow("Core source files are missing");
        } finally {
            directoryExists.mockRestore();
            readDirectory.mockRestore();
        }
    });
});
