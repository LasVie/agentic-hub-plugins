import {AppBase, AppOptions, Asset, Entity, CameraComponentSystem, GSplatComponentSystem, PlyParser, WebglGraphicsDevice, Color, Vec3} from '../vendor/playcanvas/renderer-core.mjs';

import { sampleGaussianCentres } from './gaussian-centres.mjs';
import { frameCadence } from './live-instruments.mjs';

const ASPECT_MANUAL = 1;
const ISOLATION_UNIFORM = 'uStudioIsolation';
const isolationShader = {
  glsl: `
uniform vec4 uStudioIsolation;
void modifySplatCenter(inout vec3 center) {}
void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {}
void modifySplatColor(vec3 center, inout vec4 color) {
    vec3 delta = center - uStudioIsolation.xyz;
    if (dot(delta, delta) > uStudioIsolation.w * uStudioIsolation.w) color.a = 0.0;
}
`,
};

export function createGaussianRenderer(canvas) {
  let device;
  try {
    device = new WebglGraphicsDevice(canvas, {antialias: false, alpha: false, powerPreference: 'low-power'});
  } catch {
    throw new Error('webgl2');
  }
  device.maxPixelRatio = 1.2;
  const app = new AppBase(canvas);
  const options = new AppOptions();
  options.graphicsDevice = device;
  options.componentSystems = [CameraComponentSystem, GSplatComponentSystem];
  options.resourceHandlers = [];
  options.devtools = false;
  app.enableBundles = false;
  app.init(options);
  app.autoRender = false;
  const camera = new Entity('studio camera');
  camera.addComponent('camera', {
    clearColor: new Color(.043, .047, .078), horizontalFov: false, aspectRatioMode: ASPECT_MANUAL,
  });
  app.root.addChild(camera);
  app.start();
  const parser = new PlyParser(app);
  let model;
  let controller;
  const cadence = frameCadence();
  let fps;
  let capturing = false;
  let destroyed = false;
  function resetCadence() { cadence.reset(); fps = undefined; }
  document.addEventListener('visibilitychange', resetCadence);
  app.on('postrender', () => {
    if (!app.autoRender || !model || capturing) return;
    if (document.hidden) return;
    const reading = cadence.sample(performance.now());
    if (reading) fps = reading;
  });

  function resize() {
    const {width, height} = canvas.getBoundingClientRect();
    if (!width || !height) return false;
    // Use the CSS viewport aspect shared by the overlay, even at fractional layout sizes.
    camera.camera.aspectRatio = width / height;
    device.resizeCanvas(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
    return true;
  }

  return {
    resize,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      document.removeEventListener('visibilitychange', resetCadence);
      controller?.abort();
      app.autoRender = false;
      model?.resource.destroy();
      model = undefined;
      app.destroy();
    },
    visible(visible) {
      if (visible !== app.autoRender) resetCadence();
      app.autoRender = visible;
      if (visible) resize();
    },
    position(orbit) {
      const {eye, target, fov, up, near, far} = orbit.frame;
      camera.setPosition(...eye);
      camera.lookAt(new Vec3(...target), new Vec3(...up));
      camera.camera.fov = fov;
      camera.camera.nearClip = near;
      camera.camera.farClip = far;
    },
    statistics() {
      return app.autoRender && fps && performance.now() - fps.sampledAt < 2000 ? fps : null;
    },
    centres() { return model?.centres ?? null; },
    isolate(region) {
      const splat = model?.entity.gsplat;
      if (!splat) return false;
      if (region) {
        splat.setParameter(ISOLATION_UNIFORM, new Float32Array([...region.position, region.radius]));
        splat.setWorkBufferModifier(isolationShader);
      } else {
        splat.setWorkBufferModifier(null);
        splat.deleteParameter(ISOLATION_UNIFORM);
      }
      return true;
    },
    captureFrame(consume) {
      if (!model || !resize()) return false;
      // Consume the freshly rendered WebGL buffer before the browser presents it.
      resetCadence();
      capturing = true;
      try {
        app.render();
        consume(canvas);
      } finally {
        capturing = false;
      }
      return true;
    },
    async load(url, remainsSelected) {
      controller?.abort();
      const next = new AbortController();
      controller = next;
      let resource;
      try {
        const response = await fetch(url, {cache: 'no-store', signal: next.signal});
        if (!response.ok) throw new Error('snapshot');
        const asset = new Asset('studio snapshot', 'gsplat', {url, filename: 'snapshot.ply', contents: response});
        resource = await new Promise((resolve, reject) => {
          void parser.load({load: url, original: 'snapshot.ply'}, (error, result) => {
            if (error || !result) reject(error || new Error('snapshot'));
            else resolve(result);
          }, asset);
        });
        if (!remainsSelected() || next.signal.aborted) {
          resource.destroy();
          return false;
        }
        const entity = new Entity('studio Gaussian snapshot');
        entity.addComponent('gsplat', {resource});
        app.root.addChild(entity);
        if (model) {
          model.entity.destroy();
          model.resource.destroy();
        }
        model = {entity, resource, centres: sampleGaussianCentres(resource)};
        return true;
      } catch (error) {
        if (resource && model?.resource !== resource) resource.destroy();
        if (next.signal.aborted) return false;
        throw error;
      } finally {
        if (controller === next) controller = undefined;
      }
    },
  };
}
