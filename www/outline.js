// Tusch-konturer i tecknad stil ("inverted hull"): en lite större kopia av modellen,
// ritad bakifrån i mörk färg, så att den syns som en kant runt figuren.
import * as THREE from './vendor/three.min.js';

const cache = new Map();

// mode 'normal': skjut ut längs normalen (runda former)
// mode 'center': skjut ut från modellens mittpunkt (lådor, där normalerna är kantiga)
export function outlineMaterial(width = 0.02, color = '#1b2433', mode = 'normal') {
  const key = `${width}|${color}|${mode}`;
  if (cache.has(key)) return cache.get(key);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    fog: true,
    defines: mode === 'center' ? { FROM_CENTER: 1 } : {},
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      width: { value: width },
      color: { value: new THREE.Color(color) },
    }]),
    vertexShader: `
      #include <common>
      #include <fog_pars_vertex>
      uniform float width;
      void main() {
        #ifdef FROM_CENTER
          vec3 n = normalize(position + vec3(1e-5));
        #else
          vec3 n = normal;
        #endif
        vec4 pos = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          pos = instanceMatrix * pos;
          n = mat3(instanceMatrix) * n;
        #endif
        vec4 mvPosition = modelViewMatrix * pos;
        vec3 vn = normalize(normalMatrix * n);
        // lite tjockare på avstånd så att linjerna inte försvinner
        mvPosition.xyz += vn * width * clamp(-mvPosition.z * 0.06, 1.0, 5.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 color;
      void main() {
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  cache.set(key, mat);
  return mat;
}

// Lägg till kontur som barn till ett vanligt mesh
export function addOutline(mesh, width, mode, color) {
  const o = new THREE.Mesh(mesh.geometry, outlineMaterial(width, color, mode));
  o.raycast = () => {};
  mesh.add(o);
  return o;
}
