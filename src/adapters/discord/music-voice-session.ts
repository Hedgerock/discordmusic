import {
    AudioPlayerStatus,
    createAudioPlayer,
    entersState,
    joinVoiceChannel,
    NoSubscriberBehavior,
    VoiceConnectionStatus,
} from "@discordjs/voice";
import type {
    AudioPlayer,
    AudioResource,
    DiscordGatewayAdapterCreator,
    VoiceConnection,
    VoiceConnectionState,
} from "@discordjs/voice";
import {
    bounded,
    combineAbort,
    musicLimits,
    MusicPilotFailure,
} from "@discordmusic/adapters/music/pilot-control.js";

/** Owns one connection/player. Individual MusicPlayback instances own resources. */
export class MusicVoiceSession {
    private readonly lifetime: ReturnType<typeof combineAbort>;
    readonly signal: AbortSignal;
    private opening: Promise<AudioPlayer> | undefined;
    private player: AudioPlayer | undefined;
    private connection: VoiceConnection | undefined;
    private subscription: { unsubscribe(): void } | undefined;
    private resource: AudioResource | undefined;
    private closed = false;
    private closeResult: boolean | undefined;
    private connections = 0;
    private players = 0;
    private subscriptions = 0;
    constructor(
        private readonly options: {
            guildId: string;
            voiceChannelId: string;
            adapterCreator: DiscordGatewayAdapterCreator;
            signal: AbortSignal;
        },
    ) {
        this.lifetime = combineAbort(options.signal);
        this.signal = this.lifetime.controller.signal;
    }
    diagnostics() {
        return Object.freeze({
            connections: this.connections,
            players: this.players,
            subscriptions: this.subscriptions,
        });
    }
    private readonly fail = (cause: unknown) => {
        if (!this.closed) {
            this.lifetime.controller.abort(cause);
        }
    };
    private readonly voiceChanged = (
        _before: VoiceConnectionState,
        next: VoiceConnectionState,
    ) => {
        if (
            next.status === VoiceConnectionStatus.Disconnected ||
            next.status === VoiceConnectionStatus.Destroyed
        ) {
            this.fail(new MusicPilotFailure("voice connection interrupted"));
        }
    };
    private readonly playerFailed = (cause: unknown) => {
        // SDK errors retain their resource. A detached old resource cannot fail its successor.
        if (
            cause &&
            typeof cause === "object" &&
            "resource" in cause &&
            cause.resource !== this.resource
        ) {
            return;
        }

        this.fail(cause);
    };
    ready(): Promise<AudioPlayer> {
        if (this.closed) {
            return Promise.reject(
                new MusicPilotFailure("voice session closed"),
            );
        }

        this.opening ??= this.open();

        return this.opening;
    }
    private async open(): Promise<AudioPlayer> {
        this.signal.throwIfAborted();
        const connection = joinVoiceChannel({
            guildId: this.options.guildId,
            channelId: this.options.voiceChannelId,
            adapterCreator: this.options.adapterCreator,
            selfDeaf: true,
            selfMute: false,
        });

        this.connection = connection;
        this.connections++;
        connection.on("error", this.fail);
        connection.on("stateChange", this.voiceChanged);
        await bounded(
            entersState(connection, VoiceConnectionStatus.Ready, this.signal),
            musicLimits.connection,
            "voice connection",
            this.signal,
        );
        this.signal.throwIfAborted();
        const player = createAudioPlayer({
            behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
        });

        this.player = player;
        this.players++;
        player.on("error", this.playerFailed);
        const subscription = connection.subscribe(player);

        if (!subscription) {
            throw new MusicPilotFailure("voice subscription");
        }

        this.subscription = subscription;
        this.subscriptions++;

        return player;
    }
    useResource(resource: AudioResource): void {
        this.signal.throwIfAborted();

        if (this.closed || this.resource) {
            throw new MusicPilotFailure("voice resource ownership");
        }

        this.resource = resource;
    }
    releaseResource(resource: AudioResource): void {
        if (this.resource === resource) {
            this.resource = undefined;
        }
    }
    close(): boolean {
        if (this.closeResult !== undefined) {
            return this.closeResult;
        }

        this.closed = true;
        this.lifetime.controller.abort();
        let complete = true;
        const release = (job: () => void) => {
            try {
                job();
            } catch {
                complete = false;
            }
        };

        release(() => {
            if (
                this.player &&
                this.player.state.status !== AudioPlayerStatus.Idle
            ) {
                this.player.stop(true);
            }
        });
        release(() => this.subscription?.unsubscribe());
        release(() => {
            if (
                this.connection &&
                this.connection.state.status !== VoiceConnectionStatus.Destroyed
            ) {
                this.connection.destroy();
            }
        });
        this.connection?.off("stateChange", this.voiceChanged);
        this.resource = undefined;
        this.lifetime.unlink();
        this.closeResult = complete;

        return complete;
    }
}
