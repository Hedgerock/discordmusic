export type PlaybackRequestResult =
    | { readonly status: "accepted" }
    | { readonly status: "failed"; readonly cause: unknown };
