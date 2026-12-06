export interface PlaybackRequest {
    readonly guildId: string;
    readonly voiceChannelId: string;
    readonly trackReference: string;
}
