"use client";

import { useState } from "react";

export default function GuildIcon({
    name,
    url,
}: {
    readonly name: string;
    readonly url: string | undefined;
}) {
    const [failed, setFailed] = useState<string | null>(null);

    return (
        <span className="guild-icon" aria-hidden="true">
            <span>{Array.from(name).slice(0, 2).join("").toUpperCase()}</span>
            {url && failed !== url && (
                <img
                    src={url}
                    alt=""
                    width="28"
                    height="28"
                    referrerPolicy="no-referrer"
                    onError={() => setFailed(url)}
                />
            )}
        </span>
    );
}
