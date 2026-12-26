import MusicMascot from "@discordmusic/web/app/music-mascot";
import { playableGuild } from "@discordmusic/web/lib/auth";
import type { BrowserGuild } from "@discordmusic/web/lib/auth";

export function WorkspaceOpening() {
    return (
        <div className="workspace-opening" role="status">
            <div className="welcome-record" aria-hidden="true">
                <div />
                <span>♫</span>
            </div>
            Загружаем плеер…
        </div>
    );
}

interface WelcomeProps {
    readonly anonymous: boolean;
    readonly unavailable: boolean;
    readonly guilds: readonly BrowserGuild[];
}

function welcomeMessage({ anonymous, unavailable, guilds }: WelcomeProps) {
    if (anonymous) {
        return {
            mood: "happy",
            title: "Любимые треки. Хорошая компания.",
            hint: "Войдите через Discord, соберите очередь и слушайте музыку вместе. Звук играет в вашем голосовом канале.",
        } as const;
    }

    if (unavailable) {
        return {
            mood: "quiet",
            title: "Не удалось проверить доступ",
            hint: "Проверьте соединение и повторите проверку в разделе «Ваша комната».",
        } as const;
    }

    if (!guilds.length) {
        return {
            mood: "quiet",
            title: "Пока нет доступных серверов",
            hint: "Убедитесь, что бот добавлен на ваш сервер, и обновите доступ.",
        } as const;
    }

    if (!guilds.some(playableGuild)) {
        const installed = guilds.some((guild) => guild.setupRequired);

        return {
            mood: "curious",
            title: installed ? "Бот уже на сервере" : "Добавьте бота на сервер",
            hint: installed
                ? "Для запуска плеера нужно настроить текстовый канал для сообщений бота."
                : "В разделе «Ваша комната» выберите сервер и подтвердите установку в Discord.",
        } as const;
    }

    return {
        mood: "curious",
        title: "Выберите свою комнату",
        hint: guilds.some((guild) => guild.hasCurrentVoice)
            ? "Выберите сервер и голосовой канал. Здесь появятся плеер и общая очередь."
            : "Войдите в голосовой канал Discord и нажмите «Обновить доступ». Комнату можно выбрать вручную.",
    } as const;
}

export function WorkspaceWelcome(props: WelcomeProps) {
    const { mood, title, hint } = welcomeMessage(props);

    return (
        <section
            className="workspace-welcome"
            aria-labelledby="welcome-heading"
        >
            <MusicMascot mood={mood} />
            <span className="section-kicker">DISCORD MUSIC</span>
            <h2 id="welcome-heading">{title}</h2>
            <p>{hint}</p>
            {props.anonymous && (
                <div className="welcome-features">
                    <span>Общая очередь</span>
                    <span>Живая визуализация</span>
                    <span>Ваш голосовой канал</span>
                </div>
            )}
        </section>
    );
}
