// Everything that happens between the 3D scene and the screen, in linear HDR until the last step:
// light shafts in the haze, depth of field, bloom, then film-style tone mapping.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { NOISE } from './effects.mjs';
import { MOON } from './world.mjs';

const VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
const DEPTH = /* glsl */`
  uniform sampler2D tDepth; uniform vec2 uClip;
  float eyeZ(vec2 uv) { float d = texture2D(tDepth, uv).r; return uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x)); }`;
const IGN = `float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }`;

export class Lens {
  constructor(renderer) {
    this.renderer = renderer;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.clip = new THREE.Vector2();
    this.shafts = true; this.blur = true;

    // the still part of the world as the moon sees it, for shafts of light between the trees
    this.sunCam = new THREE.OrthographicCamera(-26, 26, 22, -14, 1, 120);
    this.sunCam.position.set(...MOON).multiplyScalar(60);
    this.sunCam.lookAt(0, 0, 0);
    this.sunCam.updateMatrixWorld();
    this.sunMap = new THREE.WebGLRenderTarget(2048, 2048, { depthTexture: new THREE.DepthTexture(2048, 2048, THREE.UnsignedIntType) });
    this.sunMatrix = new THREE.Matrix4().multiplyMatrices(this.sunCam.projectionMatrix, this.sunCam.matrixWorldInverse);

    const mat = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false });
    this.haze = mat({
      tDepth: { value: null }, uClip: { value: this.clip }, tSun: { value: this.sunMap.depthTexture }, uSun: { value: this.sunMatrix }, uInv: { value: new THREE.Matrix4() }, uWorld: { value: new THREE.Matrix4() },
      uMoonDir: { value: new THREE.Vector3(...MOON) }, uMoon: { value: new THREE.Color() }, uFire: { value: new THREE.Color() }, uLamps: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] }, uLamp: { value: new THREE.Color() }, uTime: { value: 0 }, uAmount: { value: 1 },
    }, /* glsl */`varying vec2 vUv; ${DEPTH} ${IGN} ${NOISE}
      uniform sampler2D tSun; uniform mat4 uSun, uInv, uWorld; uniform vec3 uMoonDir, uMoon, uFire, uLamp, uLamps[3]; uniform float uTime, uAmount;
      // light scattered towards the eye by a lamp in even mist, in closed form
      float glow(vec3 o, vec3 d, vec3 l, float s) { vec3 q = o - l; float b = dot(d, q), c = 1. / sqrt(max(dot(q, q) - b * b, .0025)); return c * (atan((s + b) * c) - atan(b * c)); }
      void main() {
        vec4 v = uInv * vec4(vUv * 2. - 1., 1., 1.); v.xyz /= v.w;
        float z = eyeZ(vUv); vec3 e = (uWorld * vec4(0., 0., 0., 1.)).xyz, r = v.xyz / -v.z;
        float far = min(z, 46.) * length(r); vec3 d = normalize((uWorld * vec4(r, 0.)).xyz);
        const int N = 28; float dt = far / float(N), t = dt * ign(gl_FragCoord.xy), lit = 0.;
        for (int i = 0; i < N; i++) {
          vec3 p = e + d * t; vec4 s = uSun * vec4(p, 1.); vec3 q = s.xyz * .5 + .5;
          float open = (q.x < 0. || q.x > 1. || q.y < 0. || q.y > 1.) ? .35 : step(q.z - .0015, texture2D(tSun, q.xy).r);
          float mist = exp(-max(p.y + .3, 0.) * .23) * (.35 + 1.3 * noise3(vec3(p.x * .22 + uTime * .05, p.y * .5, p.z * .22 + uTime * .03)));
          lit += open * mist * dt; t += dt;
        }
        float g = .62, m = dot(d, uMoonDir), phase = (1. - g * g) / pow(1. + g * g - 2. * g * m, 1.5) * .25 + .06;
        vec3 c = uMoon * lit * phase * .0085 + uFire * glow(e, d, vec3(0., 1., 0.), far) * .00105;
        for (int i = 0; i < 3; i++) c += uLamp * glow(e, d, uLamps[i], far) * .0011;
        gl_FragColor = vec4(c * uAmount * (z > 250. ? mix(1., .45, smoothstep(.02, .2, d.y)) : 1.), 1.);
      }`);

    this.focus = mat({
      tColor: { value: null }, tHaze: { value: null }, tDepth: { value: null }, uClip: { value: this.clip }, uPx: { value: new THREE.Vector2() }, uHazePx: { value: new THREE.Vector2() },
      uFocus: { value: 13 }, uBlur: { value: 1 },
    }, /* glsl */`varying vec2 vUv; uniform sampler2D tColor, tHaze; uniform vec2 uPx, uHazePx; uniform float uFocus, uBlur; ${DEPTH} ${IGN}
      // smooth the half-size haze, but only with neighbours at a similar distance, so nobody gets a dark outline
      vec3 haze(vec2 uv, float z) {
        vec4 c = vec4(0.);
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 p = uv + vec2(x, y) * uHazePx * 1.3; c += vec4(texture2D(tHaze, p).rgb, 1.) / (.04 + abs(eyeZ(p) - z) / z); }
        return c.rgb / c.a;
      }
      // blur radius in pixels: sharp for a couple of metres around the fire, then easing off
      // (the sky stays sharp, or the stars would vanish)
      float coc(float z) { return uBlur * ( z > uFocus ? (z > 250. ? .5 : smoothstep(6., 60., z - uFocus) * 2.8) : smoothstep(3.6, 9., uFocus - z) * 15.); }
      void main() {
        float z = eyeZ(vUv), r0 = coc(z); vec3 sum = texture2D(tColor, vUv).rgb; float w = 1.;
        const int N = 40; float a = ign(gl_FragCoord.xy) * 6.283, most = max(r0, 9. * uBlur);
        if (uBlur <= 0.) { gl_FragColor = vec4(sum + haze(vUv, z), 1.); return; }
        for (int i = 0; i < N; i++) {
          float k = sqrt((float(i) + .5) / float(N)), r = k * most; a += 2.39996;
          vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uPx; float zi = eyeZ(uv), ri = coc(zi);
          if (zi > z + .5) ri = min(ri, r0); // what's behind never bleeds over something sharp in front
          float s = smoothstep(r - 1., r + .5, ri);
          if (s <= 0.) continue;
          vec3 c = textureLod(tColor, uv, log2(max(1., ri * .3))).rgb; // wide blurs read a smaller copy, so highlights come out smooth, not speckled
          float b = s * (1. + min(dot(c, vec3(.33)), 6.) * .35);
          sum += c * b; w += b;
        }
        gl_FragColor = vec4(sum / w + haze(vUv, z), 1.);
      }`);

    this.down = mat({ tColor: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: 0 } }, /* glsl */`varying vec2 vUv; uniform sampler2D tColor; uniform vec2 uPx; uniform float uFirst;
      vec3 s(float x, float y) { vec3 c = min(texture2D(tColor, vUv + vec2(x, y) * uPx).rgb, vec3(40.)); return c; }
      vec3 k(vec3 a, vec3 b, vec3 c, vec3 d) { vec3 m = (a + b + c + d) * .25; return uFirst > 0. ? m / (1. + max(m.r, max(m.g, m.b)) * .12) : m; }
      void main() {
        vec3 a = s(-2.,2.), b = s(0.,2.), c = s(2.,2.), d = s(-2.,0.), e = s(0.,0.), f = s(2.,0.), g = s(-2.,-2.), h = s(0.,-2.), i = s(2.,-2.), j = s(-1.,1.), l = s(1.,1.), m = s(-1.,-1.), n = s(1.,-1.);
        gl_FragColor = vec4(k(j,l,m,n) * .5 + (k(a,b,d,e) + k(b,c,e,f) + k(d,e,g,h) + k(e,f,h,i)) * .125, 1.);
      }`);
    this.up = mat({ tColor: { value: null }, tAdd: { value: null }, uPx: { value: new THREE.Vector2() }, uMix: { value: 0.6 } }, /* glsl */`varying vec2 vUv; uniform sampler2D tColor, tAdd; uniform vec2 uPx; uniform float uMix;
      vec3 s(float x, float y) { return texture2D(tColor, vUv + vec2(x, y) * uPx).rgb; }
      void main() { vec3 c = s(0.,0.) * 4. + (s(-1.,0.) + s(1.,0.) + s(0.,-1.) + s(0.,1.)) * 2. + s(-1.,-1.) + s(1.,-1.) + s(-1.,1.) + s(1.,1.); gl_FragColor = vec4(mix(texture2D(tAdd, vUv).rgb, c / 16., uMix), 1.); }`);

    this.print = mat({ tColor: { value: null }, tBloom: { value: null }, uExposure: { value: 1 }, uTime: { value: 0 }, uAspect: { value: 1 }, uAway: { value: 0 }, uRail: { value: 0.08 } }, /* glsl */`varying vec2 vUv; uniform sampler2D tColor, tBloom; uniform float uExposure, uTime, uAspect, uAway, uRail; ${IGN}
      vec3 aces(vec3 c) { // Stephen Hill's fit
        c = mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777) * c;
        c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081);
        return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602) * c, 0., 1.);
      }
      void main() {
        vec2 q = vUv - .5;
        vec3 c = texture2D(tColor, vUv).rgb; c = mix(c, texture2D(tBloom, vUv).rgb, mix(.085, .88, uAway)); // on other pages the whole view goes soft
        c *= uExposure * (1. - smoothstep(.45, 1.25, length(q * vec2(uAspect * .7, 1.))) * .42) * mix(1., .5, uAway);
        c *= 1. - .35 * smoothstep(.45, 0., vUv.x) * smoothstep(.6, 1., vUv.y); // keeps the title readable
        c *= 1. - .62 * smoothstep(uRail * 1.8, uRail * .6, vUv.x);                        // and the sidebar
        c = aces(c);
        float l = dot(c, vec3(.2126, .7152, .0722));
        c = mix(vec3(l), c, 1.08);
        c = mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c));
        float g = ign(gl_FragCoord.xy + fract(uTime * 7.) * 61.) - .5; // fine grain, which also hides banding
        gl_FragColor = vec4(c + g * .014, 1.);
      }`);
  }

  size(w, h) {
    this.dispose();
    const hdr = (W, H, opt = {}) => new THREE.WebGLRenderTarget(Math.max(1, W), Math.max(1, H), { type: THREE.HalfFloatType, depthBuffer: false, ...opt });
    this.w = w; this.h = h;
    this.main = hdr(w, h, { samples: 4, depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
    this.mid = hdr(w, h);
    this.fog = hdr(w >> 1, h >> 1);
    this.mips = [];
    for (let i = 1; i <= 6; i++) this.mips.push([hdr(w >> i, h >> i), hdr(w >> i, h >> i)]);
  }

  dispose() {
    if (!this.main) return;
    this.main.depthTexture.dispose();
    for (const t of [this.main, this.mid, this.fog, ...this.mips.flat()]) t.dispose();
  }

  pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.cam);
  }

  /** Re-take the moon's view after the world changes. Only layer 1 (things that never move) counts. */
  shootSun(scene) {
    this.sunCam.layers.set(1);
    const bg = scene.overrideMaterial;
    scene.overrideMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: false });
    this.renderer.setRenderTarget(this.sunMap);
    this.renderer.clear();
    this.renderer.render(scene, this.sunCam);
    scene.overrideMaterial.dispose();
    scene.overrideMaterial = bg;
  }

  render(scene, camera, time, away) {
    const { renderer } = this;
    renderer.setRenderTarget(this.main);
    renderer.clear();
    renderer.render(scene, camera);
    this.clip.set(camera.near, camera.far);

    const h = this.haze.uniforms;
    if (this.shafts) {
      h.tDepth.value = this.main.depthTexture; h.uInv.value.copy(camera.projectionMatrixInverse); h.uWorld.value.copy(camera.matrixWorld); h.uTime.value = time;
      this.pass(this.haze, this.fog);
    } else { renderer.setRenderTarget(this.fog); renderer.clear(); }

    const f = this.focus.uniforms;
    f.tColor.value = this.main.texture; f.tHaze.value = this.fog.texture; f.tDepth.value = this.main.depthTexture;
    f.uPx.value.set(1 / this.w, 1 / this.h); f.uHazePx.value.set(2 / this.w, 2 / this.h);
    f.uBlur.value = this.blur ? this.h / 900 : 0;
    this.pass(this.focus, this.mid);

    let from = this.mid;
    this.mips.forEach(([a], i) => {
      this.down.uniforms.tColor.value = from.texture; this.down.uniforms.uPx.value.set(1 / from.width, 1 / from.height); this.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.pass(this.down, a);
      from = a;
    });
    for (let i = this.mips.length - 2; i >= 0; i--) {
      const [a, b] = this.mips[i];
      this.up.uniforms.tColor.value = from.texture; this.up.uniforms.tAdd.value = a.texture; this.up.uniforms.uPx.value.set(1 / from.width, 1 / from.height);
      this.pass(this.up, b);
      from = b;
    }
    const p = this.print.uniforms;
    p.tColor.value = this.mid.texture; p.tBloom.value = from.texture; p.uTime.value = time; p.uAspect.value = this.w / this.h; p.uAway.value = away;
    this.pass(this.print, null);
  }
}
