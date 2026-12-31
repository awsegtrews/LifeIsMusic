// Every background is a fragment shader. The LIBRARY is put in front of each of them.

export const LIBRARY = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float kind;
uniform sampler2D image;
out vec4 color;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

float fbm(vec2 p) {
  float a = .5, s = 0.;
  for (int i = 0; i < 6; i++) {
    s += a * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1;
    a *= .5;
  }
  return s / .985;
}

float fbm3(vec2 p) {
  float a = .5, s = 0.;
  for (int i = 0; i < 3; i++) {
    s += a * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1;
    a *= .5;
  }
  return s / .875;
}

vec3 tone(vec3 c) {
  c = max(c, 0.);
  c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14);
  return pow(clamp(c, 0., 1.), vec3(1. / 2.2));
}

vec2 screen() {
  return vec2(gl_FragCoord.x, resolution.y - gl_FragCoord.y) / resolution;
}

float grain() {
  return hash(gl_FragCoord.xy + 17.) - .5;
}

float box(vec2 p, vec2 c, vec2 h, float s) {
  vec2 d = abs(p - c) - h;
  return smoothstep(s, -s, d.x) * smoothstep(s, -s, d.y);
}

float windowLight(vec2 p, float s) {
  p = vec2(p.x + p.y * .42, p.y - p.x * .10);
  float v = 0.;
  for (int i = 0; i < 3; i++)
    for (int j = 0; j < 2; j++)
      v += box(p, vec2(float(j) * .25, float(i) * .235), vec2(.108, .102), s * (1. + float(i) * .6));
  return v;
}
`;

const RIDGES = `
float ridge(float x, float k) {
  float b = mix(.36, .96, pow(k / 6., 1.15)), a = mix(.10, .21, k / 6.);
  float y = b - (fbm(vec2(x * mix(2.6, 1.25, k / 6.) + k * 7.7 + kind, k * 3.1)) - .42) * a * 2.2;
  float f = mix(260., 34., pow(k / 6., .8)), q = x * f + k * 31.;
  float c = floor(q), t = abs(fract(q) - .5) * 2.;
  float hh = .35 + .9 * hash(vec2(c, k));
  y -= max(0., (1. - t * (1.1 + .5 * hash(vec2(c, k + 9.)))) * hh) * mix(.004, .082, pow(k / 6., 1.5));
  return y;
}

vec3 scene(vec2 u, float asp) {
  float x = u.x * asp;
  vec3 sky = mix(vec3(.010, .021, .020), vec3(.115, .165, .140), smoothstep(-.05, .62, u.y));
  sky += vec3(.25, .20, .11) * exp(-pow((u.y - .47) * 5.2, 2.) - pow((u.x - .66) * 2.1, 2.)) * .75;
  sky *= .75 + .5 * fbm(vec2(x * 1.6, u.y * 5.));
  vec3 c = sky;
  vec4 T = texture(image, u);
  for (int i = 0; i < 7; i++) {
    float k = float(i), y = ridge(x, k);
    float px = 1.4 / resolution.y;
    if (i == 1) c = mix(c, vec3(.17, .205, .175), T.r);
    if (i == 3) c = mix(c, vec3(.36, .40, .345), T.g);
    if (i == 5) {
      float l = T.b;
      c = mix(c, vec3(.95, .96, .88) * mix(.10, 1.05, smoothstep(.30, 1., l)), smoothstep(.02, .28, l));
    }
    float d = (u.y - y);
    float in_ = smoothstep(-px, px, d);
    vec3 far = vec3(.105, .150, .128), near = vec3(.0035, .0075, .0068);
    vec3 m = mix(far, near, pow(k / 6., .62));
    float mist = smoothstep(0., mix(.10, .26, k / 6.), d) * (.35 + .95 * fbm(vec2(x * 2.2 + k * 4., u.y * 6.))) * (1. - k / 6.5);
    m = mix(m, vec3(.17, .215, .180) * mix(1., .45, k / 6.), mist * .85);
    c = mix(c, m, in_);
  }
  return c;
}
`;

// Covers for songs that have none. "kind" picks one of eight pictures.
export const COVER = {
  name: 'cover',
  source: `${RIDGES}
float dune(vec2 p) {
  float r = 0.;
  float x = p.x + fbm3(p * .42) * 2.6;
  float w = x * .62 + p.y * .23;
  float t = fract(w);
  r = (t < .72 ? t / .72 : (1. - t) / .28);
  r = smoothstep(0., 1., r) * .62;
  r *= .6 + .7 * noise(p * .33 + 4.);
  return r + .05 * fbm3(p * 1.4);
}

