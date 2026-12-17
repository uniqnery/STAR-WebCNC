import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createPremiumLab } from './premiumRenderer';

const lights = { running: 0x36e581, idle: 0xffc33c, alarm: 0xff4b58 };
const premiumLights = { running: 0x149c48, idle: 0xe09712, alarm: 0xd52235 };
const selectedColor = new T.Color(0xffb441);
const radians = T.MathUtils.degToRad;
const premiumFloor = '#1d242e';
// Width/height of the PC dashboard 3D pane, assumed for views saved before the ratio was recorded.
const legacyDashboardAspect = 2.6;

// Mix in display (sRGB) space so a small share of a light colour stays subtle on the dark floor.
function mixDisplay(base, other, amount) {
  const a = new T.Color(base).getRGB({}, T.SRGBColorSpace);
  const b = new T.Color(other).getRGB({}, T.SRGBColorSpace);
  return new T.Color().setRGB(a.r + (b.r - a.r) * amount, a.g + (b.g - a.g) * amount, a.b + (b.b - a.b) * amount, T.SRGBColorSpace);
}

// Sheet-metal covers: round the edges of every box large enough to carry a radius.
function panel(width, height, depth) {
  const smallest = Math.min(width, height, depth);
  if (smallest < .015) return new T.BoxGeometry(width, height, depth);
  return new RoundedBoxGeometry(width, height, depth, 2, Math.min(.018, smallest * .18));
}

// Pick a material class from the part's own colour instead of one plastic look for everything.
function finishPart(material, shape) {
  if (shape === 'window') {
    material.color.set(0x16212a);
    material.roughness = .08;
    material.metalness = .35;
    material.envMapIntensity = 1.6;
    return;
  }
  const hsl = material.color.getHSL({}, T.SRGBColorSpace);
  if (hsl.s > .45) material.color.setHSL(hsl.h, hsl.s * .85, hsl.l, T.SRGBColorSpace);
  const lightness = material.color.getHSL({}, T.SRGBColorSpace).l;
  if (lightness > .62) { material.roughness = .34; material.metalness = .12; }
  else if (lightness < .22) { material.roughness = .7; material.metalness = .04; }
  else { material.roughness = .48; material.metalness = .14; }
}

function roundedRect(path, width, depth, radius) {
  const x = -width / 2, y = -depth / 2;
  path.moveTo(x + radius, y);
  path.lineTo(x + width - radius, y);
  path.quadraticCurveTo(x + width, y, x + width, y + radius);
  path.lineTo(x + width, y + depth - radius);
  path.quadraticCurveTo(x + width, y + depth, x + width - radius, y + depth);
  path.lineTo(x + radius, y + depth);
  path.quadraticCurveTo(x, y + depth, x, y + depth - radius);
  path.lineTo(x, y + radius);
  path.quadraticCurveTo(x, y, x + radius, y);
  return path;
}

function texture(draw, width = 256, height = 160) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const result = new T.CanvasTexture(canvas);
  result.colorSpace = T.SRGBColorSpace;
  return result;
}

