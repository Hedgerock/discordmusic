import type { Page } from "playwright";

export interface VisualBrowserMetrics {
    draws: { at: number; mode: string; width: number; height: number }[];
    pending: Set<number>;
    sources: Set<EventSource>;
    dropVisual: boolean;
    holdPlayback: boolean;
    heldPlayback: { source: EventSource; data: string }[];
    colors: { at: number; rgb: number[] }[];
}
declare global {
    interface Window {
        visualTest: VisualBrowserMetrics;
    }
}

/** Test-only native instrumentation; the product has no diagnostics or synthetic feature API. */
export async function installVisualMetrics(
    page: Page,
    options: {
        noGl?: boolean;
        noCanvas?: boolean;
        blockedStorage?: boolean;
    } = {},
) {
    await page.addInitScript((options) => {
        if (window.top !== window || location.protocol !== "http:") {
            return;
        }

        if (!window.name) {
            localStorage.removeItem("discord-music:visualization:v1");
            window.name = "visualization-test";
        }

        const metrics: VisualBrowserMetrics = {
            draws: [],
            pending: new Set(),
            sources: new Set(),
            dropVisual: false,
            holdPlayback: false,
            heldPlayback: [],
            colors: [],
        };

        window.visualTest = metrics;
        const record = (canvas: HTMLCanvasElement, mode: string) => {
            if (!canvas.classList.contains("visualization-canvas")) {
                return;
            }

            metrics.draws.push({
                at: performance.now(),
                mode,
                width: canvas.width,
                height: canvas.height,
            });

            if (metrics.draws.length > 1000) {
                metrics.draws.shift();
            }
        };
        const raf = window.requestAnimationFrame.bind(window);
        const cancel = window.cancelAnimationFrame.bind(window);

        window.requestAnimationFrame = (callback) => {
            const id = raf((at) => {
                metrics.pending.delete(id);
                callback(at);
            });

            metrics.pending.add(id);

            return id;
        };
        window.cancelAnimationFrame = (id) => {
            metrics.pending.delete(id);
            cancel(id);
        };
        const OriginalSource = window.EventSource;

        window.EventSource = class extends OriginalSource {
            constructor(url: string | URL, init?: EventSourceInit) {
                super(url, init);
                metrics.sources.add(this);
                const add = this.addEventListener.bind(this);

                this.addEventListener = ((
                    type: string,
                    listener: EventListenerOrEventListenerObject | null,
                    options?: boolean | AddEventListenerOptions,
                ) => {
                    if (!listener) {
                        return;
                    }

                    if (type !== "visualization" && type !== "playback") {
                        add(type, listener, options);

                        return;
                    }

                    add(
                        type,
                        (event) => {
                            if (
                                type === "visualization" &&
                                metrics.dropVisual &&
                                event.isTrusted
                            ) {
                                return;
                            }

                            if (
                                type === "playback" &&
                                metrics.holdPlayback &&
                                event.isTrusted
                            ) {
                                metrics.heldPlayback.push({
                                    source: this,
                                    data: (event as MessageEvent<string>).data,
                                });

                                return;
                            }

                            if (typeof listener === "function") {
                                listener.call(this, event);
                            } else {
                                listener.handleEvent(event);
                            }
                        },
                        options,
                    );
                }) as typeof this.addEventListener;
            }
            override close() {
                metrics.sources.delete(this);
                super.close();
            }
        };
        const fill = CanvasRenderingContext2D.prototype.fillRect;

        CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
            if (
                x === 0 &&
                y === 0 &&
                w === this.canvas.width &&
                h === this.canvas.height
            ) {
                record(this.canvas, "ordinary");
            }

            return fill.call(this, x, y, w, h);
        };
        const draw = WebGL2RenderingContext.prototype.drawArrays;
        const uniformColor = WebGL2RenderingContext.prototype.uniform3f;

        WebGL2RenderingContext.prototype.uniform3f = function (
            location,
            r,
            g,
            b,
        ) {
            if (
                (this.canvas as HTMLCanvasElement).classList.contains(
                    "visualization-canvas",
                )
            ) {
                metrics.colors.push({ at: performance.now(), rgb: [r, g, b] });

                if (metrics.colors.length > 1000) {
                    metrics.colors.shift();
                }
            }

            return uniformColor.call(this, location, r, g, b);
        };
        WebGL2RenderingContext.prototype.drawArrays = function (...args) {
            record(this.canvas as HTMLCanvasElement, "tunnel");

            return draw.apply(this, args);
        };
        const originalContext = HTMLCanvasElement.prototype.getContext;

        HTMLCanvasElement.prototype.getContext = function (
            this: HTMLCanvasElement,
            kind: string,
            settings?: unknown,
        ) {
            if (
                options.noCanvas ||
                (options.noGl && kind.startsWith("webgl"))
            ) {
                return null;
            }

            return originalContext.call(this, kind, settings);
        } as typeof originalContext;

        if (options.blockedStorage) {
            Object.defineProperty(window, "localStorage", {
                get() {
                    throw new Error("test storage unavailable");
                },
            });
        }
    }, options);
}

export async function visualDrawCount(page: Page) {
    return page.evaluate(() => window.visualTest.draws.length);
}
export async function visualPending(page: Page) {
    return page.evaluate(() => window.visualTest.pending.size);
}
export async function waitForDraws(page: Page, minimum = 4) {
    await page.waitForFunction(
        (minimum) => window.visualTest.draws.length >= minimum,
        minimum,
    );
}

export async function releasePlayback(page: Page) {
    await page.evaluate(() => {
        const metrics = window.visualTest;

        metrics.holdPlayback = false;

        for (const { source, data } of metrics.heldPlayback.splice(0)) {
            source.dispatchEvent(new MessageEvent("playback", { data }));
        }
    });
}
