"use client";

import { useTrackCatalog } from "@discordmusic/web/hooks/use-track-catalog";
import { usePlaybackConnection } from "@discordmusic/web/hooks/use-playback-connection";
import {
    importReconciliation,
    usePlaybackCommands,
} from "@discordmusic/web/hooks/use-playback-commands";
import PlaybackProgress from "@discordmusic/web/app/playback-progress";
import PlaybackStatus from "@discordmusic/web/app/playback-status";
import PlaybackControls from "@discordmusic/web/app/playback-controls";
import { hasActiveQueue } from "@discordmusic/web/lib/automatic-import";
import QueueContributor from "@discordmusic/web/app/queue-contributor";
import QueuePanel from "@discordmusic/web/app/queue-panel";
import { WorkspaceOpening } from "@discordmusic/web/app/workspace-state";
import PlaylistPreviewPanel from "@discordmusic/web/app/playlist-preview-panel";
import VisualizationPanel from "@discordmusic/web/app/visualization-panel";
import type {
    BrowserChannel,
    BrowserSession,
} from "@discordmusic/web/lib/auth";

export default function PlaybackPanel({
    session,
    guildId,
    channelId,
    channels,
    onAuthRequired,
    onCheckService,
}: {
    readonly session: BrowserSession;
    readonly guildId: string;
    readonly channelId: string;
    readonly channels: readonly BrowserChannel[];
    readonly onAuthRequired: () => void;
    readonly onCheckService: () => void;
}) {
    const { catalog, catalogFailed } = useTrackCatalog(onAuthRequired);

    const { features, clock, snapshot, connection, message, control } =
        usePlaybackConnection(
            guildId,
            channelId,
            session.csrfToken,
            onAuthRequired,
            onCheckService,
        );

    const busy = hasActiveQueue(snapshot) || snapshot?.state === "stopping";
    const confirmed = connection === "live";
    const otherRoom = busy && channelId !== snapshot?.voiceChannelId;
    const canControl = confirmed && Boolean(channelId) && !otherRoom;
    const roomName = otherRoom
        ? channels.find((room) => room.id === snapshot?.voiceChannelId)?.name
        : undefined;
    const roomHint =
        confirmed && otherRoom
            ? roomName
                ? `Музыка играет в канале „${roomName}“. Подключитесь к нему для управления.`
                : "Для управления подключитесь к голосовому каналу бота."
            : "";
    const selected = snapshot && (snapshot.track ?? catalog);

    const commands = usePlaybackCommands(control, {
        snapshot,
        channelId,
        csrfToken: session.csrfToken,
        catalog,
        canControl,
        busy,
    });

    const { run, pending, canReplay, replay } = commands;
    const { reconcileBatch, reconcilePlaylistStart } =
        importReconciliation(control);

    if (!snapshot && connection === "loading") {
        return <WorkspaceOpening />;
    }

    return (
        <section
            className="playback-card"
            lang="ru"
            aria-labelledby="playback-heading"
        >
            <h3 id="playback-heading" className="sr-only">
                {snapshot &&
                ["waiting", "completed", "stopped", "failed"].includes(
                    snapshot.state,
                )
                    ? "Последний трек"
                    : "Музыка на сервере"}
            </h3>
            <div className="playback-layout">
                <div className="player-deck">
                    <VisualizationPanel feed={features} />
                    <div className="track-summary">
                        {selected && (
                            <>
                                <p
                                    className="track-title"
                                    title={selected.title}
                                >
                                    {selected.title}
                                </p>
                                <p
                                    className="track-artist"
                                    title={selected.artist}
                                >
                                    {selected.artist}
                                </p>
                                <details className="track-attribution">
                                    <summary>Источник и атрибуция</summary>
                                    <p>{selected.attribution}</p>
                                </details>
                                <QueueContributor
                                    contributor={snapshot?.currentAddedBy}
                                />
                            </>
                        )}
                        {catalogFailed && (
                            <p>
                                Каталог временно недоступен. Обновите доступ,
                                чтобы попробовать снова.
                            </p>
                        )}
                    </div>

                    <PlaybackStatus
                        snapshot={snapshot}
                        connection={connection}
                        roomHint={roomHint}
                    />
                    <PlaybackProgress
                        clock={clock}
                        selected={selected}
                        confirmed={confirmed}
                        playing={snapshot?.state === "playing"}
                    />
                    <PlaybackControls
                        commands={commands}
                        snapshot={snapshot}
                        busy={busy}
                        hasCatalog={Boolean(catalog)}
                        canControl={canControl}
                    />
                    <div
                        className="playback-feedback"
                        data-busy={pending}
                        role="status"
                        aria-live="polite"
                    >
                        {roomHint ? null : message ? (
                            <p className="account-message">{message}</p>
                        ) : (
                            !channelId && (
                                <p>
                                    Выберите голосовой канал и войдите в него в
                                    Discord.
                                </p>
                            )
                        )}
                    </div>
                </div>
                <div className="player-rail">
                    <aside
                        className="player-queue"
                        aria-label="Очередь и история"
                    >
                        <PlaylistPreviewPanel
                            key={`${guildId}:${channelId}:${session.csrfToken}`}
                            guildId={guildId}
                            csrfToken={session.csrfToken}
                            playback={snapshot}
                            online={canControl && !pending}
                            channelId={channelId}
                            onStartResult={reconcilePlaylistStart}
                            onQueueResult={reconcileBatch}
                            onAuthRequired={onAuthRequired}
                            canReplay={canReplay}
                            onReplay={replay}
                        />
                        {snapshot && (
                            <QueuePanel
                                snapshot={snapshot}
                                online={connection !== "offline"}
                                disabled={!canControl || pending}
                                onCommand={(operation) =>
                                    run("queue", operation)
                                }
                            />
                        )}
                    </aside>
                </div>
            </div>
        </section>
    );
}
