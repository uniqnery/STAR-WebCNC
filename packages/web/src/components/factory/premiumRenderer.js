import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export function createPremiumLab(renderer, scene, camera, lights, contactTexture) {
  const target = new T.WebGLRenderTarget(512, 256, { type: T.HalfFloatType });
  const mirror = new T.OrthographicCamera();
  mirror.layers.set(3);
  const surface = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        reflection: { value: target.texture },
        strength: { value: 0 },
        spread: { value: new T.Vector2() },
      },
      vertexShader: `
        varying vec4 projected;
        void main() {
          projected = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = projected;
        }
      `,
      fragmentShader: `
        uniform sampler2D reflection;
        uniform float strength;
        uniform vec2 spread;
        varying vec4 projected;
        void main() {
          vec2 uv = projected.xy / projected.w * .5 + .5;
          uv.x = 1.0 - uv.x;
          vec3 sum = texture2D(reflection, uv).rgb * .28;
          sum += texture2D(reflection, uv + vec2(spread.x, 0.)).rgb * .12;
          sum += texture2D(reflection, uv - vec2(spread.x, 0.)).rgb * .12;
          sum += texture2D(reflection, uv + vec2(0., spread.y)).rgb * .12;
          sum += texture2D(reflection, uv - vec2(0., spread.y)).rgb * .12;
          sum += texture2D(reflection, uv + spread).rgb * .06;
          sum += texture2D(reflection, uv - spread).rgb * .06;
          sum += texture2D(reflection, uv + vec2(spread.x,-spread.y)).rgb * .06;
          sum += texture2D(reflection, uv + vec2(-spread.x,spread.y)).rgb * .06;
          gl_FragColor = vec4(sum, strength);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    }),
  );
  const floorHeight = 0;
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = floorHeight + .0005;
  surface.renderOrder = -1;
  surface.visible = false;
  scene.add(surface);
  for (const light of lights) light.layers.enable(3);
  const reflected = new T.Vector3();
  const up = new T.Vector3();
  const bg = new T.Color();
  let environment, composer, ao, width = 0, height = 0, ratio = 0;
  let currentSize = '';

  function render(settings, w, h) {
    const { environmentStrength, reflection, blur, resolution, aoStrength, pixelRatio } = settings;
    if (environmentStrength && !environment) {
      const studio = new RoomEnvironment();
      const generator = new T.PMREMGenerator(renderer);
      environment = generator.fromScene(studio, .06);
      studio.dispose();
      generator.dispose();
    }
    scene.environment = environmentStrength ? environment.texture : null;
    scene.environmentIntensity = environmentStrength;
    if (w !== width || h !== height || ratio !== pixelRatio) {
      [width, height, ratio] = [w, h, pixelRatio];
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h);
      if (composer) {
        composer.setPixelRatio(ratio);
        composer.setSize(w, h);
        ao.setSize(Math.ceil(w*ratio*.55),Math.ceil(h*ratio*.55));
      }
    }

    surface.visible = reflection > 0;
    if (surface.visible) {
      const size = resolution + 'x' + Math.round(resolution * h / w);
      if (size !== currentSize) {
        currentSize = size;
        target.setSize(resolution, Math.max(1, Math.round(resolution * h / w)));
      }
      camera.updateMatrixWorld();
      mirror.position.copy(camera.position);
      mirror.position.y = 2 * floorHeight - camera.position.y;
      camera.getWorldDirection(reflected);
      reflected.y *= -1;
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      up.y *= -1;
      mirror.up.copy(up);
      mirror.lookAt(reflected.add(mirror.position));
      mirror.near = camera.near;
      mirror.far = camera.far;
      mirror.projectionMatrix.copy(camera.projectionMatrix);
      mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      mirror.updateMatrixWorld();
      surface.material.uniforms.strength.value = reflection;
      surface.material.uniforms.spread.value.set(blur / target.width, blur / target.height);
      const previous = scene.background;
      scene.background = renderer.getClearColor(bg);
      const updateShadows = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      try {
        renderer.setRenderTarget(target);
        renderer.render(scene, mirror);
      } finally {
        renderer.setRenderTarget(null);
        renderer.shadowMap.autoUpdate = updateShadows;
        scene.background = previous;
      }
    }
    if (aoStrength > 0) {
      if (!composer) {
        const gl = renderer.getContext();
        const supported = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES);
        const samples = Math.max(0, ...Array.from(supported ?? []).filter(count => count <= 4));
        const colorTarget = new T.WebGLRenderTarget(
          Math.floor(w * ratio), Math.floor(h * ratio),
          { type: T.HalfFloatType, samples },
        );
        composer = new EffectComposer(renderer, colorTarget);
        composer.addPass(new RenderPass(scene, camera));
        ao = new GTAOPass(scene, camera, w, h, undefined, { radius: .65, samples: 8 });
        const visibility = ao.overrideVisibility.bind(ao);
        ao.overrideVisibility = () => {
          visibility();
          scene.traverse(object => {
            if (object.isSprite || object === surface || object.userData.noAo || object.material?.map === contactTexture) object.visible = false;
          });
        };
        composer.addPass(ao);
        composer.addPass(new OutputPass());
        composer.setSize(w, h);
        ao.setSize(Math.ceil(w*ratio*.55),Math.ceil(h*ratio*.55));
      }
      ao.blendIntensity = aoStrength;
      composer.render();
    } else renderer.render(scene, camera);
  }
  return {
    resizeFloor(width, depth) {
      surface.scale.set(width, depth, 1);
    },
    render,
    dispose() {
      scene.remove(surface);
      scene.environment = null;
      surface.material.dispose();
      surface.geometry.dispose();
      target.dispose();
      environment?.dispose();
      ao?.dispose();
      if (composer) {
        for (const pass of composer.passes) {
          if (pass !== ao) pass.dispose();
        }
        composer.dispose();
      }
    },
  };
}
