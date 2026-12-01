// Efterbehandling som får 3D-bilden att se handritad ut:
//  - tuschlinjer där djupet hoppar (silhuetter av kullar, hus, träd, figuren)
//  - linjerna "darrar" lite och ritas om några gånger per sekund, som handritad animation
//  - papperstextur och målad färgton (varma ljus, kalla skuggor)
import * as THREE from './vendor/three.min.js';

export function createPost(renderer) {
  const gl = renderer.getContext();
  const canHalf = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const rt = new THREE.WebGLRenderTarget(1, 1, {
    type: canHalf ? THREE.HalfFloatType : THREE.UnsignedByteType,
    samples: Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0),
    depthTexture: new THREE.DepthTexture(1, 1),
  });

  const mat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      tColor: { value: rt.texture },
      tDepth: { value: rt.depthTexture },
      res: { value: new THREE.Vector2(1, 1) },
      near: { value: 0.3 }, far: { value: 9000 },
      time: { value: 0 },
      lineScale: { value: 1 },
      ink: { value: new THREE.Color('#1c2536') },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tColor, tDepth;
      uniform vec2 res;
      uniform float near, far, time, lineScale;
      uniform vec3 ink;
      varying vec2 vUv;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float lin(float d) { float z = d * 2.0 - 1.0; return 2.0 * near * far / (far + near - z * (far - near)); }
      float depthAt(vec2 uv) { return lin(texture2D(tDepth, uv).r); }

      void main() {
        vec2 px = 1.0 / res;
        // darr: förskjutningen byts ut 5 gånger per sekund
        float tq = floor(time * 5.0);
        vec2 wob = (vec2(noise(vUv * res / 22.0 + tq * 7.13), noise(vUv * res / 22.0 + tq * 3.71 + 17.0)) - 0.5) * 2.2 * lineScale * px;
        vec2 uv = vUv + wob;

        float dc = depthAt(uv);
        float w = 1.2 * lineScale;
        float d1 = depthAt(uv + vec2(w, 0.0) * px), d2 = depthAt(uv - vec2(w, 0.0) * px);
        float d3 = depthAt(uv + vec2(0.0, w) * px), d4 = depthAt(uv - vec2(0.0, w) * px);
        float dmin = min(min(d1, d2), min(d3, d4));
        // relativt djuphopp: bara på den bakre sidan av en kant (ger jämna linjer)
        float e = (dc - dmin) / max(dmin, 0.001);
        float edge = smoothstep(0.035, 0.12, e);
        edge *= 1.0 - smoothstep(220.0, 1300.0, dmin);
        // linjer med varierande styrka, som en pensel
        edge *= 0.65 + 0.35 * noise(gl_FragCoord.xy * 0.08 + tq);

        vec3 col = texture2D(tColor, vUv).rgb;
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        // målad färgton: lite mer mättnad, varma ljus och kalla skuggor
        col = mix(vec3(l), col, 1.15);
        col *= mix(vec3(0.9, 0.96, 1.1), vec3(1.05, 1.01, 0.93), smoothstep(0.05, 0.6, l));
        // penselstruktur och papper
        vec2 fc = gl_FragCoord.xy / lineScale;
        float brush = noise(vec2(fc.x * 0.04 + fc.y * 0.02, fc.y * 0.35));
        float paper = 0.955 + 0.045 * noise(fc * 0.5) + 0.03 * (brush - 0.5);
        col *= paper;
        col = mix(col, ink, edge * 0.9);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const postScene = new THREE.Scene();
  postScene.add(quad);
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  return {
    enabled: true,
    setSize(w, h, pixelRatio) {
      const W = Math.max(1, Math.floor(w * pixelRatio)), H = Math.max(1, Math.floor(h * pixelRatio));
      rt.setSize(W, H);
      mat.uniforms.res.value.set(W, H);
      mat.uniforms.lineScale.value = Math.max(1, H / 900);
    },
    render(scene, camera, time) {
      if (!this.enabled) { renderer.setRenderTarget(null); renderer.render(scene, camera); return; }
      mat.uniforms.near.value = camera.near;
      mat.uniforms.far.value = camera.far;
      mat.uniforms.time.value = time;
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCam);
    },
  };
}
