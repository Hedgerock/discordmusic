import type { ReactNode } from "react";

import { LocaleProvider } from "@discordmusic/web/app/locale-provider";
import "@discordmusic/web/app/globals.css";
import "@discordmusic/web/app/workspace.css";
import "@discordmusic/web/app/text-channel.css";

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
