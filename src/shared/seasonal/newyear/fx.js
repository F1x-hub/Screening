/**
 * New Year season: the page's half of the live layer.
 *
 * What moves in the air is drawn by a worker (sky.js) on canvases handed over here. The
 * page keeps what belongs to it: the forest in its margins, the snow lying on posters and
 * panels, the logo's clap and the Home sign's own drawing. It works only when something
 * happens (a card comes into view, lifts or loses snow, the window changes), so the
 * season takes nothing from scrolling and clicks. Only the opened sign runs a loop, and
 * only while it is on the screen.
 *
 * Everything stops while the tab is hidden, while the player is open and in fullscreen.
 * Under reduced motion the sky is one still picture, the snow lies and nothing falls.
 */
(function (g) {
    'use strict';

    const A = g.NyArt;
    const WORKER_PATH = 'src/shared/seasonal/newyear/sky.js';
    /* Kept for the tab: a computer that could not keep up starts the next page with less snow. */
    const LITE_KEY = 'movieExtensionSeasonLite';

    /* Snow is kept in columns this wide. */
    const COL = 3;
    /* What a pile's own canvas leaves around the card's top edge. */
    const ABOVE = 24, BELOW = 10, SIDE = 3;
    /* Snow is ready this long before its card comes into view. */
    const NEAR = 240;
    const WATCH_LIMIT = 1500;
    /* Rows of a list (Ratings' «Список») share one surface: the list itself. */
    const SURFACE_SELECTOR = '.featured-card:not(.featured-card--skeleton), .movie-card-component:not(.mc-is-loading):not(.movies-grid--list > *), .movies-grid--list, [data-snow-surface]';

    function box(className, html = '') {
        const el = document.createElement('div');
        el.className = className;
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = html;
        return el;
    }

    function mount(layer, { quiet, santa }) {
        const root = document.documentElement;
        const reduced = g.matchMedia('(prefers-reduced-motion: reduce)').matches;
        /* Beside a broadcast nothing may fall across the video; under reduced motion nothing falls at all. */
        const still = quiet || reduced;
        let W = g.innerWidth, H = g.innerHeight, dpr = g.devicePixelRatio;
        let dead = false, paused = isPaused();

        const listening = new AbortController();
        const on = (target, type, handler, capture = false) => target.addEventListener(type, handler, { passive: true, capture, signal: listening.signal });
        const timers = new Set();
        const later = (fn, ms) => {
            const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
            timers.add(id);
        };

        /* ---------- Layers ---------- */

        const sky = box('ny-sky', '<canvas></canvas><canvas class="ny-sky__aurora"></canvas>');
        const flight = santa && !still ? box('ny-flight', '<canvas></canvas>') : null;
        const ground = quiet ? null : box('ny-piles');
        document.body.prepend(...[sky, flight].filter(Boolean));
        if (ground) document.body.append(ground);
        const wingHtml = side => `<div class="ny-wing ny-wing--${side}"><div class="ny-wing__layer ny-wing__far" data-depth="5"></div><div class="ny-wing__layer ny-wing__near" data-depth="13"></div></div>`;
        layer.innerHTML = wingHtml('left') + wingHtml('right') + (still ? '' : '<canvas class="ny-fx"></canvas>');
        const wing = layer.querySelector('.ny-wing');
        let forest = wing.offsetWidth;
        const boughs = [...layer.querySelectorAll('[data-depth]')].map(el => ({ el, depth: +el.dataset.depth }));

        let pileInk = null;
        function readColors() {
            const P = A.palette(root), cs = getComputedStyle(root);
            const gradient = new OffscreenCanvas(1, 1).getContext('2d').createLinearGradient(0, -16, 0, 2);
            gradient.addColorStop(0, A.rgb(P.snowHi));
            gradient.addColorStop(0.72, A.rgb(P.snowHi));
            gradient.addColorStop(1, A.rgb(P.snowMid));
            pileInk = { snow: gradient, line: cs.getPropertyValue('--ny-pile-line').trim() };
            return { isLight: P.isLight, star: P.star, warm: P.warm, flake: A.parse(cs.getPropertyValue('--ny-flake')).join(',') };
        }

        const worker = new Worker(g.chrome?.runtime?.getURL ? g.chrome.runtime.getURL(WORKER_PATH) : '/' + WORKER_PATH);
        const tell = (message, given) => worker.postMessage(message, given);
        worker.onerror = event => console.warn('NewYearDecor: the sky is unavailable', event.message);
        worker.onmessage = ({ data }) => {
            if (data.piles) takeHeights(data.piles);
            if (data.lite) sessionStorage.setItem(LITE_KEY, '1');
            if (data.landed) {
                flight.classList.remove('is-on');
                later(fly, 45000);
            }
        };
        const canvases = { stars: sky.firstChild, aurora: sky.lastChild };
        if (!still) canvases.snow = layer.querySelector('.ny-fx');
        if (flight) canvases.flight = flight.firstChild;
        for (const name in canvases) canvases[name] = canvases[name].transferControlToOffscreen();
        tell({
            start: { sky: canvases, W, H, wing: forest, dpr, column: COL, lite: !!sessionStorage.getItem(LITE_KEY), colors: readColors() },
            scroll: [g.scrollX, g.scrollY]
        }, Object.values(canvases));

        /* These layers scroll with the page and are as tall as it, never taller. */
        const fitted = [ground, flight].filter(Boolean);
        function fitToPage() {
            const height = `${Math.max(document.body.offsetHeight, H)}px`;
            fitted.forEach(el => { el.style.height = height; });
            remeasureSoon();
        }
        const bodyObserver = new ResizeObserver(fitToPage);
        bodyObserver.observe(document.body);

        /* ---------- Snow on cards and panels ---------- */

        const surfaceOf = new WeakMap();
        /* Those near the window, by id. Each has a canvas of its own that scrolls with the page. */
        const active = new Map();
        /* A row that scrolls sideways cuts the snow of the cards it hides and carries it along. */
        const rows = new Map();
        const page = { el: null, x: 0, y: 0, shift: 0, inner: ground, l: -Infinity, r: Infinity };
        const spare = [];
        let nextId = 0, came = [], moved = [], left = [];

        function flush() {
            const news = { left, came, moved };
            left = [];
            came = [];
            moved = [];
            if (!still && (news.left.length || news.came.length || news.moved.length)) tell(news);
        }

        function buildSurface(el) {
            /* A frameless card's top edge is its poster's: the poster has the corners and lifts on hover. */
            const edge = (el.matches('.mc-variant-search') && el.querySelector('.mc-poster-container')) || el;
            const width = edge.offsetWidth;
            const declared = el.dataset.snowSurface;
            const inset = declared ? +declared : Math.max(1, (parseFloat(getComputedStyle(edge).borderTopLeftRadius) || 0) - 3);
            const n = Math.ceil((width - inset * 2) / COL) + 1;
            if (n < 8) return null;
            const most = Math.min(19, 7 + (width - inset * 2) * 0.03);
            const h = new Float32Array(n), cap = new Float32Array(n);
            const r = A.rng(width + inset * 7 + (el.offsetLeft | 0));
            const a = r() * A.TAU, b = r() * A.TAU;
            for (let i = 0; i < n; i++) {
                const u = i / (n - 1);
                cap[i] = most * (1 - Math.pow(Math.abs(2 * u - 1), 5)) * (0.72 + 0.2 * Math.sin(u * 9 + a) + 0.12 * Math.sin(u * 23 + b));
                h[i] = cap[i] * (0.5 + r() * 0.1);
            }
            /* A surface may keep a stretch clear, like the sign behind the tree. */
            const carveX = +el.dataset.snowCarveX, carveHalf = +el.dataset.snowCarveHalf;
            if (carveX && carveHalf) {
                for (let i = 0; i < n; i++) {
                    const q = A.clamp((Math.abs(i * COL - (carveX - inset)) - carveHalf) / 26, 0, 1);
                    cap[i] *= q;
                    h[i] *= q;
                }
            }
            const drips = [];
            for (let i = 0; i < n / 22; i++) drips.push({ c: 3 + r() * (n - 6) | 0, len: 2 + r() * 5, w: 3 + r() * 5 });
            return { id: ++nextId, el, edge, width, inset, h, cap, drips, clip: sideClipOf(el), row: null, canvas: null, x: 0, y: 0, at: '', trackUntil: 0 };
        }

        /* The nearest box that cuts its content off at the sides: a row that scrolls sideways
           (Home's rows, «Похожие фильмы», any rail). */
        function sideClipOf(el) {
            for (let p = el.parentElement; p && p !== document.body && p !== root; p = p.parentElement) {
                if (getComputedStyle(p).overflowX !== 'visible') return p;
            }
            return null;
        }

        function readRow(row) {
            const r = row.el.getBoundingClientRect();
            row.x = row.l = r.left + g.scrollX;
            row.r = row.l + r.width;
            /* Room for the snow of cards that stand at the very top of the row. */
            row.y = r.top + g.scrollY - ABOVE * 2;
            row.height = r.height + ABOVE * 2;
            row.shift = row.el.scrollLeft;
        }

        function writeRow(row) {
            if (!row.inner) {
                const el = box('ny-piles__row', '<div></div>');
                row.inner = el.firstChild;
                ground.append(el);
            }
            const { style } = row.inner.parentElement;
            style.transform = `translate(${row.x}px, ${row.y}px)`;
            style.width = `${row.r - row.l}px`;
            style.height = `${row.height}px`;
            row.inner.style.transform = `translateX(${-row.shift}px)`;
        }

        function rowOf(clip) {
            if (!clip) return page;
            let row = rows.get(clip);
            if (!row) {
                row = { el: clip, inner: null, count: 0 };
                rows.set(clip, row);
                readRow(row);
            }
            return row;
        }

        function read(s) {
            const r = s.edge.getBoundingClientRect();
            const x = r.left + s.inset + g.scrollX, y = r.top + g.scrollY;
            if (!r.width || (x === s.x && y === s.y)) return false;
            s.x = x;
            s.y = y;
            return true;
        }

        /* On whole device pixels, where the browser puts the card itself. */
        const snap = v => Math.round(v * dpr) / dpr;
        function place(s) {
            const at = `translate(${snap(s.x - SIDE - s.row.x + s.row.shift)}px, ${snap(s.y - ABOVE - s.row.y)}px)`;
            if (at === s.at) return;
            s.at = at;
            s.canvas.style.transform = at;
        }

        const noteMove = s => moved.push(s.id, s.x, s.y, s.row.l, s.row.r);

        function hold(list) {
            list.forEach(s => {
                s.row = rowOf(s.clip);
                read(s);
            });
            list.forEach(s => {
                if (s.row !== page && !s.row.count++) writeRow(s.row);
                s.canvas = spare.pop() || document.createElement('canvas');
                s.at = '';
                s.row.inner.append(s.canvas);
                place(s);
                draw(s);
                active.set(s.id, s);
                came.push({ id: s.id, x: s.x, y: s.y, w: (s.h.length - 1) * COL, l: s.row.l, r: s.row.r, h: s.h, cap: s.cap });
            });
        }

        function letGo(s) {
            if (!active.delete(s.id)) return;
            s.canvas.remove();
            spare.push(s.canvas);
            s.canvas = null;
            tracked.delete(s);
            left.push(s.id);
            if (s.row === page || --s.row.count) return;
            s.row.inner.parentElement.remove();
            rows.delete(s.row.el);
        }

        /* Under a pixel of snow is no snow at all: nothing is drawn there, no outline either. */
        const lift = v => (v > 0.7 ? v - 0.7 : 0);
        function draw(s) {
            const { canvas, h, drips } = s, n = h.length;
            const scale = Math.min(dpr, 2);
            const width = Math.ceil(((n - 1) * COL + SIDE * 2) * scale), height = Math.ceil((ABOVE + BELOW) * scale);
            /* Painted together with the page: a layer of its own for each would cost more than the snow. */
            const c = canvas.getContext('2d', { willReadFrequently: true });
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
                canvas.style.width = `${width / scale}px`;
                canvas.style.height = `${height / scale}px`;
            } else {
                c.setTransform(1, 0, 0, 1, 0, 0);
                c.clearRect(0, 0, width, height);
            }
            c.setTransform(scale, 0, 0, scale, SIDE * scale, ABOVE * scale);

            const floor = 0.5;
            let x0 = 0, y0 = floor - lift(h[0]);
            c.fillStyle = pileInk.snow;
            c.beginPath();
            c.moveTo(-1, floor);
            c.lineTo(x0, y0);
            for (let i = 1; i < n; i++) {
                const x1 = i * COL, y1 = floor - lift(h[i]);
                c.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
                x0 = x1;
                y0 = y1;
            }
            c.lineTo((n - 1) * COL + 1, floor);
            for (let i = drips.length - 1; i >= 0; i--) {
                const drip = drips[i], deep = h[drip.c] - 5;
                if (deep < 0) continue;
                const x = drip.c * COL, half = drip.w / 2, end = floor + drip.len * Math.min(1, deep / 5);
                c.lineTo(x + half, floor);
                c.quadraticCurveTo(x + half, end, x, end);
                c.quadraticCurveTo(x - half, end, x - half, floor);
            }
            c.closePath();
            c.fill();

            /* The outline (light theme) and the contact shadow follow the snow, not the card. */
            const trace = (least, yAt) => {
                let pen = false;
                c.beginPath();
                for (let i = 0; i < n; i++) {
                    const e = lift(h[i]);
                    if (e <= least) pen = false;
                    else if (pen) c.lineTo(i * COL, yAt(e));
                    else {
                        c.moveTo(i * COL, yAt(e));
                        pen = true;
                    }
                }
            };
            if (pileInk.line) {
                trace(0.5, e => floor - e);
                c.strokeStyle = pileInk.line;
                c.lineWidth = 0.8;
                c.lineJoin = 'round';
                c.stroke();
            }
            trace(1, () => floor + 1);
            c.strokeStyle = 'rgba(0,0,0,0.14)';
            c.lineWidth = 2;
            c.stroke();
        }

        function takeHeights(list) {
            for (let i = 0; i < list.length; i += 2) {
                const s = active.get(list[i]);
                if (!s) continue;
                s.h = list[i + 1];
                draw(s);
            }
        }

        const io = quiet ? null : new IntersectionObserver(entries => {
            const fresh = [];
            /* A quick pass brings a card in and out in one batch: only where it ended counts. */
            new Map(entries.map(entry => [entry.target, entry.isIntersecting])).forEach((isNear, target) => {
                let s = surfaceOf.get(target);
                if (!isNear) {
                    if (s) letGo(s);
                    return;
                }
                if (s && active.has(s.id)) return;
                if (!s || s.width !== s.edge.offsetWidth) {
                    s = buildSurface(target);
                    if (!s) return;
                    surfaceOf.set(target, s);
                }
                fresh.push(s);
            });
            hold(fresh);
            flush();
        }, { rootMargin: `${NEAR}px 0px`, scrollMargin: `0px ${NEAR}px` });

        /* Cards a long page loaded later get snow too. A card that left the page, or stopped
           being a surface (its grid became a list), is let go. */
        const watched = new Set();
        function scan() {
            if (dead || !io || paused) return;
            const found = new Set(document.querySelectorAll(SURFACE_SELECTOR));
            watched.forEach(el => {
                if (found.has(el)) return;
                io.unobserve(el);
                watched.delete(el);
                const s = surfaceOf.get(el);
                if (s) letGo(s);
            });
            for (const el of found) {
                if (watched.size >= WATCH_LIMIT) break;
                if (watched.has(el)) continue;
                watched.add(el);
                io.observe(el);
            }
            remeasureSoon();
        }
        function scanAgain() {
            later(() => g.requestIdleCallback(() => {
                scan();
                if (!dead) scanAgain();
            }, { timeout: 1000 }), 1200);
        }

        /* ---------- Cards that move ---------- */

        const tracked = new Set();
        let raf = 0, layoutDirty = false, movingUntil = 0, zoneEl = null, zoneAt = '';
        function wake() {
            if (!raf && !dead && !paused) raf = requestAnimationFrame(frame);
        }
        function remeasureSoon() {
            layoutDirty = true;
            wake();
        }

        function remeasure(widths) {
            rows.forEach(readRow);
            const resized = [], shifted = [];
            active.forEach(s => {
                /* The layout width, not the rect's: a pressed card is scaled by a transform, and a
                   width that never matches the pile's would rebuild it again and again. */
                if (widths && Math.abs(s.edge.offsetWidth - s.width) > 1) resized.push(s);
                else if (read(s)) shifted.push(s);
            });
            if (zoneEl) {
                const r = zoneEl.getBoundingClientRect(), x = g.scrollX, y = g.scrollY;
                const zone = [r.left + x, r.top + y, r.right + x, r.bottom + y];
                if (zoneAt !== zone.join()) {
                    zoneAt = zone.join();
                    tell({ zone });
                }
            }
            rows.forEach(writeRow);
            active.forEach(place);
            shifted.forEach(noteMove);
            /* The observer finds a card again with its new width and builds its snow for it. */
            resized.forEach(s => {
                letGo(s);
                io.unobserve(s.el);
                io.observe(s.el);
            });
        }

        function frame(now) {
            raf = 0;
            if (dead || paused) return;
            const moving = now < movingUntil;
            if (layoutDirty || moving) {
                const widths = layoutDirty;
                layoutDirty = false;
                remeasure(widths);
            } else {
                tracked.forEach(s => {
                    if (!read(s)) return;
                    place(s);
                    noteMove(s);
                });
            }
            tracked.forEach(s => { if (now > s.trackUntil) tracked.delete(s); });
            flush();
            if (drawSign(now) || moving || tracked.size) wake();
        }

        /* A card lifts under the pointer and is pressed down: its snow goes with it. */
        on(document, 'transitionrun', event => {
            if (!/^(transform|translate|scale)$/.test(event.propertyName)) return;
            const s = surfaceOf.get(event.target.closest?.(SURFACE_SELECTOR));
            if (!s || !active.has(s.id)) return;
            s.trackUntil = performance.now() + 450;
            tracked.add(s);
            wake();
        });

        on(document, 'scroll', event => {
            const row = rows.get(event.target);
            if (!row) return;
            const by = row.el.scrollLeft - row.shift;
            if (!by) {
                movingUntil = performance.now() + 200;
                wake();
                return;
            }
            row.shift += by;
            row.inner.style.transform = `translateX(${-row.shift}px)`;
            active.forEach(s => {
                if (s.row !== row) return;
                s.x -= by;
                noteMove(s);
            });
            flush();
        }, true);

        /* ---------- Scroll and pointer ---------- */

        if (!still) on(g, 'scroll', () => tell({ scroll: [g.scrollX, g.scrollY] }));

        const P = { x: W / 2, y: H / 2, vx: 0, vy: 0, seen: false, t: 0 };
        let leanedAt = 0;
        if (!reduced) on(g, 'pointermove', event => {
            const { clientX: x, clientY: y, timeStamp: at } = event;
            if (!quiet) tell({ pointer: [x, y, at] });
            const dt = Math.max(0.008, (at - P.t) / 1000);
            if (P.seen) {
                P.vx += ((x - P.x) / dt - P.vx) * 0.35;
                P.vy += ((y - P.y) / dt - P.vy) * 0.35;
            }
            Object.assign(P, { x, y, t: at, seen: true });
            /* The forest leans after the pointer: CSS eases it there (.ny-wing__layer). */
            if (at - leanedAt < 80 || !forest) return;
            leanedAt = at;
            boughs.forEach(({ el, depth }) => {
                el.style.translate = `${((0.5 - x / W) * depth * 2).toFixed(1)}px ${((0.5 - y / H) * depth * 0.7).toFixed(1)}px`;
            });
        });

        /* ---------- The Home sign draws itself, while it is on the screen ---------- */

        const tickers = new Set();
        let t = 8, drawnAt = 0, signDue = false;
        /* Under reduced motion the sign draws once each time this is called. */
        function redraw() {
            signDue = true;
            wake();
        }
        function drawSign(now) {
            const near = [...tickers].filter(ticker => ticker.near);
            if (!near.length || (reduced && !signDue)) {
                drawnAt = 0;
                return false;
            }
            /* High-refresh displays (120 to 240 Hz) keep about 60 to 75 frames a second. */
            if (now - drawnAt < 12.5) return true;
            const dt = reduced ? 0 : drawnAt ? Math.min(0.05, (now - drawnAt) / 1000) : 1 / 60;
            drawnAt = now;
            signDue = false;
            t += dt;
            P.vx *= Math.exp(-dt * 7);
            P.vy *= Math.exp(-dt * 7);
            /* One that throws is dropped: a broken piece must not fail on every frame. */
            near.forEach(ticker => {
                try {
                    ticker.fn(t, dt, P);
                } catch (error) {
                    tickers.delete(ticker);
                    console.warn('NewYearDecor: a ticker failed and was removed', error);
                }
            });
            return !reduced;
        }

        /* Calls fn(true/false) as `el` comes near the window and leaves it. */
        function watchNear(el, fn) {
            const observer = new IntersectionObserver(entries => fn(entries.at(-1).isIntersecting), { rootMargin: '160px 0px' });
            observer.observe(el);
            return () => observer.disconnect();
        }

        /* Snow and sparks thrown by the page, sent together. */
        let thrown = [];
        function emit(x, y, vx, vy, life, size, kind = 0) {
            if (still) return;
            if (!thrown.length) {
                queueMicrotask(() => {
                    tell({ parts: thrown });
                    thrown = [];
                });
            }
            thrown.push(x, y, vx, vy, life, size, kind);
        }

        /* ---------- Santa, through the free band of sky on Home ---------- */

        /* From the hero's lower edge to the top of what stands under it, when both are on the screen. */
        function skyBand() {
            const hero = document.querySelector('.home-hero');
            if (!hero) return null;
            const next = document.querySelector('.ny-marquee, .ny-strip') || document.getElementById('personal-tier');
            const top = hero.getBoundingClientRect().bottom;
            const bottom = next ? next.getBoundingClientRect().top : top + 110;
            return top > 40 && bottom < H - 10 ? [top, bottom] : null;
        }
        function fly() {
            /* The sky band has scrolled away: try again rather than fly behind solid content. */
            const band = paused ? null : skyBand();
            if (!band) {
                later(fly, 8000);
                return;
            }
            /* The canvas lies in the page, not in the window: a page scrolled during a pass takes
               Santa along with his band instead of leaving him behind headings and poster titles. */
            flight.style.setProperty('--ny-flight-top', `${g.scrollY}px`);
            flight.classList.add('is-on');
            tell({ fly: band });
        }
        if (flight) later(fly, 3400);

        /* ---------- The logo claps now and then, and the clap shakes snow loose ---------- */

        function clap() {
            later(clap, 9000 + Math.random() * 8000);
            if (paused) return;
            document.querySelectorAll('.nav-logo, [data-seasonal-logo]').forEach(logo => {
                const mark = logo.querySelector('.season-logo');
                if (!mark?.getBoundingClientRect().width) return;
                logo.classList.add('is-clap');
                later(() => {
                    const r = mark.getBoundingClientRect();
                    const x = r.left + r.width / 2;
                    /* The bar is solid and above this layer: the snow shows from its lower edge. */
                    const bar = logo.closest('.nav-header');
                    const y = bar ? Math.max(r.bottom, bar.getBoundingClientRect().bottom) : r.bottom;
                    for (let i = Math.min(70, 26 * r.width / 30); i > 0; i--) {
                        emit(x + (Math.random() - 0.5) * r.width * 0.85, y + Math.random() * 3, (Math.random() - 0.5) * 90, 10 + Math.random() * 70, 0.9 + Math.random() * 0.9, 1.1 + Math.random() * 1.9);
                    }
                }, 170);
                later(() => logo.classList.remove('is-clap'), 950);
            });
        }
        if (!still) later(clap, 2600);

        /* ---------- Pause, resize ---------- */

        function isPaused() {
            return document.hidden || document.body.classList.contains('player-modal-open') || !!document.fullscreenElement;
        }
        function syncPause() {
            if (dead || isPaused() === paused) return;
            paused = !paused;
            if (!still) tell({ run: !paused });
            if (!paused) remeasureSoon();
        }
        on(document, 'visibilitychange', syncPause);
        on(document, 'fullscreenchange', syncPause);
        const bodyClass = new MutationObserver(syncPause);
        bodyClass.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        if (!still) tell({ run: !paused });

        let resizeTimer = 0;
        function resizeSoon() {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                W = g.innerWidth;
                H = g.innerHeight;
                dpr = g.devicePixelRatio;
                forest = wing.offsetWidth;
                tell({ size: [W, H, forest] });
                fitToPage();
                active.forEach(draw);
            }, 180);
        }
        on(g, 'resize', resizeSoon);

        scan();
        scanAgain();

        return {
            reduced,
            emit,
            later,
            /* Calls fn(t, dt, pointer) for every frame while `el` is on the screen. */
            addTicker(fn, el) {
                const ticker = { fn, near: false };
                tickers.add(ticker);
                const off = watchNear(el, near => {
                    ticker.near = near;
                    redraw();
                });
                return () => {
                    off();
                    tickers.delete(ticker);
                };
            },
            /* A canvas given to the worker is never the page's again, so every aurora gets a new one. */
            addAurora(slot) {
                const id = ++nextId;
                const canvas = document.createElement('canvas');
                slot.replaceChildren(canvas);
                const given = canvas.transferControlToOffscreen();
                tell({ aurora: { id, canvas: given } }, [given]);
                const off = watchNear(slot, near => tell({ show: [id, near] }));
                return () => {
                    off();
                    canvas.remove();
                    tell({ drop: id });
                };
            },
            setSparklerZone(el) {
                zoneEl = el;
                zoneAt = '';
                if (el) remeasureSoon();
                else tell({ zone: null });
            },
            setFireworks(isOn) { tell({ fireworks: !!isOn && !reduced }); },
            redraw,
            rescanSurfaces: scan,
            /* For a change of layout: cards that slide with the page keep their snow. */
            holdPiles(ms) {
                movingUntil = performance.now() + ms + 150;
                tell({ hold: ms });
                remeasureSoon();
            },
            recolor() {
                tell({ colors: readColors() });
                active.forEach(draw);
            },
            destroy() {
                dead = true;
                listening.abort();
                cancelAnimationFrame(raf);
                clearTimeout(resizeTimer);
                timers.forEach(clearTimeout);
                io?.disconnect();
                bodyObserver.disconnect();
                bodyClass.disconnect();
                worker.terminate();
                sky.remove();
                flight?.remove();
                ground?.remove();
                /* The timer that ends a clap is gone with the others: the next loop's first clap must play. */
                document.querySelectorAll('.is-clap').forEach(logo => logo.classList.remove('is-clap'));
                layer.innerHTML = '';
            }
        };
    }

    /* ---------- The season's entry point for SeasonalThemeService ---------- */

    let current = null, currentLayer = null, themeObserver = null, motionQuery = null;
    const readyCallbacks = new Set();

    function start() {
        current = mount(currentLayer, {
            quiet: /\/pages\/live\//.test(location.pathname),
            santa: /\/pages\/home\//.test(location.pathname)
        });
        readyCallbacks.forEach(fn => fn(current));
    }

    /* Reduced motion decides what is there at all: a change of it starts the layer again. */
    function restart() {
        current.destroy();
        start();
    }

    g.NewYearDecor = {
        mount(layer) {
            if (currentLayer === layer) return;
            this.unmount();
            currentLayer = layer;
            start();
            g.NyFrost?.start();
            /* A theme switch changes the sky and the snow's colors; the snow keeps falling. */
            const isLight = () => document.documentElement.classList.contains('light-theme');
            let wasLight = isLight();
            themeObserver = new MutationObserver(() => {
                if (isLight() === wasLight) return;
                wasLight = !wasLight;
                current.recolor();
            });
            themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
            motionQuery = g.matchMedia('(prefers-reduced-motion: reduce)');
            motionQuery.addEventListener('change', restart);
        },
        unmount() {
            if (!currentLayer) return;
            g.NyFrost?.stop();
            themeObserver.disconnect();
            motionQuery.removeEventListener('change', restart);
            current.destroy();
            current = currentLayer = null;
        },
        /* The sign attaches itself to the layer, now or whenever the layer (re)starts. */
        onReady(fn) {
            readyCallbacks.add(fn);
            if (current) fn(current);
            return () => readyCallbacks.delete(fn);
        }
    };
})(window);
