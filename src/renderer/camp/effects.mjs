// Things that are light more than matter: the sky, the lake, the flames and whatever drifts in the air.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { WATER_Y } from './world.mjs';

export const NOISE = /* glsl */`
  float hash13(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { return noise3(p) * .53 + noise3(p * 2.03 + 7.1) * .27 + noise3(p * 4.1 + 3.7) * .13 + noise3(p * 8.3) * .07; }`;

/** Where the moon is drawn. Lower than the light it casts, so it sits over the lake in frame. */
export const DISC = new THREE.Vector3(0.155, 0.178, -1).normalize();

export const skyUniforms = {
  uTop: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uLow: { value: new THREE.Color() },
  uDisc: { value: new THREE.Color() }, uDiscDir: { value: DISC }, uDiscSize: { value: 0.03 }, uGlow: { value: 0.5 },
  uStars: { value: 1 }, uClouds: { value: 0.5 }, uMilky: { value: 0 }, uCheese: { value: 0 }, uSunny: { value: 0 }, uTime: { value: 0 },
};

const SKY = /* glsl */`
  uniform vec3 uTop, uMid, uLow, uDisc, uDiscDir; uniform float uDiscSize, uGlow, uStars, uClouds, uMilky, uCheese, uSunny, uTime;
  ${NOISE}
  vec3 skyGradient(float h) { h = max(h, 0.); return mix(mix(uLow, uMid, smoothstep(0., .17, h)), uTop, smoothstep(.12, .55, h)); }
  vec3 sky(vec3 d, float detail) {
    vec3 c = skyGradient(d.y);
    float m = max(dot(d, uDiscDir), 0.);
    vec3 air = uDisc * mix(vec3(1.), uLow / max(max(uLow.r, max(uLow.g, uLow.b)), .001), .7); // glow takes the sky's hue
    c += air * uGlow * (pow(m, 900.) * .5 + pow(m, 90.) * .16 + pow(m, 12.) * .07);
    if (detail > 0.) {
      // stars: one per cell at most, fading towards the horizon
      vec3 p = d * 210., i = floor(p); float s = hash13(i);
      vec3 o = vec3(hash13(i + 3.1), hash13(i + 5.7), hash13(i + 9.2)) * .6 + .2;
      float star = smoothstep(.968, 1., s) * smoothstep(.42, .05, length(fract(p) - o));
      float tw = .7 + .3 * sin(uTime * (1. + s * 3.) + s * 900.);
      c += mix(vec3(1., .86, .7), vec3(.75, .86, 1.), hash13(i + 1.7)) * star * tw * uStars * 7. * smoothstep(.04, .16, d.y) * (1. - smoothstep(.9, .995, m) * .9);
      float band = exp(-pow(dot(d, normalize(vec3(.55, .5, .42))) * 3.6, 2.));
      c += uMilky * band * (vec3(.10, .12, .22) * fbm(d * 7.) + vec3(.16, .12, .14) * pow(fbm(d * 13. + 4.), 3.)) * smoothstep(0., .3, d.y);
    }
    // the moon itself
    vec3 x = normalize(cross(vec3(0,1,0), uDiscDir)), y = cross(uDiscDir, x);
    vec2 q = vec2(dot(d, x), dot(d, y)) / uDiscSize;
    float px = uCheese > 0. ? 13. : 8.; q = (floor(q * px) + .5) / px; float r = length(q); // square pixels, like the moon in the game
    if (r < 1.1 && dot(d, uDiscDir) > 0.) {
      float edge = step(r, 1.), limb = .7 + .3 * sqrt(max(0., 1. - r * r));
      float seas = mix(.50, 1., smoothstep(.42, .58, fbm(vec3(q * 1.9 + 1.3, 2.)))) * (.93 + .14 * hash13(vec3(q * px, 3.)));
      vec3 face = uDisc * 1.5 * limb * mix(seas, .96 + .08 * hash13(vec3(q * px, 3.)), uCheese);
      face = mix(face, uDisc * (4.5 - 2. * r), uSunny);
      if (uCheese > 0.) {
        vec3 holes[6]; holes[0] = vec3(-.4,.25,.21); holes[1] = vec3(.32,-.1,.27); holes[2] = vec3(-.15,-.5,.15); holes[3] = vec3(.38,.5,.12); holes[4] = vec3(-.66,-.22,.1); holes[5] = vec3(0.,.68,.09);
        for (int k = 0; k < 6; k++) {
          vec2 w = q - holes[k].xy; float h = holes[k].z;
          face *= mix(vec3(1.), vec3(.62, .52, .36) * (1. + .55 * smoothstep(-h, h, dot(w, vec2(.6, -.6)))), step(length(w), h));
        }
      }
      c = mix(c, face, edge);
    }
    // thin high cloud, lit round the moon
    vec2 u = d.xz / max(d.y + .12, .05); float n = fbm(vec3(u * vec2(.9, 1.7) + uTime * .004, uTime * .006));
    float cl = smoothstep(.5, .85, n) * uClouds * smoothstep(.02, .16, d.y) * .5;
    c = mix(c, mix(uMid, uLow, .6) * 1.15 + air * (pow(m, 30.) * .5 + pow(m, 6.) * .06) * uGlow, cl);
    return c;
  }
  // far hills, stepped like everything else here, each range paler than the last
  vec4 hills(vec3 d) {
    float a = atan(d.x, -d.z), e = d.y / length(d.xz);
    for (int k = 0; k < 3; k++) {
      float f = float(k), q = floor(a * (90. - f * 22.)) / (90. - f * 22.);
      float h = .022 + f * .022 + (noise3(vec3(q * (5. + f * 2.), f * 9., 1.)) - .35) * (.07 + f * .035) + (noise3(vec3(q * 23., f * 5., 4.)) - .5) * .014;
      float w = a * (110. - f * 30.) + f * 3.; // a fringe of stepped treetops
      h += floor((1. - abs(fract(w) * 2. - 1.)) * 4.) / 4. * hash13(vec3(floor(w), f, 8.)) * (.022 - f * .005);
      h = floor(h * 320.) / 320.;
      if (e < h) return vec4(f, h, 1., 0.);
    }
    return vec4(0.);
  }`;