export function createFactoryScene(host, callbacks, premium=false) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  host.append(renderer.domElement);
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera();
  const world = new T.Group();
  scene.add(world);
  const fill = new T.HemisphereLight(0xffffff, premium ? 0x9eafc3 : 0x657183, premium ? .84 : 1.5);
  scene.add(fill);
  const sun = new T.DirectionalLight(0xffffff, premium ? 2.34 : 2);
  sun.position.set(-7, 10, 12);
  scene.add(sun);
  const contactTexture = premium ? texture((ink,w,h) => {
    const shade=ink.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2);
    shade.addColorStop(0,'rgba(10,18,30,.54)');
    shade.addColorStop(.52,'rgba(10,18,30,.34)');
    shade.addColorStop(1,'rgba(10,18,30,0)');
    ink.fillStyle=shade;
    ink.fillRect(0,0,w,h);
  },128,128) : null;
  const premiumRenderer = premium ? createPremiumLab(renderer,scene,camera,[fill,sun],contactTexture) : null;
  if(premium){
    renderer.toneMapping=T.ACESFilmicToneMapping;
    renderer.toneMappingExposure=1.08;
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate=false;
    sun.castShadow=true;
    sun.shadow.mapSize.set(2048,2048);
    sun.shadow.normalBias=.012;
  }

  // Official Star mark (the same file the app header uses), painted white for the blue machine panel.
  const badge = texture(() => {}, 1024, 360);
  badge.anisotropy = renderer.capabilities.getMaxAnisotropy();
  let disposed = false;
  const logo = new Image();
  logo.onload = () => {
    if (disposed) return;
    const canvas = badge.image, ink = canvas.getContext('2d');
    const scale = Math.min(canvas.width / logo.width, canvas.height / logo.height);
    const w = logo.width * scale, h = logo.height * scale;
    ink.clearRect(0, 0, canvas.width, canvas.height);
    ink.drawImage(logo, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    ink.globalCompositeOperation = 'source-in';
    ink.fillStyle = '#fff';
    ink.fillRect(0, 0, canvas.width, canvas.height);
    ink.globalCompositeOperation = 'source-over';
    badge.needsUpdate = true;
    schedule();
  };
  logo.src = '/star.png';
  const chamber = texture((ink, w, h) => {
    const light = ink.createRadialGradient(w / 2, 15, 5, w / 2, 38, 145);
    light.addColorStop(0, '#f5eddb'); light.addColorStop(.5, '#aab4b7'); light.addColorStop(1, '#424f59');
    ink.fillStyle = light; ink.fillRect(0, 0, w, h);
    ink.fillStyle = '#576670'; ink.fillRect(0, 111, w, 49);
    ink.fillStyle = '#495761'; ink.fillRect(63, 80, 135, 29);
    ink.fillStyle = '#9facb3'; ink.fillRect(70, 80, 120, 5);
    ink.fillStyle = '#fff6df'; ink.fillRect(82, 13, 92, 5);
  });
  const glow = texture((ink, w, h) => {
    const light = ink.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
    light.addColorStop(0, 'rgba(255,255,255,.9)'); light.addColorStop(.42, 'rgba(255,255,255,.53)');
    light.addColorStop(1, 'rgba(255,255,255,0)'); ink.fillStyle = light; ink.fillRect(0, 0, w, h);
  }, 64, 64);
  // Premium: a powered machine shows a faintly lit glass door instead of a painted chamber picture.
  const litWindow = premium
    ? new T.MeshStandardMaterial({ color: 0x1b2730, emissive: 0x9fc3d6, emissiveIntensity: .1, roughness: .08, metalness: .35 })
    : new T.MeshBasicMaterial({ map: chamber, toneMapped: false });
  let floorMap = null;
  function floorTexture(w, d) {
    const scale = Math.min(2048 / w, 2048 / d);
    const W = Math.max(2, Math.round(w * scale)), H = Math.max(2, Math.round(d * scale));
    const result = texture((ink) => {
      ink.fillStyle = premiumFloor;
      ink.fillRect(0, 0, W, H);
      for (let i = Math.ceil(-w / 2); i <= w / 2; i++) {
        const major = i % 5 === 0;
        ink.fillStyle = major ? 'rgba(170,190,215,.11)' : 'rgba(170,190,215,.05)';
        ink.fillRect((i + w / 2) * scale - (major ? 1 : .5), 0, major ? 2 : 1, H);
      }
      for (let i = Math.ceil(-d / 2); i <= d / 2; i++) {
        const major = i % 5 === 0;
        ink.fillStyle = major ? 'rgba(170,190,215,.11)' : 'rgba(170,190,215,.05)';
        ink.fillRect(0, (i + d / 2) * scale - (major ? 1 : .5), W, major ? 2 : 1);
      }
      // Fade the slab into the background so it no longer reads as a floating tray.
      ink.globalCompositeOperation = 'destination-in';
      const edge = Math.min(W, H) * .12;
      const across = ink.createLinearGradient(0, 0, W, 0);
      across.addColorStop(0, 'rgba(0,0,0,0)'); across.addColorStop(edge / W, '#000');
      across.addColorStop(1 - edge / W, '#000'); across.addColorStop(1, 'rgba(0,0,0,0)');
      ink.fillStyle = across; ink.fillRect(0, 0, W, H);
      const down = ink.createLinearGradient(0, 0, 0, H);
      down.addColorStop(0, 'rgba(0,0,0,0)'); down.addColorStop(edge / H, '#000');
      down.addColorStop(1 - edge / H, '#000'); down.addColorStop(1, 'rgba(0,0,0,0)');
      ink.fillStyle = down; ink.fillRect(0, 0, W, H);
    }, W, H);
    result.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return result;
  }
  const ray = new T.Raycaster();
  const plane = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const entries = new Map();
  const anchors = new Map();
  const projected = new T.Vector3(), anchorEdge = new T.Vector3(), cameraRight = new T.Vector3();
  let pulseTimer = 0;
  const paint = [];
  const effects = [];
  let config;
  let pointer;
  let modelFitRevision;
  let contentCorners = null;
  const modelFrame = new T.Box3();
  const modelCenter = new T.Vector3();
  let modelRadius = 1.3;
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };
  const sceneRadius = () => config.editingParts ? modelRadius
    : Math.max(1.2, Math.hypot(config.factory.width, config.factory.depth) / 2000);
  // Half the visible height in world units. A view saved with `aspect` keeps the whole frame of the
  // screen it was saved on visible on any other ratio (a phone shows the PC's width, plus floor).
  // Older dashboard views without it are taken as saved on a typical PC dashboard pane.
  function frameHalf(view, aspect) {
    const radius = sceneRadius();
    const dashboardScale = premium && window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches ? .9 : 1;
    if (config.editingParts || (view.aspect == null && !premium))
      return radius * 1.05 / Math.min(1, aspect) / (view.zoom * dashboardScale);
    const saved = view.aspect ?? legacyDashboardAspect;
    // Old views were tuned on the PC dashboard, which drew them at .9.
    const savedHalf = radius * 1.05 / Math.min(1, saved) / (view.zoom * (view.aspect == null ? .9 : 1));
    return Math.max(savedHalf, savedHalf * saved / aspect);
  }
  /** The same picture as now, expressed for this screen ratio so it can be saved and reproduced elsewhere. */
  function pin(view) {
    if (!config || config.editingParts || !host.clientWidth || !host.clientHeight) return view;
    const aspect = host.clientWidth / host.clientHeight;
    const zoom = sceneRadius() * 1.05 / Math.min(1, aspect) / frameHalf(view, aspect);
    return { ...view, aspect: Math.round(aspect * 1000) / 1000, zoom: T.MathUtils.clamp(zoom, .4, 12) };
  }
  // World corners of every equipment placement (not floor lines or columns), gathered once per build, for fitting a narrow screen to the equipment.
  const fitBox = new T.Box3(), fitPoint = new T.Vector3(), fitRight = new T.Vector3(), fitUp = new T.Vector3();
  function equipmentCorners() {
    if (contentCorners) return contentCorners;
    contentCorners = [];
    for (const placement of config.factory.placements) {
      const group = entries.get(placement.id);
      if (!group || fitBox.setFromObject(group).isEmpty()) continue;
      for (const x of [fitBox.min.x, fitBox.max.x]) for (const y of [fitBox.min.y, fitBox.max.y])
        for (const z of [fitBox.min.z, fitBox.max.z]) contentCorners.push(new T.Vector3(x, y, z));
    }
    return contentCorners;
  }
  // On a screen narrower than the saved frame (a phone), the whole frame leaves wide empty floor at the
  // sides. Keep the saved angle but show only the equipment's extent inside that frame, a little padded
  // (more above, for the name tags). Never shows more than the full frame. Not while the view is edited,
  // so what is moved is what gets saved.
  function narrowFit(half, aspect) {
    const saved = config.view.aspect ?? (premium ? legacyDashboardAspect : undefined);
    // Only below the desktop dashboard layout, so a PC pane a little narrower than the saved one is not cropped.
    if (!premium || config.editable || config.navigable || config.editingParts || config.top || !saved || aspect >= saved
      || !window.matchMedia('(max-width: 1023px)').matches) return null;
    camera.updateMatrixWorld();
    fitRight.setFromMatrixColumn(camera.matrixWorld, 0); fitUp.setFromMatrixColumn(camera.matrixWorld, 1);
    const frameW = half * aspect, frameH = half * aspect / saved;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const corner of equipmentCorners()) {
      fitPoint.copy(corner).sub(camera.position);
      const x = fitPoint.dot(fitRight), y = fitPoint.dot(fitUp);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    if (!(x1 > x0 && y1 > y0)) return null;
    const padX = (x1 - x0) * .06, padY = (y1 - y0) * .06;
    x0 = Math.max(-frameW, x0 - padX); x1 = Math.min(frameW, x1 + padX);
    y0 = Math.max(-frameH, y0 - padY); y1 = Math.min(frameH, y1 + padY + (y1 - y0) * .14);
    if (!(x1 > x0 && y1 > y0)) return null;
    const fitHalf = Math.min(half, Math.max((y1 - y0) / 2, (x1 - x0) / 2 / aspect));
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, half: fitHalf };
  }
  function draw() {
    frame = 0;
    if (!config || !host.clientWidth || !host.clientHeight) return;
    const width = host.clientWidth, height = host.clientHeight;
    const aspect = width / height;
    const radius = sceneRadius();
    const half = frameHalf(config.view, aspect);
    const { yaw, pitch } = config.view;
    const distance = Math.max(12, radius * 4);
    camera.up.set(0, config.top ? 0 : 1, config.top ? -1 : 0);
    if (config.top) camera.position.set(0, distance, 0);
    else camera.position.set(distance * Math.sin(yaw) * Math.cos(pitch), distance * Math.sin(pitch), distance * Math.cos(yaw) * Math.cos(pitch));
    const offset = new T.Vector3().fromArray(config.view.offset ?? [0,0,0]);
    if(config.editingParts)offset.add(modelCenter);
    camera.position.add(offset);
    camera.lookAt(offset.x, offset.y + (config.top || config.editingParts ? 0 : .8), offset.z);
    const fit = narrowFit(half, aspect);
    if (fit) {
      camera.left = fit.x - fit.half * aspect; camera.right = fit.x + fit.half * aspect;
      camera.bottom = fit.y - fit.half; camera.top = fit.y + fit.half;
    } else {
      camera.left = -half * aspect; camera.right = half * aspect;
      camera.bottom = -half; camera.top = half;
    }
    camera.near = .01; camera.far = Math.max(100, distance * 3);
    camera.updateProjectionMatrix();
    if(premiumRenderer){
      const mobile=window.matchMedia('(pointer: coarse)').matches || width<580;
      const crowded=config.factory.placements.length>30;
      premiumRenderer.render({
        environmentStrength:.8,
        reflection:crowded?0:mobile?.05:.1,
        blur:3.5,
        resolution:mobile?192:512,
        aoStrength:mobile || crowded?0:.34,
        pixelRatio:Math.min(window.devicePixelRatio,1.5),
      },width,height);
    }else{
      if(renderer.domElement.clientWidth!==width || renderer.domElement.clientHeight!==height)renderer.setSize(width,height);
      renderer.render(scene,camera);
    }
    // Screen geometry for machine labels, in CSS pixels of the host, so the host can place each tag
    // where its user wants it: the machine outline's right edge and middle, and the beacon's extent.
    if(callbacks.anchors){
      const points=[];
      const toX=x=>(x+1)/2*width, toY=y=>(1-y)/2*height;
      cameraRight.setFromMatrixColumn(camera.matrixWorld,0);
      for(const [id,anchor] of anchors){
        let right=-Infinity, top=-Infinity, bottom=Infinity;
        for(const corner of anchor.corners){
          anchorEdge.copy(corner).project(camera);
          right=Math.max(right,anchorEdge.x); top=Math.max(top,anchorEdge.y); bottom=Math.min(bottom,anchorEdge.y);
        }
        const machine={right:toX(right),y:toY((top+bottom)/2)};
        const b=anchor.beacon;
        projected.copy(b.lamp).project(camera);
        const lamp={x:toX(projected.x),y:toY(projected.y)};
        const edge=anchorEdge.copy(b.lamp).addScaledVector(cameraRight,b.radius).project(camera);
        const beacon={...lamp,right:toX(edge.x),
          top:toY(anchorEdge.copy(b.top).project(camera).y),bottom:toY(anchorEdge.copy(b.base).project(camera).y)};
        projected.copy(anchor.point).project(camera);
        points.push({id,machine,beacon,visible:Math.abs(projected.x)<=1 && Math.abs(projected.y)<=1});
      }
      callbacks.anchors(points);
    }
  }

  // Alarm rings breathe slowly; nothing animates while no machine is in alarm.
  function pulse(){
    pulseTimer=0;
    const alarming=effects.filter(effect=>effect.ring && config?.signals[effect.device]==='alarm');
    if(!alarming.length)return;
    const phase=.5+.5*Math.sin(performance.now()/260);
    for(const effect of alarming){
      effect.ring[0].material.opacity=.3+.6*phase;
      effect.ring[1].material.opacity=.03+.15*phase;
    }
    schedule();
    pulseTimer=setTimeout(pulse,70);
  }

  function disposeWorld() {
    world.traverse(object => {
      object.geometry?.dispose();
      if (object.material && object.material !== litWindow) object.material.dispose();
    });
    for (const effect of effects) effect.unlit?.dispose?.();
    floorMap?.dispose(); floorMap = null;
    world.clear(); entries.clear(); anchors.clear(); paint.length = 0; effects.length = 0; contentCorners = null;
  }
  function mesh(parent, geometry, color) {
    const object = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, roughness: .65 }));
    parent.add(object); return object;
  }
  function box(parent, color, width, height, depth, x, y, z) {
    const object = mesh(parent, new T.BoxGeometry(width, height, depth), color);
    object.position.set(x, y, z);
    return object;
  }
  function track(object, id) {
    object.userData.pick = id;
    paint.push({ object, color: object.material.color.clone(), id });
  }
  function build(next) {
    disposeWorld();
    config = next;
    const { factory, assets, dark, editingParts } = config;
    if (!editingParts) {
      const w = factory.width / 1000, d = factory.depth / 1000;
      const floor = box(world, premium ? 0xffffff :
        (factory.floorColors[dark ? 'dark' : 'light'] ?? (dark ? '#526780' : '#e0e7ef')), w, .12, d, 0, -.06, 0);
      if(premiumRenderer){
        floorMap=floorTexture(w,d);
        Object.assign(floor.material,{map:floorMap,transparent:true,roughness:.82,metalness:0,envMapIntensity:.6});
        floor.renderOrder=-2;
        floor.receiveShadow=true;
        premiumRenderer.resizeFloor(w,d);
        const radius=Math.max(3,Math.hypot(w,d)/2);
        sun.position.set(-radius*.45,radius*.86,radius*.63);
        Object.assign(sun.shadow.camera,{left:-radius,right:radius,top:radius,bottom:-radius,far:radius*3});
        sun.shadow.camera.updateProjectionMatrix();
        renderer.shadowMap.needsUpdate=true;
      }
      for (const side of factory.wall?.sides ?? []) {
        const horizontal = side === 'north' || side === 'south';
        const sign = side === 'north' || side === 'west' ? -1 : 1;
        const h = factory.wall.height / 1000;
        box(world, premium ? mixDisplay(premiumFloor,factory.wall.color,.3) : factory.wall.color, horizontal ? w : .08, h, horizontal ? .08 : d,
          horizontal ? 0 : sign * w / 2, h / 2, horizontal ? sign * d / 2 : 0);
      }
      for (const line of factory.lines) {
        const group = new T.Group(); world.add(group); entries.set(line.id, group);
        for (let i = 1; i < line.points.length; i++) {
          const [x1,z1] = line.points[i-1], [x2,z2] = line.points[i];
          const length = Math.hypot(x2-x1,z2-z1);
          if (!length) continue;
          const lineColor = premium ? mixDisplay(premiumFloor,line.color,.1) : line.color;
          const segment = box(group,lineColor,length/1000,.005,line.width/1000,(x1+x2)/2000,.012+i*.00001,(z1+z2)/2000);
          if(premium)Object.assign(segment.material,{roughness:.82,envMapIntensity:.6});
          segment.rotation.y = -Math.atan2(z2-z1,x2-x1);
          track(segment,line.id);
        }
      }
      for (const column of factory.columns) {
        const group = new T.Group(); world.add(group); entries.set(column.id,group);
        group.position.set(column.x/1000,0,column.z/1000);
        const object = column.shape==='round'
          ? mesh(group,new T.CylinderGeometry(column.width/2000,column.width/2000,column.height/1000,20),column.color)
          : box(group,column.color,column.width/1000,column.height/1000,column.depth/1000,0,0,0);
        object.position.y=column.height/2000;track(object,column.id);
      }
    }

    function addTower(group, part, placement, key) {
      const tower = new T.Group(); group.add(tower);
      tower.position.set(part.x/1000,part.y/1000,part.z/1000);
      tower.scale.set(part.width/210,part.height/360,part.depth/210);
      // Bracket plate and boss on the machine, a white neck, then a grey seat under the lamp stack.
      track(box(tower,0x3b4149,.22,.02,.22,0,.01,0),key);
      const boss=mesh(tower,new T.CylinderGeometry(.05,.06,.04,16),0x3b4149); boss.position.y=.04; track(boss,key);
      const neck=mesh(tower,new T.CylinderGeometry(.026,.026,.102,12),0xe8eaee); neck.position.y=.111; track(neck,key);
      const seat=mesh(tower,new T.CylinderGeometry(.112,.112,.012,16),0x9aa0a8); seat.position.y=.168; track(seat,key);
      const unlit = new T.Group(); tower.add(unlit);
      const cap=mesh(unlit,new T.CylinderGeometry(.1,.106,.028,16),0xeef0f2); cap.position.y=.4005; track(cap,key);
      [0x536c62,0x776e51,0x76575d].forEach((color,index)=>{
        const lens=mesh(unlit,new T.CylinderGeometry(.105,.105,.065,16),color);
        lens.position.y=.208+index*.073;
        track(lens,key);
      });
      const lens=mesh(tower,new T.CylinderGeometry(.12,.12,.125,16),0xffffff);
      lens.position.y=.237;
      if(premium)lens.material.toneMapped=false;
      lens.userData.pick=key;
      // The lit lens is shorter than the dark stack, so it carries its own cap (shown only while lit).
      const litCap=mesh(lens,new T.CylinderGeometry(.1,.106,.028,16),0xeef0f2); litCap.position.y=.0765; track(litCap,key);
      const halo=new T.Sprite(new T.SpriteMaterial({map:glow,transparent:true,opacity:premium?.89:.93,depthWrite:false,toneMapped:false}));
      if(premium)halo.material.opacity=.5;
      halo.position.y=.237;halo.scale.set(premium?.5:.91,premium?.5:.91,1);tower.add(halo);
      effects.push({device:placement.deviceId,unlit,lens,halo});
    }

    for (const placement of factory.placements) {
      const asset = assets.find(item => item.id === placement.asset);
      if (!asset) continue;
      const group = new T.Group();
      group.position.set(placement.x/1000,0,placement.z/1000);
      group.rotation.y=radians(placement.angle);
      world.add(group); entries.set(placement.id,group);
      const footprint = premium ? new T.Box3() : null;
      let beacon = null;
      asset.parts.forEach((part,index)=>{
        const key=editingParts?String(index):placement.id;
        if (part.shape==='beacon') { beacon ??= part; addTower(group,part,placement,key); return; }
        const geometry=part.shape==='cylinder'
          ? new T.CylinderGeometry(part.width/2000,part.width/2000,part.height/1000,20)
          : part.shape==='badge' ? new T.PlaneGeometry(part.width/1000,part.height/1000)
            : premium ? panel(part.width/1000,part.height/1000,part.depth/1000)
              : new T.BoxGeometry(part.width/1000,part.height/1000,part.depth/1000);
        if(part.shape==='cylinder')geometry.scale(1,1,part.depth/part.width);
        const object=mesh(group,geometry,part.color);
        if(part.shape==='badge'){
          object.material.dispose();
          object.material=new T.MeshBasicMaterial({map:badge,transparent:true,depthWrite:false,toneMapped:false});
        }else if(premium)finishPart(object.material,part.shape);
        object.position.set(part.x/1000,part.y/1000,part.z/1000);
        object.rotation.set(radians(part.tilt??0),radians(part.angle),radians(part.roll??0));
        track(object,key);
        if(footprint){
          if(part.shape!=='badge'){
            object.castShadow=true;
            object.receiveShadow=true;
          }
          object.layers.enable(3);
          object.updateMatrix();
          geometry.computeBoundingBox();
          footprint.union(geometry.boundingBox.clone().applyMatrix4(object.matrix));
        }
        if(part.shape==='window')effects.push({device:placement.deviceId,window:object,unlit:object.material});
      });
      if(footprint && !footprint.isEmpty()){
        const center=footprint.getCenter(new T.Vector3()), size=footprint.getSize(new T.Vector3());
        const contact=new T.Mesh(new T.PlaneGeometry(size.x+.18,size.z+.18),
          new T.MeshBasicMaterial({map:contactTexture,transparent:true,depthWrite:false,opacity:.65}));
        contact.rotation.x=-Math.PI/2;
        contact.position.set(center.x,.003,center.z);
        contact.userData.noAo=true;
        group.add(contact);
        group.traverse(object=>{if(object.isMesh && object!==contact)object.layers.enable(3);});
        // Status outline on the floor: readable at a glance without an oversized glow.
        if(placement.deviceId && !editingParts){
          const rw=size.x+.36, rd=size.z+.36, radius=.16, inset=.045;
          const outline=roundedRect(new T.Shape(),rw,rd,radius);
          outline.holes.push(roundedRect(new T.Path(),rw-inset*2,rd-inset*2,radius-inset));
          const ring=new T.Mesh(new T.ShapeGeometry(outline,6),
            new T.MeshBasicMaterial({transparent:true,opacity:.75,depthWrite:false,toneMapped:false}));
          const fill=new T.Mesh(new T.ShapeGeometry(roundedRect(new T.Shape(),rw,rd,radius),6),
            new T.MeshBasicMaterial({transparent:true,opacity:.07,depthWrite:false,toneMapped:false}));
          for(const plate of [ring,fill]){
            plate.rotation.x=-Math.PI/2;
            plate.position.set(center.x,plate===ring?.007:.005,center.z);
            plate.userData.noAo=true;
            group.add(plate);
          }
          effects.push({device:placement.deviceId,ring:[ring,fill]});
          group.updateMatrixWorld(true);
          // Label geometry: the machine's outline corners, and its beacon (bracket base, cap top, lamp and a
          // radius clearing the glow). Without a beacon, the top centre of the machine stands in for it.
          // `point` (the machine's centre) decides visibility.
          const corners=[];
          for(const x of [footprint.min.x,footprint.max.x])for(const y of [footprint.min.y,footprint.max.y])
            for(const z of [footprint.min.z,footprint.max.z])corners.push(group.localToWorld(new T.Vector3(x,y,z)));
          const at=(x,y,z)=>group.localToWorld(new T.Vector3(x,y,z));
          const beaconPoints=beacon
            ? {base:at(beacon.x/1000,beacon.y/1000,beacon.z/1000),
              top:at(beacon.x/1000,beacon.y/1000+.415*beacon.height/360,beacon.z/1000),
              lamp:at(beacon.x/1000,beacon.y/1000+.281*beacon.height/360,beacon.z/1000),radius:.2*beacon.width/210}
            : (()=>{const p=at(center.x,footprint.max.y,center.z);return {base:p,top:p,lamp:p,radius:0};})();
          anchors.set(placement.id,{corners,beacon:beaconPoints,point:group.localToWorld(center.clone())});
        }
      }
    }
    if(editingParts && (modelFitRevision!==next.modelFitRevision || modelFrame.isEmpty())){
      modelFitRevision=next.modelFitRevision;
      modelFrame.setFromObject(world, true);
      modelFrame.getCenter(modelCenter);
      modelRadius=Math.max(1.3,modelFrame.getSize(new T.Vector3()).length()/2);
    }
    scene.background = new T.Color(premium ? 0x111a29 : dark ? 0x182235 : 0xe8edf5);
    update(next);
  }
  function update(next) {
    config = next;
    for(const effect of effects) {
      const state=config.signals[effect.device] ?? 'offline';
      if(effect.window) effect.window.material=state==='offline'?effect.unlit:litWindow;
      else if(effect.ring){
        const color=lights[state];
        for(const plate of effect.ring){
          plate.visible=color!==undefined;
          if(color!==undefined)plate.material.color.setHex(color);
        }
        if(state!=='alarm'){effect.ring[0].material.opacity=.75;effect.ring[1].material.opacity=.07;}
        else if(!pulseTimer)pulseTimer=setTimeout(pulse,0);
      }
      else {
        const color=(premium?premiumLights:lights)[state];
        effect.unlit.visible=color===undefined;effect.lens.visible=effect.halo.visible=color!==undefined;
        if(color!==undefined){
          effect.lens.material.color.setHex(color);effect.lens.material.emissive.setHex(color);
          effect.lens.material.emissiveIntensity=premium?.95:2.25;effect.halo.material.color.setHex(lights[state]);
        }
      }
    }
    for(const {object,color,id} of paint){
      if(object.material===litWindow) continue;
      object.material.color.copy(color);
      if(config.selected.includes(id))object.material.color.lerp(selectedColor,.72);
    }
    schedule();
  }

  function point(event) {
    const rect=renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height),camera);
    const floor=ray.ray.intersectPlane(plane,new T.Vector3());
    const hit=ray.intersectObjects(world.children,true).find(({object})=>{
      if(!object.userData.pick)return false;
      for(let parent=object;parent;parent=parent.parent)if(!parent.visible)return false;
      return true;
    });
    return { floor:floor?[Math.round(floor.x*1000),Math.round(floor.z*1000)]:null, id:hit?.object.userData.pick ?? null };
  }
  const canvas=renderer.domElement;
  function down(event) {
    if(!config || !event.isPrimary || (event.button!==0 && event.button!==1))return;
    if(event.button===1 && (!(config.editable || config.navigable) || config.top))return;
    event.preventDefault();
    clearHover();
    const origin=point(event);
    const multi=event.ctrlKey||event.shiftKey||event.metaKey;
    const ids=origin.id ? config.selected.includes(origin.id)?config.selected:[origin.id] : [];
    const pan=event.button===0 && !multi && !config.drawing &&
      (config.navigable || (config.editable && !origin.id));
    pointer={id:event.pointerId,button:event.button,origin,multi,pan,view:{...config.view},start:[event.clientX,event.clientY],
      previous:[event.clientX,event.clientY],ids,dx:0,dz:0,moved:false};
    canvas.setPointerCapture(event.pointerId);
  }
  function move(event) {
    if(!pointer){
      if(config && callbacks.hover && !event.buttons && event.pointerType==='mouse')callbacks.hover(point(event).id);
      return;
    }
    if(pointer.id!==event.pointerId)return;
    if(!pointer.moved && Math.hypot(event.clientX-pointer.start[0],event.clientY-pointer.start[1])<4)return;
    pointer.moved=true;
    if(!(config?.editable || config?.navigable))return;
    if(pointer.button===1 || (config.navigable && config.dragRotate)){
      const yaw=pointer.view.yaw-(event.clientX-pointer.previous[0])*.01;
      const pitch=T.MathUtils.clamp(pointer.view.pitch+(event.clientY-pointer.previous[1])*.01,-1.4,1.4);
      pointer.view={...pointer.view,yaw:Math.atan2(Math.sin(yaw),Math.cos(yaw)),pitch};
      callbacks.view(pointer.view);
      pointer.previous=[event.clientX,event.clientY];
      return;
    }
    if(pointer.pan){
      const unitsPerPixel=(camera.top-camera.bottom)/Math.max(1,canvas.clientHeight);
      const horizontal=new T.Vector3().setFromMatrixColumn(camera.matrixWorld,0);
      const vertical=new T.Vector3().setFromMatrixColumn(camera.matrixWorld,1);
      const deltaX=event.clientX-pointer.previous[0],deltaY=event.clientY-pointer.previous[1];
      const offset=new T.Vector3().fromArray(pointer.view.offset ?? [0,0,0])
        .addScaledVector(horizontal,-deltaX*unitsPerPixel)
        .addScaledVector(vertical,deltaY*unitsPerPixel)
        .clampScalar(-250,250);
      pointer.view={...pointer.view,offset:offset.toArray()};
      pointer.previous=[event.clientX,event.clientY];
      callbacks.view(pointer.view);
      return;
    }
    if(!config.editable || config.editingParts || config.drawing || pointer.multi || !pointer.origin.floor || !pointer.ids.length)return;
    const floor=point(event).floor;
    if(!floor)return;
    const dx=floor[0]-pointer.origin.floor[0], dz=floor[1]-pointer.origin.floor[1];
    for(const id of pointer.ids){
      const group=entries.get(id);
      if(group){group.position.x+=(dx-pointer.dx)/1000;group.position.z+=(dz-pointer.dz)/1000;}
    }
    pointer.dx=dx;pointer.dz=dz;schedule();
  }
  function up(event) {
    if(pointer?.id!==event.pointerId)return;
    const gesture=pointer;pointer=null;
    if(!gesture || gesture.button!==0)return;
    if(gesture.moved && (gesture.dx||gesture.dz))callbacks.move(gesture.ids,gesture.dx,gesture.dz);
    else if(!gesture.moved)callbacks.pick(gesture.origin.id,gesture.multi,gesture.origin.floor);
    if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);
  }
  function wheel(event){
    if(!(config?.editable || config?.navigable))return;
    event.preventDefault();
    clearHover();
    callbacks.view({...config.view,zoom:T.MathUtils.clamp(config.view.zoom*Math.exp(-event.deltaY*.002),.4,12)});
  }
  const aux=event=>{if(event.button===1)event.preventDefault();};
  const clearHover=()=>callbacks.hover?.(null);
  const cancel=()=>{clearHover();if(pointer){pointer=null;build(config);}};
  canvas.addEventListener('pointerleave',clearHover);
  canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move);
  canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',cancel);
  canvas.addEventListener('wheel',wheel,{passive:false});canvas.addEventListener('auxclick',aux);
  const observer=new ResizeObserver(schedule);observer.observe(host);
  return {build,update,pin,dispose(){
    disposed=true;logo.onload=null;
    observer.disconnect();if(frame)cancelAnimationFrame(frame);clearTimeout(pulseTimer);
    disposeWorld();litWindow.dispose();glow.dispose();badge.dispose();chamber.dispose();
    premiumRenderer?.dispose();contactTexture?.dispose();sun.shadow.dispose();
    renderer.dispose();canvas.remove();
  }};
}
