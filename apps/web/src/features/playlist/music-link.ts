import type { Locale } from "@discordmusic/web/i18n/locale";
import { playlistMessages } from "@discordmusic/web/i18n/playlist-messages";
import type {
    BrowserPlaylistPreview,
    SourceMode,
} from "@discordmusic/web/api/playlist-preview";

const youtubeHosts = new Set([
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
]);
const videoId = /^[\w-]{11}$/;

interface MusicLink {
    readonly mode: SourceMode;
    readonly id: string | null;
}

// A caption describes the link format. The server checks availability on submit.
export function readMusicLink(input: string, selected: SourceMode): MusicLink {
    const unknown = { mode: selected, id: null };
    let url: URL;

    try {
        url = new URL(input);
    } catch {
        return unknown;
    }

    const short = url.hostname === "youtu.be";
    const allowed = short
        ? /^\/[\w-]{11}$/.test(url.pathname)
        : youtubeHosts.has(url.hostname) &&
          ["/watch", "/playlist"].includes(url.pathname);

    if (url.protocol !== "https:" || !allowed) {
        return unknown;
    }

    const lists = url.searchParams.getAll("list");
    const videos = url.searchParams.getAll("v");
    const list = lists[0] ?? "";
    const mode =
        selected === "playlist" && list.startsWith("RD") ? "radio" : selected;
    const invalid = { mode, id: null };

    if (
        input.length > 2048 ||
        url.username ||
        url.password ||
        url.port ||
        url.hash ||
        lists.length > 1 ||
        videos.length > 1 ||
        (short && videos.length > 0)
    ) {
        return invalid;
    }

    if (mode === "playlist") {
        return { mode, id: /^[\w-]{10,128}$/.test(list) ? list : null };
    }

    const video = short ? url.pathname.slice(1) : (videos[0] ?? "");
    const sharedMix = url.pathname === "/playlist" && !videos.length;
    const watch = (short || url.pathname === "/watch") && videoId.test(video);

    if (mode === "track") {
        return { mode, id: watch ? video : null };
    }

    return {
        mode,
        id: (sharedMix || watch) && /^RD[\w-]{11}$/.test(list) ? list : null,
    };
}

export function musicLinkCaption(
    link: MusicLink,
    preview: BrowserPlaylistPreview | null,
    locale: Locale = "ru",
) {
    if (!link.id) {
        return null;
    }

    const label = `YouTube · ${playlistMessages[locale].modes[link.mode]}`;
    const item = preview?.items[0];

    if (
        link.mode === "track" &&
        preview?.kind === "track" &&
        item?.status === "admitted" &&
        item.videoId === link.id &&
        item.title.trim()
    ) {
        return `${label} · ${item.title}`;
    }

    return label;
}
