import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, onTestFinished } from "vitest";

const guard = new URL("../../scripts/local-access-links.mjs", import.meta.url);
const { checkRoot, checkTree } = await import(guard.href);

// Exercise link rejection even on hosts that forbid creating links.
function linkFixture(entry: string, target: string, count = 1) {
    const root = "checkout";
    const paths = [
        "apps",
        join("apps", "web"),
        "node_modules",
        join("node_modules", "@discord-music-bot"),
        entry,
    ].map((path) => join(root, path));

    return checkTree(root, {
        readdirSync(directory: string) {
            if (directory === join(root, entry)) {
                throw new Error("Followed link");
            }

            return paths
                .filter((path) => join(path, "..") === directory)
                .map((path) => basename(path));
        },
        lstatSync(path: string) {
            const leaf = path === join(root, entry);

            return {
                isSymbolicLink: () => leaf && count === 1,
                isDirectory: () => !leaf,
                isFile: () => leaf && count > 1,
                nlink: count,
            };
        },
        realpathSync: { native: () => target },
    });
}

describe("Windows access preflight", () => {
    const short = join("Users", "LISTEN~1");
    const full = join("Users", "Listener Account");
    const checkout = join(full, "Temp", "music access");

    it.each([
        ["short name", true, 1n, 2n, true],
        ["junction in parent", false, 1n, 2n, false],
        ["different volume", true, 9n, 2n, false],
        ["different directory", true, 1n, 8n, false],
        ["missing file ID", true, 1n, 0n, false],
    ] as const)(
        "should_validate_the_checkout_path_with_%s",
        (_, directory, dev, ino, allowed) => {
            //given
            const scanned: string[] = [];
            const files = {
                realpathSync: { native: () => checkout },
                lstatSync(path: string, options: { bigint: boolean }) {
                    expect(options.bigint).toBe(true);

                    return {
                        isDirectory: () => path !== short || directory,
                        dev: path === short ? dev : 1n,
                        ino: path === short ? ino : path === full ? 2n : 3n,
                    };
                },
                readdirSync(path: string) {
                    scanned.push(path);

                    return [];
                },
            };
            //when
            const result = checkRoot(
                join(short, "Temp", "music access"),
                files,
            );

            //then
            expect(result).toBe(allowed);
            expect(scanned).toEqual(allowed ? [checkout] : []);
        },
    );

    it("should_report_only_the_verdict_for_an_ordinary_checkout", () => {
        //given
        const root = mkdtempSync(join(tmpdir(), "music access "));

        onTestFinished(() => rmSync(root, { recursive: true, force: true }));
        writeFileSync(join(root, ".env"), "private-test-setting");
        //when
        const result = spawnSync(
            process.execPath,
            [fileURLToPath(guard), root],
            {
                encoding: "utf8",
                timeout: 5000,
            },
        );

        //then
        expect(result.status).toBe(0);
        expect(result.stdout).toBe("links-ok");
        expect(result.stderr).toBe("");
    });

    const workspace = join("node_modules", "@discord-music-bot", "web");
    const web = join("checkout", "apps", "web");

    it.each([
        [workspace, web, 1, true],
        [workspace, "another-checkout", 1, false],
        ["data", web, 1, false],
        [".env", "", 2, false],
    ] as const)(
        "should_check_%s_with_target_%s_and_link_count_%i",
        (entry, target, count, allowed) => {
            //when & then
            expect(linkFixture(entry, target, count)).toBe(allowed);
        },
    );
});
