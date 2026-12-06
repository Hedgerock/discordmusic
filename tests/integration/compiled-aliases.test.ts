import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

describe("compiled project source aliases", () => {
    it("should_load_the_real_compiled_application_when_node_has_no_alias_loader", async () => {
        //given
        const executable = pathToFileURL(
            resolve("dist/app/create-http-server.js"),
        ).href;
        const code =
            'const {createHttpServer}=await import(process.argv[1]);const server=createHttpServer({isReady:()=>true});if(typeof server.listen!=="function")throw new Error("Missing native server");server.close();console.log("compiled-aliases-ok");';
        //when
        const { stdout } = await promisify(execFile)(
            process.execPath,
            ["--input-type=module", "-e", code, executable],
            { windowsHide: true },
        );

        //then
        expect(stdout.trim()).toBe("compiled-aliases-ok");
        expect(
            await readFile(resolve("dist/app/create-http-server.js"), "utf8"),
        ).not.toContain("@discordmusic/");
    });
});
