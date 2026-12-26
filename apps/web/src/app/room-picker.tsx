"use client";

import { useEffect, useState } from "react";

import { useChannelDialog } from "@discordmusic/web/hooks/use-text-channel";

import {
    ChannelAction,
    GuildSetup,
    TextChannelDialog,
} from "@discordmusic/web/app/text-channel-dialog";
import GuildIcon from "@discordmusic/web/app/guild-icon";
import ActionButton, { ActionIcon } from "@discordmusic/web/app/action-button";
import { playableGuild } from "@discordmusic/web/lib/auth";
import type { BrowserChannel, BrowserGuild } from "@discordmusic/web/lib/auth";

function VoiceChannels({
    channels,
    channelId,
    channelsState,
    channelsError,
    disabled,
    retryDisabled,
    onChannel,
    onRetry,
}: {
    readonly channels: readonly BrowserChannel[];
    readonly channelId: string;
    readonly channelsState: "idle" | "loading" | "ready" | "failed";
    readonly channelsError: string;
    readonly disabled: boolean;
    readonly retryDisabled: boolean;
    readonly onChannel: (id: string) => void;
    readonly onRetry: () => void;
}) {
    return (
        <>
            {channelsState === "loading" && (
                <p role="status">Получаем голосовые каналы…</p>
            )}
            {channelsState === "failed" && (
                <div role="status">
                    <p>Не удалось получить каналы. Обновите доступ.</p>
                    {channelsError && <p>{channelsError}</p>}
                    <ActionButton
                        label="Повторить загрузку каналов"
                        kind="refresh"
                        disabled={retryDisabled}
                        onClick={onRetry}
                    />
                </div>
            )}
            {channelsState === "ready" &&
                (channels.length === 0 ? (
                    <p>Доступных голосовых каналов нет.</p>
                ) : (
                    <div
                        role="group"
                        aria-label="Голосовой канал"
                        data-selected-channel={channelId}
                    >
                        <div className="channel-tools">
                            <span>Голосовые каналы</span>
                            <ActionButton
                                label="Сбросить выбор канала"
                                kind="reset"
                                className="room-reset"
                                disabled={disabled || !channelId}
                                onClick={() => onChannel("")}
                            />
                        </div>
                        <ul>
                            {channels.map((channel) => (
                                <li key={channel.id}>
                                    <button
                                        type="button"
                                        className="room-node channel-node"
                                        data-channel-id={channel.id}
                                        aria-label={`Голосовой канал: ${channel.name}`}
                                        aria-pressed={channelId === channel.id}
                                        disabled={disabled}
                                        onClick={() => onChannel(channel.id)}
                                    >
                                        <ActionIcon kind="voice" />
                                        <span
                                            className="room-node-name"
                                            title={channel.name}
                                        >
                                            {channel.name}
                                            {channel.isCurrent && (
                                                <small>Вы здесь</small>
                                            )}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                ))}
        </>
    );
}
export default function RoomPicker({
    csrfToken,
    watching,
    onRefresh,
    guilds,
    channels,
    guildId,
    channelId,
    guildsState,
    channelsState,
    accessError,
    channelsError,
    disabled,
    retryDisabled,
    onGuild,
    onChannel,
    onRetry,
}: {
    readonly csrfToken: string;
    readonly watching: boolean;
    readonly onRefresh: () => void;
    readonly guilds: readonly BrowserGuild[];
    readonly channels: readonly BrowserChannel[];
    readonly guildId: string;
    readonly channelId: string;
    readonly guildsState: "loading" | "ready" | "failed";
    readonly channelsState: "idle" | "loading" | "ready" | "failed";
    readonly accessError: string;
    readonly channelsError: string;
    readonly disabled: boolean;
    readonly retryDisabled: boolean;
    readonly onGuild: (id: string) => void;
    readonly onChannel: (id: string) => void;
    readonly onRetry: () => void;
}) {
    const [collapsed, setCollapsed] = useState("");

    const { target, saved, open, close, confirm } = useChannelDialog(
        guilds,
        disabled,
    );

    const expanded = collapsed === guildId ? "" : guildId;

    useEffect(() => {
        if (guildsState === "loading") {
            setCollapsed("");
        }
    }, [guildsState]);

    return (
        <div className="room-access">
            <div className="section-heading">
                <h3>Серверы и каналы</h3>
                <ActionButton
                    label="Сбросить выбор комнаты"
                    kind="reset"
                    className="room-reset"
                    disabled={disabled || !guildId}
                    onClick={() => {
                        onGuild("");
                        setCollapsed("");
                    }}
                />
            </div>
            <div
                className="room-access-status"
                data-busy={guildsState === "loading"}
                role="status"
                aria-live="polite"
            >
                {guildsState === "loading" && (
                    <p>Получаем доступные серверы…</p>
                )}
                {guildsState === "failed" && (
                    <>
                        <p>Не удалось обновить доступ. Попробуйте ещё раз.</p>
                        {accessError && <p>{accessError}</p>}
                    </>
                )}
                {guildsState === "ready" && !guilds.length && (
                    <p>Доступных серверов пока нет.</p>
                )}
            </div>
            <nav className="room-tree" aria-label="Комнаты Discord">
                {guildsState === "ready" && guilds.length > 0 && (
                    <ul aria-label="Сервер" data-selected-guild={guildId}>
                        {guilds.filter(playableGuild).map((guild) => (
                            <li key={guild.id}>
                                <button
                                    type="button"
                                    className="room-node guild-node"
                                    data-guild-id={guild.id}
                                    aria-label={`Сервер: ${guild.name}`}
                                    aria-expanded={expanded === guild.id}
                                    aria-controls={`room-channels-${guild.id}`}
                                    aria-current={
                                        guild.id === guildId
                                            ? "true"
                                            : undefined
                                    }
                                    disabled={disabled}
                                    onClick={() => {
                                        if (guild.id !== guildId) {
                                            onGuild(guild.id);
                                            setCollapsed("");
                                        } else {
                                            setCollapsed((value) =>
                                                value === guild.id
                                                    ? ""
                                                    : guild.id,
                                            );
                                        }
                                    }}
                                >
                                    <span
                                        className="room-chevron"
                                        aria-hidden="true"
                                    >
                                        <ActionIcon kind="chevron" />
                                    </span>
                                    <GuildIcon
                                        name={guild.name}
                                        url={guild.iconUrl}
                                    />
                                    <span
                                        className="room-node-name"
                                        title={guild.name}
                                    >
                                        {guild.name}
                                    </span>
                                </button>
                                <div
                                    id={`room-channels-${guild.id}`}
                                    hidden={expanded !== guild.id}
                                    className="room-children"
                                >
                                    <ChannelAction guild={guild} open={open} />
                                    {guild.id === guildId && (
                                        <VoiceChannels
                                            channels={channels}
                                            channelId={channelId}
                                            channelsState={channelsState}
                                            channelsError={channelsError}
                                            disabled={disabled}
                                            retryDisabled={retryDisabled}
                                            onChannel={onChannel}
                                            onRetry={onRetry}
                                        />
                                    )}
                                </div>
                            </li>
                        ))}
                        {guilds
                            .filter((guild) => !playableGuild(guild))
                            .map((guild) => (
                                <GuildSetup
                                    key={guild.id}
                                    guild={guild}
                                    open={open}
                                />
                            ))}
                    </ul>
                )}
            </nav>
            {target && !disabled && (
                <TextChannelDialog
                    key={target.id}
                    guild={target}
                    csrfToken={csrfToken}
                    onClose={close}
                    onRefresh={onRefresh}
                    onSaved={() => {
                        confirm(target.id);

                        if (!watching) {
                            onRefresh();
                        }
                    }}
                />
            )}
            <p className="room-access-hint" role="status">
                {saved &&
                guilds.some(
                    (item) => item.id === saved && !item.textChannelIssue,
                )
                    ? "Канал сообщений сохранён."
                    : "Если список не обновился, нажмите «Обновить доступ»."}
            </p>
        </div>
    );
}