void main() {
  vec2 u = screen();
  vec3 c = vec3(0);
  float v = 1. - .55 * dot(u - .5, u - .5) * 2.;
  if (kind < .5) {
    // sunlight from a window on a wall
    float w = fbm(u * vec2(5., 6.)) * .5 + .5 * fbm(u * 40.);
    float lf = smoothstep(.40, .62, fbm3(vec2(u.x * 3.2 + u.y * 1.2, u.y * 3.4) + 2.));
    float l = windowLight(u - vec2(.42, .22), .010 + .02 * u.y) * mix(.20, 1., lf);
    c = vec3(.030, .022, .017) * (.6 + w);
    c += vec3(1., .60, .29) * l * (.42 + .5 * w) * .95;
    c += vec3(1., .5, .2) * .035 * exp(-length(u - vec2(.55, .5)) * 2.);
  } else if (kind < 1.5) {
    // moonlight on water
    float hz = .40;
    if (u.y < hz) {
      c = mix(vec3(.006, .012, .017), vec3(.05, .085, .095), pow(u.y / hz, 2.4));
      c += vec3(.55, .62, .58) * exp(-pow((u.x - .60) * 4.5, 2.) - pow((u.y - hz) * 9., 2.)) * .35;
      c *= .7 + .6 * fbm(u * vec2(4., 14.));
    } else {
      float d = u.y - hz + .004, z = .09 / d;
      vec2 q = vec2((u.x - .60) * z * 9., z * 13.);
      float a = fbm(q * vec2(1., 2.3)), b = fbm(q * vec2(3.1, 7.) + a * 2.);
      float pth = exp(-pow((u.x - .60) / (.05 + d * .42), 2.));
      float s = smoothstep(.54, .70, b * .72 + a * .34) * pth;
      c = mix(vec3(.035, .058, .063), vec3(.003, .008, .011), smoothstep(0., .35, d)) * (.45 + 1.2 * a);
      c += vec3(.86, .90, .80) * s * 1.25 * mix(1.1, .55, d * 1.6);
    }
  } else if (kind < 2.5) {
    // a city at dusk
    c = mix(vec3(.018, .028, .055), vec3(.20, .17, .19), smoothstep(.0, .85, u.y));
    c += vec3(.55, .26, .12) * exp(-pow((u.y - .80) * 4.5, 2.)) * .28;
    c *= .8 + .4 * fbm(u * vec2(3., 8.));
    for (int i = 0; i < 5; i++) {
      float k = float(i), n = mix(11., 4.2, k / 4.), q = u.x * n + k * 3.7, b = floor(q), f = fract(q);
      float top = mix(.38, .60, k / 4.) - hash(vec2(b, k)) * mix(.16, .40, k / 4.);
      if (u.y > top && f > .05 && f < .96 - .2 * hash(vec2(b, k + 3.))) {
        vec3 m = mix(vec3(.105, .105, .145), vec3(.005, .007, .013), pow(k / 4., .7));
        m = mix(m, vec3(.20, .16, .17), smoothstep(top, 1.25, u.y) * (1. - k / 4.4) * .8);
        vec2 g2 = vec2(f * mix(6., 9., k / 4.), (u.y - top) * mix(90., 46., k / 4.)), gi = floor(g2), gf = fract(g2);
        float on = step(.80, hash(gi + vec2(b * 13., k * 7.))) * box(gf, vec2(.5), vec2(.27, .30), .08);
        m += mix(vec3(1., .62, .28), vec3(.75, .85, 1.), step(.86, hash(gi + b))) * on * mix(.25, .95, k / 4.) * (.4 + .8 * hash(gi + 2.));
        c = m;
      }
    }
  } else if (kind < 3.5) {
    // sand dunes, ray marched
    vec3 ro = vec3(0., 1.35, 0.), rd = normalize(vec3((u.x - .5) * 1.25, -(u.y - .36) * 1.2, 1.));
    float t = .4;
    bool hit = false;
    for (int i = 0; i < 170; i++) {
      vec3 p = ro + rd * t;
      float d = p.y - dune(p.xz);
      if (d < .0025 * t) {
        hit = true;
        break;
      }
      t += max(.012, d * .42);
      if (t > 26.) break;
    }
    vec3 sk = mix(vec3(.045, .018, .018), vec3(.36, .135, .075), smoothstep(-.02, .42, u.y));
    c = sk;
    if (hit) {
      vec3 p = ro + rd * t;
      vec2 e = vec2(.012 + t * .002, 0.);
      vec3 n = normalize(vec3(dune(p.xz - e.xy) - dune(p.xz + e.xy), 2. * e.x, dune(p.xz - e.yx) - dune(p.xz + e.yx)));
      vec3 L = normalize(vec3(-.86, .30, .36));
      float df = max(dot(n, L), 0.), sh = 1., s = .05;
      for (int i = 0; i < 40; i++) {
        vec3 q = p + L * s;
        float d = q.y - dune(q.xz);
        sh = min(sh, smoothstep(-.02, .05, d / s * 3. + .02));
        s += .06;
      }
      float rp = .86 + .28 * sin((p.x * 1. + p.z * .35 + fbm3(p.xz * 2.) * 1.2) * 42.) * exp(-t * .25);
      c = vec3(.95, .36, .17) * df * sh * rp * 1.15 + vec3(.040, .014, .020) * (.6 + n.y);
      c = mix(c, vec3(.33, .12, .07), 1. - exp(-t * t * .0035));
    }
  } else if (kind < 4.5) {
    // sparks
    vec2 p = (u - vec2(.56, .46)) * vec2(1., 1.15);
    float r = length(p), a = atan(p.y, p.x);
    float z = .16 / r;
    c = vec3(.010, .008, .008);
    for (int i = 0; i < 3; i++) {
      float k = float(i);
      float s = pow(noise(vec2(a * mix(16., 60., k / 2.) + k * 9., z * .5 + k)), mix(7., 10., k / 2.));
      c += mix(vec3(1., .46, .13), vec3(1., .86, .62), k / 2.) * s * smoothstep(.02, .5, r) * 2.6;
    }
    float rd = smoothstep(.05, .35, p.y);
    c *= mix(1., .45, rd);
    c += vec3(1., .55, .2) * .10 * exp(-r * 7.);
  } else if (kind < 5.5) {
    // forest ridges in haze
    c = scene(u, 1.) * 1.05;
  } else if (kind < 6.5) {
    // street lights through a wet window
    c = vec3(.008, .010, .016);
    for (int i = 0; i < 34; i++) {
      float k = float(i);
      vec2 q = vec2(hash(vec2(k, 1.)), .16 + .62 * hash(vec2(k, 2.)));
      float r = mix(.035, .105, hash(vec2(k, 3.)));
      float d = length(u - q);
      vec3 cc = hash(vec2(k, 4.)) < .55 ? vec3(1., .42, .14) : (hash(vec2(k, 5.)) < .5 ? vec3(.9, .10, .08) : vec3(.30, .55, .75));
      c += cc * (smoothstep(r, r - .006, d) * .12 + smoothstep(.010, .0, abs(d - r + .005)) * .10) * (.4 + hash(vec2(k, 6.)));
    }
    vec3 b = c;
    for (int j = 0; j < 2; j++) {
      float m = j == 0 ? 17. : 34.;
      vec2 g3 = floor(u * m), f = fract(u * m) - .5;
      vec2 of = (vec2(hash(g3 + 3.), hash(g3 + 5.)) - .5) * .6;
      float r = .08 + .24 * hash(g3 + 7.), d = length((f - of) * vec2(1., .82));
      if (hash(g3 + 11.) > .52 && d < r) {
        vec2 nn = (f - of) / r;
        c = b * 1.5 + vec3(.85, .62, .45) * smoothstep(.35, .95, nn.y) * .22 + vec3(.9) * smoothstep(.22, .0, length(nn - vec2(-.35, -.45))) * .35;
        c *= smoothstep(1.02, .80, d / r) * .8 + .2;
      }
    }
  } else {
    // folded dark silk
    vec2 p = u * 2.2;
    float s = p.x * 1.5 + p.y * .7 + fbm3(p * .8) * 1.8;
    c = vec3(.012, .012, .014) + vec3(.62, .65, .70) * pow(clamp(.5 + .5 * sin(s * 2.4 + .7), 0., 1.), 9.) * .55 + vec3(.35, .37, .42) * pow(clamp(.5 + .5 * sin(s * 5.1 + 2.), 0., 1.), 14.) * .35;
    c *= .5 + .7 * fbm3(p * .7 + 2.);
  }
  color = vec4(tone(c * v * 1.25) + grain() * .045, 1);
}
`,
};

// Style "dust": the blurred cover far in the back and specks of dust in a moving light.
export const NIGHT = {
  name: 'night',
  source: `
