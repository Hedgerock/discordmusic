import { useLocale } from "@discordmusic/web/i18n/locale-provider";

export function WorkspaceOpening() {
    const { messages, ready } = useLocale();

    return (
        <div className="workspace-opening" role="status">
            <div className="welcome-record" aria-hidden="true">
                <div />
                <span>♫</span>
            </div>
            <span>{ready ? messages.welcome.loading : "\u00a0"}</span>
        </div>
    );
}
