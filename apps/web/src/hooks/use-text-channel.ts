"use client";

import { useEffect, useRef, useState } from "react";

import type { BrowserGuild } from "@discordmusic/web/lib/auth";
import { ApiFailure } from "@discordmusic/web/lib/auth";
import {
    readTextChannels,
    saveTextChannel,
    textChannelError,
} from "@discordmusic/web/lib/text-channels";
import type { TextChannels } from "@discordmusic/web/lib/text-channels";

export interface TextChannelActions {
    readonly csrfToken: string;
    readonly onRefresh: () => void;
    readonly onSaved: () => void;
}

export function useTextChannel(
    guildId: string,
    { csrfToken, onRefresh, onSaved }: TextChannelActions,
) {
    const [data, setData] = useState<TextChannels | null>(null);

    const [selected, setSelected] = useState("");

    const [error, setError] = useState("");

    const [phase, setPhase] = useState<"loading" | "ready" | "saving">(
        "loading",
    );

    const [revision, setRevision] = useState(0);

    const pending = useRef<AbortController | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;

        pending.current = controller;
        setError("");
        setPhase("loading");
        setData(null);
        setSelected("");
        void readTextChannels(guildId, signal)
            .then((result) => {
                if (!signal.aborted) {
                    setData(result);
                    setSelected(result.selected ?? "");
                }
            })
            .catch((cause: unknown) => {
                if (!signal.aborted) {
                    setError(textChannelError(cause));

                    if (cause instanceof ApiFailure && cause.status === 401) {
                        onRefresh();
                    }
                }
            })
            .finally(() => {
                if (!signal.aborted) {
                    pending.current = null;
                    setPhase("ready");
                }
            });

        return () => {
            controller.abort();
            pending.current?.abort();
            pending.current = null;
        };
    }, [guildId, csrfToken, onRefresh, revision]);

    const blocked =
        phase !== "ready" ||
        !data ||
        data.fixed ||
        !selected ||
        selected === data.selected ||
        Boolean(error);

    async function save() {
        if (blocked || pending.current || !data) {
            return;
        }

        const controller = new AbortController();

        pending.current = controller;
        setPhase("saving");

        try {
            await saveTextChannel(
                guildId,
                csrfToken,
                selected,
                data.version,
                controller.signal,
            );

            if (!controller.signal.aborted) {
                onSaved();
            }
        } catch (cause: unknown) {
            if (!controller.signal.aborted) {
                setError(textChannelError(cause));

                if (cause instanceof ApiFailure && cause.status === 401) {
                    onRefresh();
                }
            }
        } finally {
            if (!controller.signal.aborted) {
                pending.current = null;
                setPhase("ready");
            }
        }
    }

    return {
        data,
        phase,
        selected,
        select: setSelected,
        error,
        blocked,
        save,
        reload: () => setRevision((value) => value + 1),
    };
}

export function useChannelDialog(
    guilds: readonly BrowserGuild[],
    disabled: boolean,
) {
    const [editing, setEditing] = useState("");

    const [saved, setSaved] = useState("");

    const target = guilds.find(
        (item) => item.id === editing && item.canSetTextChannel,
    );
    const open = (id: string) => {
        if (!disabled) {
            setSaved("");
            setEditing(id);
        }
    };

    useEffect(() => {
        if (!saved) {
            return;
        }

        const timeout = setTimeout(() => setSaved(""), 4500);

        return () => clearTimeout(timeout);
    }, [saved]);

    useEffect(() => {
        if (!target || disabled) {
            setEditing("");
        }
    }, [target, disabled]);

    const close = () => setEditing("");
    const confirm = (id: string) => {
        close();
        setSaved(id);
    };

    return { target, saved, open, close, confirm };
}
