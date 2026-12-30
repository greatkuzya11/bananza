// Axis convention matches the ODE table. Local +Z points from the rod to the stem.
// The last rings at -0.94 form the kicking boot. UVs wrap twice for front/back kits.
function mesh(profile, sides = 32) {
  const vertices = [],
    indices = [];
  profile.forEach(([z, r, x], j) => {
    const a = profile[Math.max(0, j - 1)],
      b = profile[Math.min(j + 1, profile.length - 1)];
    for (let i = 0; i <= sides; i++) {
      const angle = (i / sides - 0.5) * Math.PI * 2,
        c = Math.cos(angle),
        s = Math.sin(angle);
      vertices.push(
        x + r * c,
        r * s,
        z,
        c,
        s,
        -(b[1] - a[1] + (b[2] - a[2]) * c) / Math.max(0.001, b[0] - a[0]),
        i / sides,
        (0.82 - z) / 2
      );
      if (i && j) {
        const k = j * (sides + 1) + i;
        indices.push(k - sides - 2, k - 1, k, k, k - sides - 1, k - sides - 2);
      }
    }
  });
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}

function kit(team, number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d');
  const skin = team ? '#abf320' : '#ffce17',
    cloth = team ? '#126af7' : '#f33421';
  function band(y, h, color) {
    c.fillStyle = color;
    c.fillRect(0, y, 256, h);
  }
  band(0, 256, skin);
  for (let i = 0; i < 8; i++) {
    c.fillStyle = '#fffd9a42';
    c.fillRect(32 * i, 0, 9, 256);
  }
  band(0, 23, '#638718');
  band(0, 8, '#664324');
  band(40, 18, cloth);
  band(40, 3, '#fff5b9');
  band(119, 74, number === 1 ? '#182331' : cloth);
  band(118, 7, '#fff9e2');
  band(181, 4, skin);
  band(215, 41, cloth);
  band(239, 17, '#162439');
  band(218, 5, '#fffbd9');
  for (const x of [0, 128, 256]) {
    c.fillStyle = '#fff';
    c.font = '1000 50px system-ui';
    c.textAlign = 'center';
    c.fillText(number, x, 172);
    for (const side of [-1, 1]) {
      const ex = x + side * 14;
      c.beginPath();
      c.ellipse(ex, 79, 11, 15, 0, 0, 7);
      c.fillStyle = '#fff';
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = '#391b13';
      c.stroke();
      c.beginPath();
      c.ellipse(ex - side * 3, 80, 5, 10, 0, 0, 7);
      c.fillStyle = '#241526';
      c.fill();
      c.beginPath();
      c.moveTo(ex - side * 11, 70);
      c.lineTo(ex + side * 12, 60);
      c.lineWidth = 5;
      c.stroke();
    }
    c.beginPath();
    c.moveTo(x - 15, 99);
    c.quadraticCurveTo(x, 106, x + 17, 95);
    c.quadraticCurveTo(x, 123, x - 15, 99);
    c.fillStyle = '#fff';
    c.lineWidth = 3;
    c.fill();
    c.stroke();
  }
  return canvas;
}

