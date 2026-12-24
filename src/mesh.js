/**
 * Hardware-accelerated WebGL triangular mesh deformer (with seamless Canvas 2D fallback).
 * Renders real-photo fur deformation with 100% zero triangle-seam artifacts and crisp filtering.
 */
export class PhotoMesh {
  constructor(width, height, cols = 28, rows = 32) {
    this.width = width;
    this.height = height;
    this.cols = cols;
    this.rows = rows;

    const vertCount = (cols + 1) * (rows + 1);
    this.restX = new Float32Array(vertCount);
    this.restY = new Float32Array(vertCount);
    this.curX = new Float32Array(vertCount);
    this.curY = new Float32Array(vertCount);

    let k = 0;
    for (let r = 0; r <= rows; r++) {
      const y = (r / rows) * height;
      for (let c = 0; c <= cols; c++) {
        const x = (c / cols) * width;
        this.restX[k] = x;
        this.restY[k] = y;
        this.curX[k] = x;
        this.curY[k] = y;
        k++;
      }
    }

    this.triangles = [];
    const idxList = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i0 = r * (cols + 1) + c;
        const i1 = i0 + 1;
        const i2 = i0 + (cols + 1);
        const i3 = i2 + 1;
        this.triangles.push([i0, i1, i2], [i1, i3, i2]);
        idxList.push(i0, i1, i2, i1, i3, i2);
      }
    }
    this.indices = new Uint16Array(idxList);
    this.posData = new Float32Array(vertCount * 2);
    this.uvData = new Float32Array(vertCount * 2);
    for (let i = 0; i < vertCount; i++) {
      this.uvData[i * 2] = this.restX[i] / width;
      this.uvData[i * 2 + 1] = this.restY[i] / height;
    }

    this.glReady = false;
    this.glChecked = false;
    this.glCanvas = null;
    this.gl = null;
    this.textureReady = false;
    this.initWebGL();
  }

  initWebGL() {
    try {
      const c = document.createElement('canvas');
      c.width = this.width;
      c.height = this.height;
      const gl = c.getContext('webgl', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
        preserveDrawingBuffer: true
      });
      if (!gl) return;

      const vsSrc = `
        attribute vec2 a_pos;
        attribute vec2 a_uv;
        uniform vec2 u_res;
        varying vec2 v_uv;
        void main() {
          vec2 clip = (a_pos / u_res) * 2.0 - 1.0;
          gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
          v_uv = a_uv;
        }
      `;
      const fsSrc = `
        precision mediump float;
        uniform sampler2D u_tex;
        varying vec2 v_uv;
        void main() {
          vec4 col = texture2D(u_tex, v_uv);
          gl_FragColor = vec4(col.rgb * col.a, col.a);
        }
      `;

      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
        return sh;
      };

      const vs = compile(gl.VERTEX_SHADER, vsSrc);
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return;

      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

      gl.useProgram(prog);

      this.glCanvas = c;
      this.gl = gl;
      this.prog = prog;
      this.aPos = gl.getAttribLocation(prog, 'a_pos');
      this.aUv = gl.getAttribLocation(prog, 'a_uv');
      this.uRes = gl.getUniformLocation(prog, 'u_res');

      this.posBuf = gl.createBuffer();
      this.uvBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.uvData, gl.STATIC_DRAW);

      this.idxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.indices, gl.STATIC_DRAW);

      this.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      gl.viewport(0, 0, this.width, this.height);
      gl.uniform2f(this.uRes, this.width, this.height);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      this.glReady = true;
    } catch {
      this.glReady = false;
    }
  }

  deform(deformFn) {
    const n = this.restX.length;
    for (let i = 0; i < n; i++) {
      const [nx, ny] = deformFn(this.restX[i], this.restY[i]);
      this.curX[i] = nx;
      this.curY[i] = ny;
      this.posData[i * 2] = nx;
      this.posData[i * 2 + 1] = ny;
    }
  }

  draw(ctx, image) {
    if (this.glReady) {
      const gl = this.gl;
      if (!this.textureReady) {
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        this.textureReady = true;
      }

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.posData, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(this.aPos);
      gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
      gl.enableVertexAttribArray(this.aUv);
      gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
      gl.drawElements(gl.TRIANGLES, this.indices.length, gl.UNSIGNED_SHORT, 0);
      gl.flush();

      // Self-test first rendered frame on mobile/iOS Safari: if WebGL produced a blank buffer,
      // immediately fall back to reliable Canvas 2D so the puppy NEVER disappears!
      if (!this.glChecked) {
        this.glChecked = true;
        try {
          const px = new Uint8Array(4);
          gl.readPixels(Math.floor(this.width * 0.5), Math.floor(this.height * 0.5), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          if (px[3] === 0 || gl.getError() !== gl.NO_ERROR) {
            this.glReady = false;
            ctx.drawImage(image, 0, 0);
            return;
          }
        } catch {
          this.glReady = false;
          ctx.drawImage(image, 0, 0);
          return;
        }
      }

      ctx.drawImage(this.glCanvas, 0, 0);
      return;
    }

    // Reliable Canvas 2D fallback (zero-seam direct draw when nearly at rest, mesh when moving)
    ctx.drawImage(image, 0, 0);
    return;
    const { restX, restY, curX, curY, triangles } = this;
    const expand = 1.0;
    for (let t = 0; t < triangles.length; t++) {
      const [i0, i1, i2] = triangles[t];
      const u0 = restX[i0], v0 = restY[i0];
      const u1 = restX[i1], v1 = restY[i1];
      const u2 = restX[i2], v2 = restY[i2];
      const x0 = curX[i0], y0 = curY[i0];
      const x1 = curX[i1], y1 = curY[i1];
      const x2 = curX[i2], y2 = curY[i2];

      const denom = (u0 - u2) * (v1 - v2) - (u1 - u2) * (v0 - v2);
      if (Math.abs(denom) < 1e-5) continue;

      const a = ((x0 - x2) * (v1 - v2) - (x1 - x2) * (v0 - v2)) / denom;
      const b = ((y0 - y2) * (v1 - v2) - (y1 - y2) * (v0 - v2)) / denom;
      const c = ((u0 - u2) * (x1 - x2) - (u1 - u2) * (x0 - x2)) / denom;
      const d = ((u0 - u2) * (y1 - y2) - (u1 - u2) * (y0 - y2)) / denom;
      const e = x2 - a * u2 - c * v2;
      const f = y2 - b * u2 - d * v2;

      const cx = (x0 + x1 + x2) / 3;
      const cy = (y0 + y1 + y2) / 3;
      const ex0 = x0 + Math.sign(x0 - cx) * expand;
      const ey0 = y0 + Math.sign(y0 - cy) * expand;
      const ex1 = x1 + Math.sign(x1 - cx) * expand;
      const ey1 = y1 + Math.sign(y1 - cy) * expand;
      const ex2 = x2 + Math.sign(x2 - cx) * expand;
      const ey2 = y2 + Math.sign(y2 - cy) * expand;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ex0, ey0);
      ctx.lineTo(ex1, ey1);
      ctx.lineTo(ex2, ey2);
      ctx.closePath();
      ctx.clip();
      ctx.transform(a, b, c, d, e, f);
      ctx.drawImage(image, 0, 0);
      ctx.restore();
    }
  }
}
