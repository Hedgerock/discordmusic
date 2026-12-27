import type { VisualFrame } from "@discordmusic/web/features/visualization/visualization.js";

export interface VisualRenderer {
    draw(
        frame: VisualFrame | null,
        seconds: number,
        color: string,
        autoColor: boolean,
    ): void;
    dispose(): void;
}

function colorValues(
    color: string,
    seconds: number,
    automatic: boolean,
): [number, number, number] {
    const rgb = [1, 3, 5].map(
        (at) => Number.parseInt(color.slice(at, at + 2), 16) / 255,
    );

    if (!automatic) {
        return rgb as [number, number, number];
    }

    // A slow hue rotation preserves the chosen base color at phase zero.
    const angle = seconds * 0.035,
        c = Math.cos(angle),
        s = Math.sin(angle);
    const [r, g, b] = rgb as [number, number, number];

    return [
        (0.213 + c * 0.787 - s * 0.213) * r +
            (0.715 - c * 0.715 - s * 0.715) * g +
            (0.072 - c * 0.072 + s * 0.928) * b,
        (0.213 - c * 0.213 + s * 0.143) * r +
            (0.715 + c * 0.285 + s * 0.14) * g +
            (0.072 - c * 0.072 - s * 0.283) * b,
        (0.213 - c * 0.213 - s * 0.787) * r +
            (0.715 - c * 0.715 + s * 0.715) * g +
            (0.072 + c * 0.928 + s * 0.072) * b,
    ].map((v) => Math.min(1, Math.max(0, v))) as [number, number, number];
}

const vertex = `#version 300 es
void main() {
  vec2 point = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(point * 2.0 - 1.0, 0.0, 1.0);
}`;
const fragment = `#version 300 es
precision highp float;
uniform vec2 u_size;
uniform float u_time;
uniform float u_level;
uniform float u_peak;
uniform vec3 u_color;
uniform float u_bands[16];
out vec4 pixel;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 345.45));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 cell = floor(p), weight = fract(p);
  weight = weight * weight * (3.0 - 2.0 * weight);
  return mix(mix(hash21(cell), hash21(cell + vec2(1.0, 0.0)), weight.x),
    mix(hash21(cell + vec2(0.0, 1.0)), hash21(cell + vec2(1.0)), weight.x), weight.y);
}
float fractal(vec2 p) {
  float value = 0.0, amplitude = 0.5;
  for (int octave = 0; octave < 4; octave++) {
    value += amplitude * noise(p);
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + vec2(4.1, 1.3);
    amplitude *= 0.5;
  }
  return value;
}
float strand(float phase, float width, float softness) {
  float wave = sin(phase);
  float footprint = fwidth(wave);
  float edge = max(softness, min(0.34, footprint * 0.65));
  return (1.0 - smoothstep(width, width + edge, abs(wave)))
    * (1.0 - smoothstep(0.8, 1.8, footprint));
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_size) / u_size.y;
  float bass = (u_bands[0] + u_bands[1] + u_bands[2]) / 3.0;
  float middle = (u_bands[5] + u_bands[6] + u_bands[7] + u_bands[8]) * 0.25;
  p *= 1.0 - bass * 0.025;
  float radius = length(p);
  float depth = -log(radius + 0.008);
  // A fixed inward phase avoids geometry jumps when audio levels change.
  float travel = depth - u_time * 0.22;
  float angle = atan(p.y, p.x) + depth * 0.94 + u_time * 0.035;
  vec2 surface = vec2(cos(angle), sin(angle)) * 4.2
    + vec2(travel * 3.4, depth * 0.8 + u_time * 0.04);
  float coarse = fractal(surface);
  float fine = fractal(surface * 2.1 + vec2(7.0, coarse * 2.0));
  float fibers = strand(angle * 29.0 + travel * 18.0 + coarse * 13.0 + fine * 4.0, 0.10, 0.23);
  float threads = strand(angle * 57.0 + travel * 26.0 + coarse * 19.0, 0.035, 0.11);
  float traces = strand(angle * 23.0 + travel * 17.0 + coarse * 12.0 + 1.3, 0.035, 0.11);
  int band = int(clamp(floor(fract(angle / 6.2831853) * 16.0), 0.0, 15.0));
  float energy = u_bands[band];
  vec3 accent = mix(u_color, vec3(u_color.g, u_color.b * 0.7, u_color.r * 0.7), 0.32);
  vec3 ink = vec3(0.012, 0.052, 0.045) * (1.1 + coarse);
  ink += u_color * fibers * (0.35 + energy * 0.20) * (0.45 + coarse);
  ink += u_color * threads * (0.30 + middle * 0.10);
  ink += accent * traces * (0.10 + u_peak * 0.04) * (0.35 + fine);
  ink *= 0.92 + 0.08 * sin(fine * 37.0 + coarse * 19.0);
  float visibility = smoothstep(0.025, 0.40, radius);
  ink *= (0.14 + 0.86 * visibility) * (0.95 + u_level * 0.15);
  ink *= 1.0 - smoothstep(0.55, 1.35, radius) * 0.35;
  ink += vec3(0.012, 0.017, 0.030) * (1.0 - visibility) * smoothstep(0.012, 0.075, radius);
  pixel = vec4(ink * 1.25 / (1.0 + ink * 0.45), 1.0);
}`;

