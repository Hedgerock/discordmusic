"use client";

import { useSessionAccess } from "@discordmusic/web/hooks/use-session-access";
import ActionButton from "@discordmusic/web/app/action-button";
import ParticipantName from "@discordmusic/web/app/participant-name";
import AccountAvatar from "@discordmusic/web/app/account-avatar";
import RoomPicker from "@discordmusic/web/app/room-picker";
import PlaybackPanel from "@discordmusic/web/app/playback-panel";
import {
    WorkspaceOpening,
    WorkspaceWelcome,
} from "@discordmusic/web/app/workspace-state";

export default function AuthPanel({
    onCheckService,
}: {
    readonly onCheckService: () => void;
}) {
    const { view, message, requestRefresh, directory, leave } =
        useSessionAccess();

    const {
        guildId,
        channelId,
        channels,
        guilds,
        guildsState,
        channelsState,
        channelsError,
        accessError,
        verifiedChannels,
    } = directory;
    const opening =
        view.kind === "loading" ||
        (view.kind === "authenticated" && directory.opening);
    const unavailable =
        view.kind === "unavailable" ||
        (view.kind === "authenticated" && guildsState === "failed");

    return (
        <section
            className="auth-card workspace"
            data-auth={view.kind}

            data-manual-room={directory.manual || undefined}
            aria-label="Плеер Discord"
        >
            <aside className="room-panel" aria-label="Комната Discord">
                <div className="room-panel-heading">
                    <span className="section-kicker">ПРОСЛУШИВАНИЕ</span>
                    <h2 id="account-heading">Ваша комната</h2>
                </div>
                {(view.kind === "authenticated" || view.kind === "ending") && (
                    <div className="account-profile">
                        <AccountAvatar
                            name={view.session.user.displayName}
                            url={view.session.user.avatarUrl}
                        />
                        <ParticipantName
                            name={view.session.user.displayName}
                            avatarUrl={view.session.user.avatarUrl}
                            className="account-name"
                        />
                    </div>
                )}
                <div
                    className="account-feedback"
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                >
                    {message && <p className="account-message">{message}</p>}
                    {view.kind === "unavailable" && (
                        <>
                            <p>Вход временно недоступен. Попробуйте позже.</p>
                            {accessError && <p>{accessError}</p>}
                        </>
                    )}
                    {view.kind === "anonymous" && !message && (
                        <p>
                            Войдите, чтобы увидеть доступные серверы и голосовые
                            каналы.
                        </p>
                    )}
                </div>
                {view.kind === "authenticated" || view.kind === "ending" ? (
                    <RoomPicker
                        csrfToken={view.session.csrfToken}
                        onRefresh={requestRefresh}
                        watching={Boolean(view.session.voiceRevision)}
                        guilds={guilds}
                        channels={channels}
                        guildId={guildId}
                        channelId={channelId}
                        guildsState={guildsState}
                        channelsState={channelsState}
                        accessError={accessError}
                        channelsError={channelsError}
                        disabled={view.kind === "ending"}
                        retryDisabled={
                            view.kind === "ending" || directory.validating
                        }
                        onGuild={directory.selectGuild}
                        onChannel={directory.selectChannel}
                        onRetry={directory.retry}
                    />
                ) : (
                    <div className="room-access-placeholder" />
                )}
                <div
                    className="account-controls"
                    aria-label="Действия аккаунта"
                >
                    {(view.kind === "authenticated" ||
                        view.kind === "ending") && (
                        <>
                            <ActionButton
                                label="Обновить доступ"
                                kind="refresh"
                                disabled={view.kind === "ending"}
                                onClick={requestRefresh}
                            />
                            <ActionButton
                                label={
                                    view.kind === "ending"
                                        ? "Выходим…"
                                        : "Выйти"
                                }
                                kind="logout"
                                disabled={view.kind === "ending"}
                                onClick={() => {
                                    void leave();
                                }}
                            />
                        </>
                    )}
                    {view.kind === "unavailable" && (
                        <ActionButton
                            label="Повторить проверку входа"
                            kind="refresh"
                            onClick={requestRefresh}
                        />
                    )}
                    {view.kind === "anonymous" && (
                        <a className="account-link" href="/auth/discord">
                            Войти через Discord{" "}
                            <span aria-hidden="true">↗</span>
                        </a>
                    )}
                </div>
            </aside>
            {view.kind === "authenticated" && guildId ? (
                <PlaybackPanel
                    key={`${view.session.csrfToken}:${guildId}`}
                    session={view.session}
                    guildId={guildId}
                    channels={verifiedChannels}
                    channelId={
                        verifiedChannels.some(
                            (channel) =>
                                channel.id === channelId && channel.isCurrent,
                        )
                            ? channelId
                            : ""
                    }
                    onAuthRequired={requestRefresh}
                    onCheckService={onCheckService}
                />
            ) : opening || view.kind === "ending" ? (
                <WorkspaceOpening />
            ) : (
                <WorkspaceWelcome
                    anonymous={view.kind === "anonymous"}
                    unavailable={unavailable}
                    guilds={guilds}
                />
            )}
        </section>
    );
}
