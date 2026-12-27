import { readFile } from "node:fs/promises";

import ts from "typescript";

import type { VisualRenderer } from "@discordmusic/web/features/visualization/visualization-renderer.js";

declare global {
    interface Window {
        tunnelNativeTest: (canvas: HTMLCanvasElement) => VisualRenderer;
    }
}

/** Compile the real, dependency-free renderer for a native GPU boundary test. */
export async function browserRendererProbe() {
    const source = await readFile(
        new URL(
            "../../apps/web/src/features/visualization/visualization-renderer.ts",
            import.meta.url,
        ),
        "utf8",
    );

    return (
        ts.transpileModule(source, {
            compilerOptions: {
                target: ts.ScriptTarget.ES2023,
                module: ts.ModuleKind.ESNext,
            },
        }).outputText + "\nglobalThis.tunnelNativeTest = tunnelRenderer;"
    );
}
