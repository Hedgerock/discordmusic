"use client";

import { useEffect, useState } from "react";

import {
    ApiFailure,
    authErrorDescription,
    authMessage,
    playableGuild,
    readChannels,
} from "@discordmusic/web/lib/auth";
import type { BrowserChannel, BrowserGuild } from "@discordmusic/web/lib/auth";

function uniqueId(matches: readonly { readonly id: string }[]) {
    return matches.length === 1 ? matches[0]!.id : "";
}

export function useRoomDirectory(refresh: number, requestRefresh: () => void) {
    const [guilds, setGuilds] = useState<readonly BrowserGuild[]>([]);

    const [guildsState, setGuildsState] = useState<
        "loading" | "ready" | "failed"
    >("ready");

    const [selection, setSelection] = useState<
        Pick<BrowserGuild, "id" | "voice" | "hasCurrentVoice">
    >({ id: "" });

    const guildId = selection.id;

    const [validatedRefresh, setValidatedRefresh] = useState<number | null>(
        null,
    );

    const [accessError, setAccessError] = useState("");

    const [channelsError, setChannelsError] = useState("");

    const [channels, setChannels] = useState<readonly BrowserChannel[]>([]);

    const [channelsState, setChannelsState] = useState<
        "idle" | "loading" | "ready" | "failed"
    >("idle");

    const [channelId, setChannelId] = useState("");

    const selectGuild = (id: string) => {
        setChannelId("");
        setChannels([]);
        setChannelsState("idle");
        setSelection({ id });
    };
    const reset = () => {
        setGuilds([]);
        selectGuild("");
        setValidatedRefresh(null);
        setAccessError("");
        setChannelsError("");
    };
    const begin = () => {
        setGuildsState("loading");
        setAccessError("");
    };
    const accept = (available: readonly BrowserGuild[]) => {
        const candidates = available.filter((guild) => guild.hasCurrentVoice);

        setGuilds(available);
        setSelection((previous) => {
            if (candidates.length === 1) {
                return candidates[0]!;
            }

            return {
                id: available.some(
                    (guild) => playableGuild(guild) && guild.id === previous.id,
                )
                    ? previous.id
                    : "",
            };
        });
        setGuildsState("ready");
        setAccessError("");
        setValidatedRefresh(refresh);
    };

    useEffect(() => {
        setChannels([]);
        setChannelsError("");

        if (!guildId || validatedRefresh !== refresh) {
            if (!guildId) {
                setChannelId("");
            }

            setChannelsState("idle");

            return;
        }

        const showChannels = (available: readonly BrowserChannel[]) => {
            setChannels(available);
            setChannelId(
                uniqueId(available.filter((channel) => channel.isCurrent)),
            );
            setChannelsState("ready");
            setChannelsError("");
        };

        if (selection.voice) {
            if ("error" in selection.voice) {
                setChannelsError(authMessage(selection.voice.error));
                setChannelsState("failed");
            } else {
                showChannels(selection.voice.channels);
            }

            return;
        }

        const controller = new AbortController();
        let current = true;

        setChannelsState("loading");
        void readChannels(guildId, controller.signal)
            .then((available) => {
                if (!current || controller.signal.aborted) {
                    return;
                }

                showChannels(available);
            })
            .catch((cause: unknown) => {
                if (!current || controller.signal.aborted) {
                    return;
                }

                if (cause instanceof ApiFailure && cause.status === 401) {
                    requestRefresh();
                } else {
                    setChannelsError(authErrorDescription(cause));
                    setChannelsState("failed");
                }
            });

        return () => {
            current = false;
            controller.abort();
        };
    }, [guildId, refresh, validatedRefresh, selection]);

    const verifiedChannels =
        validatedRefresh === refresh && channelsState === "ready"
            ? channels
            : [];

    return {
        begin,
        accept,
        reset,
        setAccessError,
        failed: () => setGuildsState("failed"),
        selectGuild,
        selectChannel: setChannelId,
        retry: () => setSelection({ id: guildId }),
        guildId,
        channelId,
        channels,
        guilds,
        guildsState,
        channelsState,
        channelsError,
        accessError,
        manual: Boolean(guildId && !selection.hasCurrentVoice),
        validating: validatedRefresh !== refresh,
        opening:
            !guildId && guildsState === "loading" && validatedRefresh === null,
        verifiedChannels,
    };
}
