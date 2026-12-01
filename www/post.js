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
      lines: { value: 1 },
      ink: { value: new THREE.Color('#1c2536') },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tColor, tDepth;
      uniform vec2 res;
      uniform float near, far, time, lineScale, lines;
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
      float lumAt(vec2 uv) { return dot(texture2D(tColor, uv).rgb, vec3(0.2126, 0.7152, 0.0722)); }

      // tuschlinje där djupet hoppar
      float depthEdge(vec2 uv, vec2 px, float w, out float dc) {
        dc = depthAt(uv);
        float d1 = depthAt(uv + vec2(w, 0.0) * px), d2 = depthAt(uv - vec2(w, 0.0) * px);
        float d3 = depthAt(uv + vec2(0.0, w) * px), d4 = depthAt(uv - vec2(0.0, w) * px);
        float dmin = min(min(d1, d2), min(d3, d4));
        float e = (dc - dmin) / max(dmin, 0.001);
        return smoothstep(0.035, 0.12, e) * (1.0 - smoothstep(220.0, 1300.0, dmin));
      }

      void main() {
        vec2 px = 1.0 / res;
        // darr: förskjutningen byts ut 5 gånger per sekund
        float tq = floor(time * 5.0);
        vec2 wob = (vec2(noise(vUv * res / 22.0 + tq * 7.13), noise(vUv * res / 22.0 + tq * 3.71 + 17.0)) - 0.5) * 2.2 * lineScale * px;
        vec2 uv = vUv + wob;
        float w = 1.2 * lineScale;
        float dc, dc2;
        float edge = depthEdge(uv, px, w, dc);
        // en andra, lite förskjuten linje: som en snabb skiss med dubbla drag
        vec2 wob2 = (vec2(noise(vUv * res / 40.0 + tq * 1.9 + 5.0), noise(vUv * res / 40.0 + tq * 2.7 + 9.0)) - 0.5) * 3.5 * lineScale * px;
        edge = max(edge, depthEdge(vUv + wob2, px, w, dc2) * 0.55);
        // skisslinjer där färgen skiftar (fönster, takkanter, trädklumpar), bara nära
        float lc = lumAt(uv);
        float ce = max(max(abs(lc - lumAt(uv + vec2(w, 0.0) * px)), abs(lc - lumAt(uv - vec2(w, 0.0) * px))),
                       max(abs(lc - lumAt(uv + vec2(0.0, w) * px)), abs(lc - lumAt(uv - vec2(0.0, w) * px))));
        edge = max(edge, smoothstep(0.07, 0.2, ce) * 0.55 * (1.0 - smoothstep(60.0, 260.0, dc)));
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
        // skraffering (penndrag) i skuggorna
        float hatchCoord = (fc.x + fc.y) * 0.16 + noise(fc * 0.03 + tq * 0.5) * 1.5;
        float hatch = 1.0 - smoothstep(0.05, 0.14, abs(fract(hatchCoord) - 0.5));
        float shadowAmt = (1.0 - smoothstep(0.08, 0.3, l)) * (1.0 - step(1500.0, dc));
        float marks = max(edge * 0.9, hatch * shadowAmt * 0.3);
        col = mix(col, ink, marks * lines);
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
    setLines(on) { mat.uniforms.lines.value = on ? 1 : 0; },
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