export function tunnelRenderer(canvas: HTMLCanvasElement): VisualRenderer {
    const gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
    });

    if (!gl) {
        throw new Error("WebGL2 unavailable.");
    }

    const shaders: WebGLShader[] = [];
    let program: WebGLProgram | null = null;
    let closed = false;
    const dispose = () => {
        if (closed) {
            return;
        }

        closed = true;

        try {
            for (const shader of shaders) {
                gl.deleteShader(shader);
            }

            if (program) {
                gl.deleteProgram(program);
            }

            gl.getExtension("WEBGL_lose_context")?.loseContext();
        } catch {
            /* A lost graphics context has no remaining usable resources. */
        }
    };

    try {
        for (const [type, source] of [
            [gl.VERTEX_SHADER, vertex],
            [gl.FRAGMENT_SHADER, fragment],
        ] as const) {
            const shader = gl.createShader(type);

            if (!shader) {
                throw new Error("Shader unavailable.");
            }

            shaders.push(shader);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);

            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                throw new Error("Shader compilation failed.");
            }
        }

        program = gl.createProgram();

        if (!program) {
            throw new Error("Program unavailable.");
        }

        for (const shader of shaders) {
            gl.attachShader(program, shader);
        }

        gl.linkProgram(program);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error("Program linking failed.");
        }

        const uniforms = Object.fromEntries(
            [
                "u_size",
                "u_time",
                "u_level",
                "u_peak",
                "u_color",
                "u_bands[0]",
            ].map((name) => [name, gl.getUniformLocation(program!, name)]),
        );
        const bands = new Float32Array(16);

        return {
            dispose,
            draw: (frame, seconds, color, autoColor) => {
                if (closed || gl.isContextLost()) {
                    throw new Error("Graphics context lost.");
                }

                gl.viewport(0, 0, canvas.width, canvas.height);

                gl.useProgram(program);

                gl.uniform2f(uniforms.u_size!, canvas.width, canvas.height);
                gl.uniform1f(uniforms.u_time!, seconds);
                gl.uniform1f(uniforms.u_level!, (frame?.rms ?? 0) / 255);
                gl.uniform1f(uniforms.u_peak!, (frame?.peak ?? 0) / 255);
                const rgb = colorValues(color, seconds, autoColor);

                gl.uniform3f(uniforms.u_color!, ...rgb);

                for (let index = 0; index < 16; index++) {
                    bands[index] = (frame?.bands[index] ?? 0) / 255;
                }

                gl.uniform1fv(uniforms["u_bands[0]"]!, bands);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            },
        };
    } catch (cause: unknown) {
        dispose();

        throw cause;
    }
}

export function spectrumRenderer(canvas: HTMLCanvasElement): VisualRenderer {
    const context = canvas.getContext("2d", { alpha: false });

    if (!context) {
        throw new Error("Canvas unavailable.");
    }

    let closed = false;

    return {
        dispose: () => {
            closed = true;
        },
        draw: (frame, seconds, color, autoColor) => {
            if (closed) {
                return;
            }

            const w = canvas.width,
                h = canvas.height;

            context.fillStyle = "#091013";
            context.fillRect(0, 0, w, h);
            context.strokeStyle = "#b8efb312";
            context.lineWidth = 1;
            context.beginPath();

            for (let row = 1; row < 6; row++) {
                context.moveTo(0, (h * row) / 6);
                context.lineTo(w, (h * row) / 6);
            }

            context.stroke();
            const rgb = colorValues(color, seconds, autoColor)
                .map((v) => Math.round(v * 255))
                .join(",");
            const gap = Math.max(2, w / 130),
                column = (w - gap * 17) / 16;

            for (let index = 0; index < 16; index++) {
                const height = Math.max(
                    2,
                    ((frame?.bands[index] ?? 0) / 255) * h * 0.72,
                );
                const x = gap + index * (column + gap),
                    y = h * 0.82 - height;

                context.fillStyle = `rgba(${rgb},0.83)`;
                context.fillRect(x, y, Math.max(1, column), height);
                context.fillStyle = `rgba(${rgb},0.13)`;
                context.fillRect(
                    x,
                    h * 0.82 + gap,
                    Math.max(1, column),
                    height * 0.14,
                );
                context.fillStyle = `rgba(${rgb},1)`;
                context.fillRect(
                    x,
                    y,
                    Math.max(1, column),
                    Math.max(1, h / 180),
                );
            }
        },
    };
}
