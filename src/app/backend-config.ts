import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDiscordId } from '../adapters/discord/discord-id.js';
import type { GuildPlaybackConfig } from '../adapters/discord/session-channels.js';
import { BackendFailure } from './backend-failure.js';

export interface BackendConfig {
  readonly token: string;
  readonly guilds: readonly GuildPlaybackConfig[];
  readonly ffmpegPath: string;
  readonly apiKey?: string;
  readonly port: number;
}
export function readBackendConfig(environment: NodeJS.ProcessEnv): BackendConfig {
  const token = environment.DISCORD_TOKEN?.trim();
  if (!token) throw new BackendFailure('configuration: DISCORD_TOKEN is required');
  const guildId = readId(environment.DISCORD_GUILD_ID, 'DISCORD_GUILD_ID');
  const textChannelId = readId(environment.DISCORD_TEXT_CHANNEL_ID, 'DISCORD_TEXT_CHANNEL_ID');
  const ffmpegPath =
    environment.FFMPEG_PATH?.trim() ||
    fileURLToPath(
      new URL('../../tools/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe', import.meta.url),
    );
  if (!isAbsolute(ffmpegPath))
    throw new BackendFailure('configuration: FFMPEG_PATH must be absolute');
  const portText = environment.SERVER_PORT?.trim() || '3001';
  if (!/^\d{1,5}$/.test(portText) || Number(portText) > 65535)
    throw new BackendFailure('configuration: SERVER_PORT must be between 0 and 65535');
  const apiKey = environment.AUDIUS_API_KEY?.trim();
  return {
    token,
    guilds: [{ guildId, textChannelId }],
    ffmpegPath,
    port: Number(portText),
    ...(apiKey ? { apiKey } : {}),
  };
}
export function readId(
  value: string | undefined,
  name:
    | 'DISCORD_GUILD_ID'
    | 'DISCORD_TEXT_CHANNEL_ID'
    | 'DISCORD_VOICE_CHANNEL_ID'
    | 'DISCORD_TEST_USER_ID',
): string {
  const normalized = value?.trim();
  if (!normalized || !isDiscordId(normalized))
    throw new BackendFailure(`configuration: ${name} must be a positive 64-bit decimal ID`);
  return normalized;
}