export function makeSky(fogColor) {
  const uniforms = { ...skyUniforms, uFog: { value: fogColor } };
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(300, 48, 32), new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthWrite: false,
    vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `varying vec3 vDir; uniform vec3 uFog; ${SKY}
      void main() {
        vec3 d = normalize(vDir), c = sky(d, 1.);
        vec4 h = hills(d);
        if (h.z > 0.) c = mix(uFog * .8, skyGradient(.03), .22 + h.x * .24) * mix(.82, 1., smoothstep(-.02, h.y, d.y)) + uDisc * pow(max(dot(d, uDiscDir), 0.), 40.) * .05;
        c = mix(uFog, c, smoothstep(-.01, .06, d.y));
        gl_FragColor = vec4(c, 1.);
      }`,
  }));
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

/** A plain version for image-based light: soft sky above, dark ground below, no hard moon. */
export function makeEnvScene(ground) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
    uniforms: { ...skyUniforms, uGround: { value: ground } }, side: THREE.BackSide,
    vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `varying vec3 vDir; uniform vec3 uGround, uTop, uMid, uLow, uDisc, uDiscDir; uniform float uGlow;
      void main() {
        vec3 d = normalize(vDir); float h = max(d.y, 0.), m = max(dot(d, uDiscDir), 0.);
        vec3 c = mix(mix(uLow, uMid, smoothstep(0., .3, h)), uTop, smoothstep(.25, .9, h)) * 1.25 + uDisc * uGlow * pow(m, 6.) * .5;
        gl_FragColor = vec4(mix(uGround, c, smoothstep(-.08, .08, d.y)), 1.);
      }`,
  })));
  return s;
}

