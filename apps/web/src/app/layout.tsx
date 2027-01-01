import type { ReactNode } from "react";

import { LocaleProvider } from "@discordmusic/web/i18n/locale-provider";
import "@discordmusic/web/styles/globals.css";
import "@discordmusic/web/styles/workspace.css";
import "@discordmusic/web/features/room/text-channel.css";
import "@discordmusic/web/features/session/platform-status.css";
import "@discordmusic/web/features/session/youtube-quota.css";

export default function RootLayout({
    children,
}: {
    readonly children: ReactNode;
}) {
    return (
        <html lang="ru">
            <body>
                <LocaleProvider>{children}</LocaleProvider>
            </body>
        </html>
    );
}
