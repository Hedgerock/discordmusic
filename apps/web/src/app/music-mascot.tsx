import { useId } from "react";

type Mood = "happy" | "listening" | "curious" | "quiet";

function Face({ mood }: { readonly mood: Mood }) {
    return (
        <g fill="none" stroke="#84ffd1" strokeWidth="6" strokeLinecap="round">
            {mood === "curious" ? (
                <path d="M79 95v8m43-12v12" strokeWidth="10" />
            ) : mood === "quiet" ? (
                <path d="M71 101q8 6 16 0m27 0q8 6 16 0" />
            ) : (
                <path d="M69 103q9-18 19-5m25 0q10-13 19 5" />
            )}
            <path
                d={mood === "quiet" ? "M96 115h9" : "M93 112q7 8 15 0"}
                strokeWidth="4"
            />
        </g>
    );
}

export default function MusicMascot({ mood }: { readonly mood: Mood }) {
    const id = useId();

    const paint = (name: string) => `url(#${id}-${name})`;
    const tilt = { happy: 0, listening: 7, quiet: 0, curious: -9 }[mood];

    return (
        <svg
            className="music-mascot"
            data-mood={mood}
            viewBox="0 0 224 192"
            aria-hidden="true"
            focusable="false"
        >
            <defs>
                <linearGradient id={`${id}-blue`} x2=".25" y2="1">
                    <stop stopColor="#80cfff" />
                    <stop offset=".32" stopColor="#387cf2" />
                    <stop offset=".76" stopColor="#1d4db3" />
                    <stop offset="1" stopColor="#112962" />
                </linearGradient>
                <linearGradient id={`${id}-metal`} x2=".4" y2="1">
                    <stop stopColor="#edfff8" />
                    <stop offset=".45" stopColor="#748ba0" />
                    <stop offset=".6" stopColor="#334262" />
                    <stop offset="1" stopColor="#8ca3bb" />
                </linearGradient>
                <radialGradient id={`${id}-glass`} cx=".3" cy=".1" r=".9">
                    <stop stopColor="#30466b" />
                    <stop offset=".55" stopColor="#0e1b34" />
                    <stop offset="1" stopColor="#050e18" />
                </radialGradient>
                <linearGradient id={`${id}-knit`} x2=".1" y2="1">
                    <stop stopColor="#ff7664" />
                    <stop offset=".45" stopColor="#d63849" />
                    <stop offset="1" stopColor="#8d1a39" />
                </linearGradient>
            </defs>
            <ellipse
                cx="112"
                cy="178"
                rx="63"
                ry="7"
                fill="#060e0b"
                opacity=".5"
            />
            <path
                d="M61 172q4-41 48-41t50 41q-45 12-98 0"
                fill={paint("blue")}
            />
            <g fill={paint("knit")} stroke="#731934" strokeWidth="2">
                <path d="M119 147q20-15 29 0l16 29-24 9Z" />
                <path d="M61 126q50 20 94-5 21 16 0 30-43 23-96 3-17-11 2-28" />
            </g>
            <path
                d="M65 148q43 16 82-2"
                fill="none"
                stroke="#ff8d72"
                strokeWidth="3"
            />
            <path
                d="M146 160v14m-6-10 12 6m-12 0 12-6"
                stroke="#ffe9d3"
                strokeWidth="2.5"
                strokeLinecap="round"
            />
            <g transform={`rotate(${tilt} 109 98)`}>
                <path
                    d="M38 98C22-7 200-7 184 98"
                    fill="none"
                    stroke={paint("metal")}
                    strokeWidth="13"
                />
                <ellipse
                    cx="39"
                    cy="98"
                    rx="20"
                    ry="31"
                    fill={paint("metal")}
                />
                <ellipse cx="44" cy="98" rx="19" ry="34" fill="#121e30" />
                <path
                    d="M43 74Q32 39 39 22q6-8 45 19 24-7 47-2 33-28 43-22 8 6 2 57 19 74-66 74-90 0-67-74Z"
                    fill={paint("blue")}
                    stroke="#628ae0"
                    strokeWidth="1.5"
                />
                <path
                    d="M47 33q9 2 24 14L50 62Zm117-4q-10 4-22 16l23 14Z"
                    fill="#142e68"
                />
                <path d="M53 38l14 9-16 8Zm107-2-14 9 16 8Z" fill="#cb89a0" />
                <path
                    d="M48 95q0-37 54-37t57 36q2 47-57 47T48 95"
                    fill={paint("glass")}
                    stroke={paint("metal")}
                    strokeWidth="4"
                />
                <path
                    d="M60 83q8-17 45-17-28 4-45 17"
                    fill="#adcbfa"
                    opacity=".55"
                />
                <Face mood={mood} />
                <ellipse cx="163" cy="98" rx="23" ry="36" fill="#141e2d" />
                <ellipse
                    cx="173"
                    cy="98"
                    rx="23"
                    ry="33"
                    fill={paint("metal")}
                />
                <ellipse
                    cx="176"
                    cy="98"
                    rx="18"
                    ry="27"
                    fill="#112437"
                    stroke="#80ffd1"
                    strokeWidth="2"
                />
                <path
                    fill="#95ffda"
                    d="M174 87v14a5 4-25 1 0 3 3V93l6-2v7a5 4-25 1 0 3 3V84Z"
                />
            </g>
            {mood === "listening" ? (
                <path
                    d="M15 74v22a7 6-20 1 1-4-5V69l14-4v7Zm188-42v22a7 6-20 1 1-4-5V27l14 4v7Z"
                    fill="#9ce5bb"
                />
            ) : (
                mood !== "quiet" && (
                    <path
                        d="M20 42q1 9 8 10-7 1-8 10-1-9-8-10 7-1 8-10m180 1q2 13 11 14-9 1-11 14-2-13-11-14 9-1 11-14"
                        fill="#c9efb8"
                    />
                )
            )}
        </svg>
    );
}
