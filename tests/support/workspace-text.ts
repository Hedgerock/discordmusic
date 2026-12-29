import type { Page } from "playwright";

export async function measureWorkspaceText(page: Page, scale: number) {
    return page.evaluate((factor) => {
        document.documentElement.style.fontSize = `${100 * factor}%`;

        const row = ".queue-scroll .queue-row";
        const element = (selector: string) =>
            document.querySelector<HTMLElement>(selector)!;
        const rect = (selector: string) =>
            element(selector).getBoundingClientRect();
        const contributor = rect(`${row} .queue-contributor`);
        const name = element(`${row} .participant-name`);
        const bounds = name.getBoundingClientRect();
        const groups = [
            ".topbar",
            ".source-mode-switch",
            ".playlist-preview",
            ".playlist-options",
            row,
            `${row} .queue-row-actions`,
            `${row} .queue-metadata`,
        ];
        const clipped = [
            ".shell",
            "main",
            ".player-queue",
            ".queue-scroll",
            ".source-heading",
            ...groups,
        ].filter((selector) => {
            const node = element(selector);

            return (
                node.scrollWidth > node.clientWidth + 1 ||
                (selector === ".source-heading" &&
                    node.scrollHeight > node.clientHeight + 1)
            );
        });
        const overlapping = groups.filter((selector) => {
            const boxes = [...element(selector).children]
                .filter((child) => !child.matches(".sr-only"))
                .map((child) => child.getBoundingClientRect());

            return boxes.some((a, index) =>
                boxes
                    .slice(index + 1)
                    .some(
                        (b) =>
                            Math.min(a.right, b.right) >
                                Math.max(a.left, b.left) + 1 &&
                            Math.min(a.bottom, b.bottom) >
                                Math.max(a.top, b.top) + 1,
                    ),
            );
        });

        return {
            titleSize: parseFloat(
                getComputedStyle(element(`${row} .queue-title`)).fontSize,
            ),
            visibleName:
                bounds.width >=
                    3 * parseFloat(getComputedStyle(name).fontSize) &&
                bounds.left >= contributor.left - 1 &&
                bounds.right <= contributor.right + 1,
            clipped,
            overlapping,
        };
    }, scale);
}
