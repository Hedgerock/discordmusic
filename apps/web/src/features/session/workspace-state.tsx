import { productName } from "@discordmusic/web/i18n/brand";
import type { shellMessages } from "@discordmusic/web/i18n/shell-messages";
import { useLocale } from "@discordmusic/web/i18n/locale-provider";
import MusicMascot from "@discordmusic/web/ui/music-mascot";
import { playableGuild } from "@discordmusic/web/api/auth";
import type { BrowserGuild } from "@discordmusic/web/api/auth";

interface WelcomeProps {
    readonly anonymous: boolean;
    readonly unavailable: boolean;
    readonly guilds: readonly BrowserGuild[];
}

function welcomeMessage(
    { anonymous, unavailable, guilds }: WelcomeProps,
    welcome: typeof shellMessages.ru.welcome,
) {
    if (anonymous) {
        return {
            mood: "happy",
            title: welcome.anonymous,
            hint: welcome.signIn,
        } as const;
    }

    if (unavailable) {
        return {
            mood: "quiet",
            title: welcome.unavailable,
            hint: welcome.retry,
        } as const;
    }

    if (!guilds.length) {
        return {
            mood: "quiet",
            title: welcome.empty,
            hint: welcome.checkServers,
        } as const;
    }

    if (!guilds.some(playableGuild)) {
        const installed = guilds.some((guild) => guild.setupRequired);

        return {
            mood: "curious",
            title: installed ? welcome.installed : welcome.install,
            hint: installed ? welcome.configure : welcome.setup,
        } as const;
    }

    return {
        mood: "curious",
        title: welcome.choose,
        hint: guilds.some((guild) => guild.hasCurrentVoice)
            ? welcome.select
            : welcome.join,
    } as const;
}

export function WorkspaceWelcome(props: WelcomeProps) {
    const {
        messages: { welcome },
    } = useLocale();

    const { mood, title, hint } = welcomeMessage(props, welcome);

    return (
        <section
            className="workspace-welcome"
            aria-labelledby="welcome-heading"
        >
            <MusicMascot mood={mood} />
            <span className="section-kicker">{productName.toUpperCase()}</span>
            <h2 id="welcome-heading">{title}</h2>
            <p>{hint}</p>
            {props.anonymous && (
                <div className="welcome-features">
                    <span>{welcome.queue}</span>
                    <span>{welcome.visualization}</span>
                    <span>{welcome.voice}</span>
                </div>
            )}
        </section>
    );
}
