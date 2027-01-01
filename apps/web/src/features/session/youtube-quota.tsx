"use client";

import { useEffect, useId, useRef } from "react";

import type { BrowserSession } from "@discordmusic/web/api/auth";
import type { QuotaReading } from "@discordmusic/web/api/youtube-quota";
import { useYoutubeQuota } from "@discordmusic/web/features/session/hooks/use-youtube-quota";
import { quotaShare } from "@discordmusic/web/features/session/quota-share";
import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import { quotaMessages } from "@discordmusic/web/i18n/youtube-quota-messages";
import ActionButton from "@discordmusic/web/ui/action-button";

function Usage({ data }: { readonly data: Exclude<QuotaReading, string> }) {
    const { locale } = useLocale();

    const t = quotaMessages[locale];
    const digits = new Intl.NumberFormat(locale);
    const { units, limit } = data;
    const share = limit === null ? null : quotaShare(units, limit, locale);
    const date = new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
    });

    return (
        <>
            <div className="quota-estimate">
                <div className="quota-values">
                    {t.estimate}
                    {share && <strong>{share}</strong>}
                </div>
                {limit !== null && (
                    <div
                        className="quota-bar"
                        role="meter"
                        aria-label={t.estimate}
                        aria-valuemin={0}
                        aria-valuemax={limit}
                        aria-valuenow={Math.min(units, limit)}
                        aria-valuetext={share ?? undefined}
                    >
                        <span
                            style={{
                                width: Math.min(1, units / limit) * 100 + "%",
                            }}
                        />
                    </div>
                )}
                <div className="quota-values quota-counts">
                    <span>
                        {digits.format(units)} {t.units}
                    </span>
                    <span>
                        {t.limit} ·{" "}
                        {limit === null ? t.unknown : digits.format(limit)}
                    </span>
                </div>
            </div>
            <dl>
                <dt>{t.since}</dt>
                <dd>{date.format(data.since)}</dd>
                <dt>{t.reset}</dt>
                <dd>{date.format(data.reset)}</dd>
            </dl>
            <p>{t.note}</p>
        </>
    );
}

export default function YoutubeQuota({
    session,
    recheck,
}: {
    readonly session: BrowserSession;
    readonly recheck: () => void;
}) {
    const { locale } = useLocale();

    const t = quotaMessages[locale];

    const { open, reading, failed, refreshing, close, load } = useYoutubeQuota(
        session,
        recheck,
    );

    const dialog = useRef<HTMLDialogElement>(null);

    const heading = useRef<HTMLHeadingElement>(null);

    const title = useId();

    useEffect(() => {
        const node = dialog.current!;

        if (open && !node.open) {
            node.showModal();
            heading.current?.focus({ preventScroll: true });
        } else if (!open && node.open) {
            node.close();
        }
    }, [open]);

    return (
        <>
            <ActionButton
                kind="shield"
                label={t.open}
                className="quota-shield"
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={load}
            />
            <dialog
                className="quota-dialog"
                aria-labelledby={title}
                ref={dialog}
                onCancel={close}
                onClick={(event) => {
                    if (event.target === event.currentTarget) {
                        close();
                    }
                }}
            >
                <div className="quota-content">
                    <div className="quota-heading">
                        <h2 ref={heading} tabIndex={-1} id={title}>
                            {t.title}
                        </h2>
                        <ActionButton
                            kind="clear"
                            waitForMouseMove
                            label={t.close}
                            onClick={close}
                        />
                    </div>
                    <div
                        className="quota-data"
                        role="status"
                        aria-atomic="false"
                    >
                        {reading &&
                            (typeof reading === "string" ? (
                                <p>{t[reading]}</p>
                            ) : (
                                <Usage data={reading} />
                            ))}
                    </div>
                    <div
                        className="quota-update"
                        data-failed={failed || undefined}
                    >
                        {reading && typeof reading !== "string" && (
                            <div>
                                <span role="status">
                                    {failed ? t.retry : t.auto}
                                </span>
                                <span>
                                    {t.measured}{" "}
                                    {new Date(
                                        reading.measured,
                                    ).toLocaleTimeString(locale)}
                                </span>
                            </div>
                        )}
                        <ActionButton
                            kind="refresh"
                            waitForMouseMove
                            label={t.refresh}
                            disabled={reading === "loading"}
                            aria-disabled={refreshing}
                            onClick={load}
                        />
                    </div>
                </div>
            </dialog>
        </>
    );
}