export function makeWater(fog) {
  const uniforms = {
    ...skyUniforms, tMirror: { value: null }, uRes: { value: new THREE.Vector2() }, uFog: { value: fog.color }, uDensity: fog.density,
    uDeep: { value: new THREE.Color('#06151a') }, uFire: { value: new THREE.Color() }, uMirror: { value: 1 },
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(60, 42).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vPos; void main() { vec4 w = modelMatrix * vec4(position, 1.); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec3 vPos; uniform sampler2D tMirror; uniform vec2 uRes; uniform vec3 uFog, uDeep, uFire; uniform float uDensity, uMirror; ${SKY}
      float wave(vec2 p) { return noise3(vec3(p * vec2(1.1, 2.6), uTime * .35)) + .5 * noise3(vec3(p * vec2(2.7, 5.9) + 9., uTime * .6)) + .22 * noise3(vec3(p * vec2(7., 13.), uTime * .9)); }
      void main() {
        vec3 v = vPos - cameraPosition; float dist = length(v); v /= dist;
        float e = .06, h = wave(vPos.xz), calm = smoothstep(60., 14., dist);
        vec3 n = normalize(vec3((h - wave(vPos.xz + vec2(e, 0.))) * .16 * calm / e, 1., (h - wave(vPos.xz + vec2(0., e))) * .10 * calm / e));
        float fres = .03 + .97 * pow(1. - max(dot(-v, n), 0.), 5.);
        vec2 uv = gl_FragCoord.xy / uRes; uv.x = 1. - uv.x;
        vec2 wob = vec2(-n.x, n.z * 1.6) * .05;
        vec3 r = reflect(v, n); r.y = abs(r.y);
        vec3 mirror = mix(sky(r, 0.), texture2D(tMirror, clamp(uv + wob, .002, .998)).rgb, uMirror);
        vec3 c = mix(uDeep, mirror, clamp(fres * 1.15 + .12, 0., 1.));
        // moonlight broken up by ripples
        vec3 ld = normalize(uDiscDir + vec3(0., .02, 0.)), g = normalize(reflect(v, normalize(n + vec3(0., .0, 0.))));
        c += uDisc * pow(max(dot(g, ld), 0.), 420.) * 3.2 * uGlow + uDisc * pow(max(dot(g, ld), 0.), 60.) * .10;
        c = mix(uFog, c, exp(-dist * dist * uDensity * uDensity));
        gl_FragColor = vec4(c, 1.);
      }`,
  }));
  mesh.position.set(4.5, WATER_Y, -20.5);
  return mesh;
}

/** Ray-marched flames inside a box. Light only: it adds to whatever is behind it. */
export function makeFlames() {
  const uniforms = { uTime: { value: 0 }, uPower: { value: 1 }, uEye: { value: new THREE.Vector3() } };
  const size = new THREE.Vector3(1.5, 2.1, 1.5);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 vPos; void main() { vec4 w = modelMatrix * vec4(position, 1.); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec3 vPos; uniform float uTime, uPower; uniform vec3 uEye; ${NOISE}
      const vec3 LO = vec3(-.75, .06, -.75), HI = vec3(.75, 2.16, .75);
      float flame(vec3 p, out float heat) {
        float y = (p.y - .06) / 1.75; heat = 0.;
        if (y < 0. || y > 1.15) return 0.;
        float t = uTime;
        vec3 q = p; // tongues lean and curl more the higher they get
        q.x += (noise3(vec3(p.y * 1.8 - t * 1.9, t * .5, 1.)) - .5) * y * .42;
        q.z += (noise3(vec3(p.y * 1.8 - t * 1.8, 5., t * .5)) - .5) * y * .42;
        // tall thin noise splits the body into separate licks, finer noise frays their edges
        float lick = noise3(vec3(q.x * 5.6, q.y * 1.25 - t * 1.9, q.z * 5.6));
        float fray = noise3(vec3(q.x * 12., q.y * 5.5 - t * 5.6, q.z * 12.));
        float body = .45 * pow(max(1. - y, 0.), .62) * (.7 + .3 * smoothstep(0., .1, y));
        float d = body - length(q.xz) + (lick - .60) * (.20 + y * .95) + (fray - .5) * (.10 + y * .16);
        heat = clamp(d * 3.1 + .28 * (1. - y * 1.6), 0., 1.);
        return smoothstep(0., .10, d) * (1. - smoothstep(.8, 1.1, y));
      }
      void main() {
        vec3 d = normalize(vPos - uEye), a = (LO - uEye) / d, b = (HI - uEye) / d;
        vec3 lo = min(a, b), hi = max(a, b); float t0 = max(max(lo.x, lo.y), max(lo.z, 0.)), t1 = min(hi.x, min(hi.y, hi.z));
        if (t1 <= t0) discard;
        const int N = 34; float dt = (t1 - t0) / float(N), t = t0 + dt * fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(.0671, .00584))));
        vec3 c = vec3(0.); float clear = 1.;
        for (int i = 0; i < N; i++) {
          float heat, k = flame(uEye + d * t, heat);
          if (k > 0.) {
            vec3 e = mix(vec3(1., .085, .008), vec3(1., .26, .03), smoothstep(.08, .4, heat));
            e = mix(e, vec3(1., .52, .13), smoothstep(.4, .9, heat));
            c += clear * e * k * dt * (3. + heat * heat * 17.);
            clear *= exp(-k * dt * 4.2);
          }
          t += dt;
        }
        gl_FragColor = vec4(c * uPower, 1.);
      }`,
  }));
  mesh.position.set(0, 1.11, 0);
  mesh.renderOrder = 20;
  return mesh;
}

