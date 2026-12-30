"use client";

import { useLayoutEffect, useRef, useState } from "react";

import type {
    BrowserChannel,
    BrowserSession,
    BrowserVoicePeers,
} from "@discordmusic/web/api/auth";
import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { roomMessages } from "@discordmusic/web/i18n/room-messages";
import AccountAvatar from "@discordmusic/web/ui/account-avatar";
import { ActionIcon } from "@discordmusic/web/ui/action-button";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";

export interface VoicePeople {
    readonly user: BrowserSession["user"];
    readonly peers: BrowserVoicePeers | undefined;
}

// Only the occupied channel measures its available space. A scrollbar or
// zoom change can leave room for fewer faces than the server preview.
function useFaceSpace(channel: BrowserChannel) {
    const name = useRef<HTMLSpanElement>(null);

    const [space, setSpace] = useState({ width: 0, clipped: false });

    useLayoutEffect(() => {
        const element = name.current;

        if (!channel.isCurrent || !element) {
            return;
        }

        const measure = () => {
            const width = element.clientWidth;
            const clipped = element.scrollWidth > width;

            setSpace((prior) =>
                prior.width === width && prior.clipped === clipped
                    ? prior
                    : { width, clipped },
            );
        };
        const observer = new ResizeObserver(measure);

        observer.observe(element);
        measure();

        return () => observer.disconnect();
    }, [channel.isCurrent, channel.name]);

    return { name, ...space };
}

function faceCount(width: number, total: number) {
    // 22px self, 18px per overlapping face, plus room for the exact count.
    if (total <= 3 && width >= 24 + 18 * total) {
        return total;
    }

    const badge = 10 + String(total).length * 7.5;

    return Math.max(0, Math.min(3, Math.floor((width - 24 - badge) / 18)));
}

export default function VoiceChannel({
    channel,
    selected,
    user,
    peers,
    disabled,
    onChannel,
}: VoicePeople & {
    readonly channel: BrowserChannel;
    readonly selected: boolean;
    readonly disabled: boolean;
    readonly onChannel: (id: string) => void;
}) {
    const { locale } = useLocale();

    const { name, width, clipped } = useFaceSpace(channel);

    const t = roomMessages[locale];
    const current = channel.isCurrent;
    const room = current && peers?.channelId === channel.id ? peers : undefined;
    const total = room?.total ?? 0;
    const faces = room?.preview.slice(0, faceCount(width, total)) ?? [];
    const more = total - faces.length;
    const description = current
        ? [
              `${t.here} · ${user.displayName}`,
              ...faces.map((person) => person.displayName),
              ...(more ? [`+${more}`] : []),
          ].join(", ")
        : undefined;

    return (
        <TooltipButton
            className="room-node channel-node"
            data-channel-id={channel.id}
            label={`${t.voice}: ${channel.name}`}
            tooltipContent={
                current
                    ? clipped
                        ? `${channel.name} · ${description}`
                        : description
                    : channel.name
            }
            overflowSelector={current ? undefined : ".room-node-name"}
            aria-description={description}
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onChannel(channel.id)}
        >
            <ActionIcon kind="voice" />
            <span className="room-node-label">
                <span ref={name} className="room-node-name">
                    {channel.name}
                </span>
                {current && (
                    <span className="voice-faces" aria-hidden="true">
                        {[user, ...faces].map((person, index) => (
                            <AccountAvatar
                                key={`${index}-${person.avatarUrl ?? person.displayName}`}
                                name={Array.from(person.displayName)[0] ?? ""}
                                url={person.avatarUrl}
                            />
                        ))}
                        {more > 0 && (
                            <span className="voice-more">+{more}</span>
                        )}
                    </span>
                )}
            </span>
        </TooltipButton>
    );
}