uniform vec3 tint;
uniform vec2 light;
uniform float glow, time;

void main() {
  vec2 u = screen();
  float a0 = resolution.x / resolution.y;
  vec2 p = u * vec2(a0, 1.);
  vec2 q = u * .82 + .09 + vec2(sin(time * .13), cos(time * .17)) * .05;
  vec3 al = pow(texture(image, q).rgb, vec3(2.2));
  vec3 c = vec3(.0030, .0030, .0034) + al * .022;
  float d = length((p - light) * vec2(1., 1.1));
  float g = 1. / pow(1. + d * d * 6.5, 1.7);
  c += mix(vec3(.26, .24, .22), tint * .42 * vec3(1., .94, 1.05), .72) * g * (.030 + .20 * glow);
  c += al * g * .05;
  for (int i = 0; i < 3; i++) {
    float k = float(i), n = mix(9., 20., k / 2.);
    vec2 z = p * n + vec2(sin(time * .4 + k * 2.) * .5, -time * mix(1.1, .6, k / 2.) * 1.6);
    vec2 id2 = floor(z), f = fract(z) - .5;
    float h = hash(id2 + k * 31.);
    vec2 o2 = (vec2(hash(id2 + 3.7), hash(id2 + 9.1)) - .5) * .7;
    float r = mix(.045, .075, hash(id2 + 5.));
    float s = smoothstep(r, r * .25, length(f - o2)) * step(.86, h);
    c += vec3(1., .93, .74) * s * (.045 + g * (.25 + .55 * glow)) * mix(1., .5, k / 2.);
  }
  c *= 1. - .42 * smoothstep(.5, 1.15, length((u - .5) * vec2(1., 1.1)));
  color = vec4(tone(c * 1.5) + grain() * .016, 1);
}
`,
};

// Style "water": dark sky above, the light path on the water below.
export const SEA = {
  name: 'sea',
  source: `
