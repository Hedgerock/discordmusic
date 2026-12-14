"use client";

import AccountAvatar from "@discordmusic/web/app/account-avatar";
import TooltipButton from "@discordmusic/web/app/tooltip-button";

export default function ParticipantName({
    name,
    avatarUrl,
    className = "",
}: {
    readonly name: string;
    readonly avatarUrl?: string | undefined;
    readonly className?: string;
}) {
    return (
        <TooltipButton
            label={name}
            className={`participant-name ${className}`}
            tooltipClassName="participant-tooltip"
            tooltipContent={
                <>
                    <AccountAvatar name={name} url={avatarUrl} />
                    <bdi>{name}</bdi>
                </>
            }
        >
            <bdi>{name}</bdi>
        </TooltipButton>
    );
}
