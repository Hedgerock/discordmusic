"use client";

import { useRef } from "react";

import { queueMessages } from "@discordmusic/web/i18n/queue-messages";
import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { playerMessages } from "@discordmusic/web/i18n/player-messages";
import EmptyPlayer from "@discordmusic/web/features/player/empty-player";
import { usePlaybackConnection } from "@discordmusic/web/features/player/hooks/use-playback-connection";
import {
    importReconciliation,
    usePlaybackCommands,
} from "@discordmusic/web/features/player/hooks/use-playback-commands";
import PlaybackProgress from "@discordmusic/web/features/player/playback-progress";
import {
    TrackArtist,
    TrackSource,
} from "@discordmusic/web/features/player/track-source";
import VideoStatistics from "@discordmusic/web/features/player/video-statistics";
import PlaybackStatus from "@discordmusic/web/features/player/playback-status";
import PlaybackControls from "@discordmusic/web/features/player/playback-controls";
import { playbackError } from "@discordmusic/web/api/playback";
import { hasActiveQueue } from "@discordmusic/web/features/queue/active-queue";
import QueueContributor from "@discordmusic/web/features/queue/queue-contributor";
import QueuePanel from "@discordmusic/web/features/queue/queue-panel";
import { WorkspaceOpening } from "@discordmusic/web/ui/workspace-opening";
import { OverflowText } from "@discordmusic/web/ui/tooltip-button";
import PlaylistPreviewPanel from "@discordmusic/web/features/playlist/playlist-preview-panel";
import VisualizationPanel from "@discordmusic/web/features/visualization/visualization-panel";
import type {
    BrowserChannel,
    BrowserSession,
} from "@discordmusic/web/api/auth";

export default function PlaybackPanel({
    session,
    guildId,
    channelId,
    channels,
    onAuthRequired,
    onInterruption,
}: {
    readonly session: BrowserSession;
    readonly guildId: string;
    readonly channelId: string;
    readonly channels: readonly BrowserChannel[];
    readonly onAuthRequired: () => void;
    readonly onInterruption: (lost: boolean) => void;
}) {
    const { locale } = useLocale();

    const linkInput = useRef<HTMLInputElement>(null);

    const { features, clock, snapshot, connection, message, control } =
        usePlaybackConnection(
            guildId,
            channelId,
            session.csrfToken,
            onAuthRequired,
            onInterruption,
        );

    const t = playerMessages[locale];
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
                ? t.joinRoom(roomName)
                : t.joinBot
            : "";
    const selected = snapshot?.track ?? null;
    const empty =
        connection !== "loading" &&
        snapshot?.state === "idle" &&
        Boolean(channelId);

    const commands = usePlaybackCommands(control, {
        snapshot,
        channelId,
        csrfToken: session.csrfToken,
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
        <section className="playback-card" aria-labelledby="playback-heading">
            <h3 id="playback-heading" className="sr-only">
                {snapshot &&
                ["waiting", "completed", "stopped", "failed"].includes(
                    snapshot.state,
                )
                    ? t.last
                    : t.music}
            </h3>
            <div className="playback-layout">
                <div className="player-deck">
                    <VisualizationPanel feed={features} />
                    {empty ? (
                        <EmptyPlayer linkInput={linkInput} online={confirmed} />
                    ) : (
                        <>
                            <div className="track-summary">
                                {selected && (
                                    <>
                                        <div className="track-info">
                                            <OverflowText className="track-title">
                                                {selected.title}
                                            </OverflowText>
                                            <TrackArtist
                                                className="track-artist"
                                                track={selected}
                                            />
                                        </div>
                                        <TrackSource track={selected} />
                                        <div className="track-byline">
                                            <QueueContributor
                                                contributor={
                                                    snapshot?.currentAddedBy
                                                }
                                            />
                                            <VideoStatistics track={selected} />
                                        </div>
                                    </>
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
                                canControl={canControl}
                            />
                            <div
                                className="playback-feedback"
                                data-busy={pending}
                                role="status"
                                aria-live="polite"
                            >
                                {roomHint ? null : message ? (
                                    <p className="account-message">
                                        {typeof message === "string"
                                            ? t.feedback[message]
                                            : playbackError(
                                                  message.error,
                                                  locale,
                                              )}
                                    </p>
                                ) : (
                                    !channelId && <p>{t.join}</p>
                                )}
                            </div>
                        </>
                    )}
                </div>
                <div className="player-rail">
                    <aside
                        className="player-queue"
                        lang={locale}
                        aria-label={queueMessages[locale].region}
                    >
                        {connection !== "denied" && (
                            <PlaylistPreviewPanel
                                linkInput={linkInput}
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
                        )}
                        {snapshot && (
                            <QueuePanel
                                snapshot={snapshot}
                                online={confirmed}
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
