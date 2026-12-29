"use client";

import { useEffect, useId, useRef } from "react";

import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { roomError, roomMessages } from "@discordmusic/web/i18n/room-messages";
import type { BrowserGuild } from "@discordmusic/web/api/auth";
import GuildIcon from "@discordmusic/web/features/room/guild-icon";
import ActionButton, { ActionIcon } from "@discordmusic/web/ui/action-button";
import TooltipButton from "@discordmusic/web/ui/tooltip-button";
import { useTextChannel } from "@discordmusic/web/features/room/hooks/use-text-channel";
import type { TextChannelActions } from "@discordmusic/web/features/room/hooks/use-text-channel";

interface ChannelActionProps {
    readonly guild: BrowserGuild;
    readonly open: (id: string) => void;
}

function inviteUrl(clientId: string, guildId: string) {
    // View Channel, Send Messages, Connect and Speak.
    const query = new URLSearchParams({
        client_id: clientId,
        scope: "bot",
        permissions: "3148800",
        guild_id: guildId,
        disable_guild_select: "true",
    });

    return `https://discord.com/oauth2/authorize?${query}`;
}

export function GuildSetup({ guild, open }: ChannelActionProps) {
    const { locale } = useLocale();

    const t = roomMessages[locale];

    return (
        <li className="room-node guild-setup">
            <GuildIcon name={guild.name} url={guild.iconUrl} />
            <div>
                <div className="room-node-name">{guild.name}</div>
                {guild.inviteClientId ? (
                    <a
                        href={inviteUrl(guild.inviteClientId, guild.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`${t.inviteTo} ${guild.name}`}
                    >
                        {t.invite}
                    </a>
                ) : (
                    <ChannelAction guild={guild} open={open} />
                )}
            </div>
        </li>
    );
}

export function ChannelAction({ guild, open }: ChannelActionProps) {
    const { locale } = useLocale();

    const t = roomMessages[locale];
    const issue = guild.textChannelIssue;

    if (!issue && !guild.setupRequired && !guild.canSetTextChannel) {
        return null;
    }

    return (
        <div className="text-channel-action">
            {issue ? (
                <span>{issue === "missing" ? t.missing : t.denied}</span>
            ) : (
                guild.setupRequired && <span>{t.required}</span>
            )}
            {guild.canSetTextChannel && (
                <TooltipButton
                    aria-haspopup="dialog"
                    label={`${t.channel} — ${guild.name}`}
                    tooltipContent={t.channel}
                    overflowSelector=".channel-action-label"
                    onClick={() => open(guild.id)}
                >
                    <ActionIcon kind="channel" />
                    <span className="channel-action-label">{t.channel}</span>
                </TooltipButton>
            )}
        </div>
    );
}

export function TextChannelDialog({
    guild,
    onClose,
    ...actions
}: TextChannelActions & {
    readonly guild: BrowserGuild;
    readonly onClose: () => void;
}) {
    const { locale } = useLocale();

    const dialog = useRef<HTMLDialogElement>(null);

    const title = useId();

    const { phase, selected, select, error, blocked, save, reload, data } =
        useTextChannel(guild.id, actions);

    useEffect(() => {
        const node = dialog.current!;

        node.showModal();

        return () => node.close();
    }, []);

    const t = roomMessages[locale];
    const saving = phase === "saving";
    const loading = phase === "loading";
    const message = loading
        ? t.loadingText
        : saving
          ? t.saving
          : error
            ? roomError(error, locale, true)
            : data?.fixed
              ? t.fixed
              : !data?.channels.length
                ? t.noText
                : data.unavailable
                  ? t.unavailable
                  : t.permissions;

    return (
        <dialog
            className="text-channel-dialog"
            ref={dialog}
            aria-labelledby={title}
            onCancel={(event) => {
                event.preventDefault();

                if (!saving) {
                    onClose();
                }
            }}
        >
            <div className="section-heading">
                <h2 id={title}>{t.channel}</h2>
                <ActionButton
                    kind="cancel"
                    label={t.close}
                    disabled={saving}
                    onClick={onClose}
                />
            </div>
            <div className="text-channel-body">
                <p className="text-channel-server">{guild.name}</p>
                <p>{t.about}</p>
                <label>
                    {t.text}
                    <select
                        value={selected}
                        disabled={
                            loading ||
                            saving ||
                            !data?.channels.length ||
                            data.fixed ||
                            Boolean(error)
                        }
                        onChange={(event) => select(event.target.value)}
                    >
                        <option value="" disabled>
                            {t.choose}
                        </option>
                        {data?.channels.map((item) => (
                            <option key={item.id} value={item.id}>
                                {item.category ? item.category + " / " : ""}#
                                {item.name}
                            </option>
                        ))}
                    </select>
                </label>
                <p role="status" data-busy={loading || saving}>
                    {message}
                </p>
            </div>
            <div className="text-channel-buttons">
                <ActionButton
                    label={t.reload}
                    kind="refresh"
                    onClick={reload}
                    disabled={loading || saving}
                />
                <ActionButton
                    label={t.save}
                    kind="confirm"
                    onClick={() => void save()}
                    disabled={blocked}
                />
            </div>
        </dialog>
    );
}
