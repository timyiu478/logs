document.addEventListener("DOMContentLoaded", () => {
    const canvas = document.getElementById("dynamic-art-bg");
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    // Render soft radial orbs at 1/4 resolution (16x fewer pixels) — CSS upscales smoothly
    const RENDER_SCALE = 0.25;
    const SPRITE_SIZE = 128;
    const FRAME_INTERVAL_MS = (1000 / 30) - 2; // Steady 30fps with 2ms vsync tolerance for 60Hz/120Hz displays
    const CLEAR_STYLE = "rgba(248, 250, 252, 0.45)";

    const colors = [
        "rgba(25, 110, 160, 0.5)",
        "rgba(15, 20, 30, 0.6)",
        "rgba(90, 0, 220, 0.4)",
        "rgba(138, 43, 226, 0.3)"
    ];

    // Pre-render each orb color into a tiny offscreen sprite once (avoids per-frame gradient allocation)
    const sprites = colors.map((color) => {
        const off = document.createElement("canvas");
        off.width = SPRITE_SIZE;
        off.height = SPRITE_SIZE;
        const octx = off.getContext("2d");
        const half = SPRITE_SIZE / 2;
        const grad = octx.createRadialGradient(half, half, 0, half, half, half);
        grad.addColorStop(0, color);
        grad.addColorStop(1, "rgba(255, 255, 255, 0)");
        octx.fillStyle = grad;
        octx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
        return off;
    });

    let viewWidth = window.innerWidth;
    let viewHeight = window.innerHeight;
    let cw = 1;
    let ch = 1;
    let orbs = [];
    let rafId = null;
    let lastFrameTime = 0;

    function resize() {
        viewWidth = window.innerWidth;
        viewHeight = window.innerHeight;
        cw = Math.max(1, Math.round(viewWidth * RENDER_SCALE));
        ch = Math.max(1, Math.round(viewHeight * RENDER_SCALE));
        canvas.width = cw;
        canvas.height = ch;
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(0, 0, cw, ch);
        for (let i = 0; i < orbs.length; i++) {
            orbs[i].draw();
        }
    }

    class Orb {
        constructor() {
            this.baseRadius = Math.random() * 200 + 150;
            this.radius = this.baseRadius;
            this.x = Math.random() * viewWidth;
            this.y = Math.random() * viewHeight;

            this.angle = Math.random() * Math.PI * 2;
            this.baseSpeed = Math.random() * 0.5 + 0.2;
            this.speed = this.baseSpeed;

            this.vx = 0;
            this.vy = 0;
            this.friction = 0.95;

            this.sprite = sprites[Math.floor(Math.random() * sprites.length)];

            this.pulseCycle = Math.random() * Math.PI * 2;
            this.pulseRate = Math.random() * 0.02 + 0.01;
        }

        applyForce(fx, fy) {
            this.vx += fx;
            this.vy += fy;
        }

        update(step) {
            this.pulseCycle += this.pulseRate * step;
            const pulse = (Math.sin(this.pulseCycle) + 1) * 0.5;
            const p2 = pulse * pulse;

            this.speed = this.baseSpeed + (p2 * p2 * 2.5);
            this.radius = this.baseRadius * (1 - pulse * 0.12);

            this.angle += (Math.random() - 0.5) * 0.04 * step;

            const ambientX = Math.cos(this.angle) * this.speed * step;
            const ambientY = Math.sin(this.angle) * this.speed * step;

            this.x += ambientX + this.vx * step;
            this.y += ambientY + this.vy * step;

            const damping = step === 1 ? this.friction : Math.pow(this.friction, step);
            this.vx *= damping;
            this.vy *= damping;

            const margin = 150;
            if (this.x < -margin) { this.x = -margin; this.angle = Math.PI - this.angle; this.vx *= -1; }
            if (this.x > viewWidth + margin) { this.x = viewWidth + margin; this.angle = Math.PI - this.angle; this.vx *= -1; }
            if (this.y < -margin) { this.y = -margin; this.angle = -this.angle; this.vy *= -1; }
            if (this.y > viewHeight + margin) { this.y = viewHeight + margin; this.angle = -this.angle; this.vy *= -1; }
        }

        draw() {
            const r = this.radius * RENDER_SCALE;
            const sx = this.x * RENDER_SCALE - r;
            const sy = this.y * RENDER_SCALE - r;
            const d = r * 2;
            ctx.drawImage(this.sprite, sx, sy, d, d);
        }
    }

    function handlePointerHit(clientX, clientY) {
        for (let i = 0; i < orbs.length; i++) {
            const orb = orbs[i];
            const dx = orb.x - clientX;
            const dy = orb.y - clientY;
            const hitRange = orb.radius * 1.5;

            if (Math.abs(dx) > hitRange || Math.abs(dy) > hitRange) continue;
            const distSq = dx * dx + dy * dy;
            if (distSq < hitRange * hitRange) {
                const distance = Math.sqrt(distSq);
                const forceStrength = (1 - distance / hitRange) * 28;
                const angle = Math.atan2(dy, dx);
                orb.applyForce(Math.cos(angle) * forceStrength, Math.sin(angle) * forceStrength);
            }
        }
    }

    function animate(now) {
        rafId = requestAnimationFrame(animate);

        const elapsed = now - lastFrameTime;
        if (lastFrameTime && elapsed < FRAME_INTERVAL_MS) return;

        // Normalize physics step to 60fps units, clamped to prevent jumps after tab wake
        const step = lastFrameTime ? Math.min(elapsed / 16.6667, 3) : 1;
        lastFrameTime = now;

        // Constant clear alpha so orb opacity never shifts or blinks on interaction
        ctx.fillStyle = CLEAR_STYLE;
        ctx.fillRect(0, 0, cw, ch);

        for (let i = 0; i < orbs.length; i++) {
            orbs[i].update(step);
            orbs[i].draw();
        }
    }

    function start() {
        if (rafId !== null) return;
        lastFrameTime = 0;
        rafId = requestAnimationFrame(animate);
    }

    function stop() {
        if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
    }

    function init() {
        resize();

        let resizeTimer = null;
        window.addEventListener("resize", () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(resize, 120);
        }, { passive: true });

        window.addEventListener("pointerdown", (e) => {
            handlePointerHit(e.clientX, e.clientY);
        }, { passive: true });

        document.addEventListener("visibilitychange", () => {
            if (document.hidden) {
                stop();
            } else {
                start();
            }
        });

        const numOrbs = viewWidth > 768 ? 10 : 5;
        orbs = [];
        for (let i = 0; i < numOrbs; i++) {
            orbs.push(new Orb());
        }

        if (!document.hidden) {
            start();
        }
    }

    init();
});
