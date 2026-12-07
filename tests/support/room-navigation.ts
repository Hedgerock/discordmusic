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
