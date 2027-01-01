import fs from "node:fs";
import { dirname, join, resolve } from "node:path";

// Windows can expand an 8.3 name anywhere in the temporary directory path.
// Check each differing ancestor: a junction can point to the same leaf.
function sameDirectoryPath(input, actual, files) {
    while (input.toLowerCase() !== actual.toLowerCase()) {
        const parent = dirname(input);
        const actualParent = dirname(actual);

        if (parent === input || actualParent === actual) {
            return false;
        }

        const left = files.lstatSync(input, { bigint: true });
        const right = files.lstatSync(actual, { bigint: true });

        if (
            !left.isDirectory() ||
            !right.isDirectory() ||
            left.ino === 0n ||
            left.ino !== right.ino ||
            left.dev !== right.dev
        ) {
            return false;
        }

        input = parent;
        actual = actualParent;
    }

    return true;
}

export function checkRoot(root, files = fs) {
    const actual = files.realpathSync.native(root);

    return sameDirectoryPath(root, actual, files) && checkTree(actual, files);
}

export function checkTree(root, files = fs) {
    const workspace = join(root, "node_modules", "@discord-music-bot", "web");
    const web = join(root, "apps", "web");
    const pending = [root];

    while (pending.length) {
        const directory = pending.pop();

        for (const name of files.readdirSync(directory)) {
            const path = join(directory, name);
            const entry = files.lstatSync(path);

            if (entry.isSymbolicLink()) {
                if (
                    path !== workspace ||
                    files.realpathSync.native(path) !== web ||
                    !files.lstatSync(web).isDirectory()
                ) {
                    return false;
                }
            } else if (entry.isDirectory()) {
                pending.push(path);
            } else if (!entry.isFile() || entry.nlink !== 1) {
                return false;
            }
        }
    }

    return true;
}

// File contents and paths must never enter the report.
if (import.meta.main) {
    try {
        if (checkRoot(resolve(process.argv[2]))) {
            process.stdout.write("links-ok");
        } else {
            process.exitCode = 1;
        }
    } catch {
        process.exitCode = 1;
    }
}
