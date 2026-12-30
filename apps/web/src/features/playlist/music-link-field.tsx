import type { Ref } from "react";

import type { SourceMode } from "@discordmusic/web/api/playlist-preview";

export default function MusicLinkField({
    inputId,
    radioHint,
    inputRef,
    mode,
    url,
    caption,
    disabled,
    onChange,
}: {
    readonly inputId: string;
    readonly radioHint: string | undefined;
    readonly inputRef: Ref<HTMLInputElement>;
    readonly mode: SourceMode;
    readonly url: string;
    readonly caption: string | null;
    readonly disabled: boolean;
    readonly onChange: (value: string) => void;
}) {
    const captionId = `${inputId}-caption`;

    return (
        <div className="music-link">
            <input
                ref={inputRef}
                id={inputId}
                type="url"
                required
                maxLength={2048}
                value={url}
                disabled={disabled}
                aria-describedby={
                    [caption && captionId, radioHint]
                        .filter(Boolean)
                        .join(" ") || undefined
                }
                placeholder={
                    mode === "playlist"
                        ? "https://www.youtube.com/playlist?list=…"
                        : mode === "radio"
                          ? "https://www.youtube.com/playlist?list=RD…"
                          : "https://www.youtube.com/watch?v=…"
                }
                onChange={(event) => onChange(event.target.value)}
            />

            {caption && (
                <span id={captionId} className="music-link-caption">
                    <svg
                        viewBox="0 0 24 24"
                        width="18"
                        height="18"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        aria-hidden="true"
                        focusable="false"
                    >
                        <path d="m9 15 6-6M8 10l-3 3a4.25 4.25 0 0 0 6 6l3-3m-4-8 3-3a4.25 4.25 0 0 1 6 6l-3 3" />
                    </svg>
                    <span>{caption}</span>
                </span>
            )}
        </div>
    );
}
