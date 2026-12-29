import type { Page } from "playwright";

import { sessionRequest } from "./session-fixture.js";

// Start the approved fixture through the authenticated HTTP adapter.
// The production player only starts music selected by a listener.
export async function startFixtureTrack(page: Page) {
    await page.locator(".empty-player").waitFor();
    const status = await page.evaluate(async (input) => {
        const session = await fetch("/api/session");
        const { csrfToken } = await session.json();
        const result = await fetch(`/api/guilds/${input.guildId}/playback`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": csrfToken,
            },
            body: JSON.stringify({
                requestId: crypto.randomUUID(),
                voiceChannelId: input.voiceChannelId,
                trackReference: input.trackReference,
            }),
        });

        return result.status;
    }, sessionRequest);

    if (status !== 202) {
        throw new Error(`Fixture track request failed (${status}).`);
    }
}
