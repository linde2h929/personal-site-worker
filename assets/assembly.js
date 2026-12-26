import * as T from "three";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Each stroke has load-bearing rails, recessed cylinders and a segmented skin.
// Batch by material so the number of draw calls doesn't grow with the bolt count.
function brushedMetal() {
  // Fine irregular milling marks and a little oxidation without another image request.
  const texels = new Uint8Array(256 * 256 * 4);
  let seed = 353;
  const sample = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let x = 0; x < 256; x++) {
    const streak = sample() * 40;
    for (let y = 0; y < 256; y++) {
      const value = 132 + streak + sample() * 82;
      texels.set([value, value, value, 255], (y * 256 + x) * 4);
    }
  }
  const texture = new T.DataTexture(texels, 256, 256);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function foundry(compact, texture) {
  const frame = new T.Group();
  const batches = new Map();
  const metal = (color, shininess = 30) =>
    new T.MeshPhongMaterial({ color, map: texture, specular: 0x626669, shininess });
  const steel = metal(0x555c62),
    trim = metal(0x999f9e, 62),
    carbon = metal(0x1c2023);
  const safety = metal(0xf45f1d);
  const lamp = new T.MeshBasicMaterial({ color: 0xff752c });
  function beam(x, y, w, h, angle) {
    const anchor = new T.Matrix4().makeRotationZ(angle).setPosition(x, y, 0);
    function part(mat, geo, dx, dy, z) {
      geo.translate(dx, dy, z).applyMatrix4(anchor);
      if (!batches.has(mat)) batches.set(mat, []);
      batches.get(mat).push(geo.index ? geo.toNonIndexed() : geo);
      if (geo.index) geo.dispose();
    }
    const box = (mat, dx, dy, z, a, b, c) =>
      part(
        mat,
        !compact && c > 0.1 ? new RoundedBoxGeometry(a, b, c, 1, 0.028) : new T.BoxGeometry(a, b, c),
        dx,
        dy,
        z,
      );
    box(carbon, 0, 0, 0, w, h, 0.64);
    for (const side of [-1, 1]) {
      box(steel, side * w * 0.37, 0, 0.1, w * 0.25, h, 0.73);
      box(trim, side * w * 0.47, 0, 0.47, 0.024, h, 0.034);
      box(lamp, side * w * 0.51, -h * 0.14, 0.22, 0.045, h * 0.57, 0.035);
      part(trim, new T.CylinderGeometry(0.047, 0.047, h * 0.9, 10), side * w * 0.115, 0, 0.36);
      part(carbon, new T.CylinderGeometry(0.073, 0.073, h * 0.28, 10), side * w * 0.115, -h * 0.16, 0.36);
    }
    for (const j of [-1, 1]) {
      box(trim, 0, h * j * 0.48, 0.35, w, 0.055, 0.27);
      box(lamp, w * 0.29, h * j * 0.28, 0.477, 0.045, 0.32, 0.018);
      for (const k of [-1, 1]) {
        box(carbon, k * w * 0.38, h * j * 0.25, 0.47, 0.08, h * 0.26, 0.02);
      }
    }
    for (const [offset, length] of [
      [-0.42, 0.15],
      [0.02, 0.21],
      [0.43, 0.12],
    ]) {
      box(steel, 0, h * offset, 0.48, w * 0.96, h * length, 0.15);
      box(offset < 0 ? safety : carbon, 0, h * offset, 0.561, w * 0.65, 0.1, 0.018);
      box(trim, 0, h * (offset + length * 0.46), 0.558, w * 0.96, 0.018, 0.016);
      if (!compact)
        for (const side of [-1, 1]) {
          part(
            trim,
            new T.CylinderGeometry(0.032, 0.032, 0.03, 6).rotateX(Math.PI / 2),
            side * w * 0.38,
            h * offset,
            0.566,
          );
        }
    }
  }
  for (const x of [-1.85, 1.85]) {
    beam(x, 0, 0.85, 6.1, 0);
    beam(x, 1.4, 0.73, 3.54, Math.PI / 2);
    for (const side of [-1, 1]) {
      const inner = side * x < 0;
      beam(
        x + side * (inner ? 0.97 : 1.12),
        inner ? -0.54 : -0.99,
        0.66,
        inner ? 2.87 : 4.1,
        side * (inner ? 0.59 : 0.52),
      );
    }
    beam(x, -3.06, 1.08, 0.36, 0);
  }
  for (const [mat, parts] of batches) {
    const mesh = new T.Mesh(mergeGeometries(parts), mat);
    for (const geometry of parts) geometry.dispose();
    frame.add(mesh);
  }
  return frame;
}