uniform vec3 tint;
uniform vec2 light;
uniform float glow, time, horizon;

void main() {
  vec2 u = screen();
  float a0 = resolution.x / resolution.y;
  vec3 c;
  float dx = (u.x - light.x) * a0;
  if (u.y < horizon) {
    float k = u.y / horizon;
    c = mix(vec3(.0028, .0040, .0056), vec3(.013, .019, .024), pow(k, 3.2));
    float cl = fbm(vec2(u.x * a0 * 2.2 + time * .012, u.y * 8.));
    c *= .55 + .9 * cl;
    c += mix(vec3(.36, .40, .36), tint * .62, .70) * (exp(-dx * dx * 7. - pow((u.y - horizon) * 5.2, 2.)) * .16 + exp(-dx * dx * 1.6 - pow((u.y - horizon) * 3., 2.)) * .045) * (.40 + .75 * glow) * (.6 + .75 * cl);
  } else {
    float d = u.y - horizon + .004, z = .09 / d;
    vec2 q = vec2((u.x - .5) * a0 * z * 7., z * 13. - time * .35);
    float a = fbm(q * vec2(1., 2.3) + time * .04), b = fbm(q * vec2(3.1, 7.) + a * 2.);
    float pth = exp(-pow(dx / (.09 + d * .75), 2.));
    float s = smoothstep(.54, .70, b * .72 + a * .34) * pth;
    c = mix(vec3(.013, .020, .025), vec3(.0016, .0040, .0062), smoothstep(0., .34, d)) * (.4 + 1.2 * a);
    c += mix(vec3(.85, .82, .66), tint * 1.05, .68) * s * (.28 + .75 * glow) * mix(1., .45, d * 1.7);
  }
  c *= 1. - .40 * smoothstep(.5, 1.1, length(u - vec2(.55, .52)));
  color = vec4(tone(c * 1.35) + grain() * .016, 1);
}
`,
};

// Style "graphite": brushed metal with a highlight that follows the words.
export const GRAPHITE = {
  name: 'graphite',
  source: `
uniform vec3 tint;
uniform vec2 light;
uniform float glow, time;

void main() {
  vec2 u = screen(), p = u * vec2(resolution.x / resolution.y, 1.);
  float br = noise(vec2(p.x * 2.6, p.y * 1500.)) * .55 + noise(vec2(p.x * 9. + 7., p.y * 820.)) * .37 + noise(vec2(p.x * 1.1, p.y * 150.)) * .08;
  float x = p.x - light.x + (br - .5) * .10;
  float st = exp(-x * x * 5.2) * (.30 + .70 * exp(-pow((p.y - light.y) * 1.35, 2.)));
  vec3 c = vec3(.0046, .0047, .0052) * (.5 + br);
  c += mix(vec3(.44, .43, .40), tint * .62, .66) * st * (.03 + .21 * glow) * (.10 + 1.15 * br * br);
  c += vec3(.42, .42, .44) * .035 * (.30 * exp(-pow((p.x - .12) * 2.1, 2.)) + .2 * exp(-pow((p.x - 1.6) * 2.6, 2.))) * (.10 + 1.15 * br * br);
  c *= 1. - .40 * smoothstep(.5, 1.15, length((u - .5) * vec2(1., 1.1)));
  color = vec4(tone(c * 1.4) + grain() * .016, 1);
}
`,
};
