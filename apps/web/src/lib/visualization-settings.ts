export interface VisualSettings {
    readonly view: "tunnel" | "ordinary";
    readonly color: string;
    readonly autoColor: boolean;
}
export const defaultVisualSettings: VisualSettings = Object.freeze({
    view: "tunnel",
    color: "#9fe7a2",
    autoColor: false,
});
export const visualStorageKey = "discord-music:visualization:v1";
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
export function parseVisualSettings(data: string | null): VisualSettings {
    try {
        if (!data || data.length > 256) {
            return defaultVisualSettings;
        }

        const value = JSON.parse(data) as Record<string, unknown> | null;

        if (
            !value ||
            Array.isArray(value) ||
            !["tunnel", "ordinary"].includes(String(value.view)) ||
            typeof value.color !== "string" ||
            !/^#[0-9a-f]{6}$/i.test(value.color) ||
            typeof value.autoColor !== "boolean"
        ) {
            return defaultVisualSettings;
        }

        return {
            view: value.view as VisualSettings["view"],
            color: value.color.toLowerCase(),
            autoColor: value.autoColor,
        };
    } catch {
        return defaultVisualSettings;
    }
}
export function loadVisualSettings(storage: Storage): VisualSettings {
    try {
        return parseVisualSettings(storage.getItem(visualStorageKey));
    } catch {
        return defaultVisualSettings;
    }
}
export function saveVisualSettings(
    storage: Storage,
    settings: VisualSettings,
): void {
    try {
        storage.setItem(
            visualStorageKey,
            JSON.stringify({
                view: settings.view,
                color: settings.color,
                autoColor: settings.autoColor,
            }),
        );
    } catch {
        /* The current tab retains its settings in memory. */
    }
}

export function visualCanvasSize(width: number, height: number, dpr: number) {
    if (!(width > 0) || !(height > 0) || !Number.isFinite(width + height)) {
        return { width: 1, height: 1 };
    }

    const scale = Math.min(
        Number.isFinite(dpr) && dpr > 0 ? dpr : 1,
        1.5,
        1280 / width,
        720 / height,
    );

    return {
        width: Math.max(1, Math.floor(width * scale)),
        height: Math.max(1, Math.floor(height * scale)),
    };
}
