'use strict';

// Run with node_modules/.bin/electron.cmd scripts/test-game-quality.js.
// Entirely offline, with an isolated, in-memory renderer session.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { buildCombinedInjectSource } = require('../src/services/game-scripts');

async function graphicsTest(src, alpha) {
  const install = new Function('location', src);
  install({ hostname: 'games.mofushippo.com' });
  install({ hostname: 'games.mofushippo.com' });
  const canvas = document.createElement('canvas');
  canvas.id = 'unity-canvas';
  canvas.width = 128;
  canvas.height = 72;
  document.body.appendChild(canvas);
  const gl = canvas.getContext('webgl2', { alpha, antialias: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error('No WebGL 2 device');
  const program = gl.createProgram();
  for (const [type, code] of [[gl.VERTEX_SHADER, 'void main(){ gl_Position=vec4(2.*float((gl_VertexID<<1)&2)-1.,2.*float(gl_VertexID&2)-1.,0.,1.); }'],
    [gl.FRAGMENT_SHADER, `precision highp float; out vec4 color;
      void main(){
        vec2 p = gl_FragCoord.xy;
        if (p.x < 24.) color = vec4(vec3(.4 + .08 * step(16.,p.x)),1.);
        else if (p.x > 48.) color = vec4(vec3(step(2.*p.y+14.5,p.x)),1.);
        else color=vec4(.8,.4,.3,1.);
      }`]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, '#version 300 es\n' + code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  const pixels = [];
  const sampler = gl.createSampler(), texture = gl.createTexture();
  gl.bindSampler(0, sampler);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.activeTexture(gl.TEXTURE2);
  const offscreen = gl.createFramebuffer();
  function sample() {
    const pixel = new Uint8Array(4);
    gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const values = Array.from(pixel);
    gl.readPixels(16, 16, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    values.push(pixel[0]);
    gl.readPixels(75, 30, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    values.push(pixel[0]);
    pixels.push(values);
  }
  for (const w of [128, 128, 160]) {
    canvas.width = w;
    await new Promise(resolve => requestAnimationFrame(() => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, 72);
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);
      gl.useProgram(program);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      sample();
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, offscreen);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, 1, 1);
      gl.viewport(0, 0, 10, 10);
      gl.colorMask(false, true, false, true);
      resolve();
    }));
    sample();
    if (gl.getParameter(gl.CURRENT_PROGRAM) !== program || gl.getParameter(gl.ACTIVE_TEXTURE) !== gl.TEXTURE2 ||
        !gl.isEnabled(gl.SCISSOR_TEST) || gl.getParameter(gl.VIEWPORT)[2] !== 10 ||
        gl.getParameter(gl.COLOR_WRITEMASK)[0] || gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) !== offscreen)
      throw new Error('GL state leaked');
    gl.activeTexture(gl.TEXTURE0);
    if (gl.getParameter(gl.TEXTURE_BINDING_2D) !== texture || gl.getParameter(gl.SAMPLER_BINDING) !== sampler)
      throw new Error('GL texture leaked');
    gl.activeTexture(gl.TEXTURE2);
    await new Promise(resolve => requestAnimationFrame(resolve));
    sample();
  }
  return { pixels, error: gl.getError(), dpr: window.devicePixelRatio };
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 900, height: 540, webPreferences: { backgroundThrottling: false, partition: 'test-quality' } });
  win.webContents.on('console-message', (_, level, msg) => { if (level >= 2) console.log(msg); });
  for (const alpha of [true, false]) {
    await win.loadURL('data:text/html,<body></body>');
    const dpr = await win.webContents.executeJavaScript('devicePixelRatio');
    const src = buildCombinedInjectSource({ borderlessEnabled: true, performance: { fgFps: 60, dprScale: alpha ? 1 : 1.5 } });
    const result = await win.webContents.executeJavaScript('(' + graphicsTest.toString() + ')(' + JSON.stringify(src) + ',' + alpha + ')');
    console.log(JSON.stringify(result));
    assert.equal(result.dpr, alpha ? 1 : dpr * 1.5);
    assert.equal(result.error, 0);
    for (let i = 0; i < result.pixels.length; i += 3) {
      const [raw, filtered, idle] = result.pixels.slice(i, i + 3);
      assert.ok(filtered[0] > raw[0] && filtered[2] < raw[2]);
      assert.ok(filtered[4] > raw[4], 'CAS should lift a faint edge');
      assert.ok(filtered[5] < raw[5] && filtered[5] > 128, 'FXAA should smooth a jagged edge');
      assert.deepEqual(idle, filtered);
    }
  }
  app.exit(0);
}).catch(err => { console.error(err); app.exit(1); });
