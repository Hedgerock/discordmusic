import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

interface Update {
    message?: {
        text?: string;
        chat?: { type?: string; id?: number };
        from?: { id?: number; is_bot?: boolean };
    };
}

async function findPrivateChat(token: string, challenge: string) {
    const response = await fetch(
        `https://api.telegram.org/bot${token}/getUpdates`,
        {
            method: "POST",
            redirect: "error",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ limit: 100, timeout: 0 }),
            signal: AbortSignal.timeout(10_000),
        },
    );

    if (!response.ok) {
        await response.body?.cancel();

        throw new Error("Telegram unavailable.");
    }

    const updates = (await response.json()) as {
        ok?: boolean;
        result?: Update[];
    };

    if (updates.ok !== true || !Array.isArray(updates.result)) {
        throw new Error("Invalid Telegram response.");
    }

    const ids = new Set<number>();

    for (const { message } of updates.result) {
        const chat = message?.chat;

        if (
            chat?.type === "private" &&
            message?.text === challenge &&
            message.from?.is_bot === false &&
            message.from.id === chat.id &&
            typeof chat.id === "number" &&
            Number.isSafeInteger(chat.id) &&
            chat.id > 0
        ) {
            ids.add(chat.id);
        }
    }

    if (ids.size !== 1) {
        throw new Error("Expected one private chat.");
    }

    return [...ids][0]!;
}

export async function setupTelegram(
    file: string,
    prompt: (message: string) => Promise<string>,
) {
    if (existsSync(file)) {
        console.error("Existing .env.monitor was left unchanged.");

        return 2;
    }

    try {
        const token = (
            await prompt(
                "Вставьте токен отдельного бота от BotFather. Ввод скрыт.",
            )
        ).trim();

        if (!/^[1-9]\d{0,19}:[A-Za-z0-9_-]{20,128}$/.test(token)) {
            console.error("Проверьте формат токена.");

            return 2;
        }

        const challenge = "discordmusic-" + randomUUID();

        await prompt(
            "Отправьте этот код личным сообщением своему боту и нажмите Enter.\n" +
                challenge,
        );
        const chat = await findPrivateChat(token, challenge);

        writeFileSync(
            file,
            `MONITOR_TELEGRAM_BOT_TOKEN=${token}\nMONITOR_TELEGRAM_CHAT_ID=${chat}\n`,
            { flag: "wx", mode: 0o600 },
        );
        console.info(
            "Настройки сохранены в .env.monitor. Проверка — npm.cmd run monitor -- --telegram-test",
        );

        return 0;
    } catch {
        console.error(
            "Проверьте токен, личное сообщение, подключение к Telegram и доступ к файлу .env.monitor.",
        );

        return 1;
    }
}

async function run() {
    if (!process.stdin.isTTY) {
        console.error("Запустите настройку в интерактивном терминале.");

        return 2;
    }

    const hidden = new Writable({
        write(_chunk, _encoding, done) {
            done();
        },
    });
    const input = createInterface({
        input: process.stdin,
        output: hidden,
        terminal: true,
        historySize: 0,
    });

    // Restore console mode at exit to avoid another blocking Windows read.
    process.once("exit", () => input.close());

    try {
        return await setupTelegram(".env.monitor", async (message) => {
            console.info(message);

            return input.question("");
        });
    } finally {
        input.pause();
        process.stdin.unref();
    }
}

if (import.meta.main) {
    process.exitCode = await run();
}
