import { Z } from './ZalpCore.js';
// WebGL2 renderer. Everything here is drawing only: nothing reads back into the game.
// A frame goes into an off-screen (HDR when the GPU allows it, multisampled) target: procedural sky with
// lit clouds and hazy parallax ridges, the destructible terrain from the mask texture (bevel lighting,
// grass over the rim, magma veins), water or lava, then one premultiplied sprite batch (alpha 0 in a
// vertex colour = additive glow). present() adds bloom, the explosion flash, grading and a vignette.
// Point lights (explosions, rockets, muzzle flashes) light the terrain and the sprites.
Z.R = (function () {
    let gl, canvas, frames, atlasTex, maskTex, fsVao;
    let progSky, progTer, progWat, progSpr, progBright, progBlur, progComp;
    let maskW = 1, maskH = 1;
    const view = { w: 1, h: 1, x: 0, y: 0, zoom: 1, dpr: 1 };
    const MAX_LIGHTS = 12;
    const lightPos = new Float32Array(MAX_LIGHTS * 4);
    const lightCol = new Float32Array(MAX_LIGHTS * 3);
    let lightCount = 0;
    const frameState = { theme: null, themeIdx: 0, time: 0, flash: 0, waterY: 1e9 };
    // off-screen targets
    const post = { on: false, hdr: false, samples: 0, w: 0, h: 0 };
    let msFbo, msRb, sceneFbo, sceneTex, bloom = [];

    const HEAD = `#version 300 es
precision highp float;
uniform vec2 u_res; uniform vec2 u_cam; uniform float u_zoom;
out vec4 o;
float sstep(float a, float b, float x){ float t = clamp((x - a)/(b - a), 0.0, 1.0); return t*t*(3.0 - 2.0*t); }
vec2 worldPos(){ return vec2(u_cam.x + (gl_FragCoord.x - u_res.x*0.5)/u_zoom, u_cam.y + (u_res.y*0.5 - gl_FragCoord.y)/u_zoom); }
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0 - 2.0*f);
    float a = hash(i), b = hash(i + vec2(1,0)), c = hash(i + vec2(0,1)), d = hash(i + vec2(1,1));
    return mix(mix(a,b,u.x), mix(c,d,u.x), u.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a*vnoise(p); p = p*2.03 + vec2(17.1, 9.2); a *= 0.5; } return s/0.9375; }
float fbm3(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++){ s += a*vnoise(p); p = p*2.07 + vec2(5.3, 11.7); a *= 0.5; } return s/0.875; }
`;
    // point lights shared by the terrain, water and sprite shaders
    const LIGHTS = `
#define MAXL ${MAX_LIGHTS}
uniform vec4 u_lp[MAXL]; uniform vec3 u_lc[MAXL]; uniform int u_nl;
vec3 pointLights(vec2 p, vec3 n){
    vec3 acc = vec3(0.0);
    for (int i = 0; i < MAXL; i++) {
        if (i >= u_nl) break;
        vec2 d = u_lp[i].xy - p; float r = u_lp[i].z;
        float dist = length(d);
        if (dist > r) continue;
        float att = 1.0 - dist / r; att *= att;
        vec3 l = normalize(vec3(d, r * 0.22));
        acc += u_lc[i] * u_lp[i].w * att * (0.35 + 0.65 * max(dot(n, l), 0.0));
    }
    return acc;
}
`;
    const FS_VERT = `#version 300 es
in vec2 a_pos; void main(){ gl_Position = vec4(a_pos, 0.0, 1.0); }`;

    // ---------------------------------------------------------------- sky
    const SKY = HEAD + `
uniform vec3 u_sky0, u_sky1, u_h0, u_h1, u_h2, u_cloud, u_sun;
uniform float u_time, u_wind, u_seed, u_stars, u_theme;
float ridge(float x, float f, float s){ return fbm(vec2(x*f + s, s*0.37)); }
// 0 meadow, 1 desert, 2 snow, 3 volcano
void main(){
    vec2 fc = gl_FragCoord.xy;
    float t = fc.y / u_res.y;
    float th = u_theme;
    // three-stop gradient: zenith, a lighter band over the horizon, a warm tint at the very bottom
    vec3 col = mix(u_sky1, u_sky0, pow(clamp(t, 0.0, 1.0), 0.8));
    col = mix(col, mix(u_sky1, u_sun, 0.35), sstep(0.45, 0.0, t) * 0.35);
    if (u_stars > 0.5) {
        vec2 sp = floor(fc / 2.0); float s = hash(sp + u_seed);
        float tw = 0.5 + 0.5*sin(u_time*2.0 + s*90.0);
        col += vec3(step(0.9972, s) * sstep(0.3, 0.9, t) * tw) * vec3(1.0, 0.85, 0.8);
        // faint ash-red nebula
        float neb = fbm(fc / u_res.y * 3.0 + u_seed);
        col += vec3(0.25, 0.05, 0.08) * sstep(0.55, 0.85, neb) * sstep(0.35, 1.0, t) * 0.5;
    }
    vec2 sunp = vec2(u_res.x*0.76 - u_cam.x*0.02*u_zoom, u_res.y*0.8 + u_cam.y*0.01*u_zoom);
    vec2 sv = (fc - sunp) / u_res.y;
    float sd = length(sv);
    float discR = th > 2.5 ? 0.095 : 0.07;
    col += u_sun * (sstep(discR + 0.006, discR - 0.004, sd) * 0.95 + exp(-sd*6.0)*0.45 + exp(-sd*22.0)*0.5);
    // god rays from the sun
    float ang = atan(sv.y, sv.x);
    float rays = fbm3(vec2(ang * 5.0, u_time * 0.05)) * 0.6 + fbm3(vec2(ang * 13.0 + 4.0, u_time * 0.08)) * 0.4;
    col += u_sun * sstep(0.45, 0.8, rays) * exp(-sd * 2.6) * 0.18 * sstep(discR, discR + 0.05, sd);
    // ice halo on the glacier
    if (th > 1.5 && th < 2.5) col += vec3(0.6, 0.75, 1.0) * exp(-pow((sd - 0.22) * 40.0, 2.0)) * 0.12;
    vec2 hp = vec2((fc.x - u_res.x*0.5)/u_zoom, (u_res.y*0.5 - fc.y)/u_zoom);
    // far wisps: thin streaks, slow
    vec2 wp = hp + u_cam*0.04 - vec2(u_wind*0.5, 0.0);
    float wisp = fbm(vec2(wp.x*0.0018, wp.y*0.02) + u_seed*1.3);
    float wband = sstep(80.0, -260.0, wp.y) * sstep(-900.0, -420.0, wp.y);
    col = mix(col, mix(u_cloud, u_sky0, 0.35), sstep(0.55, 0.8, wisp) * 0.4 * wband * (th > 1.5 && th < 2.5 ? 0.5 : 1.0));
    // near clouds: puffy, lit from the sun side, shaded underneath
    vec2 cp = hp + u_cam*0.08 - vec2(u_wind, 0.0);
    vec2 q = vec2(cp.x*0.0035, cp.y*0.011) + u_seed;
    q += vec2(fbm3(q*1.7), fbm3(q*1.7 + 3.1)) * 0.35;
    float cd = fbm(q);
    float cl = fbm(q + vec2(-0.05, 0.12));
    float band = sstep(260.0, -60.0, cp.y) * sstep(-700.0, -300.0, cp.y);
    float snowK = th > 1.5 && th < 2.5 ? 1.0 : 0.0;
    float cover = sstep(0.56 + snowK * 0.06, 0.76 + snowK * 0.04, cd) * band * (1.0 - snowK * 0.35);
    vec3 shade = mix(u_cloud, u_sky0 * 0.75 + u_h0 * 0.25, 0.55);
    if (th > 2.5) shade = mix(u_cloud * 0.5, vec3(0.9, 0.25, 0.1), 0.25);
    vec3 cc = mix(shade, u_cloud, clamp(0.55 + (cd - cl) * 6.0, 0.0, 1.0));
    cc += u_sun * 0.25 * sstep(0.62, 0.5, cd) * cover;          // bright, thin rims
    if (th > 2.5) cc += vec3(0.6, 0.12, 0.03) * sstep(-150.0, 120.0, cp.y) * 0.6;   // lit by the lava below
    col = mix(col, cc, cover * 0.85);
    // ridges, far to near, fading into the haze
    float f[4] = float[4](0.08, 0.14, 0.26, 0.45);
    float base[4] = float[4](380.0, 430.0, 560.0, 700.0);
    float amp[4] = float[4](300.0, 360.0, 300.0, 240.0);
    float fr[4] = float[4](0.0011, 0.0016, 0.0024, 0.0035);
    vec3 hc[4] = vec3[4](mix(u_h0, u_sky1, 0.45), u_h0, u_h1, u_h2);
    vec3 haze = mix(u_sky1, u_sun, 0.12);
    for (int i = 0; i < 4; i++) {
        vec2 lp = hp + u_cam*f[i] + vec2(0.0, 520.0*(1.0 - f[i]));
        float n = ridge(lp.x, fr[i], u_seed + float(i)*13.0);
        if (th > 0.5 && th < 1.5) { float q5 = n * 5.0; n = mix(n, (floor(q5) + sstep(0.72, 1.0, fract(q5))) / 5.0, 0.45); }   // desert terraces
        if (th > 1.5 && th < 2.5) n = pow(n, 0.8) + abs(vnoise(vec2(lp.x*0.01, float(i))) - 0.5) * 0.12; // sharp peaks
        float r = base[i] - n * amp[i] - vnoise(vec2(lp.x*0.03, float(i)))*10.0;
        if (i == 3 && th < 0.5) {       // tree line on the nearest meadow ridge
            float col1 = floor(lp.x / 9.0);
            float tx = fract(lp.x / 9.0) - 0.5;
            float tr = hash(vec2(col1, 7.0));
            r -= step(0.35, tr) * max(0.0, (14.0 + tr * 20.0) * (1.0 - abs(tx) * 2.2));
        }
        if (i == 1 && th > 2.5) {       // a distant volcano with a glowing crater
            float vx = lp.x - 900.0 - u_seed * 3.0;
            float cone = max(0.0, 420.0 - abs(vx) * 0.75);
            float crater = max(0.0, 40.0 - abs(vx) * 0.9);
            r = min(r, base[i] - cone + crater * 0.6);
            float glowc = exp(-pow(vx / 70.0, 2.0)) * sstep(r + 120.0, r - 40.0, lp.y);
            col += vec3(1.0, 0.35, 0.08) * glowc * 0.35;
        }
        float m = sstep(r - 1.2/u_zoom, r + 1.2/u_zoom, lp.y);
        vec3 c = hc[i];
        c = mix(c * 1.12 + u_sun * 0.04, c * 0.82, sstep(r, r + 500.0, lp.y));        // lit crest, darker foot
        if (th > 1.5 && th < 2.5) c = mix(c, vec3(0.95, 0.97, 1.0), sstep(r + 70.0, r, lp.y) * 0.55);   // snow caps
        float mist = sstep(r + 40.0, r + 320.0, lp.y) * (0.55 - float(i) * 0.1) * (1.0 - snowK * 0.55);
        c = mix(c, haze, mist);
        col = mix(col, c, m);
        // a band of mist between this ridge and the next
        col = mix(col, haze, sstep(base[i] - 40.0, base[i] + 200.0, lp.y) * 0.18 * (1.0 - m * 0.6) * (1.0 - snowK * 0.6));
    }
    if (th > 2.5) col += vec3(0.55, 0.12, 0.03) * sstep(0.5, 0.0, t) * 0.35;      // glow on the low sky
    o = vec4(col, 1.0);
}`;

    // ---------------------------------------------------------------- terrain
    const TER = HEAD + LIGHTS + `
uniform sampler2D u_mask; uniform vec2 u_size;
uniform vec3 u_dirt0, u_dirt1, u_rock, u_top0, u_top1, u_burn, u_edge, u_sky1;
uniform float u_topThick, u_theme, u_time, u_waterY, u_wind;
float M(vec2 p){ return texture(u_mask, p / u_size).r; }
// 0 meadow, 1 desert, 2 snow, 3 volcano
vec4 grass(vec2 p, float th){
    // blades (or dry tufts) standing on level ground just below this air pixel
    if (th > 1.5) return vec4(0.0);
    float ground = -1.0;
    for (int i = 1; i <= 5; i++) { float d = float(i) * 1.25; if (M(p + vec2(0.0, d)) > 0.5) { ground = d; break; } }
    if (ground < 0.0) return vec4(0.0);
    vec2 gp = p + vec2(0.0, ground);
    if (texture(u_mask, gp / u_size).g > 0.25) return vec4(0.0);      // scorched: nothing grows
    if (M(gp + vec2(-3.0, -5.0)) > 0.5 || M(gp + vec2(3.0, -5.0)) > 0.5) return vec4(0.0); // not on walls
    float colw = th > 0.5 ? 2.6 : 1.35;
    float id = floor(p.x / colw);
    float h = hash(vec2(id, 3.7));
    if (th > 0.5 && h < 0.72) return vec4(0.0);
    float height = (th > 0.5 ? 2.5 : 3.2) + h * (th > 0.5 ? 3.0 : 4.6);
    float up = ground / height;                     // 0 at the root, 1 at the tip
    if (up > 1.0) return vec4(0.0);
    float sway = (sin(u_time * 2.2 + id * 0.7) * 0.6 + u_wind * 0.004) * up * up;
    float fx = fract(p.x / colw) - 0.5 - sway * 0.5;
    float width = (1.0 - up) * 0.55 + 0.04;
    if (abs(fx) > width) return vec4(0.0);
    vec3 c = mix(u_top0 * 0.72, mix(u_top1, u_top0, h), up);
    return vec4(c, 1.0);
}
void main(){
    vec2 p = worldPos();
    if (p.x < 0.0 || p.x > u_size.x || p.y < 0.0) discard;
    float th = u_theme;
    vec2 m = texture(u_mask, p / u_size).rg;
    // smoothed density and an anti-aliased edge that stays crisp at any zoom
    // a ring blur of the mask rounds off the texel steps before the edge is cut
    float dens = m.r * 0.2;
    for (int i = 0; i < 8; i++) { float an = float(i) * 0.7854 + 0.39; dens += M(p + vec2(cos(an), sin(an)) * 1.5) * 0.1; }
    float aa = max(fwidth(dens) * 1.2, 0.03);
    float a = clamp((dens - 0.5) / aa + 0.5, 0.0, 1.0);
    if (a < 0.01) {
        vec4 g = grass(p, th);
        if (g.a < 0.5) discard;
        vec3 gl2 = pointLights(p, vec3(0.0, 0.0, 1.0));
        o = vec4(g.rgb * (0.92 + gl2), 1.0);
        return;
    }
    // bevel normal from a wider blur of the density
    float r1 = 4.0;
    vec2 g1 = vec2(M(p + vec2(r1, 0.0)) - M(p - vec2(r1, 0.0)), M(p + vec2(0.0, r1)) - M(p - vec2(0.0, r1)));
    vec2 g2 = vec2(M(p + vec2(r1, r1)) - M(p - vec2(r1, r1)), M(p + vec2(r1, -r1)) - M(p - vec2(r1, -r1)));
    vec2 grad = g1 + vec2(g2.x + g2.y, g2.x - g2.y) * 0.5;
    vec3 n = normalize(vec3(-grad * 2.6, 1.0));
    float glen = length(grad);
    // depth: how far inside the ground this pixel is
    float r2 = 10.0, deep = 0.0;
    for (int i = 0; i < 8; i++) { float an = float(i) * 0.7854; deep += M(p + vec2(cos(an), sin(an)) * r2); }
    deep /= 8.0;
    // top layer: distance to open air straight above
    float topD = 99.0;
    for (int i = 1; i <= 8; i++) { if (M(p - vec2(0.0, float(i)*1.8)) < 0.5) { topD = float(i)*1.8; break; } }
    if (topD < 99.0 && (M(p + vec2(-2.5, -topD - 4.0)) > 0.5 || M(p + vec2(2.5, -topD - 4.0)) > 0.5)) topD = 99.0;

    // base material: warped strata, embossed stones, grain
    float warp = fbm(p * 0.006) * 60.0;
    float strata = sin((p.y + warp) * (th > 0.5 && th < 1.5 ? 0.11 : 0.06)) * 0.5 + 0.5;
    float strataN = fbm(vec2(p.x*0.004, p.y*0.03));
    vec3 col = mix(u_dirt0, u_dirt1, sstep(0.3, 0.75, strataN * 0.7 + strata * 0.3));
    if (th > 0.5 && th < 1.5) col = mix(col, col * 1.18, sstep(0.55, 0.75, strata) * 0.6);  // sandstone bands
    // round pebbles, one at most per 9-unit cell, lit from the upper left
    vec2 cp = p / 9.0, ci = floor(cp), cf = fract(cp) - 0.5;
    vec2 off = (vec2(hash(ci + 3.1), hash(ci + 7.7)) - 0.5) * 0.3;
    float prad = 0.14 + 0.2 * hash(ci + 1.3);
    float has = step(th > 0.5 && th < 1.5 ? 0.86 : 0.66, hash(ci + 0.4));
    vec2 pv = (cf - off) * vec2(1.0, 1.25 + hash(ci + 9.2) * 0.5);
    float pd = length(pv);
    float stone = has * sstep(prad, prad - 0.05, pd);
    vec3 sc = u_rock * (0.8 + 0.35 * hash(ci + 5.5)) * (0.92 + 0.16 * vnoise(p * 0.7));
    sc *= 1.0 + clamp(dot(normalize(pv + 1e-4), vec2(-0.6, -0.8)) * (pd / max(prad, 0.01)), -1.0, 1.0) * 0.28;
    col *= 1.0 - has * sstep(prad + 0.07, prad, pd) * (1.0 - stone) * 0.3;     // contact shade round the stone
    col = mix(col, sc, stone);
    col *= 0.9 + 0.2*vnoise(p*0.6) + 0.08*(hash(floor(p*1.5)) - 0.5);
    col *= mix(1.0, 0.68, sstep(350.0, 1250.0, p.y));
    col *= mix(1.0, 0.78, sstep(0.7, 1.0, deep));                // the heart of an island is darker
    if (th > 1.5 && th < 2.5) col = mix(col, vec3(0.62, 0.78, 0.95), sstep(0.62, 0.8, fbm(p * 0.02 + 4.0)) * 0.35);  // ice

    // top layer with a darker lip under it
    float thick = u_topThick * (0.6 + 0.8*vnoise(vec2(p.x*0.12, 3.1)));
    if (topD < thick + 3.0) {
        vec3 tc = mix(u_top0, u_top1, vnoise(vec2(p.x*0.35, p.y*0.25)));
        if (th < 0.5 || (th > 0.5 && th < 1.5)) tc *= 0.85 + 0.3 * vnoise(vec2(p.x * 1.4, p.y * 0.18));   // blades
        tc *= 0.82 + 0.3*sstep(thick, 0.0, topD);
        if (th > 1.5 && th < 2.5) tc += vec3(1.0) * step(0.985, hash(floor(p * 0.7))) * (0.5 + 0.5 * sin(u_time * 3.0 + hash(floor(p)) * 20.0)) * 0.6;
        float lip = sstep(thick + 3.0, thick, topD) - sstep(thick, thick - 1.5, topD);
        col *= 1.0 - lip * 0.35;
        col = mix(col, tc, sstep(thick, thick - 2.0, topD));
    }

    // light: sun from the upper left on the bevel, sky fill on top-facing rims, dark undersides
    vec3 sunDir = normalize(vec3(-0.45, -0.85, 0.55));
    float diff = max(dot(n, sunDir), 0.0);
    float edge = clamp(glen * 1.6, 0.0, 1.0);
    vec3 lightc = vec3(0.5) + vec3(0.75) * diff;
    if (th > 2.5) lightc = vec3(0.42, 0.38, 0.40) + vec3(0.45, 0.36, 0.34) * diff;
    col *= lightc;
    col += u_sky1 * edge * sstep(0.1, -0.6, n.y) * 0.12;
    col = mix(col, u_edge, edge * sstep(0.2, 0.8, n.y) * 0.35);

    // scorch
    float burn = clamp(m.g, 0.0, 1.0);
    vec3 charc = u_burn * (0.75 + 0.5 * vnoise(p * 0.4));
    col = mix(col, charc, burn * 0.85);

    // glowing magma veins and the lava light from below (volcano)
    vec3 emit = vec3(0.0);
    if (th > 2.5) {
        float v = 1.0 - abs(fbm(p * 0.008 + vec2(3.0, 1.0)) * 2.0 - 1.0);
        float vein = sstep(0.955, 0.988, v) * (0.6 + 0.4 * sin(u_time * 1.5 + p.x * 0.01));
        float depthK = sstep(0.75, 1.0, deep) * sstep(0.45, 0.7, fbm(p * 0.003 + 9.0));
        emit += vec3(1.5, 0.42, 0.07) * vein * depthK;
        emit += vec3(0.5, 0.12, 0.02) * sstep(0.88, 0.96, v) * depthK * 0.5;
        emit += vec3(1.0, 0.32, 0.06) * exp(-max(0.0, u_waterY - p.y) / 130.0) * 0.45;
        emit += vec3(1.2, 0.4, 0.1) * burn * sstep(0.5, 0.9, vnoise(p * 0.25 + u_time * 0.2)) * 0.4;
    }

    col += col * pointLights(p, n) * 1.6;
    col += emit;
    // thin dark outline right at the rim
    col = mix(u_edge, col, sstep(0.5, 0.75, dens));
    o = vec4(col * a, a);
}`;

    // ---------------------------------------------------------------- water / lava
    const WAT = HEAD + LIGHTS + `
uniform float u_waterY, u_time, u_lava, u_alpha, u_layer;
uniform vec3 u_wTop, u_wDeep, u_sky1, u_sun;
uniform sampler2D u_mask; uniform vec2 u_size;
float M(vec2 p){ if (p.x < 0.0 || p.x > u_size.x || p.y < 0.0 || p.y > u_size.y) return 0.0; return texture(u_mask, p / u_size).r; }
void main(){
    vec2 p = worldPos();
    float t = u_time;
    float ph = u_layer * 2.3;
    float wave = sin(p.x*0.017 + t*1.5 + ph)*3.4 + sin(p.x*0.043 - t*2.2 + ph)*1.5 + sin(p.x*0.11 + t*3.1)*0.6;
    float surf = u_waterY + wave - (1.0 - u_layer) * 9.0;
    if (p.y < surf) {
        // heat shimmer over lava, a soft mist over water: additive (alpha 0)
        float above = surf - p.y;
        if (u_layer > 0.5 && u_lava > 0.5 && above < 160.0) {
            float flick = 0.7 + 0.3 * vnoise(vec2(p.x * 0.02, t * 1.5));
            o = vec4(vec3(1.0, 0.35, 0.08) * exp(-above / 45.0) * 0.55 * flick, 0.0);
            return;
        }
        if (u_layer > 0.5 && u_lava < 0.5 && above < 40.0) {
            o = vec4(u_sky1 * exp(-above / 12.0) * 0.08 * (0.6 + 0.4 * vnoise(vec2(p.x * 0.01 + t * 0.2, 1.0))), 0.0);
            return;
        }
        discard;
    }
    float d = p.y - surf;
    vec3 col;
    float alpha = u_alpha;
    if (u_lava > 0.5) {
        vec2 fp = vec2(p.x*0.012 + t*0.05, p.y*0.03 - t*0.02);
        float flow = fbm(fp);
        float crust = fbm(vec2(p.x * 0.02 - t * 0.03, p.y * 0.05) + flow);
        float crack = 1.0 - sstep(0.03, 0.12, abs(crust - 0.5));
        col = mix(vec3(1.25, 0.6, 0.15), vec3(0.62, 0.1, 0.03), sstep(0.0, 55.0, d));
        col = mix(col, vec3(0.16, 0.06, 0.05), sstep(0.52, 0.66, crust) * 0.85 * sstep(2.0, 12.0, d));   // dark crust plates
        col += vec3(1.6, 0.7, 0.15) * crack * sstep(60.0, 4.0, d) * 0.5;
        col = mix(col, vec3(1.1, 0.75, 0.3), sstep(0.6, 0.85, flow) * 0.25);
        col *= mix(0.55, 1.0, u_layer);
        col = mix(col, vec3(1.6, 1.0, 0.4), sstep(2.5, 0.0, d) * u_layer);
    } else {
        col = mix(u_wTop, u_wDeep, sstep(0.0, 190.0, d));
        // sky reflected on the top of the water
        col = mix(col, mix(u_sky1, u_wTop, 0.4), sstep(14.0, 0.0, d) * 0.45 * u_layer);
        // caustics and light shafts
        float cz = fbm(vec2(p.x * 0.025 + t * 0.15, d * 0.04 - t * 0.1));
        float caus = pow(1.0 - abs(sin(cz * 18.0)), 6.0) * exp(-d / 90.0);
        col += vec3(0.6, 0.85, 1.0) * caus * 0.14 * u_layer;
        float shaft = sstep(0.55, 0.85, vnoise(vec2(p.x * 0.012 + d * 0.003 + t * 0.04, 0.5)));
        col += u_sky1 * shaft * exp(-d / 140.0) * 0.12 * u_layer;
        // glints of the sun near the surface
        float glint = pow(vnoise(vec2(p.x * 0.15 + t * 1.2, d * 0.6)), 10.0) * sstep(10.0, 0.0, d);
        col += u_sun * glint * 1.4 * u_layer;
        col *= mix(0.62, 1.0, u_layer);
        // foam: the surface line and where the water meets an island
        float shore = max(max(M(vec2(p.x + 6.0, surf + 3.0)), M(vec2(p.x - 6.0, surf + 3.0))), M(vec2(p.x, surf + 6.0)));
        float foamN = vnoise(vec2(p.x * 0.3 + t * 0.8, d * 0.4));
        float foam = sstep(3.0, 0.0, d) * 0.75 + shore * sstep(10.0, 0.0, d) * sstep(0.35, 0.65, foamN);
        col = mix(col, vec3(1.0), clamp(foam, 0.0, 1.0) * 0.8 * u_layer);
        col += col * pointLights(p, vec3(0.0, 0.0, 1.0)) * 0.8;
    }
    o = vec4(col * alpha, alpha);
}`;

    // ---------------------------------------------------------------- sprites
    const SPR_V = `#version 300 es
in vec2 a_pos; in vec2 a_uv; in vec4 a_col;
uniform vec2 u_res; uniform vec2 u_cam; uniform float u_zoom;
out vec2 v_uv; out vec4 v_col; out vec2 v_wp;
void main(){ vec2 c = (a_pos - u_cam) * u_zoom * 2.0 / u_res; gl_Position = vec4(c.x, -c.y, 0.0, 1.0); v_uv = a_uv; v_col = a_col; v_wp = a_pos; }`;
    const SPR_F = `#version 300 es
precision mediump float;
uniform sampler2D u_tex; uniform vec3 u_amb; uniform float u_waterY, u_lava;
in vec2 v_uv; in vec4 v_col; in vec2 v_wp; out vec4 o;
` + LIGHTS + `
void main(){
    vec4 c = texture(u_tex, v_uv) * v_col;
    if (v_col.a > 0.0) {
        vec3 l = u_amb + pointLights(v_wp, vec3(0.0, 0.0, 1.0)) * 1.3;
        if (u_lava > 0.5) l += vec3(0.9, 0.3, 0.08) * exp(-max(0.0, u_waterY - v_wp.y) / 180.0) * 0.5;
        c.rgb *= l;
    }
    o = c;
}`;

    // ---------------------------------------------------------------- post
    const BRIGHT = `#version 300 es
precision highp float;
uniform sampler2D u_src; uniform vec2 u_texel; uniform float u_thresh;
out vec4 o;
void main(){
    vec2 uv = gl_FragCoord.xy * u_texel;
    vec2 h = u_texel * 0.5;
    vec3 c = (texture(u_src, uv + vec2(-h.x, -h.y)).rgb + texture(u_src, uv + vec2(h.x, -h.y)).rgb
            + texture(u_src, uv + vec2(-h.x, h.y)).rgb + texture(u_src, uv + vec2(h.x, h.y)).rgb) * 0.25;
    float l = max(c.r, max(c.g, c.b));
    float k = clamp((l - u_thresh) / max(l, 1e-4), 0.0, 1.0);
    o = vec4(c * k * k, 1.0);
}`;
    const BLUR = `#version 300 es
precision highp float;
uniform sampler2D u_src; uniform vec2 u_texel; uniform vec2 u_dir;
out vec4 o;
void main(){
    vec2 uv = gl_FragCoord.xy * u_texel;
    vec2 s = u_dir * u_texel;
    vec3 c = texture(u_src, uv).rgb * 0.2270;
    c += (texture(u_src, uv + s * 1.3846).rgb + texture(u_src, uv - s * 1.3846).rgb) * 0.3162;
    c += (texture(u_src, uv + s * 3.2308).rgb + texture(u_src, uv - s * 3.2308).rgb) * 0.0703;
    o = vec4(c, 1.0);
}`;
    const COMP = `#version 300 es
precision highp float;
uniform sampler2D u_scene, u_b1, u_b2; uniform vec2 u_texel;
uniform float u_bloom, u_flash, u_time; uniform vec3 u_tint;
out vec4 o;
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x*p.y); }
vec3 softClip(vec3 c){ vec3 k = max(c - 0.8, 0.0); return min(c, 0.8) + 0.2 * (1.0 - exp(-k / 0.2)); }
void main(){
    vec2 uv = gl_FragCoord.xy * u_texel;
    vec3 c = texture(u_scene, uv).rgb;
    vec3 b = texture(u_b1, uv).rgb * 0.7 + texture(u_b2, uv).rgb * 1.0;
    c += b * u_bloom;
    c += vec3(1.0, 0.92, 0.8) * u_flash;
    c = softClip(c);
    // grade: a little contrast and saturation, the map's own tint
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(vec3(l), c, 1.1);
    c = (c - 0.5) * 1.05 + 0.5;
    c *= u_tint;
    vec2 q = uv - 0.5;
    c *= 1.0 - dot(q, q) * 0.55;
    c += (hash(gl_FragCoord.xy + fract(u_time) * 100.0) - 0.5) * 0.012;
    o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

    function compile(vs, fs) {
        const mk = (type, src) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
            return s;
        };
        const p = gl.createProgram();
        gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
        gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
        gl.bindAttribLocation(p, 0, 'a_pos'); gl.bindAttribLocation(p, 1, 'a_uv'); gl.bindAttribLocation(p, 2, 'a_col');
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        const u = {};
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace('[0]', '')] = gl.getUniformLocation(p, info.name); }
        return { p, u };
    }

    // ---------------------------------------------------------------- sprite batch
    const MAX = 8000, FL = 8;
    const vdata = new Float32Array(MAX * 4 * FL);
    let count = 0, vbo, ibo, sprVao, solidU = 0, solidV = 0;

    function push(x, y, u, v, r, g, b, a) {
        const o = count * 4 * FL + push.k; push.k += FL;
        vdata[o] = x; vdata[o + 1] = y; vdata[o + 2] = u; vdata[o + 3] = v;
        vdata[o + 4] = r; vdata[o + 5] = g; vdata[o + 6] = b; vdata[o + 7] = a;
    }
    push.k = 0;

    // sx/sy are scale factors (negative sx mirrors); col = [r,g,b] or null; add = additive glow
    function spr(name, x, y, sx = 1, sy = 1, rot = 0, col = null, alpha = 1, add = false) {
        if (count >= MAX) flush();
        const f = frames[name];
        if (!f) return;
        const l = -f.ax * f.w * sx, rgt = (1 - f.ax) * f.w * sx, t = -f.ay * f.h * sy, btm = (1 - f.ay) * f.h * sy;
        const c = Math.cos(rot), s = Math.sin(rot);
        const r = (col ? col[0] : 1) * alpha, g = (col ? col[1] : 1) * alpha, b = (col ? col[2] : 1) * alpha, a = add ? 0 : alpha;
        push.k = 0;
        push(x + l * c - t * s, y + l * s + t * c, f.u0, f.v0, r, g, b, a);
        push(x + rgt * c - t * s, y + rgt * s + t * c, f.u1, f.v0, r, g, b, a);
        push(x + rgt * c - btm * s, y + rgt * s + btm * c, f.u1, f.v1, r, g, b, a);
        push(x + l * c - btm * s, y + l * s + btm * c, f.u0, f.v1, r, g, b, a);
        count++;
    }

    function line(x0, y0, x1, y1, w, col, alpha = 1, add = false) {
        if (count >= MAX) flush();
        const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * w * 0.5, ny = (dx / len) * w * 0.5;
        const r = col[0] * alpha, g = col[1] * alpha, b = col[2] * alpha, a = add ? 0 : alpha;
        push.k = 0;
        push(x0 + nx, y0 + ny, solidU, solidV, r, g, b, a);
        push(x1 + nx, y1 + ny, solidU, solidV, r, g, b, a);
        push(x1 - nx, y1 - ny, solidU, solidV, r, g, b, a);
        push(x0 - nx, y0 - ny, solidU, solidV, r, g, b, a);
        count++;
    }

    function camUniforms(u) {
        gl.uniform2f(u.u_res, view.w, view.h);
        gl.uniform2f(u.u_cam, view.x, view.y);
        gl.uniform1f(u.u_zoom, view.zoom);
    }

    function lightUniforms(u) {
        if (!u.u_lp) return;
        gl.uniform4fv(u.u_lp, lightPos);
        gl.uniform3fv(u.u_lc, lightCol);
        gl.uniform1i(u.u_nl, lightCount);
    }

    // per-map ambient on the sprites and a final tint
    const AMBIENT = [[1, 1, 1], [1.04, 0.98, 0.9], [0.94, 0.98, 1.06], [0.72, 0.64, 0.66]];
    const TINT = [[1.0, 1.0, 0.98], [1.04, 1.0, 0.94], [0.97, 1.0, 1.04], [1.05, 0.96, 0.94]];
    const BLOOM = [0.5, 0.55, 0.6, 1.0];

    function flush() {
        if (!count) return;
        gl.useProgram(progSpr.p);
        camUniforms(progSpr.u);
        lightUniforms(progSpr.u);
        const amb = AMBIENT[frameState.themeIdx];
        gl.uniform3f(progSpr.u.u_amb, amb[0], amb[1], amb[2]);
        gl.uniform1f(progSpr.u.u_waterY, frameState.waterY);
        gl.uniform1f(progSpr.u.u_lava, frameState.theme && frameState.theme.lava ? 1 : 0);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlasTex);
        gl.uniform1i(progSpr.u.u_tex, 0);
        gl.bindVertexArray(sprVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, vdata, 0, count * 4 * FL);
        gl.drawElements(gl.TRIANGLES, count * 6, gl.UNSIGNED_SHORT, 0);
        gl.bindVertexArray(null);
        count = 0;
    }

    // ---------------------------------------------------------------- off-screen targets
    function makeTex(w, h, filter) {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, post.hdr ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, post.hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
    }
    function makeTarget(w, h) {
        const tex = makeTex(w, h, gl.LINEAR);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        return { tex, fbo, w, h };
    }
    function freeTargets() {
        if (msFbo) gl.deleteFramebuffer(msFbo);
        if (msRb) gl.deleteRenderbuffer(msRb);
        if (sceneFbo) gl.deleteFramebuffer(sceneFbo);
        if (sceneTex) gl.deleteTexture(sceneTex);
        for (const b of bloom) { gl.deleteFramebuffer(b.fbo); gl.deleteTexture(b.tex); }
        msFbo = msRb = sceneFbo = sceneTex = null; bloom = [];
    }
    function buildTargets(w, h) {
        freeTargets();
        post.w = w; post.h = h;
        try {
            const scene = makeTarget(w, h);
            sceneFbo = scene.fbo; sceneTex = scene.tex;
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('scene target');
            if (post.samples > 1) {
                msRb = gl.createRenderbuffer();
                gl.bindRenderbuffer(gl.RENDERBUFFER, msRb);
                gl.renderbufferStorageMultisample(gl.RENDERBUFFER, post.samples, post.hdr ? gl.RGBA16F : gl.RGBA8, w, h);
                msFbo = gl.createFramebuffer();
                gl.bindFramebuffer(gl.FRAMEBUFFER, msFbo);
                gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msRb);
                if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { gl.deleteFramebuffer(msFbo); gl.deleteRenderbuffer(msRb); msFbo = msRb = null; }
            }
            const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1), qw = Math.max(1, w >> 2), qh = Math.max(1, h >> 2);
            bloom = [makeTarget(hw, hh), makeTarget(hw, hh), makeTarget(qw, qh), makeTarget(qw, qh)];
            post.on = true;
        } catch {
            freeTargets();
            post.on = false;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // ---------------------------------------------------------------- setup
    function init(cv) {
        canvas = cv;
        gl = cv.getContext('webgl2', { antialias: true, alpha: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
        if (!gl) throw new Error('WebGL 2 is not available');
        progSky = compile(FS_VERT, SKY);
        progTer = compile(FS_VERT, TER);
        progWat = compile(FS_VERT, WAT);
        progSpr = compile(SPR_V, SPR_F);
        try {
            progBright = compile(FS_VERT, BRIGHT);
            progBlur = compile(FS_VERT, BLUR);
            progComp = compile(FS_VERT, COMP);
            post.hdr = !!gl.getExtension('EXT_color_buffer_float');
            post.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
            post.ok = true;
        } catch {
            post.ok = false;
        }

        fsVao = gl.createVertexArray();
        gl.bindVertexArray(fsVao);
        const fsb = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, fsb);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        sprVao = gl.createVertexArray();
        gl.bindVertexArray(sprVao);
        vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, vdata.byteLength, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, FL * 4, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, FL * 4, 8);
        gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, FL * 4, 16);
        const ind = new Uint16Array(MAX * 6);
        for (let i = 0; i < MAX; i++) { const v = i * 4, o = i * 6; ind.set([v, v + 1, v + 2, v, v + 2, v + 3], o); }
        ibo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ind, gl.STATIC_DRAW);
        gl.bindVertexArray(null);

        const atlas = Z.Art.build();
        frames = atlas.frames;
        const sq = frames.sq; solidU = (sq.u0 + sq.u1) / 2; solidV = (sq.v0 + sq.v1) / 2;
        atlasTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, atlasTex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        maskTex = gl.createTexture();
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        resize();
    }

    function resize() {
        view.dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.round(canvas.clientWidth * view.dpr));
        const h = Math.max(1, Math.round(canvas.clientHeight * view.dpr));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        view.w = w; view.h = h;
        if (post.ok && (post.w !== w || post.h !== h)) buildTargets(w, h);
        gl.viewport(0, 0, w, h);
    }

    function uploadMask(data, W, H) {
        maskW = W; maskH = H;
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, W, H, 0, gl.RG, gl.UNSIGNED_BYTE, data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }

    function updateMask(data, x0, y0, x1, y1) {
        x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0);
        x1 = Math.min(maskW, Math.ceil(x1)); y1 = Math.min(maskH, Math.ceil(y1));
        if (x1 <= x0 || y1 <= y0) return;
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, maskW);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, x1 - x0, y1 - y0, gl.RG, gl.UNSIGNED_BYTE, data);
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    }

    // theme colours are hex strings; convert once and cache on the theme
    function tc(theme) {
        if (theme._gl) return theme._gl;
        const out = {};
        for (const [k, v] of Object.entries(theme)) if (typeof v === 'string' && v[0] === '#') out[k] = Z.hex(v).slice(0, 3);
        out.hills = theme.hills.map((h) => Z.hex(h).slice(0, 3));
        const key = Object.keys(Z.THEMES || {}).find((name) => Z.THEMES[name] === theme);
        out.idx = Math.max(0, ['meadow', 'desert', 'snow', 'volcano'].indexOf(key));
        if (theme.lava) out.idx = 3;
        return (theme._gl = out);
    }

    function setView(x, y, zoom) { view.x = x; view.y = y; view.zoom = zoom; }

    function fullscreen(prog) { gl.useProgram(prog.p); camUniforms(prog.u); lightUniforms(prog.u); return prog.u; }
    function drawFS() { gl.bindVertexArray(fsVao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); }

    function drawSky(theme, time, wind, seed) {
        const c = tc(theme), u = fullscreen(progSky);
        frameState.theme = theme; frameState.themeIdx = c.idx; frameState.time = time;
        gl.uniform3fv(u.u_sky0, c.sky0); gl.uniform3fv(u.u_sky1, c.sky1);
        gl.uniform3fv(u.u_h0, c.hills[0]); gl.uniform3fv(u.u_h1, c.hills[1]); gl.uniform3fv(u.u_h2, c.hills[2]);
        gl.uniform3fv(u.u_cloud, c.cloud); gl.uniform3fv(u.u_sun, c.sun);
        gl.uniform1f(u.u_time, time); gl.uniform1f(u.u_wind, wind); gl.uniform1f(u.u_seed, seed % 97);
        gl.uniform1f(u.u_stars, theme.stars ? 1 : 0);
        gl.uniform1f(u.u_theme, c.idx);
        drawFS();
    }

    function drawTerrain(theme) {
        const c = tc(theme), u = fullscreen(progTer);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.uniform1i(u.u_mask, 1);
        gl.uniform2f(u.u_size, maskW, maskH);
        gl.uniform3fv(u.u_dirt0, c.dirt0); gl.uniform3fv(u.u_dirt1, c.dirt1); gl.uniform3fv(u.u_rock, c.rock);
        gl.uniform3fv(u.u_top0, c.top0); gl.uniform3fv(u.u_top1, c.top1);
        gl.uniform3fv(u.u_burn, c.burn); gl.uniform3fv(u.u_edge, c.edge); gl.uniform3fv(u.u_sky1, c.sky1);
        gl.uniform1f(u.u_topThick, theme.topThick || 9);
        gl.uniform1f(u.u_theme, c.idx);
        gl.uniform1f(u.u_time, frameState.time);
        gl.uniform1f(u.u_waterY, frameState.waterY);
        gl.uniform1f(u.u_wind, frameState.wind || 0);
        drawFS();
        gl.activeTexture(gl.TEXTURE0);
    }

    function drawWater(theme, waterY, time, front) {
        const c = tc(theme), u = fullscreen(progWat);
        frameState.waterY = waterY;
        gl.uniform1f(u.u_waterY, waterY); gl.uniform1f(u.u_time, time);
        gl.uniform1f(u.u_lava, theme.lava ? 1 : 0);
        gl.uniform1f(u.u_alpha, front ? (theme.lava ? 1 : 0.8) : 1);
        gl.uniform1f(u.u_layer, front ? 1 : 0);
        gl.uniform3fv(u.u_wTop, c.wTop); gl.uniform3fv(u.u_wDeep, c.wDeep);
        gl.uniform3fv(u.u_sky1, c.sky1); gl.uniform3fv(u.u_sun, c.sun);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.uniform1i(u.u_mask, 1);
        gl.uniform2f(u.u_size, maskW, maskH);
        drawFS();
        gl.activeTexture(gl.TEXTURE0);
    }

    // ---------------------------------------------------------------- lights and flash (purely visual)
    function beginLights(waterY, wind) { lightCount = 0; frameState.waterY = waterY; frameState.wind = wind; }
    function addLight(x, y, radius, intensity, col) {
        if (lightCount >= MAX_LIGHTS || intensity <= 0.01 || radius <= 1) return;
        // only lights near the view matter
        const hw = view.w / view.zoom / 2 + radius, hh = view.h / view.zoom / 2 + radius;
        if (Math.abs(x - view.x) > hw || Math.abs(y - view.y) > hh) return;
        const i = lightCount++;
        lightPos[i * 4] = x; lightPos[i * 4 + 1] = y; lightPos[i * 4 + 2] = radius; lightPos[i * 4 + 3] = intensity;
        lightCol[i * 3] = col[0]; lightCol[i * 3 + 1] = col[1]; lightCol[i * 3 + 2] = col[2];
    }
    function flash(amount) { frameState.flash = Math.max(0, Math.min(0.6, amount)); }

    function clear() {
        frameState.waterY = frameState.waterY || 1e9;
        if (post.on) gl.bindFramebuffer(gl.FRAMEBUFFER, msFbo || sceneFbo);
        gl.viewport(0, 0, view.w, view.h);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    }

    function pass(prog, target, setup) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
        const w = target ? target.w : view.w, h = target ? target.h : view.h;
        gl.viewport(0, 0, w, h);
        gl.useProgram(prog.p);
        gl.uniform2f(prog.u.u_texel, 1 / w, 1 / h);
        setup(prog.u);
        drawFS();
    }
    function bindTex(unit, tex, loc) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); }

    // resolve the scene, add bloom, flash, grading and the vignette on the way to the screen
    function present() {
        if (!post.on) return;
        if (msFbo) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msFbo);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, sceneFbo);
            gl.blitFramebuffer(0, 0, view.w, view.h, 0, 0, view.w, view.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        }
        gl.disable(gl.BLEND);
        const [h1, h2, q1, q2] = bloom;
        pass(progBright, h1, (u) => { bindTex(0, sceneTex, u.u_src); gl.uniform1f(u.u_thresh, post.hdr ? 0.78 : 0.72); });
        const blur = (src, tmp, rad) => {
            pass(progBlur, tmp, (u) => { bindTex(0, src.tex, u.u_src); gl.uniform2f(u.u_dir, rad, 0); });
            pass(progBlur, src, (u) => { bindTex(0, tmp.tex, u.u_src); gl.uniform2f(u.u_dir, 0, rad); });
        };
        blur(h1, h2, 1);
        pass(progBlur, q1, (u) => { bindTex(0, h1.tex, u.u_src); gl.uniform2f(u.u_dir, 0.5, 0.5); });
        blur(q1, q2, 1.5);
        blur(q1, q2, 2.5);
        const idx = frameState.themeIdx, tint = TINT[idx];
        pass(progComp, null, (u) => {
            bindTex(0, sceneTex, u.u_scene); bindTex(1, h1.tex, u.u_b1); bindTex(2, q1.tex, u.u_b2);
            gl.uniform1f(u.u_bloom, BLOOM[idx]);
            gl.uniform1f(u.u_flash, Z.reducedMotion ? frameState.flash * 0.3 : frameState.flash);
            gl.uniform1f(u.u_time, frameState.time);
            gl.uniform3f(u.u_tint, tint[0], tint[1], tint[2]);
        });
        gl.activeTexture(gl.TEXTURE0);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    return {
        init, resize, uploadMask, updateMask, setView, drawSky, drawTerrain, drawWater, spr, line, flush, clear, present,
        beginLights, addLight, flash, view, frame: (n) => frames[n],
    };
})();