/** Sparks, smoke and glowing insects. Positions come from time alone, so nothing is simulated. */
const POINTS_VERTEX = body => `
  attribute vec4 seed; uniform float uTime, uScale; varying float vA; varying float vK; varying vec4 vSeed; ${NOISE}
  void main() { vSeed = seed; vec3 p = position; float size = .05; vA = 1.; vK = 0.; ${body}
    vec4 m = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * m; gl_PointSize = max(size * uScale / -m.z, 1.); }`;

// solid ones write depth, so the lens keeps them in focus instead of blurring them with the sky
function points(n, place, vertex, fragment, { extra = {}, blending = THREE.AdditiveBlending, solid = false } = {}) {
  const pos = new Float32Array(n * 3), seed = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { pos.set(place(i), i * 3); seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const p = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, ...extra }, transparent: true, depthWrite: solid, blending,
    vertexShader: POINTS_VERTEX(vertex), fragmentShader: `uniform float uTime; varying float vA, vK; varying vec4 vSeed; ${NOISE} ${fragment}`,
  }));
  p.frustumCulled = false;
  p.renderOrder = 21;
  return p;
}

export const makeSparks = () => points(90, () => [0, 0, 0], `
  float life = 1.6 + seed.x * 2.6, k = fract(uTime / life + seed.y), cycle = floor(uTime / life + seed.y);
  float a = fract(seed.z + cycle * .618) * 6.283, r = .06 + fract(seed.w + cycle * .37) * .26;
  p = vec3(cos(a) * r, .35 + k * (1.8 + seed.z * 3.4), sin(a) * r);
  p.x += (noise3(vec3(p.y * 1.3, seed.x * 40., uTime * .25)) - .5) * k * 2.6 + k * k * .5;
  p.z += (noise3(vec3(p.y * 1.3, seed.y * 40. + 9., uTime * .25)) - .5) * k * 2.6;
  vK = k; vA = smoothstep(0., .04, k) * (1. - smoothstep(.45, 1., k)) * step(.25, seed.w); size = mix(.030, .012, k) * (.7 + seed.x * .7);`,
`void main() { vec2 q = abs(gl_PointCoord - .5); if (max(q.x, q.y) > .46) discard;
   gl_FragColor = vec4(mix(vec3(1., .62, .2), vec3(1., .16, .03), vK) * 9. * vA * (.6 + .4 * sin(uTime * 20. + vSeed.x * 90.)), 1.); }`, { solid: true });

export const makeSmoke = () => points(16, () => [0, 0, 0], `
  float k = fract(uTime * .085 + seed.x * .06 + float(gl_VertexID) / 16.);
  p = vec3((noise3(vec3(seed.x * 30., uTime * .12, k * 2.)) - .5) * k * 2.2 + k * k * 1.5, 1.35 + k * 6.2, (noise3(vec3(seed.y * 30., uTime * .12 + 4., k * 2.)) - .5) * k * 1.8);
  vK = k; vA = smoothstep(0., .15, k) * (1. - smoothstep(.4, 1., k)); size = .7 + k * 2.9;`,
`uniform vec3 uFire, uAir; void main() { vec2 q = gl_PointCoord - .5; float r = length(q) * 2.; if (r > 1.) discard;
   float n = fbm(vec3(q * 3.2 + vSeed.xy * 20., uTime * .14 + vSeed.z * 9.)), a = smoothstep(1., .1, r) * smoothstep(.3, .75, n) * vA * .15;
   gl_FragColor = vec4(uAir + uFire * exp(-vK * 5.) * .9, a); }`, { extra: { uFire: { value: new THREE.Color() }, uAir: { value: new THREE.Color() } }, blending: THREE.NormalBlending });

