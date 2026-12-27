import type {
    VisualFrame,
    VisualReading,
} from "@discordmusic/web/features/visualization/visualization";
import { VisualizationFeed } from "@discordmusic/web/features/visualization/visualization";
import type { VisualRenderer } from "@discordmusic/web/features/visualization/visualization-renderer";
import type { VisualSettings } from "@discordmusic/web/features/visualization/visualization-settings";
import { visualCanvasSize } from "@discordmusic/web/features/visualization/visualization-settings";

export type VisualNotice = VisualReading["status"] | "paused" | "reduced";

/** One graphics lifecycle per Canvas, independent of the EventSource and music commands. */
export class VisualizationLoop {
    private animation: number | undefined;
    private lastDraw: number | undefined;
    private phase = 0;
    private itemKey = "";
    private smoothed: VisualFrame | null = null;
    private staticSignature = "";
    private notice: VisualNotice | undefined;
    private closed = false;
    private unsubscribe = () => {};
    private observer: ResizeObserver | undefined;
    private readonly media = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
    );
    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly renderer: VisualRenderer,
        private readonly feed: VisualizationFeed,
        private settings: VisualSettings,
        private readonly onNotice: (notice: VisualNotice) => void,
        private readonly onFailure: () => void,
    ) {
        try {
            document.addEventListener("visibilitychange", this.refresh);
            this.media.addEventListener("change", this.refresh);
            window.addEventListener("resize", this.resize);
            canvas.addEventListener("webglcontextlost", this.contextLost);
            this.unsubscribe = feed.subscribe(this.refresh);

            if (typeof ResizeObserver !== "undefined") {
                this.observer = new ResizeObserver(this.resize);
                this.observer.observe(canvas);
            }

            this.resize();
        } catch (cause: unknown) {
            this.dispose();

            throw cause;
        }
    }
    configure(settings: VisualSettings): void {
        this.settings = settings;
        this.staticSignature = "";
        this.refresh();
    }
    private readonly resize = () => {
        if (this.closed) {
            return;
        }

        const rect = this.canvas.getBoundingClientRect();
        const size = visualCanvasSize(
            rect.width,
            rect.height,
            window.devicePixelRatio,
        );

        if (
            this.canvas.width !== size.width ||
            this.canvas.height !== size.height
        ) {
            this.canvas.width = size.width;
            this.canvas.height = size.height;
            this.staticSignature = "";
        }

        this.refresh();
    };
    private readonly contextLost = (event: Event) => {
        event.preventDefault();
        this.fail();
    };
    private stop() {
        if (this.animation !== undefined) {
            cancelAnimationFrame(this.animation);
        }

        this.animation = undefined;
        this.lastDraw = undefined;
    }
    private moving(reading: VisualReading) {
        return (
            !document.hidden &&
            !this.media.matches &&
            reading.playing &&
            reading.status === "ready"
        );
    }
    private inform(reading: VisualReading) {
        const notice = reading.paused
            ? "paused"
            : this.media.matches && reading.status === "ready"
              ? "reduced"
              : reading.status;

        if (notice !== this.notice) {
            this.notice = notice;
            this.onNotice(notice);
        }
    }
    private readonly refresh = () => {
        if (this.closed) {
            return;
        }

        const reading = this.feed.read(performance.now());

        if (reading.itemKey && reading.itemKey !== this.itemKey) {
            this.stop();
            this.itemKey = reading.itemKey;
            this.smoothed = null;
            this.phase = 0;
            this.staticSignature = "";
        }

        if (!reading.itemKey) {
            this.smoothed = null;
        }

        this.inform(reading);

        if (this.moving(reading)) {
            if (this.animation === undefined) {
                this.animation = requestAnimationFrame(this.tick);
            }

            return;
        }

        this.stop();

        if (document.hidden) {
            return;
        }

        const signature = JSON.stringify([
            reading.itemKey,
            reading.status,
            reading.paused,
            this.media.matches,
            this.settings.color,
            this.settings.autoColor,
            reading.paused ? reading.frame?.sequence : null,
        ]);

        if (signature === this.staticSignature) {
            return;
        }

        this.staticSignature = signature;

        try {
            this.renderer.draw(
                reading.frame,
                this.phase,
                this.settings.color,
                this.settings.autoColor,
            );
        } catch {
            this.fail();
        }
    };
    private readonly tick = (now: number) => {
        this.animation = undefined;

        if (this.closed) {
            return;
        }

        const reading = this.feed.read(now);

        this.inform(reading);

        if (!this.moving(reading)) {
            this.refresh();

            return;
        }

        if (this.lastDraw === undefined || now - this.lastDraw >= 1000 / 30) {
            const elapsed =
                this.lastDraw === undefined
                    ? 0
                    : Math.min(100, Math.max(0, now - this.lastDraw));

            this.phase += elapsed / 1000;
            const target = reading.frame!;
            const amount = 1 - Math.exp(-Math.max(1, elapsed) / 100);
            const previous = this.smoothed;

            this.smoothed = previous
                ? {
                      ...target,
                      rms: previous.rms + (target.rms - previous.rms) * amount,
                      peak:
                          previous.peak +
                          (target.peak - previous.peak) * amount,
                      bands: target.bands.map(
                          (v, i) =>
                              previous.bands[i]! +
                              (v - previous.bands[i]!) * amount,
                      ),
                  }
                : target;

            try {
                this.renderer.draw(
                    this.smoothed,
                    this.phase,
                    this.settings.color,
                    this.settings.autoColor,
                );
            } catch {
                this.fail();

                return;
            }

            this.lastDraw = now;
            this.staticSignature = "";
        }

        this.animation = requestAnimationFrame(this.tick);
    };
    private fail() {
        if (!this.closed) {
            this.dispose();
            this.onFailure();
        }
    }
    dispose(): void {
        if (this.closed) {
            return;
        }

        this.closed = true;
        this.stop();
        this.unsubscribe();
        this.observer?.disconnect();
        document.removeEventListener("visibilitychange", this.refresh);
        this.media.removeEventListener("change", this.refresh);
        window.removeEventListener("resize", this.resize);
        this.canvas.removeEventListener("webglcontextlost", this.contextLost);
        this.renderer.dispose();
        this.smoothed = null;
    }
}
