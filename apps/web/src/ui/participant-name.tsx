"use client";

import AccountAvatar from "@discordmusic/web/ui/account-avatar";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";

export default function ParticipantName({
    name,
    avatarUrl,
    className = "",
    onlyIfClipped = false,
}: {
    readonly name: string;
    readonly avatarUrl?: string | undefined;
    readonly className?: string;
    readonly onlyIfClipped?: boolean;
}) {
    return (
        <TooltipButton
            label={name}
            className={`participant-name ${className}`}
            overflowSelector={onlyIfClipped ? "bdi" : undefined}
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
