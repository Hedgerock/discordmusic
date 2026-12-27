"use client";

import { useState } from "react";

export default function AccountAvatar({
    name,
    url,
}: {
    readonly name: string;
    readonly url: string | undefined;
}) {
    const [failed, setFailed] = useState<string | null>(null);

    return (
        <span className="account-avatar" aria-hidden="true">
            <span>{Array.from(name).slice(0, 2).join("").toUpperCase()}</span>
            {url && failed !== url && (
                <img
                    src={url}
                    alt=""
                    width="48"
                    height="48"
                    referrerPolicy="no-referrer"
                    onError={() => setFailed(url)}
                />
            )}
        </span>
    );
}
