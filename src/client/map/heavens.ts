import * as THREE from "three";
import { COMMON, shared } from "./glsl.ts";
import { SHADE, type View } from "./kit.ts";

const mixc = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Sun, moon, sky and season for a moment of the match. `phase` 0 is dawn, .5 dusk; `season` 0 spring to 4. */
export class Heavens {
  readonly group = new THREE.Group();
  readonly sun = new THREE.DirectionalLight(0xffffff, Math.PI);
  private fill = new THREE.HemisphereLight(0xffffff, 0x554433, Math.PI);
  private dome: THREE.Mesh;
  exposure = 1;
  readonly dir = new THREE.Vector3(0.6, 0.5, 0.3);

  constructor() {
    this.sun.castShadow = true; this.sun.shadow.camera.layers.set(SHADE);
    const s = this.sun.shadow; s.mapSize.set(2048, 2048); s.bias = -0.0006; s.normalBias = 0.05; s.radius = 1.6;
    this.group.add(this.sun, this.sun.target, this.fill);
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: true, uniforms: { ...shared },
      vertexShader: `varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `${COMMON} varying vec3 vD;
        void main() {
          vec3 d = normalize(vD), c = skyColor(d); float up = max(d.y, 0.0);
          float disc = smoothstep(0.99945, 0.99975, dot(d, uSun)); c += uSunCol * disc * mix(7.0, 2.6, uNight);
          if (uNight > 0.02 && up > 0.0) {
            vec2 q = d.xz / (0.35 + d.y) * 1.9; vec2 g = floor(q * 46.0), f = fract(q * 46.0) - 0.5; float r = fract(sin(dot(g, vec2(12.98, 78.23))) * 43758.5);
            c += vec3(0.9, 0.95, 1.1) * smoothstep(0.16, 0.0, length(f)) * step(0.972, r) * uNight * smoothstep(0.02, 0.25, up) * (0.6 + 0.4 * sin(uTime * 2.0 + r * 90.0)) * 0.7;
            float a = n1(vec2(d.x * 0.35 + uTime * 0.0016, d.z * 0.05)), band = exp(-pow((up - 0.24 - a * 0.22) * 6.5, 2.0));
            c += mix(vec3(0.05, 0.42, 0.26), vec3(0.24, 0.12, 0.42), smoothstep(0.2, 0.5, up)) * band * uNight * 0.36 * (0.45 + n1(vec2(d.x * 2.2 + uTime * 0.004, 0.2)));
          }
          if (d.y > 0.012) {
            vec2 q = d.xz / (d.y + 0.16) * 0.085 + vec2(uTime * 0.00042, 0.0);
            float w = n1(q * 0.6 + 0.2), a = n1(q) * 0.6 + n1(q * 2.7 + 0.3) * 0.27 + n1(q * 7.1) * 0.13, b = n1(q + uSun.xz * 0.018) * 0.6 + n1(q * 2.7 + 0.3 + uSun.xz * 0.05) * 0.27 + n1(q * 7.1) * 0.13;
            float k = smoothstep(0.47 - uRain * 0.4, 0.66 - uRain * 0.3, a + (w - 0.5) * 0.35), lit = clamp(0.62 + (a - b) * 4.5, 0.12, 1.25), rim = pow(max(dot(d, uSun), 0.0), 5.0);
            vec3 cc = mix(uZenith * 0.75 + uHorizon * 0.34, uSunCol * 0.32 + uHorizon * 0.42, lit) + uSunCol * rim * 0.32 * (1.0 - k * 0.6);
            c = mix(c, cc, k * 0.92 * smoothstep(0.012, 0.14, d.y));
          }
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), m);
    this.dome.frustumCulled = false; this.dome.renderOrder = -1;
    this.group.add(this.dome);
  }

  /** Showers come and go with the clock of the match, so every viewer sees the same sky. 0 dry, 1 pouring. */
  static shower(seconds: number) { const v = Math.sin(seconds / 151 + 1.1) + Math.sin(seconds / 83 + 0.4) * 0.6 + Math.sin(seconds / 389 + 2.2) * 0.7; return smooth(1.0, 1.75, v) * smooth(300, 420, seconds); }

  set(phase: number, season: number, rain = 0) {
    const p = phase - Math.floor(phase), day = p < 0.5, t = (p % 0.5) * 2, high = Math.sin(Math.PI * t);
    const night = smooth(0.47, 0.56, p) * (1 - smooth(0.945, 0.995, p));
    const alt = (day ? 0.30 + high * 0.46 : 0.42 + high * 0.4), az = Math.PI * t;
    this.dir.set(Math.cos(az) * Math.cos(alt), Math.sin(alt), (0.22 + 0.5 * high) * Math.cos(alt)).normalize();
    const g = 1 - smooth(0.06, 0.52, high);
    let sun = mixc([3.35, 2.78, 2.02], [4.0, 2.62, 1.50], g), zen = mixc([0.125, 0.275, 0.60], [0.17, 0.25, 0.47], g), hor = mixc([0.62, 0.66, 0.68], [0.98, 0.72, 0.54], g);
    const fade = day ? smooth(0, 0.05, t) * (1 - smooth(0.95, 1, t)) * 0.92 + 0.08 : smooth(0.06, 0.2, t) * (1 - smooth(0.82, 0.93, t));
    if (!day) sun = [0.62, 0.84, 1.36];
    zen = mixc(zen, [0.018, 0.036, 0.098], night); hor = mixc(hor, [0.060, 0.090, 0.165], night);
    const s = ((season % 4) + 4) % 4, winter = smooth(2.75, 3.1, s) * (1 - smooth(3.75, 4, s)), fall = smooth(1.75, 2.35, s) * (1 - smooth(2.95, 3.25, s));
    if (winter > 0) { zen = mixc(zen, zen.map((v, i) => v * [1.05, 1, 0.95][i]), winter); hor = mixc(hor, hor.map((v, i) => v * [0.86, 0.96, 1.14][i]), winter); }
    const wet = rain * (1 - winter * 0.45); sun = sun.map((v) => v * (1 - wet * 0.70)); const grey = [0.36, 0.40, 0.45].map((v) => v * (1 - night * 0.86)); zen = mixc(zen, grey.map((v) => v * 0.72), wet * 0.85); hor = mixc(hor, grey.map((v) => v * 1.5), wet * 0.8);
    shared.uRain.value = rain; shared.uMist.value = Math.min(1, smooth(0.93, 1.0, p) + 1 - smooth(0.01, 0.085, p)) * 0.5 + 0.07 + night * 0.10 + wet * 0.35;
    shared.uSun.value.copy(this.dir); shared.uSunCol.value.setRGB(sun[0] * fade, sun[1] * fade, sun[2] * fade);
    shared.uZenith.value.setRGB(zen[0], zen[1], zen[2]); shared.uHorizon.value.setRGB(hor[0], hor[1], hor[2]);
    shared.uNight.value = Math.max(night, smooth(0.42, 0.5, p) * 0.35 * (day ? 1 : 0)); shared.uSnow.value = winter; shared.uAutumn.value = fall;
    this.sun.color.copy(shared.uSunCol.value);
    const a = mixc(mixc([0.37, 0.49, 0.70], [0.41, 0.43, 0.57], g), [0.135, 0.185, 0.335], night), b = mixc([0.185, 0.155, 0.10], [0.055, 0.068, 0.10], night);
    const f = 1 + wet * 0.22; this.fill.color.setRGB(a[0] * f, a[1] * f, a[2] * f); this.fill.groundColor.setRGB(b[0], b[1], b[2]);
    // The eye opens up in the minutes when the sun is gone and the moon has not risen, or the reverse.
    this.exposure = 0.88 + night * 0.70 + g * (1 - night) * 0.08 + wet * (1 - night) * 0.42 + (p < 0.5 ? 1 - smooth(0.02, 0.09, p) : smooth(0.91, 0.97, p)) * 0.45 + smooth(0.44, 0.50, p) * (1 - smooth(0.55, 0.63, p)) * 0.7;
  }

  /** Aim one crisp shadow map at what the camera looks at, moved in whole texels so edges stay still. */
  aim(focus: THREE.Vector3, reach: number, view: View, fine = false, size = 2048) {
    if (this.sun.shadow.mapSize.x !== size) { this.sun.shadow.mapSize.set(size, size); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    const s = this.sun.shadow, r = fine ? reach : Math.round(reach / 4) * 4 + 4, texel = (r * 2) / s.mapSize.x, up = new THREE.Vector3(0, 1, 0);
    const x = new THREE.Vector3().crossVectors(up, this.dir).normalize(), y = new THREE.Vector3().crossVectors(this.dir, x), X = x.clone(), Y = y.clone();
    const u = Math.round(focus.dot(x) / texel) * texel, v = Math.round(focus.dot(y) / texel) * texel; view.lamp = [u, v, r, this.dir.x, this.dir.y, this.dir.z]; view.lit = (a, b, d, w) => Math.abs(a * X.x + b * X.y + d * X.z - u) < r + w && Math.abs(a * Y.x + b * Y.y + d * Y.z - v) < r + w;
    const c = x.multiplyScalar(u).addScaledVector(y, v).addScaledVector(this.dir, focus.dot(this.dir));
    this.sun.target.position.copy(c); this.sun.position.copy(c).addScaledVector(this.dir, r * 1.6 + (fine ? 16 : 40)); this.sun.target.updateMatrixWorld(); this.sun.updateMatrixWorld();
    const k = s.camera; if (k.right !== r) { k.left = k.bottom = -r; k.right = k.top = r; } k.near = 1; k.far = r * 3.4 + (fine ? 30 : 80); s.bias = fine ? -0.00012 : -0.0006; k.updateProjectionMatrix();
    s.normalBias = fine ? texel * 0.9 : Math.max(0.02, texel * 1.4);
  }
}

