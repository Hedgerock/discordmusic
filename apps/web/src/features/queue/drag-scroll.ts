// Keep wheel inertia within one compact card, even for high-resolution devices.
const maxPending = 88;
const maxFrameMs = 32;
const maxWheelSpeed = 0.68;
const decayMs = 40;
const maxEdgeSpeed = 0.32;

function edgePressure(y: number, height: number) {
    const zone = Math.min(52, height / 3);

    if (zone <= 0) {
        return 0;
    }

    const top = Math.max(0, 1 - y / zone);
    const bottom = Math.max(0, 1 - (height - y) / zone);

    return bottom ** 2 - top ** 2;
}

export function createDragScroll(initial: number) {
    let position = initial;
    let remaining = 0;
    let blockedEdge = 0;

    function wheel(delta: number, y: number, height: number) {
        if (!delta) {
            return;
        }

        if (remaining * delta < 0) {
            remaining = 0;
        }

        const limit = Math.min(maxPending, height / 3);

        remaining = Math.max(-limit, Math.min(limit, remaining + delta));
        // A stationary pointer must not restart edge scrolling after the wheel.
        blockedEdge = Math.sign(edgePressure(y, height));
    }

    function step(
        elapsedMs: number,
        y: number,
        height: number,
        maximum: number,
    ) {
        const elapsed = Math.max(0, Math.min(maxFrameMs, elapsedMs));
        const edge = edgePressure(y, height);

        if (Math.sign(edge) !== blockedEdge) {
            blockedEdge = 0;
        }

        if (remaining) {
            const distance = Math.abs(remaining);
            const amount =
                distance < 0.5
                    ? remaining
                    : Math.sign(remaining) *
                      Math.min(
                          distance * (1 - Math.exp(-elapsed / decayMs)),
                          elapsed * maxWheelSpeed,
                      );

            position += amount;
            remaining -= amount;
        } else if (!blockedEdge) {
            position += edge * maxEdgeSpeed * elapsed;
        }

        const clamped = Math.max(0, Math.min(maximum, position));

        if (position !== clamped) {
            remaining = 0;
            position = clamped;
        }

        return position;
    }

    return { wheel, step };
}
