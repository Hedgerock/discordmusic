import { expect, it } from "vitest";

import { quotaShare } from "@discordmusic/web/features/session/quota-share.js";

it.each([
    [0, 10_000, "0%"],
    [2, 10_000, "0.02%"],
    [1, 1_000_000, "<0.01%"],
    [1, 3, "33.33%"],
    [999_999, 1_000_000, "<100%"],
    [10_000, 10_000, "100%"],
    [1_000_001, 1_000_000, ">100%"],
    [12_345, 10_000, "123.45%"],
] as const)(
    "should_show_the_share_of_%i_units_against_a_limit_of_%i",
    (units, limit, expected) => {
        //given & when & then
        expect(quotaShare(units, limit, "en")).toBe(expected);
        expect(quotaShare(units, limit, "ru").replace(/\s/g, "")).toBe(
            expected.replace(".", ","),
        );
    },
);