/** Bright light spills, colors roll off softly, a touch of vignette and grain. */
export class Finish {
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); private scene = new THREE.Scene();
  private main: THREE.WebGLRenderTarget; private small: THREE.WebGLRenderTarget[] = [];
  private occ = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false }); private air = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, type: THREE.HalfFloatType }); private beams: THREE.ShaderMaterial; private shade: THREE.ShaderMaterial; private down: THREE.ShaderMaterial; rich = true; private blend: THREE.ShaderMaterial; private last: THREE.ShaderMaterial;
  constructor() {
    const rt = (samples = 0) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples, depthBuffer: samples > 0 });
    this.main = rt(4); this.main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType); for (let i = 0; i < 5; i++) this.small.push(rt());
    const v = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`, mk = (u: Record<string, unknown>, f: string, extra = {}) => new THREE.ShaderMaterial({ uniforms: Object.fromEntries(Object.entries(u).map(([k, value]) => [k, { value }])), vertexShader: v, fragmentShader: `varying vec2 vUv; ${f}`, depthTest: false, depthWrite: false, ...extra });
    this.down = mk({ a: null, px: new THREE.Vector2(), first: 0 }, `uniform sampler2D a; uniform vec2 px; uniform float first; vec3 t(float x, float y) { vec3 c = min(texture2D(a, vUv + vec2(x, y) * px).rgb, vec3(24.0)); if (first > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(0.85, 2.6, l); } return c; } void main() { gl_FragColor = vec4((t(-1.0,-1.0)+t(1.0,-1.0)+t(-1.0,1.0)+t(1.0,1.0)) * 0.18 + (t(-2.0,0.0)+t(2.0,0.0)+t(0.0,-2.0)+t(0.0,2.0)) * 0.07, 1.0); }`);
    // Soft contact shade from the depth of the finished scene: under eaves, between trunks, at the feet of cliffs.
    this.shade = mk({ d: null, px: new THREE.Vector2(), inv: new THREE.Matrix4(), proj: new THREE.Matrix4(), r: 0.6 }, `uniform sampler2D d; uniform vec2 px; uniform mat4 inv, proj; uniform float r;
      vec3 at(vec2 u) { vec4 p = inv * vec4(vec3(u, texture2D(d, u).r) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
      void main() { float z = texture2D(d, vUv).r; if (z > 0.99999) { gl_FragColor = vec4(1.0); return; } vec3 p = at(vUv), x1 = at(vUv + vec2(px.x, 0.0)) - p, x2 = p - at(vUv - vec2(px.x, 0.0)), y1 = at(vUv + vec2(0.0, px.y)) - p, y2 = p - at(vUv - vec2(0.0, px.y));
        vec3 n = normalize(cross(abs(x1.z) < abs(x2.z) ? x1 : x2, abs(y1.z) < abs(y2.z) ? y1 : y2)); float a = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00583)))) * 6.283, o = 0.0, rr = r * -proj[1][1] / p.z * 0.5;
        for (int i = 0; i < 12; i++) { float k = (float(i) + 0.5) / 12.0, t = a + float(i) * 2.399; vec3 v = at(vUv + vec2(cos(t) * proj[0][0] / proj[1][1], sin(t)) * rr * sqrt(k)) - p; float l = length(v); o += max(0.0, dot(n, v) / max(l, 1e-4) - 0.12) * smoothstep(r * 2.0, r * 0.4, l); }
        gl_FragColor = vec4(vec3(clamp(1.0 - o / 12.0 * 2.3, 0.0, 1.0)), 1.0); }`);
    // Light in the air: walk from the eye to what it sees, gathering sun that clouds, cliffs and trees let through.
    this.beams = mk({}, `${COMMON} uniform sampler2D d; uniform mat4 inv, world, toSun; uniform highp sampler2DShadow sm; uniform float has;
      void main() {
        float z = texture2D(d, vUv).r; vec4 q = inv * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0); vec3 ray = (world * vec4(q.xyz / q.w, 1.0)).xyz - uEye; float len = min(length(ray), 420.0); ray = normalize(ray);
        const float TOP = 11.0; float t0 = 0.0, t1 = len; if (uEye.y > TOP) { if (ray.y > -0.004) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; } t0 = (TOP - uEye.y) / ray.y; } else if (ray.y > 0.004) t1 = min(t1, (TOP - uEye.y) / ray.y);
        t1 = min(t1, t0 + 130.0); if (t1 <= t0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
        float n = 16.0, dt = (t1 - t0) / n, t = t0 + dt * fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00583)))), T = 1.0, s = max(dot(ray, uSun), 0.0), ph = 0.30 + 1.1 * pow(s, 5.0) + 0.35 * s; vec3 S = vec3(0.0);
        vec2 slant = uSun.xz / max(uSun.y, 0.16);
        for (int i = 0; i < 16; i++) {
          vec3 p = uEye + ray * t; float h = max(p.y, 0.0), patchy = smoothstep(0.34, 0.72, n1(p.xz * 0.017 + uTime * 0.0012) * 0.7 + n1(p.xz * 0.06 - uTime * 0.002) * 0.3);
          float low = uMist * patchy * exp(-h * 1.25) * 0.16, thin = 0.0013 * exp(-h * 0.10) * (1.0 + uRain * 2.0), lit = cloudShade(p.xz - slant * p.y); lit = smoothstep(0.30, 1.0, lit);
          if (has > 0.5) { vec4 c = toSun * vec4(p, 1.0); c.xyz /= c.w; if (all(greaterThan(c.xyz, vec3(0.002))) && all(lessThan(c.xyz, vec3(0.998)))) lit *= texture(sm, vec3(c.xy, c.z - 0.002)); }
          float a = (low + thin) * dt; vec3 sky = uHorizon * 0.36 + uZenith * 0.75;
          S += T * ((low * dt) * (sky + uSunCol * ph * 0.30 * lit) + (thin * dt) * uSunCol * ph * lit * 1.05); T *= exp(-low * dt - thin * dt * 0.35); t += dt;
        }
        gl_FragColor = vec4(S, T); }`);
    Object.assign(this.beams.uniforms, shared, { d: { value: null }, inv: { value: new THREE.Matrix4() }, world: { value: new THREE.Matrix4() }, toSun: { value: new THREE.Matrix4() }, sm: { value: null }, has: { value: 0 } });
    this.blend = mk({ a: null, px: new THREE.Vector2() }, `uniform sampler2D a; uniform vec2 px; void main() { vec3 c = vec3(0.0); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) c += texture2D(a, vUv + vec2(x, y) * px).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0); gl_FragColor = vec4(c / 16.0, 1.0); }`, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });
    this.last = mk({ a: null, b: null, o: null, v: null, vpx: new THREE.Vector2(), ao: 1, thick: 1, opx: new THREE.Vector2(), k: 1, t: 0, px: new THREE.Vector2() }, `uniform sampler2D a, b, o, v; uniform float k, t, ao, thick; uniform vec2 px, opx, vpx;
      vec3 aces(vec3 x) { x = mat3(0.59719,0.076,0.0284,0.35458,0.90834,0.13383,0.04823,0.01566,0.83777) * x; x = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081); return clamp(mat3(1.60475,-0.10208,-0.00327,-0.53108,1.10813,-0.07276,-0.07367,-0.00605,1.07602) * x, 0.0, 1.0); }
      void main() { vec3 c = texture2D(a, vUv).rgb; vec3 n = texture2D(a, vUv + vec2(px.x, 0.0)).rgb + texture2D(a, vUv - vec2(px.x, 0.0)).rgb + texture2D(a, vUv + vec2(0.0, px.y)).rgb + texture2D(a, vUv - vec2(0.0, px.y)).rgb; c = max(c + clamp((c - n * 0.25) * 0.42, -0.12, 0.12), 0.0);
        if (ao > 0.5) { float s = 0.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture2D(o, vUv + (vec2(x, y) * 1.4) * opx).r; s /= 9.0; c *= mix(1.0, mix(s, 1.0, smoothstep(0.8, 3.0, dot(c, vec3(0.33)))), 0.85); }
        if (thick > 0.5) { vec4 m = vec4(0.0); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) m += texture2D(v, vUv + vec2(x, y) * 1.5 * vpx); m /= 9.0; c = c * m.a + m.rgb; }
        c += texture2D(b, vUv).rgb * 0.085; c *= k * 1.22; c = aces(c); float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(l), c, 1.18); c = mix(c, c * c * (3.0 - 2.0 * c), 0.34); c = mix(c * vec3(0.965, 0.985, 1.05), c * vec3(1.03, 1.0, 0.955), smoothstep(0.08, 0.62, l));
        vec2 q = vUv - 0.5; c *= 1.0 - dot(q, q) * 0.26; c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
        c += (fract(sin(dot(gl_FragCoord.xy + t, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.014; gl_FragColor = vec4(c, 1.0); }`);
    this.scene.add(this.quad); this.quad.frustumCulled = false;
  }
  /** Light in the air; the first thing to go on a slow machine. */
  glow = true;
  /** Samples for each pixel along edges. With one alone, leaves are cut out hard and the colors kept in half the room. */
  set smooth(n: number) {
    if (this.main.samples === n) return; const t = this.main.texture, light = n < 4; this.main.samples = n; t.format = light ? THREE.RGBFormat : THREE.RGBAFormat; t.type = light ? THREE.UnsignedInt101111Type : THREE.HalfFloatType; this.main.dispose(); shared.uCut.value = n ? 0.05 : 0.5;
  }
  size(w: number, h: number) { this.main.setSize(w, h); this.occ.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1)); this.air.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1)); this.small.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)))); }
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, exposure: number, reach: number, sun: THREE.DirectionalLight, to: THREE.WebGLRenderTarget | null = null) {
    r.setRenderTarget(this.main); r.clear(); r.render(scene, cam);
    const pass = (m: THREE.ShaderMaterial, t: THREE.WebGLRenderTarget | null) => { this.quad.material = m; r.setRenderTarget(t); r.render(this.scene, this.cam); };
    if (this.rich) { const u = this.shade.uniforms; u.d.value = this.main.depthTexture; u.px.value.set(1 / this.main.width, 1 / this.main.height); u.inv.value = cam.projectionMatrixInverse; u.proj.value = cam.projectionMatrix; u.r.value = reach; pass(this.shade, this.occ); }
    if (this.glow) { const u = this.beams.uniforms, m = sun.shadow.map; u.d.value = this.main.depthTexture; u.inv.value = cam.projectionMatrixInverse; u.world.value = cam.matrixWorld; u.toSun.value = sun.shadow.matrix; u.sm.value = m?.depthTexture ?? null; u.has.value = m?.depthTexture?.compareFunction ? 1 : 0; pass(this.beams, this.air); }
    { this.last.uniforms.thick.value = this.glow ? 1 : 0; this.last.uniforms.v.value = this.air.texture; this.last.uniforms.vpx.value.set(1 / this.air.width, 1 / this.air.height); }
    this.last.uniforms.o.value = this.occ.texture; this.last.uniforms.ao.value = this.rich ? 1 : 0; this.last.uniforms.opx.value.set(1 / this.occ.width, 1 / this.occ.height);
    let from = this.main;
    this.small.forEach((t, i) => { this.down.uniforms.a.value = from.texture; this.down.uniforms.px.value.set(1 / from.width, 1 / from.height); this.down.uniforms.first.value = i ? 0 : 1; pass(this.down, t); from = t; });
    const auto = r.autoClear; r.autoClear = false;
    for (let i = this.small.length - 1; i > 0; i--) { this.blend.uniforms.a.value = this.small[i].texture; this.blend.uniforms.px.value.set(1 / this.small[i].width, 1 / this.small[i].height); pass(this.blend, this.small[i - 1]); }
    r.autoClear = auto;
    Object.assign(this.last.uniforms.a, { value: this.main.texture }); this.last.uniforms.b.value = this.small[0].texture; this.last.uniforms.k.value = exposure; this.last.uniforms.t.value = (this.last.uniforms.t.value + 7.13) % 997; this.last.uniforms.px.value.set(1 / this.main.width, 1 / this.main.height);
    pass(this.last, to);
  }
}

/** Rain in fine streaks, or snow in winter, filling the space in front of the viewer. */
export class Weather {
  readonly mesh: THREE.Mesh; private m: THREE.ShaderMaterial;
  constructor(n = 5200) {
    const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1), a = new Float32Array(n * 4); g.index = q.index; g.setAttribute("position", q.attributes.position); for (let i = 0; i < a.length; i++) a[i] = (Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1; for (let i = 0; i < a.length; i++) a[i] = Math.abs(a[i]);
    g.setAttribute("iSeed", new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = n;
    this.m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { ...shared, uBox: { value: 20 }, uMid: { value: new THREE.Vector3() } },
      vertexShader: `${COMMON} attribute vec4 iSeed; uniform float uBox; uniform vec3 uMid; varying vec2 vU; varying float vA; void main() { float snow = step(0.5, uSnow), k = uBox * 0.05; vec3 v = snow > 0.5 ? vec3(0.35, -0.8 - iSeed.w * 0.5, 0.12) : vec3(1.3, -11.0 - iSeed.w * 4.0, 0.4); v *= mix(0.55, 1.0, uBox * 0.03);
        vec3 p = iSeed.xyz * uBox + v * uTime; if (snow > 0.5) p.xz += vec2(sin(uTime * 0.7 + iSeed.w * 40.0), cos(uTime * 0.6 + iSeed.x * 40.0)) * 0.25; p = uMid + mod(p - uMid, uBox) - uBox * 0.5;
        vec3 to = p - uEye; float dist = length(to); vec3 dir = snow > 0.5 ? vec3(0.0, 1.0, 0.0) : normalize(v), side = normalize(cross(dir, to)); vec2 s = snow > 0.5 ? vec2(0.05) * (0.6 + iSeed.w) * k : vec2(0.0075 * k, 0.5 * k);
        if (snow > 0.5) dir = normalize(cross(to, side)); vU = position.xy; vA = step(iSeed.w * 0.96 + 0.02, uRain) * smoothstep(uBox * 0.5, uBox * 0.32, length(p - uMid)) * smoothstep(0.5, 2.5, dist); gl_Position = projectionMatrix * viewMatrix * vec4(p + side * position.x * s.x + dir * position.y * s.y, 1.0); }`,
      fragmentShader: `${COMMON} varying vec2 vU; varying float vA; void main() { float snow = step(0.5, uSnow), a = snow > 0.5 ? smoothstep(0.5, 0.1, length(vU)) * 0.85 : (0.5 - abs(vU.x)) * smoothstep(0.5, 0.2, abs(vU.y)) * 0.42; gl_FragColor = vec4((uHorizon * 0.8 + uZenith * 0.5 + uSunCol * 0.12) * (snow > 0.5 ? 1.05 : 1.0), a * vA); }`,
    });
    this.mesh = new THREE.Mesh(g, this.m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6; this.mesh.visible = false;
  }
  aim(cam: THREE.PerspectiveCamera, d: number) { this.mesh.visible = shared.uRain.value > 0.03; const box = Math.max(12, Math.min(70, d * 1.1)); this.m.uniforms.uBox.value = box; cam.getWorldDirection(this.m.uniforms.uMid.value).multiplyScalar(box * 0.45).add(cam.position); }
}