export function assemble(host, viewport) {
  const target = host.querySelector(".inspection");
  const canvas = document.createElement("canvas");
  const compact = matchMedia("(max-width: 760px), (pointer: coarse)").matches;
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
  if (!context) return null;
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, compact ? 1.15 : 1.6));
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(38, 1, 0.1, 80);
  const texture = brushedMetal();
  const frame = foundry(compact, texture);
  const key = new T.DirectionalLight(0xfff5e8, 3);
  key.position.set(-5, 7, 3);
  const rim = new T.DirectionalLight(0xaabfce, 4);
  rim.position.set(2, 3, -2);
  const glow = new T.PointLight(0xff641d, 32, 10);
  scene.add(frame, key, rim, glow, new T.HemisphereLight(0xeaf4ff, 0x454342, 1.8));
  const backdrop = new Image();
  backdrop.alt = "";
  backdrop.src = target.dataset.backdrop;
  target.append(backdrop);
  const count = compact ? 280 : 950;
  const rain = new Float32Array(count * 6);
  for (let i = 0; i < rain.length; i += 6) {
    rain[i] = rain[i + 3] = Math.random() * 26 - 13;
    rain[i + 1] = Math.random() * 24 - 12;
    rain[i + 4] = rain[i + 1] + Math.random() * 0.18;
    rain[i + 2] = rain[i + 5] = Math.random() * 10 - 6;
  }
  const drops = new T.LineSegments(
    new T.BufferGeometry().setAttribute("position", new T.BufferAttribute(rain, 3)),
    new T.LineBasicMaterial({ color: 0xb8c2ca, transparent: true, opacity: 0.28 }),
  );
  scene.add(drops);
  target.append(canvas);
  gsap.registerPlugin(ScrollTrigger);
  let running = false,
    destroyed = false,
    raf,
    last = 0;
  let yaw = 0,
    pitch = 0,
    angle = 0,
    slowFrames = 0;
  function follow(event) {
    if (!running || event.pointerType !== "mouse") return;
    yaw = (event.clientX / viewport.clientWidth - 0.5) * 0.25;
    pitch = (event.clientY / viewport.clientHeight - 0.5) * 0.15;
  }
  viewport.addEventListener("pointermove", follow);
  const trigger = ScrollTrigger.create({
    trigger: host,
    start: "top top",
    end: "bottom bottom",
    onUpdate: (self) => draw(self.progress),
  });
  function draw(p) {
    if (destroyed || !running) return;
    const t = gsap.utils.clamp(0, 1, (p - 0.1) / 0.9);
    const blend = gsap.utils.clamp(0, 1, t * 4);
    target.style.opacity = blend;
    if (!blend) {
      cancelAnimationFrame(raf);
      raf = 0;
      return;
    }
    const portrait = camera.aspect <= 1.2;
    camera.position.set(
      0,
      1.2 - t,
      (portrait ? Math.max(19, 13.8 / camera.aspect) : Math.max(13, 20 / camera.aspect)) * (0.57 + 0.43 * t),
    );
    camera.lookAt(0, 0, 0);
    angle = (1 - t) * 1.32 - 0.07;
    frame.position.x = portrait ? 0 : camera.aspect * camera.position.z * 0.105;
    frame.position.y = portrait ? camera.position.z * 0.108 : 0;
    glow.position.set(7 * t - 3, 2 - 4 * t, 2);
    if (!raf) raf = requestAnimationFrame(render);
  }
  function render(time) {
    if (!running || destroyed) return;
    raf = requestAnimationFrame(render);
    if (time - last < (compact ? 31 : 15)) return;
    // Reduce pixel work only after sustained slow rendering, never after a single missed frame.
    slowFrames = last && time - last > 48 ? slowFrames + 1 : 0;
    if (slowFrames >= 12 && renderer.getPixelRatio() > 0.75) {
      renderer.setPixelRatio(0.75);
      slowFrames = 0;
    }
    last = time;
    drops.position.y = 5 - ((time * 0.005) % 10);
    frame.rotation.x += (pitch - frame.rotation.x) * 0.12;
    frame.rotation.y = angle + yaw;
    renderer.render(scene, camera);
  }
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    trigger.kill();
    viewport.removeEventListener("pointermove", follow);
    cancelAnimationFrame(raf);
    scene.traverse((node) => {
      node.geometry?.dispose();
      node.material?.dispose();
    });
    texture.dispose();
    renderer.dispose();
    if (!context.isContextLost()) renderer.forceContextLoss();
    backdrop.remove();
    canvas.remove();
    if (host.isConnected) host.setAttribute("data-still", "");
    target.style.opacity = 0;
  }
  canvas.addEventListener("webglcontextlost", destroy, { once: true });
  return {
    resize() {
      if (destroyed) return;
      const w = viewport.clientWidth,
        h = viewport.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      trigger.refresh();
      draw(trigger.progress);
    },
    update(visible) {
      if (destroyed || running === visible) return;
      running = visible;
      last = 0;
      if (visible) this.resize();
      else {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    destroy,
  };
}
