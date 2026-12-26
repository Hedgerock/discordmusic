"use client";

import { useEffect, useId, useRef } from "react";

import type { BrowserGuild } from "@discordmusic/web/lib/auth";
import GuildIcon from "@discordmusic/web/app/guild-icon";
import ActionButton from "@discordmusic/web/app/action-button";
import { useTextChannel } from "@discordmusic/web/hooks/use-text-channel";
import type { TextChannelActions } from "@discordmusic/web/hooks/use-text-channel";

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
    return (
        <li className="room-node guild-setup">
            <GuildIcon name={guild.name} url={guild.iconUrl} />
            <div>
                <div className="room-node-name" title={guild.name}>
                    {guild.name}
                </div>
                {guild.inviteClientId ? (
                    <a
                        href={inviteUrl(guild.inviteClientId, guild.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Добавить бота на сервер ${guild.name}`}
                    >
                        Добавить бота
                    </a>
                ) : (
                    <ChannelAction guild={guild} open={open} />
                )}
            </div>
        </li>
    );
}

export function ChannelAction({ guild, open }: ChannelActionProps) {
    const issue = guild.textChannelIssue;

    if (!issue && !guild.setupRequired && !guild.canSetTextChannel) {
        return null;
    }

    return (
        <div className="text-channel-action">
            {issue ? (
                <span>
                    {issue === "missing"
                        ? "Канал сообщений недоступен."
                        : "Бот не может отправлять сообщения."}
                </span>
            ) : (
                guild.setupRequired && <span>Требуется настройка</span>
            )}
            {guild.canSetTextChannel && (
                <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={`Канал сообщений — ${guild.name}`}
                    onClick={() => open(guild.id)}
                >
                    <span aria-hidden="true">#</span>{" "}
                    {guild.setupRequired
                        ? "Настроить канал"
                        : "Канал сообщений"}
                </button>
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
    const dialog = useRef<HTMLDialogElement>(null);

    const title = useId();

    const { phase, selected, select, error, blocked, save, reload, data } =
        useTextChannel(guild.id, actions);

    useEffect(() => {
        const node = dialog.current!;

        node.showModal();

        return () => node.close();
    }, []);

    const saving = phase === "saving";
    const loading = phase === "loading";
    const message = loading
        ? "Загружаем каналы…"
        : saving
          ? "Сохраняем канал…"
          : error ||
            (data?.fixed
                ? "Канал задан в конфигурации запуска. Для изменения через панель снимите привязку в настройках запуска."
                : !data?.channels.length
                  ? "Нет доступных каналов. Разрешите боту просмотр канала и отправку сообщений."
                  : data.unavailable
                    ? "Прежний канал недоступен. Выберите другой или восстановите права бота."
                    : "Боту нужны права на просмотр канала и отправку сообщений.");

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
                <h2 id={title}>Канал сообщений</h2>
                <ActionButton
                    kind="cancel"
                    label="Закрыть настройку канала"
                    disabled={saving}
                    onClick={onClose}
                />
            </div>
            <div className="text-channel-body">
                <p className="text-channel-server">{guild.name}</p>
                <p>
                    Здесь бот будет публиковать сведения о текущем треке и его
                    источнике.
                </p>
                <label>
                    Текстовый канал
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
                            Выберите канал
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
                <button
                    type="button"
                    onClick={reload}
                    disabled={loading || saving}
                >
                    Обновить список
                </button>
                <button
                    type="button"
                    onClick={() => void save()}
                    disabled={blocked}
                >
                    Сохранить
                </button>
            </div>
        </dialog>
    );
}
