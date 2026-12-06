export function isDiscordId(value: string): boolean {
    return /^[1-9][0-9]{0,19}$/.test(value) && BigInt(value) <= 2n ** 64n - 1n;
}