export function models(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
  if (!gl) return null;
  const program = gl.createProgram();
  function shader(type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh));
    gl.attachShader(program, sh);
    gl.deleteShader(sh);
  }
  shader(
    gl.VERTEX_SHADER,
    `
    attribute vec3 position,normal;
    attribute vec2 uv;
    uniform mat3 rotation;
    uniform vec3 center;
    varying vec3 n,local;
    varying vec2 tex;
    void main(){
      vec3 p=rotation*position+center;
      gl_Position=vec4(p.x/7.2,(-p.y+.26*p.z)/4.4,-p.z*.14,1.);
      n=rotation*normal;
      local=position;
      tex=uv;
    }`
  );
  shader(
    gl.FRAGMENT_SHADER,
    `
    precision mediump float;
    uniform sampler2D skin;
    uniform bool football;
    varying vec3 n,local;
    varying vec2 tex;
    void main(){
      vec3 normal=normalize(n);
      vec3 color=texture2D(skin,tex).rgb;
      if(football){
        vec3 p=abs(normalize(local));
        float a=max(max(dot(p.xy,vec2(.526,.851)),dot(p.yz,vec2(.526,.851))),dot(p.zx,vec2(.526,.851)));
        color=mix(vec3(1.,.98,.91),vec3(.055,.085,.12),smoothstep(.939,.954,a));
      }
      vec3 l=normalize(vec3(-.5,-.4,1.));
      float diffuse=.57+.55*max(0.,dot(normal,l));
      float rim=pow(1.-abs(dot(normal,normalize(vec3(0.,.26,1.)))),3.);
      gl_FragColor=vec4(color*diffuse*(1.-.6*rim)+.32*pow(max(0.,dot(normal,normalize(vec3(-.3,-.08,1.)))),22.),1.);
    }`
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const uniform = (k) => gl.getUniformLocation(program, k);
  const rot = uniform('rotation'),
    pos = uniform('center'),
    football = uniform('football');
  const attributes = [
    ['position', 3, 0],
    ['normal', 3, 12],
    ['uv', 2, 24],
  ].map(([name, size, offset]) => {
    const a = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(a);
    return [a, size, offset];
  });
  function upload(m) {
    const v = gl.createBuffer(),
      i = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, v);
    gl.bufferData(gl.ARRAY_BUFFER, m.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
    return () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, v);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i);
      for (const [a, size, offset] of attributes) {
        gl.vertexAttribPointer(a, size, gl.FLOAT, false, 32, offset);
      }
      return m.indices.length;
    };
  }
  const banana = upload(
    mesh([
      [-1.16, 0.01, 0],
      [-1.13, 0.19, 0],
      [-1.04, 0.24, 0],
      [-0.94, 0.235, 0],
      [-0.89, 0.16, 0],
      [-0.76, 0.14, -0.03],
      [-0.63, 0.18, -0.045],
      [-0.56, 0.225, -0.05],
      [-0.28, 0.25, -0.06],
      [0, 0.28, -0.04],
      [0.18, 0.3, 0.015],
      [0.37, 0.28, 0.1],
      [0.49, 0.22, 0.205],
      [0.6, 0.118, 0.29],
      [0.65, 0.085, 0.34],
      [0.76, 0.079, 0.45],
      [0.78, 0.01, 0.45],
    ])
  );
  const ball = upload(
    mesh(
      Array.from({ length: 25 }, (_, i) => {
        const a = Math.PI * (i / 24 - 0.5);
        return [0.274 * Math.sin(a), 0.274 * Math.cos(a), 0];
      })
    )
  );
  const skins = [1, 3, 7, 9, 10, 11, 1, 3, 7, 9, 10, 11].map((n, i) => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, kit(+(i >= 6), n));
    gl.generateMipmap(gl.TEXTURE_2D);
    return tex;
  });
  return {
    draw(players, b) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform1i(football, 0);
      const size = banana(),
        index = [0, 6];
      for (const { x, y, a, team } of players) {
        // The stem curves back towards the team's own goal. Rod rotation stays in world space.
        const d = team ? 1 : -1,
          s = Math.sin(a),
          c = Math.cos(a);
        gl.uniform3f(pos, x, y, 1.2);
        gl.uniformMatrix3fv(rot, false, [d * c, 0, d * s, 0, d, 0, -s, 0, c]);
        gl.bindTexture(gl.TEXTURE_2D, skins[index[team]++]);
        gl.drawElements(gl.TRIANGLES, size, gl.UNSIGNED_SHORT, 0);
      }
      if (!b) return;
      gl.uniform1i(football, 1);
      const [u, v, h, x, y, z, w] = b;
      gl.uniform3f(pos, u, v, h);
      gl.uniformMatrix3fv(rot, false, [
        1 - 2 * (y * y + z * z),
        2 * (x * y + z * w),
        2 * (x * z - y * w),
        2 * (x * y - z * w),
        1 - 2 * (x * x + z * z),
        2 * (y * z + x * w),
        2 * (x * z + y * w),
        2 * (y * z - x * w),
        1 - 2 * (x * x + y * y),
      ]);
      gl.drawElements(gl.TRIANGLES, ball(), gl.UNSIGNED_SHORT, 0);
    },
    destroy() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
