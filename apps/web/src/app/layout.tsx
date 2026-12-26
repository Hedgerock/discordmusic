import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@discordmusic/web/app/globals.css";
import "@discordmusic/web/app/workspace.css";
import "@discordmusic/web/app/text-channel.css";

export const metadata: Metadata = {
    title: "Discord Music — слушайте вместе",
    description: "Панель совместного прослушивания музыки в Discord.",
};

export default function RootLayout({
    children,
}: {
    readonly children: ReactNode;
}) {
    return (
        <html lang="ru">
            <body>{children}</body>
        </html>
    );
}
