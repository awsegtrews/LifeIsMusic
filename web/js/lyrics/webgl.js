import { createCanvas } from '../util.js';
import { LIBRARY } from './shaders.js';

// One hidden WebGL canvas renders every background. The result is copied into a 2D canvas.
const canvas = createCanvas(8);
const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
const programs = {};
const keptTextures = new WeakMap();

const FULL_SCREEN = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2. - 1., 0, 1);
}`;

function compile(name, source) {
  const program = gl.createProgram();
  const stages = [
    [gl.VERTEX_SHADER, FULL_SCREEN],
    [gl.FRAGMENT_SHADER, LIBRARY + source],
  ];
  for (const [type, text] of stages) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw Error(`${name}: ${gl.getShaderInfoLog(shader)}`);
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return program;
}

function uploadTexture(image) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

// Textures of canvases passed here stay on the GPU until releaseTexture is called.
export const keepTexture = (image) => keptTextures.set(image, null);

export function releaseTexture(image) {
  const texture = image && keptTextures.get(image);
  if (texture) gl.deleteTexture(texture);
  if (image) keptTextures.delete(image);
}

function bindImage(image) {
  const kept = keptTextures.get(image);
  if (kept) {
    gl.bindTexture(gl.TEXTURE_2D, kept);
    return null;
  }
  const texture = uploadTexture(image);
  if (keptTextures.has(image)) {
    keptTextures.set(image, texture);
    return null;
  }
  return texture;
}

export function renderShader({ name, source }, width, height, uniforms = {}) {
  const w = Math.round(width);
  const h = Math.round(height);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const program = (programs[name] ??= compile(name, source));
  gl.useProgram(program);
  gl.viewport(0, 0, w, h);
  gl.uniform2f(gl.getUniformLocation(program, 'resolution'), w, h);

  let temporary = null;
  for (const [key, value] of Object.entries(uniforms)) {
    const location = gl.getUniformLocation(program, key);
    if (value instanceof HTMLCanvasElement) temporary = bindImage(value);
    else if (Array.isArray(value)) gl[`uniform${value.length}fv`](location, value);
    else gl.uniform1f(location, value);
  }
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  if (temporary) gl.deleteTexture(temporary);
  return canvas;
}