export function makeFireflies(n) {
  return points(n, () => { const a = Math.random() * 6.28, d = 3.2 + Math.random() * 11; return [Math.cos(a) * d * 1.1, 0.3 + Math.random() * 2.4, Math.sin(a) * d * 0.8 - 3.5]; }, `
    float t = uTime * (.12 + seed.x * .12) + seed.y * 60.;
    p += vec3(noise3(vec3(t, seed.x * 50., 1.)) - .5, (noise3(vec3(t, seed.y * 50., 5.)) - .5) * .7, noise3(vec3(t, seed.z * 50., 9.)) - .5) * 3.2;
    vA = pow(max(0., sin(uTime * (.5 + seed.z * .7) + seed.w * 40.)), 3.); size = .07;`,
  `void main() { float r = length(gl_PointCoord - .5) * 2.; if (r > 1.) discard; gl_FragColor = vec4(vec3(.85, 1., .32) * (smoothstep(.5, .1, r) * 9. + pow(1. - r, 3.) * 1.2) * vA, 1.); }`);
}

/** Snow, leaves and petals: little turning cards falling through a box of air around the camp. */
export function makeFall(kind, n, colors) {
  const cfg = { snow: { size: 0.035, fall: 0.75, sway: 0.5, flip: 0 }, leaf: { size: 0.1, fall: 0.6, sway: 1.3, flip: 1 }, petal: { size: 0.065, fall: 0.42, sway: 1.1, flip: 1 } }[kind];
  const g = new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(1, kind === 'snow' ? 1 : 0.12, kind === 'snow' ? 1 : 0.7));
  const seed = new Float32Array(n * 4), color = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4); new THREE.Color(colors[i % colors.length]).toArray(color, i * 3); }
  g.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
  g.setAttribute('tone', new THREE.InstancedBufferAttribute(color, 3));
  g.instanceCount = n;
  const uniforms = { uTime: { value: 0 }, uFire: { value: new THREE.Color() }, uMoon: { value: new THREE.Color() }, uAir: { value: new THREE.Color() } };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `attribute vec4 seed; attribute vec3 tone; uniform float uTime; varying vec3 vCol; uniform vec3 uFire, uMoon, uAir;
      void main() {
        float fall = ${cfg.fall.toFixed(2)} * (.65 + seed.w * .7), T = uTime + seed.x * 200.;
        vec3 p = vec3(seed.x, 1. - fract(seed.y + uTime * fall / 11.), seed.z) * vec3(26., 11., 25.) + vec3(-13., -.1, -15.);
        p.x += sin(T * (.5 + seed.y)) * ${cfg.sway.toFixed(2)} * .6 + sin(T * 1.7) * .1; p.z += cos(T * (.4 + seed.z * .6)) * ${cfg.sway.toFixed(2)} * .5;
        float a = T * (.8 + seed.y * 1.6) * ${cfg.flip.toFixed(1)} + seed.z * 6., b = T * (.5 + seed.x) * ${cfg.flip.toFixed(1)};
        vec3 q = position * ${cfg.size.toFixed(3)} * (.6 + seed.w * .8), n = normal;
        mat2 A = mat2(cos(a), sin(a), -sin(a), cos(a)), B = mat2(cos(b), sin(b), -sin(b), cos(b));
        q.xy = A * q.xy; q.yz = B * q.yz; n.xy = A * n.xy; n.yz = B * n.yz;
        vec3 l = vec3(0., .9, 0.) - p; float d2 = dot(l, l);
        // thin, so light from behind shows through
        vCol = tone * (uAir + uMoon * (.25 + .5 * abs(dot(n, normalize(vec3(.34, .5, -.8))))) + uFire * (.35 + .65 * abs(dot(n, l) / sqrt(d2))) / (d2 + .5));
        gl_Position = projectionMatrix * viewMatrix * vec4(p + q, 1.);
      }`,
    fragmentShader: `varying vec3 vCol; void main() { gl_FragColor = vec4(vCol, 1.); }`,
  }));
  mesh.frustumCulled = false;
  return mesh;
}
