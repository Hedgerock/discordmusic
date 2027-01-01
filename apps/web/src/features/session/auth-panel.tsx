"use client";

import { roomError } from "@discordmusic/web/i18n/room-messages";
import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { useSessionAccess } from "@discordmusic/web/features/session/hooks/use-session-access";
import ActionButton from "@discordmusic/web/ui/action-button";
import ParticipantName from "@discordmusic/web/ui/participant-name";
import AccountAvatar from "@discordmusic/web/ui/account-avatar";
import MusicMascot from "@discordmusic/web/ui/music-mascot";
import RoomPicker from "@discordmusic/web/features/room/room-picker";
import PlaybackPanel from "@discordmusic/web/features/player/playback-panel";
import { WorkspaceOpening } from "@discordmusic/web/ui/workspace-opening";
import { WorkspaceWelcome } from "@discordmusic/web/features/session/workspace-state";
import PlatformStatus from "@discordmusic/web/features/session/platform-status";
import YoutubeQuota from "@discordmusic/web/features/session/youtube-quota";

export default function AuthPanel({
    onInterruption,
}: {
    readonly onInterruption: (lost: boolean) => void;
}) {
    const { messages, locale } = useLocale();

    const { view, message, requestRefresh, directory, leave, peers } =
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
    const { account } = messages;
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
            aria-label={account.player}
        >
            <aside className="room-panel" aria-label={account.room}>
                <div className="room-panel-heading">
                    <span className="section-kicker">{account.listening}</span>
                    <h2 id="account-heading">{account.heading}</h2>
                    <MusicMascot mood="listening" />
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
                            onlyIfClipped
                        />
                        {view.kind === "authenticated" &&
                            view.session.canViewYoutubeQuota && (
                                <YoutubeQuota
                                    key={view.session.csrfToken}
                                    session={view.session}
                                    recheck={requestRefresh}
                                />
                            )}
                    </div>
                )}
                {view.kind === "authenticated" && (
                    <PlatformStatus
                        youtubeAccess={view.session.youtubeAccess}
                    />
                )}
                <div
                    className="account-feedback"
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                >
                    {message && (
                        <p className="account-message">
                            {messages.session[message]}
                        </p>
                    )}
                    {view.kind === "unavailable" && (
                        <>
                            <p>{messages.session.unavailable}</p>
                            {accessError && (
                                <p>{roomError(accessError, locale)}</p>
                            )}
                        </>
                    )}
                    {view.kind === "anonymous" && !message && (
                        <p>{account.hint}</p>
                    )}
                </div>
                {view.kind === "authenticated" || view.kind === "ending" ? (
                    <RoomPicker
                        user={view.session.user}
                        peers={peers}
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
                <div className="account-controls" aria-label={account.controls}>
                    {(view.kind === "authenticated" ||
                        view.kind === "ending") && (
                        <>
                            <ActionButton
                                label={account.refresh}
                                kind="refresh"
                                disabled={view.kind === "ending"}
                                onClick={requestRefresh}
                            />
                            <ActionButton
                                label={
                                    view.kind === "ending"
                                        ? account.ending
                                        : account.logout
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
                            label={account.retry}
                            kind="refresh"
                            onClick={requestRefresh}
                        />
                    )}
                    {view.kind === "anonymous" && (
                        <a className="account-link" href="/auth/discord">
                            {account.login} <span aria-hidden="true">↗</span>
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
                    onInterruption={onInterruption}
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
