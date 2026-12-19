(function () {
  'use strict';
  const live = (window.BananzaLiveVoice = {});
  // Ray-sphere intersection, refracted flowing bands and a soft, audio-driven rim.
  const fragment = `
    precision highp float;
    varying vec2 uv;
    uniform float t,mic,voice,work,quiet;
    uniform vec3 tint;
    void main(){
      vec2 p=uv*1.35;
      float a=atan(p.y,p.x), d=length(p);
      float e=mic+.8*voice;
      float radius=.86+.018*sin(2.*t)+.07*e+.03*e*sin(a*5.+4.*t)+.02*voice*cos(9.*a-5.*t);
      float r=d/radius;
      float z=sqrt(max(0.,1.-r*r));
      vec3 n=vec3(p/radius,z);
      float u=t*(.65+work)+2.*e;
      float flow=n.y*4.+sin(3.*n.x+u)+.55*sin(n.z*5.-u*.7);
      float f=sin(flow+u+1.4*cos(n.x*3.-u));
      float g=sin(flow*1.8-1.6*u+n.x);
      float w=smoothstep(-.8,1.,f*.7+g*.3);
      vec3 sky=mix(vec3(.09,.26,.88),tint,.62);
      vec3 c=mix(sky*.5,vec3(.29,.92,.99),w);
      c=mix(c,tint,.24+.19*sin(4.*n.x+t)+.22*voice);
      c+=vec3(.87,.98,1.)*(.28*pow(abs(g),14.)+.25*pow(abs(f),5.)+.52*pow(1.-z,2.4));
      c+=.74*pow(max(0.,dot(n,normalize(vec3(-.5,.65,.82)))),9.);
      c*=.91+.14*n.y+.08*e;
      c=c/(1.+.27*max(c-.4,0.));
      float edge=1.-smoothstep(.988,1.003,r);
      float halo=.38*exp(-8.*abs(r-1.));
      float ring=work*.65*exp(-130.*abs(d-1.08-.035*sin(4.*a+3.*t)));
      c=mix(tint,c,edge);
      c=mix(c,vec3(.51,.56,.67),quiet*.78);
      gl_FragColor=vec4(c,clamp(edge+halo+ring,0.,1.));
    }`;
  function renderer(canvas, color) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: false });
    if (!gl) return null;
    const program = gl.createProgram();
    function shader(type, source) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      gl.attachShader(program, sh);
      gl.deleteShader(sh);
    }
    shader(
      gl.VERTEX_SHADER,
      'attribute vec2 p; varying vec2 uv;void main(){uv=p; gl_Position=vec4(p,0.,1.);}'
    );
    shader(gl.FRAGMENT_SHADER, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    const attr = gl.getAttribLocation(program, 'p');
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr, 2, gl.FLOAT, false, 0, 0);
    const locations = ['t', 'mic', 'voice', 'work', 'quiet'].map((k) => gl.getUniformLocation(program, k));
    gl.uniform3fv(
      gl.getUniformLocation(program, 'tint'),
      color.match(/\w\w/g).map((hex) => parseInt(hex, 16) / 255)
    );
    return (...values) => {
      values.forEach((v, i) => gl.uniform1f(locations[i], v));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }
  live.orb = function (box, state, color) {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const canvas = () => Object.assign(document.createElement('canvas'), { width: 480, height: 480 });
    let el = canvas(),
      draw;
    if (!reduced && navigator.hardwareConcurrency !== 2)
      try {
        draw = renderer(el, color);
      } catch {}
    if (!draw) {
      el = canvas();
      const ctx = el.getContext('2d');
      draw = (t, mic, voice, work, quiet) => {
        if (!ctx) return;
        ctx.clearRect(0, 0, 480, 480);
        const r = 155 + 26 * (mic + voice) + 5 * Math.sin(t * 2);
        const g = ctx.createRadialGradient(190 + 36 * Math.sin(t), 170, 8, 240, 240, r);
        g.addColorStop(0, '#fff');
        g.addColorStop(0.4, '#67deff');
        g.addColorStop(1, color);
        ctx.globalAlpha = quiet ? 0.52 : 1;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(240, 240, r, 0, Math.PI * 2);
        ctx.fill();
        if (work) {
          ctx.strokeStyle = color;
          ctx.beginPath();
          ctx.arc(240, 240, r + 10, t * 4, t * 4 + 4);
          ctx.stroke();
        }
      };
    }
    box.replaceChildren(el);
    const data = new Uint8Array(512);
    function level(node) {
      if (!node) return 0;
      node.getByteTimeDomainData(data);
      let energy = 0;
      for (const sample of data) energy += (sample - 128) ** 2;
      return Math.min(1, Math.sqrt(energy / data.length) / 15);
    }
    let frame,
      last = 0;
    function animate(now) {
      frame = requestAnimationFrame(animate);
      if (!el.isConnected || !el.offsetWidth || now - last < (reduced ? 150 : 32)) return;
      last = now;
      state.micLevel = state.muted ? 0 : Math.max(level(state.mic), 0.79 * (state.micLevel || 0));
      state.speech = Math.max(level(state.out), 0.8 * (state.speech || 0));
      draw(
        reduced ? 0 : now / 1000,
        state.micLevel,
        state.speech,
        state.busy ? 1 : 0,
        state.paused || state.muted ? 1 : 0
      );
    }
    frame = requestAnimationFrame(animate);
    return () => {
      cancelAnimationFrame(frame);
      el.getContext('webgl')?.getExtension('WEBGL_lose_context')?.loseContext();
    };
  };
})();
