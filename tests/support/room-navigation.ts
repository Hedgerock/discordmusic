import type { Page } from "playwright";

export async function selectGuild(page: Page, id: string) {
    const tree = page.getByLabel("Сервер", { exact: true });

    if (!id) {
        if (await tree.getAttribute("data-selected-guild")) {
            await page
                .getByRole("button", {
                    name: "Сбросить выбор комнаты",
                    exact: true,
                })
                .click();
        }

        return;
    }

    const node = tree.locator(`[data-guild-id="${id}"]`);

    if (
        (await node.getAttribute("aria-current")) === "true" &&
        (await node.getAttribute("aria-expanded")) === "true"
    ) {
        return;
    }

    await node.click();
}

export async function selectChannel(page: Page, id: string) {
    const group = page.getByLabel("Голосовой канал", { exact: true });

    if (!id) {
        if (await group.getAttribute("data-selected-channel")) {
            await page
                .getByRole("button", {
                    name: "Сбросить выбор канала",
                    exact: true,
                })
                .click();
        }

        return;
    }

    await group.locator(`[data-channel-id="${id}"]`).click();
}

export const longRoomName =
    "Музыкальная гостиная с очень длинным названием канала";

export async function expandRoomFixture(page: Page, neighbours = 0) {
    let revision = 0;

    await page.route("**/api/guilds", async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const guild = data.guilds[0];
        const [main, other] = guild.voice.channels;

        guild.name = `Большой музыкальный сервер со множеством каналов ${++revision}`;
        guild.canSetTextChannel = true;

        for (let index = 0; index < neighbours; index++) {
            data.guilds.unshift({
                id: String(6100 + index),
                name: `Студия ${index + 1}`,
            });
            data.guilds.push({
                id: String(7100 + index),
                name: `Музыка ${index + 1}`,
            });
        }

        guild.voice.channels = [
            ...(other ? [other] : []),
            ...Array.from({ length: 36 }, (_, index) => ({
                id: String(5000 + index),
                name: `${index + 1} · ${longRoomName}`,
                isCurrent: false,
            })),
            { ...main, name: longRoomName },
        ];
        await route.fulfill({ response, json: data });
    });
}

export async function selectedChannelVisible(page: Page) {
    return page.locator(".room-tree").evaluate((tree) => {
        const bounds = tree.getBoundingClientRect();
        const channels = tree
            .querySelector(".voice-channels")
            ?.getBoundingClientRect();
        const row = tree
            .querySelector('[data-channel-id][aria-pressed="true"]')
            ?.getBoundingClientRect();

        return Boolean(
            row &&
            row.height &&
            channels &&
            row.top >= Math.max(bounds.top, channels.top) - 1 &&
            row.bottom <= Math.min(bounds.bottom, channels.bottom) + 1,
        );
    });
}
