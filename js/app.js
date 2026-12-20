/* ============================================================
   建筑大师图鉴 · 思想星河
   3D 星图引擎：光效 / 粒子 / 星芒纹理 / 连线流光
   视觉与动效参数复刻 foldneb.netlify.app 源码
   ============================================================ */
(function () {
  'use strict';

  var DATA = window.ARCH_DATA;
  if (!DATA) {
    document.getElementById('loadingTitle').textContent = '数据未载入';
    return;
  }

  /* ---------------------------------------------------------
     0. 常量与工具
     --------------------------------------------------------- */
  var SCHOOL_COLORS = {
    '现代主义': '#FFD166',
    '芝加哥学派': '#F4A261',
    '包豪斯': '#FF7B6B',
    '粗野主义': '#B8A1FF',
    '高技派': '#5CC8FF',
    '新陈代谢': '#5FE3B0',
    '后现代主义': '#FF7EB6',
    '解构主义': '#C77DFF',
    '极简主义': '#9BD1FF',
    '参数化主义': '#FF6AD5',
    '有机建筑': '#9BE07A',
    '批判性地域主义': '#FF9F68',
    '人道主义建筑': '#6FE3C1'
  };
  var FALLBACK_COLOR = '#FFD166';
  var GOLD = '#FFD700';

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var rand = mulberry32(20261220);
  function rr(a, b) { return a + rand() * (b - a); }

  function easeInOutCubic(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function lighten(hex, k) {
    var c = new THREE.Color(hex);
    c.lerp(new THREE.Color('#ffffff'), k);
    return '#' + c.getHexString();
  }

  // 图例与副标题数量与数据同步
  (function syncCounts() {
    var g = function (id, txt) { var e = document.getElementById(id); if (e) e.textContent = txt; };
    g('legendSchools', '流派 · 星云（' + DATA.schools.length + '）');
    g('legendPeople', '建筑师 · 恒星（' + DATA.people.length + '）');
    g('legendEdges', '人物 / 流派之间的关联（' + DATA.edges.length + '）');
    g('brandSub', DATA.people.length + ' 位建筑师 · ' + DATA.schools.length + ' 个流派 · 星图互链');
  })();

  /* ---------------------------------------------------------
     1. 节点表：人物（51） + 流派（13）
     --------------------------------------------------------- */
  var N = {};            // id -> node
  var nodes = [];        // 全部节点
  var peopleNodes = [], schoolNodes = [];
  var edges = [];
  var degree = {};

  DATA.schools.forEach(function (s) { degree[s.id] = 0; });
  DATA.people.forEach(function (p) { degree[p.id] = 0; });
  DATA.edges.forEach(function (e) {
    degree[e.s] = (degree[e.s] || 0) + 1;
    degree[e.t] = (degree[e.t] || 0) + 1;
  });

  DATA.schools.forEach(function (s, i) {
    var color = SCHOOL_COLORS[s.name] || FALLBACK_COLOR;
    var node = {
      id: s.id, type: 'school', name: s.name, data: s, color: color,
      lanternColor: lighten(color, .35),
      deg: degree[s.id] || 0,
      pos: new THREE.Vector3(), anchor: new THREE.Vector3()
    };
    N[s.id] = node; nodes.push(node); schoolNodes.push(node);
  });

  DATA.people.forEach(function (p) {
    var primary = (p.schools || []).find(function (x) { return N[x] && N[x].type === 'school'; }) || null;
    var color = primary ? N[primary].color : '#BCD2FF';
    var node = {
      id: p.id, type: 'person', name: p.name, data: p, color: color,
      lanternColor: lighten(color, .2),
      primary: primary,
      deg: degree[p.id] || 0,
      pos: new THREE.Vector3(), anchor: new THREE.Vector3()
    };
    N[p.id] = node; nodes.push(node); peopleNodes.push(node);
  });

  // 每个流派下挂的人数（用于定星云半径）
  var schoolCount = {};
  peopleNodes.forEach(function (p) { if (p.primary) schoolCount[p.primary] = (schoolCount[p.primary] || 0) + 1; });

  /* ---------------------------------------------------------
     2. 布局：流派锚点围绕成一圈，人物成团分布，再做力导向松弛
     --------------------------------------------------------- */
  (function layout() {
    // 大流派放外环、小流派放内环，避免星云互相压住
    var sorted = schoolNodes.slice().sort(function (a, b) {
      return (schoolCount[b.id] || 0) - (schoolCount[a.id] || 0);
    });
    var outer = sorted.slice(0, 7), inner = sorted.slice(7);
    function ring(list, radius, yAmp, phase) {
      list.forEach(function (s, i) {
        var ang = -Math.PI / 2 + phase + i * Math.PI * 2 / list.length;
        s.anchor.set(Math.cos(ang) * radius, Math.sin(i * 1.7 + phase * 2) * yAmp, Math.sin(ang) * radius * 0.78);
        s.pos.copy(s.anchor);
      });
    }
    ring(outer, 34, 3.8, 0.18);
    ring(inner, 17, 2.2, 0.55);

    // 人物初始位置：挂在所属流派锚点周围的小球壳上
    var groups = {};
    schoolNodes.forEach(function (s) { groups[s.id] = []; });
    peopleNodes.forEach(function (p) {
      var key = p.primary || (schoolNodes[0] && schoolNodes[0].id);
      if (groups[key]) groups[key].push(p); else { p.pos.set(rr(-6, 6), rr(-3, 3), rr(-6, 6)); p.anchor.copy(p.pos); }
    });
    Object.keys(groups).forEach(function (sid) {
      var anchor = N[sid].anchor, list = groups[sid];
      list.forEach(function (p, k) {
        // 黄金角螺旋，铺在一个略扁的球面上
        var phi = k * 2.399963 + rr(-.2, .2);
        var rad = 2.0 + 0.82 * Math.sqrt(k + 1) + rr(-.3, .3);
        var y = rr(-1.4, 1.4);
        var flat = Math.sqrt(Math.max(0.2, 1 - Math.pow(y / (rad + 1.2), 2)));
        p.anchor.set(
          anchor.x + Math.cos(phi) * rad * flat,
          anchor.y + y * 1.5,
          anchor.z + Math.sin(phi) * rad * flat
        );
        p.pos.copy(p.anchor);
      });
    });

    // 力导向松弛：排斥 + 边弹簧 + 锚点牵引
    var vel = {};
    nodes.forEach(function (n) { vel[n.id] = new THREE.Vector3(); });
    var d = new THREE.Vector3();
    for (var it = 0; it < 420; it++) {
      var disp = {};
      nodes.forEach(function (n) { disp[n.id] = new THREE.Vector3(); });
      for (var i = 0; i < nodes.length; i++) {
        for (var j = i + 1; j < nodes.length; j++) {
          var a = nodes[i], b = nodes[j];
          d.subVectors(a.pos, b.pos);
          var dist = d.length();
          if (dist < 0.05) { d.set(rr(-.1, .1), rr(-.1, .1), rr(-.1, .1)); dist = d.length(); }
          d.divideScalar(dist);
          var wa = a.type === 'school' ? 2.2 : 1;
          var wb = b.type === 'school' ? 2.2 : 1;
          var f = Math.min(26, 15.5 * wa * wb / (dist * dist + 1.0));
          disp[a.id].addScaledVector(d, f);
          disp[b.id].addScaledVector(d, -f);
        }
      }
      edges.forEach(function (e) {
        var a = N[e.s], b = N[e.t];
        if (!a || !b) return;
        d.subVectors(b.pos, a.pos);
        var dist = d.length() || 0.01;
        var rest = e.k === 'ss' ? 16 : (e.k === 'ps' ? 5.3 : 4.2);
        var f = (dist - rest) * (e.k === 'ps' ? 0.024 : 0.016);
        d.divideScalar(dist);
        if (a.type !== 'school') disp[a.id].addScaledVector(d, f);
        if (b.type !== 'school') disp[b.id].addScaledVector(d, -f);
      });
      nodes.forEach(function (n) {
        var p = disp[n.id];
        if (n.type === 'school') {
          p.x += (n.anchor.x - n.pos.x) * 0.5;
          p.y += (n.anchor.y - n.pos.y) * 0.5;
          p.z += (n.anchor.z - n.pos.z) * 0.5;
        } else {
          p.x += (n.anchor.x - n.pos.x) * 0.035;
          p.y += (n.anchor.y - n.pos.y) * 0.05;
          p.z += (n.anchor.z - n.pos.z) * 0.035;
          p.x += -n.pos.x * 0.002;
          p.z += -n.pos.z * 0.002;
        }
        vel[n.id].multiplyScalar(0.62).addScaledVector(p, 0.045);
        var step = vel[n.id].length();
        if (step > 0.9) vel[n.id].multiplyScalar(0.9 / step);
        n.pos.add(vel[n.id]);
        // 约束在温和的范围内
        var h = Math.sqrt(n.pos.x * n.pos.x + n.pos.z * n.pos.z);
        if (h > 36) { n.pos.x *= 36 / h; n.pos.z *= 36 / h; }
        n.pos.y = clamp(n.pos.y, -10, 10);
      });
    }
  })();

  /* ---------------------------------------------------------
     3. Three.js 场景
     --------------------------------------------------------- */
  var canvas = document.getElementById('scene');
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;

  var scene = new THREE.Scene();
  scene.background = new THREE.Color('#050520');
  scene.fog = new THREE.Fog('#000010', 72, 250);

  var camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 420);
  camera.position.set(0, 35, 88);

  var controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enablePan = true;
  controls.enableZoom = true;
  controls.enableRotate = true;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.15;
  controls.minDistance = 2.5;
  controls.maxDistance = 130;
  controls.maxPolarAngle = Math.PI * 0.85;
  controls.dampingFactor = 0.08;
  controls.enableDamping = true;

  // 灯光（复刻 Z6）
  scene.add(new THREE.AmbientLight('#050520', 0.15));
  var dl = new THREE.DirectionalLight('#8899cc', 0.25); dl.position.set(10, 15, 10); scene.add(dl);
  [[0.4, '#6688cc', [-10, 3, -8], 30], [0.3, '#cc9966', [10, 2, 8], 25], [0.35, '#8866aa', [-8, 4, 10], 28],
   [0.3, '#aa8866', [8, 1, -10], 25], [0.25, '#88aacc', [0, 6, 0], 20]].forEach(function (l) {
    var pl = new THREE.PointLight(l[1], l[0], l[3]);
    pl.position.set(l[2][0], l[2][1], l[2][2]);
    scene.add(pl);
  });

  /* ---------- 3.1 星空（复刻 w6：2500 颗，半径 12—67） ---------- */
  var STAR_PALETTE = ['#c9a96e', '#8ab4f8', '#f8c8dc', '#a8d8ea', '#ffeeb8', '#d4a6ff', '#ffffff', '#8aeeff', '#ffa8c8', '#c8ffa8', '#ffe8a0', '#a0d8ff', '#ffccaa', '#aaffcc'];
  var starField = (function () {
    var count = 2500;
    var pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    var c = new THREE.Color();
    for (var i = 0; i < count; i++) {
      var l = 12 + Math.random() * 55, u = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = Math.sin(ph) * Math.cos(u) * l;
      pos[i * 3 + 1] = Math.sin(ph) * Math.sin(u) * l * 0.6 + 4;
      pos[i * 3 + 2] = Math.cos(ph) * l;
      c.set(STAR_PALETTE[Math.floor(Math.random() * STAR_PALETTE.length)]);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    var mat = new THREE.PointsMaterial({
      size: 0.055, vertexColors: true, transparent: true, opacity: 0.7,
      sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
    var pts = new THREE.Points(geo, mat);
    scene.add(pts);
    return pts;
  })();

  /* ---------- 3.2 星尘（复刻 M6：500 颗暗蓝） ---------- */
  var dust = (function () {
    var count = 500;
    var pos = new Float32Array(count * 3);
    for (var i = 0; i < count; i++) {
      var o = 6 + Math.random() * 18, s = Math.random() * Math.PI * 2, a = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = Math.sin(a) * Math.cos(s) * o * 1.2;
      pos[i * 3 + 1] = Math.sin(a) * Math.sin(s) * o * 0.5;
      pos[i * 3 + 2] = Math.cos(a) * o * 1.2;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    var mat = new THREE.PointsMaterial({
      size: 0.7, color: '#0a0a2a', transparent: true, opacity: 0.07,
      sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
    var pts = new THREE.Points(geo, mat);
    scene.add(pts);
    return pts;
  })();

  /* ---------- 3.3 公用贴图生成 ---------- */
  // 星芒光晕贴图：复刻 E6（径向光晕 + 白色核 + 横向光条）
  var glowCache = {};
  function glowTexture(color) {
    if (glowCache[color]) return glowCache[color];
    var cv = document.createElement('canvas'); cv.width = 128; cv.height = 128;
    var x = cv.getContext('2d');
    var cx = 64, cy = 64, r = 64;
    var c = new THREE.Color(color);
    var R = Math.floor(c.r * 255), G = Math.floor(c.g * 255), B = Math.floor(c.b * 255);
    var g = x.createRadialGradient(cx, cy, r * 0.35, cx, cy, r);
    g.addColorStop(0, 'rgba(' + R + ',' + G + ',' + B + ',0.9)');
    g.addColorStop(0.3, 'rgba(' + R + ',' + G + ',' + B + ',0.5)');
    g.addColorStop(0.6, 'rgba(' + Math.floor(R * 0.5) + ',' + Math.floor(G * 0.5) + ',' + Math.floor(B * 0.5) + ',0.15)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    g = x.createRadialGradient(cx, cy, 0, cx, cy, r * 0.2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.1, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.3, 'rgba(' + R + ',' + G + ',' + B + ',0.7)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    x.globalCompositeOperation = 'lighter';
    var lg = x.createLinearGradient(0, cy, 128, cy);
    lg.addColorStop(0, 'rgba(255,255,255,0)');
    lg.addColorStop(0.35, 'rgba(255,255,255,0.5)');
    lg.addColorStop(0.5, 'rgba(255,255,255,0.8)');
    lg.addColorStop(0.65, 'rgba(255,255,255,0.5)');
    lg.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = lg; x.fillRect(0, cy - 1.2, 128, 2.4);
    x.globalCompositeOperation = 'source-over';
    var tex = new THREE.CanvasTexture(cv);
    tex.needsUpdate = true;
    glowCache[color] = tex;
    return tex;
  }

  // 文字精灵：复刻 a2（canvas 描边字 → Sprite）
  function textSprite(text, opt) {
    opt = opt || {};
    var fontSize = opt.fontSize || 60;
    var color = opt.color || '#e8f0ff';
    var outline = opt.outlineWidth == null ? 3 : opt.outlineWidth;
    var outlineColor = opt.outlineColor || '#000000';
    var worldHeight = opt.worldHeight || 0.42;
    var weight = opt.weight || 600;
    var family = opt.fontFamily || '"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif';
    var cv = document.createElement('canvas');
    var px = fontSize * 1.2, stroke = outline * 6;
    var font = weight + ' ' + px + 'px ' + family;
    var ctx = cv.getContext('2d');
    ctx.font = font;
    var w = Math.ceil(ctx.measureText(String(text)).width + stroke * 2 + 12);
    var h = Math.ceil(px * 1.5 + stroke * 2);
    cv.width = w; cv.height = h;
    var c = cv.getContext('2d');
    c.font = font; c.textBaseline = 'middle'; c.textAlign = 'center';
    if (stroke > 0) { c.strokeStyle = outlineColor; c.lineWidth = stroke; c.lineJoin = 'round'; c.strokeText(String(text), w / 2, h / 2); }
    c.fillStyle = color; c.fillText(String(text), w / 2, h / 2);
    var tex = new THREE.CanvasTexture(cv);
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
    var mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: true, opacity: opt.opacity == null ? 1 : opt.opacity });
    var sp = new THREE.Sprite(mat);
    var aspect = w / h;
    sp.scale.set(aspect * worldHeight, worldHeight, 1);
    sp.userData.aspect = aspect;
    sp.userData.h = worldHeight;
    return sp;
  }

  // 光晕粒子壳：复刻 u_
  function haloShell(color, count, rMin, rMax, tint, psize) {
    var pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    var c = new THREE.Color(color);
    for (var i = 0; i < count; i++) {
      var th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      var r = rMin + Math.random() * (rMax - rMin);
      var x = (r - rMin) / Math.max(rMax - rMin, 0.01);
      var b = 1 - x;
      var px = Math.sin(ph) * Math.cos(th) * r * 1.05;
      var py = Math.sin(ph) * Math.sin(th) * r * 0.75;
      var pz = Math.cos(ph) * r * 1.05;
      var ang = r * 1.8 + Math.atan2(pz, px) * 0.15;
      px += Math.cos(ang) * b * 0.08 * rMax;
      pz += Math.sin(ang) * b * 0.08 * rMax;
      pos[i * 3] = px; pos[i * 3 + 1] = py; pos[i * 3 + 2] = pz;
      col[i * 3] = Math.min(1, c.r * tint * (1 - x * 0.5) + 0.2 * (1 - x));
      col[i * 3 + 1] = Math.min(1, c.g * tint * (1 - x * 0.5) + 0.1 * (1 - x));
      col[i * 3 + 2] = Math.min(1, c.b * tint * (1 - x * 0.5) + 0.03 * (1 - x));
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    var mat = new THREE.PointsMaterial({
      size: psize, vertexColors: true, transparent: true, opacity: 0.3,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    return new THREE.Points(geo, mat);
  }

  // 星云环带粒子：复刻 O6 的 x()
  function ringCloud(color, count, rMin, rMax, tint, psize) {
    var pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    var g = new THREE.Color(color);
    for (var i = 0; i < count; i++) {
      var ang = Math.random() * Math.PI * 2;
      var r = rMin + Math.random() * (rMax - rMin);
      var spread = (rMax - rMin) * 0.2;
      pos[i * 3] = Math.cos(ang) * r + (Math.random() - 0.5) * 0.3;
      pos[i * 3 + 1] = (Math.random() - 0.5) * spread;
      pos[i * 3 + 2] = Math.sin(ang) * r + (Math.random() - 0.5) * 0.3;
      var O = (r - rMin) / Math.max(rMax - rMin, 0.01);
      var k = (Math.random() - 0.5) * 0.15;
      col[i * 3] = Math.min(1, g.r * tint * (1 - O * 0.6) + k);
      col[i * 3 + 1] = Math.min(1, g.g * tint * (1 - O * 0.6) + k * 0.5);
      col[i * 3 + 2] = Math.min(1, g.b * tint * (1 - O * 0.6) + k * 0.3);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    var mat = new THREE.PointsMaterial({
      size: psize, vertexColors: true, transparent: true, opacity: 0.5,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    return new THREE.Points(geo, mat);
  }

  /* ---------- 3.4 流派：星云（粒子环带 + 核心星 + 光环 + 标题星） ---------- */
  schoolNodes.forEach(function (node) {
    var grp = new THREE.Group();
    grp.position.copy(node.pos);
    var color = node.color;
    var radius = 3.2 + (schoolCount[node.id] || 1) * 0.17;

    // 三层环带粒子
    var core = ringCloud(color, 400, 0.2, radius * 0.5, 0.6, 0.12);
    var mid = ringCloud(color, 600, radius * 0.3, radius * 0.8, 0.35, 0.09);
    var outer = ringCloud(color, 500, radius * 0.6, radius * 1.1, 0.15, 0.07);
    core.material.opacity = 0.5; mid.material.opacity = 0.3; outer.material.opacity = 0.15;
    grp.add(core); grp.add(mid); grp.add(outer);

    // 核心大星：光晕 + 亮核 + 金环
    var glow1 = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(color), transparent: true, opacity: 0.46, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow1.scale.set(4.8, 4.8, 1);
    var glow2 = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(lighten(color, .3)), transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow2.scale.set(2.2, 2.2, 1);
    grp.add(glow1); grp.add(glow2);

    var coreMesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 20, 20), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    grp.add(coreMesh);

    var ring = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 0.84, 64),
      new THREE.MeshBasicMaterial({ color: color, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 })
    );
    ring.rotation.x = Math.PI / 2;
    grp.add(ring);

    var ring2 = new THREE.Mesh(
      new THREE.RingGeometry(1.05, 1.09, 64),
      new THREE.MeshBasicMaterial({ color: '#FFD700', side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.22 })
    );
    ring2.rotation.x = Math.PI / 2 + 0.28;
    grp.add(ring2);

    // 标题星（流派名）
    var label = textSprite(node.name, {
      fontSize: 68, color: node.lanternColor, outlineWidth: 4, outlineColor: '#0a0a1a',
      worldHeight: 1.22, weight: 700,
      fontFamily: '"Noto Serif SC","Songti SC","PingFang SC",sans-serif'
    });
    label.position.set(0, 2.45, 0);
    grp.add(label);

    var kicker = textSprite('流派 · 星云', {
      fontSize: 44, color: 'rgba(255,230,170,0.8)', outlineWidth: 2, outlineColor: '#0a0a1a',
      worldHeight: 0.34, weight: 400, opacity: 0.85
    });
    kicker.position.set(0, 1.72, 0);
    grp.add(kicker);

    // 命中球
    var hit = new THREE.Mesh(new THREE.SphereGeometry(1.55, 12, 12), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    hit.userData.nodeId = node.id;
    grp.add(hit);

    node.group = grp;
    node.hit = hit;
    node.core = coreMesh;
    node.glow1 = glow1; node.glow2 = glow2;
    node.ring = ring; node.ring2 = ring2;
    node.label = label;
    node.clouds = [
      { obj: core, speed: 0.02, base: 0.5, amp: 0.08, freq: 0.6, phase: node.pos.x },
      { obj: mid, speed: -0.015, base: 0.3, amp: 0.06, freq: 0.4, phase: node.pos.z },
      { obj: outer, speed: 0.008, base: 0.15, amp: 0.04, freq: 0.3, phase: node.pos.x + node.pos.z }
    ];
    node.baseGlow = 0.55;
    scene.add(grp);
  });

  /* ---------- 3.5 人物：恒星（光晕核 + 光环 + 粒子晕 + 名字） ---------- */
  peopleNodes.forEach(function (node) {
    var grp = new THREE.Group();
    grp.position.copy(node.pos);
    var color = node.color;
    var l = 0.68 + Math.min(1.35, node.deg * 0.045);

    // 光晕双层
    var glow1 = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(color), transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow1.scale.set(1.9, 1.9, 1);
    var glow2 = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(lighten(color, .45)), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow2.scale.set(0.95, 0.95, 1);
    grp.add(glow1); grp.add(glow2);

    var coreMesh = new THREE.Mesh(new THREE.SphereGeometry(0.135, 14, 14), new THREE.MeshBasicMaterial({ color: lighten(color, .6) }));
    grp.add(coreMesh);

    var ring = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.385, 48),
      new THREE.MeshBasicMaterial({ color: color, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.3 })
    );
    ring.rotation.x = Math.PI / 2;
    grp.add(ring);

    // 粒子晕（三层）
    var h1 = haloShell(color, 420, 0.5 * l, 2.5 * l, 0.75, 0.05 * l);
    var h2 = haloShell(color, 300, 1.5 * l, 4.0 * l, 0.4, 0.035 * l);
    var h3 = haloShell(color, 180, 3.0 * l, 6.0 * l, 0.2, 0.045 * l);
    h1.material.opacity = 0.3; h2.material.opacity = 0.15; h3.material.opacity = 0.08;
    grp.add(h1); grp.add(h2); grp.add(h3);

    var label = textSprite(node.name, {
      fontSize: 64, color: '#e8f0ff', outlineWidth: 3, outlineColor: '#000000',
      worldHeight: 0.44, weight: 600
    });
    label.position.set(0, 0.78, 0);
    grp.add(label);

    var hit = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 12), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    hit.userData.nodeId = node.id;
    grp.add(hit);

    node.group = grp;
    node.hit = hit;
    node.core = coreMesh;
    node.glow1 = glow1; node.glow2 = glow2;
    node.ring = ring;
    node.label = label;
    node.halos = [
      { obj: h1, base: 0.3, amp: 0.06, freq: 1.2, phase: (node.id.charCodeAt(0) || 65) },
      { obj: h2, base: 0.15, amp: 0.04, freq: 0.8, phase: (node.id.charCodeAt(1) || 65) },
      { obj: h3, base: 0.08, amp: 0.03, freq: 0.5, phase: (node.id.charCodeAt(2) || 65) }
    ];
    node.baseGlow = 0.32;
    node.hoverScale = 1; node.targetHoverScale = 1;
    scene.add(grp);
  });

  var hitList = nodes.map(function (n) { return n.hit; });

  /* ---------- 3.6 连线（复刻 Xa：胶囊沿连线拉伸 + 加法混合 + 选中高亮） ---------- */
  var cylGeoCache = {};
  function getCylGeo(r) {
    var key = r.toFixed(3);
    if (!cylGeoCache[key]) cylGeoCache[key] = new THREE.CylinderGeometry(r, r, 1, 6, 1, true);
    return cylGeoCache[key];
  }

  DATA.edges.forEach(function (e) {
    var a = N[e.s], b = N[e.t];
    if (!a || !b) return;
    var color, radius, opacity;
    if (e.k === 'ss') { color = '#FFC46B'; radius = 0.042; opacity = 0.18; }
    else if (e.k === 'ps') { color = a.type === 'school' ? a.color : b.color; radius = 0.032; opacity = 0.12; }
    else { color = a.color; radius = 0.024; opacity = 0.085; }

    var mesh = new THREE.Mesh(getCylGeo(radius), new THREE.MeshBasicMaterial({
      color: color, transparent: true, opacity: opacity, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    mesh.frustumCulled = false;
    scene.add(mesh);
    var rec = { a: a, b: b, k: e.k, mesh: mesh, color: color, baseOpacity: opacity, radius: radius, thick: 1 };
    a.edges = a.edges || []; a.edges.push(rec);
    b.edges = b.edges || []; b.edges.push(rec);
    edges.push(rec);
  });

  // 连线流光粒子（复刻 Ab）
  var flowGeo = new THREE.SphereGeometry(0.055, 10, 10);
  var flowPool = [];
  function getFlow() {
    for (var i = 0; i < flowPool.length; i++) if (!flowPool[i].visible) return flowPool[i];
    var m = new THREE.Mesh(flowGeo, new THREE.MeshBasicMaterial({ color: '#FFD700', transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.userData.birth = 0;
    scene.add(m); flowPool.push(m);
    return m;
  }
  function clearFlows() { flowPool.forEach(function (m) { m.visible = false; }); }

  var _dir = new THREE.Vector3(), _mid = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _q = new THREE.Quaternion();
  function updateEdgeGeometry() {
    for (var i = 0; i < edges.length; i++) {
      var e = edges[i];
      _dir.subVectors(e.b.pos, e.a.pos);
      var len = _dir.length() || 0.001;
      _mid.addVectors(e.a.pos, e.b.pos).multiplyScalar(0.5);
      e.mesh.position.copy(_mid);
      _q.setFromUnitVectors(_up, _dir.normalize());
      e.mesh.quaternion.copy(_q);
      e.mesh.scale.set(e.thick, len, e.thick);
    }
  }

  /* ---------------------------------------------------------
     4. 交互状态与相机动画
     --------------------------------------------------------- */
  var selectedId = null, hoveredId = null, panelOpen = false;
  var camAnim = null;
  var introCam = null;
  var selectedAt = 0;

  var el = {
    loading: document.getElementById('loading'),
    infobar: document.getElementById('infobar'),
    infobarName: document.getElementById('infobarName'),
    infobarMeta: document.getElementById('infobarMeta'),
    infobarBtn: document.getElementById('infobarBtn'),
    panel: document.getElementById('panel'),
    panelKicker: document.getElementById('panelKicker'),
    panelName: document.getElementById('panelName'),
    panelAlias: document.getElementById('panelAlias'),
    panelMeta: document.getElementById('panelMeta'),
    panelTags: document.getElementById('panelTags'),
    panelContent: document.getElementById('panelContent'),
    panelClose: document.getElementById('panelClose'),
    search: document.getElementById('search'),
    searchInput: document.getElementById('searchInput'),
    searchClear: document.getElementById('searchClear'),
    searchResults: document.getElementById('searchResults'),
    hint: document.getElementById('hint'),
    toast: document.getElementById('toast')
  };

  function metaLine(node) {
    var d = node.data;
    if (node.type === 'person') {
      var parts = [];
      if (d.life) parts.push(d.life.replace(/\s*至\s*/, ' — '));
      if (d.nation) parts.push(d.nation);
      if (d.role) parts.push(d.role);
      return parts.join(' · ');
    }
    var arr = [];
    if (d.period) arr.push(d.period);
    if (d.architects && d.architects.length) arr.push(d.architects.slice(0, 5).join('、'));
    return arr.join(' · ');
  }

  function showToast(text) {
    el.toast.textContent = text;
    el.toast.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { el.toast.classList.remove('show'); }, 1900);
  }

  function refreshUI() {
    var node = selectedId ? N[selectedId] : null;
    // 边状态
    edges.forEach(function (e) {
      var rel = selectedId && (e.a.id === selectedId || e.b.id === selectedId);
      var dim = selectedId && !rel;
      var op = e.baseOpacity * (rel ? 2.8 : (dim ? 0.26 : 1));
      e.thick = rel ? 1.05 : 1;
      e.mesh.material.opacity = Math.min(1, op);
      e.mesh.material.color.set(rel ? '#FFD166' : e.color);
    });
    // 标签亮度
    nodes.forEach(function (n) {
      var dim = selectedId && n.id !== selectedId && !(N[selectedId] && areConnected(selectedId, n.id));
      n.label.material.opacity = dim ? 0.28 : 1;
      n.label.material.color.set(dim ? '#8899cc' : '#ffffff');
      if (n.type === 'school') {
        var isSel = n.id === selectedId;
        n.ring.material.opacity = isSel ? 0.85 : 0.55;
        n.ring2.material.opacity = isSel ? 0.5 : 0.22;
      }
    });
    // 流光
    clearFlows();
    if (node) {
      selectedAt = performance.now();
      var related = edges.filter(function (e) { return e.a.id === node.id || e.b.id === node.id; });
      related.slice(0, 40).forEach(function (e, i) {
        var m = getFlow();
        m.visible = true;
        m.material.color.set(e.k === 'ss' ? '#FFE08A' : '#FFD700');
        m.userData.edge = e;
        m.userData.phase = (i * 137) % 1000 / 1000;
      });
    }
    // 信息条
    if (node && !panelOpen) {
      el.infobarName.textContent = node.name;
      el.infobarMeta.textContent = (node.type === 'person' ? '建筑师 · ' : '流派 · ') + metaLine(node);
      el.infobar.classList.add('show');
    } else {
      el.infobar.classList.remove('show');
    }
    // 自动旋转
    controls.autoRotate = !selectedId;
    if (selectedId) el.hint.classList.add('fade');
  }

  // 邻接判断
  var adj = {};
  edges.forEach(function (e) {
    (adj[e.a.id] = adj[e.a.id] || {})[e.b.id] = true;
    (adj[e.b.id] = adj[e.b.id] || {})[e.a.id] = true;
  });
  function areConnected(a, b) { return !!(adj[a] && adj[a][b]); }

  function animateCamera(toPos, toTarget, dur, ease, done) {
    camAnim = {
      fp: camera.position.clone(), tp: toPos.clone(),
      ft: controls.target.clone(), tt: toTarget.clone(),
      start: performance.now(), dur: dur || 1200, ease: ease || easeInOutCubic, done: done || null
    };
    selectedAt = performance.now();
  }

  function focusNode(node) {
    var p = node.pos.clone();
    var dist = node.type === 'school' ? (panelOpen ? 15.5 : 13.5) : (panelOpen ? 8.8 : 7.8);
    _dir.subVectors(camera.position, p);
    if (_dir.lengthSq() < 0.0001) _dir.set(0, 0.5, 1);
    _dir.normalize();
    var dest = p.clone().addScaledVector(_dir, dist);
    dest.y += node.type === 'school' ? 2.6 : 1.3;
    animateCamera(dest, p, 1250, easeInOutCubic);
  }

  function resetView() {
    closePanel(true);
    selectedId = null;
    hoveredId = null;
    refreshUI();
    syncUrl();
    if (el.searchInput) { el.searchInput.value = ''; el.search.classList.remove('has-value'); el.searchResults.classList.remove('open'); }
    animateCamera(new THREE.Vector3(0, 28, 62), new THREE.Vector3(0, 0, 0), 1400, easeInOutCubic, function () {
      controls.autoRotate = true;
    });
  }

  function selectNode(node, focus) {
    selectedId = node.id;
    refreshUI();
    if (focus !== false) focusNode(node);
  }

  function deselectAll() {
    selectedId = null;
    refreshUI();
    syncUrl();
    controls.autoRotate = true;
    // 若当前贴近某颗星，缓缓退回全景
    if (camera.position.length() < 26) {
      animateCamera(new THREE.Vector3(0, 28, 62), new THREE.Vector3(0, 0, 0), 1300, easeInOutCubic);
    }
  }

  /* ---------------------------------------------------------
     5. 右侧笔记面板
     --------------------------------------------------------- */
  function chip(text, cls) {
    var s = document.createElement('span');
    s.className = 'chip' + (cls ? ' ' + cls : '');
    s.textContent = text;
    return s;
  }
  function chipKV(k, v) {
    var s = document.createElement('span');
    s.className = 'chip plain';
    var ks = document.createElement('span'); ks.className = 'k'; ks.textContent = k;
    s.appendChild(ks); s.appendChild(document.createTextNode(v));
    return s;
  }

  function fillPanel(node) {
    var d = node.data;
    el.panelKicker.textContent = node.type === 'person' ? '建筑师 · 人物' : '流派 · 星云';
    el.panelName.textContent = node.name;
    el.panelName.style.textShadow = '0 0 28px ' + node.color + '55';
    var aliasArr = [];
    if (d.fullName) aliasArr.push(d.fullName);
    (d.aliases || []).forEach(function (a) { if (a !== node.name && aliasArr.indexOf(a) < 0) aliasArr.push(a); });
    el.panelAlias.textContent = aliasArr.join(' · ');
    el.panelMeta.innerHTML = '';
    el.panelTags.innerHTML = '';

    if (node.type === 'person') {
      if (d.life) el.panelMeta.appendChild(chip(d.life.replace(/\s*至\s*/, ' — ')));
      if (d.nation) el.panelMeta.appendChild(chip(d.nation));
      if (d.era) el.panelMeta.appendChild(chipKV('时代', d.era));
      if (d.pritzker && d.pritzker !== '无') el.panelMeta.appendChild(chipKV('普利兹克', d.pritzker));
      (d.schools || []).forEach(function (s) {
        if (N[s] && N[s].type === 'school') {
          var c = document.createElement('span');
          c.className = 'chip link';
          c.textContent = '流派 · ' + s;
          c.style.borderColor = N[s].color + '88';
          c.style.color = N[s].color;
          c.addEventListener('click', function () { jumpTo(s); });
          el.panelMeta.appendChild(c);
        } else {
          el.panelMeta.appendChild(chip('流派 · ' + s));
        }
      });
      (d.keywords || []).forEach(function (k) {
        var t = document.createElement('span'); t.className = 'tag'; t.textContent = '#' + k; el.panelTags.appendChild(t);
      });
    } else {
      if (d.period) el.panelMeta.appendChild(chip(d.period));
      (d.architects || []).forEach(function (a) {
        if (N[a] && N[a].type === 'person') {
          var c2 = document.createElement('span');
          c2.className = 'chip link';
          c2.textContent = a;
          c2.addEventListener('click', function () { jumpTo(a); });
          el.panelMeta.appendChild(c2);
        } else {
          el.panelMeta.appendChild(chip(a, 'plain'));
        }
      });
      (d.core || []).forEach(function (k) {
        var t2 = document.createElement('span'); t2.className = 'tag'; t2.textContent = '核心 · ' + k; el.panelTags.appendChild(t2);
      });
    }

    el.panelContent.innerHTML = d.html;
    el.panelContent.scrollTop = 0;
    el.panelContent.querySelectorAll('.wl').forEach(function (a) {
      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        jumpTo(a.getAttribute('data-link'));
      });
    });
  }

  function openPanel(node) {
    if (!node) return;
    panelOpen = true;
    fillPanel(node);
    el.panel.classList.add('open');
    el.panel.setAttribute('aria-hidden', 'false');
    el.infobar.classList.remove('show');
    el.hint.classList.add('fade');
    selectedAt = performance.now();
  }

  function closePanel(silent) {
    panelOpen = false;
    el.panel.classList.remove('open');
    el.panel.setAttribute('aria-hidden', 'true');
    if (!silent && selectedId) refreshUI();
  }

  function jumpTo(name) {
    var node = N[name];
    if (!node) { showToast('「' + name + '」未纳入本站图谱'); return; }
    selectNode(node, true);
    if (panelOpen) {
      fillPanel(node);
      el.panelContent.scrollTop = 0;
    }
  }

  /* ---------------------------------------------------------
     6. 指针拾取
     --------------------------------------------------------- */
  var raycaster = new THREE.Raycaster();
  var pointer = new THREE.Vector2();
  var pointerDown = { x: 0, y: 0, t: 0, moved: false };

  function updatePointer(ev) {
    var rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }
  function pick() {
    raycaster.setFromCamera(pointer, camera);
    var hits = raycaster.intersectObjects(hitList, false);
    if (!hits.length) return null;
    // 最近命中；但若命中球半径差异大，取距离相机最近的那个
    var best = null, bestD = Infinity;
    for (var i = 0; i < hits.length; i++) {
      var id = hits[i].object.userData.nodeId;
      var n = N[id];
      if (!n) continue;
      var dd = camera.position.distanceTo(n.pos);
      // 学校星体命中球更大，稍作惩罚让近处人物优先
      if (n.type === 'school') dd += 1.6;
      if (dd < bestD) { bestD = dd; best = n; }
    }
    return best;
  }

  canvas.addEventListener('pointerdown', function (ev) {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    pointerDown.x = ev.clientX; pointerDown.y = ev.clientY; pointerDown.t = performance.now(); pointerDown.moved = false;
  });
  canvas.addEventListener('pointermove', function (ev) {
    if (pointerDown.t && (Math.abs(ev.clientX - pointerDown.x) > 5 || Math.abs(ev.clientY - pointerDown.y) > 5)) pointerDown.moved = true;
    updatePointer(ev);
    if (ev.pointerType === 'mouse' || ev.buttons === 0) {
      var n = pick();
      var id = n ? n.id : null;
      if (id !== hoveredId) {
        hoveredId = id;
        canvas.style.cursor = id ? 'pointer' : 'grab';
        nodes.forEach(function (node) { node.targetHoverScale = node.id === id ? 1.22 : 1; });
      }
    }
  });
  canvas.addEventListener('pointerup', function (ev) {
    if (pointerDown.t === 0) return;
    var dt = performance.now() - pointerDown.t;
    var moved = pointerDown.moved;
    pointerDown.t = 0;
    if (moved || dt > 650) return;
    updatePointer(ev);
    var n = pick();
    if (!n) {
      if (panelOpen) closePanel();
      if (selectedId) deselectAll();
      return;
    }
    if (!selectedId) { selectNode(n); return; }
    if (selectedId === n.id) {
      if (!panelOpen) openPanel(n);
      return;
    }
    selectNode(n, true);
    if (panelOpen) fillPanel(n);
  });
  canvas.addEventListener('pointerleave', function () {
    hoveredId = null;
    canvas.style.cursor = 'grab';
    nodes.forEach(function (node) { node.targetHoverScale = 1; });
  });

  window.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') {
      if (panelOpen) { closePanel(); }
      else if (selectedId) { deselectAll(); }
      else { el.searchInput.blur(); }
    }
  });

  el.infobarBtn.addEventListener('click', function () {
    if (selectedId && N[selectedId]) openPanel(N[selectedId]);
  });
  el.panelClose.addEventListener('click', function () { closePanel(); });
  document.getElementById('btnReset').addEventListener('click', resetView);

  /* ---------------------------------------------------------
     7. 搜索
     --------------------------------------------------------- */
  function buildSearchIndex() {
    var list = [];
    nodes.forEach(function (n) {
      var extra = (n.data.aliases || []).join(' ');
      var sub = n.type === 'person'
        ? (n.data.life || '').split('至')[0].trim() + ' · ' + (n.data.nation || '')
        : (n.data.period || '');
      list.push({ id: n.id, name: n.name, sub: sub, type: n.type, hay: (n.name + ' ' + extra + ' ' + sub).toLowerCase(), color: n.color });
    });
    return list;
  }
  var searchIndex = buildSearchIndex();

  function renderSearch(q) {
    q = (q || '').trim().toLowerCase();
    if (!q) { el.searchResults.classList.remove('open'); el.searchResults.innerHTML = ''; return; }
    var hits = searchIndex.filter(function (it) { return it.hay.indexOf(q) >= 0; }).slice(0, 9);
    el.searchResults.innerHTML = '';
    if (!hits.length) {
      var d = document.createElement('div'); d.className = 'sr-empty'; d.textContent = '没有找到匹配的节点';
      el.searchResults.appendChild(d);
    } else {
      hits.forEach(function (h) {
        var row = document.createElement('div'); row.className = 'sr-item';
        var dot = document.createElement('span'); dot.className = 'sr-dot'; dot.style.color = h.color;
        var kind = document.createElement('span'); kind.className = 'sr-kind'; kind.textContent = h.type === 'person' ? '人物' : '流派';
        var nm = document.createElement('span'); nm.className = 'sr-name'; nm.textContent = h.name;
        var sb = document.createElement('span'); sb.className = 'sr-sub'; sb.textContent = h.sub;
        row.appendChild(dot); row.appendChild(kind); row.appendChild(nm); row.appendChild(sb);
        row.addEventListener('click', function () { chooseSearch(h.id); });
        el.searchResults.appendChild(row);
      });
    }
    el.searchResults.classList.add('open');
  }
  function chooseSearch(id) {
    var n = N[id];
    if (!n) return;
    el.searchInput.value = n.name;
    el.search.classList.add('has-value');
    el.searchResults.classList.remove('open');
    el.searchInput.blur();
    selectNode(n, true);
    openPanel(n);
  }
  el.searchInput.addEventListener('input', function () {
    el.search.classList.toggle('has-value', !!el.searchInput.value);
    renderSearch(el.searchInput.value);
  });
  el.searchInput.addEventListener('focus', function () { if (el.searchInput.value) renderSearch(el.searchInput.value); });
  el.searchInput.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') {
      var first = el.searchResults.querySelector('.sr-item');
      if (first) first.click();
    }
  });
  el.searchClear.addEventListener('click', function () {
    el.searchInput.value = ''; el.search.classList.remove('has-value'); el.searchResults.classList.remove('open'); el.searchInput.focus();
  });
  document.addEventListener('pointerdown', function (ev) {
    if (!el.search.contains(ev.target)) el.searchResults.classList.remove('open');
  });

  /* ---------------------------------------------------------
     8. 渲染循环
     --------------------------------------------------------- */
  var clock = new THREE.Clock();
  var _right = new THREE.Vector3();
  var _desired = new THREE.Vector3();
  var frames = 0;

  function animate() {
    requestAnimationFrame(animate);
    var now = performance.now();
    var t = clock.getElapsedTime();

    // 星空 / 星尘
    starField.rotation.y = t * 0.01;
    starField.material.opacity = 0.7 + Math.sin(t * 0.12) * 0.08;
    dust.rotation.y = t * 0.02;
    dust.material.opacity = 0.07 + Math.sin(t * 0.3) * 0.02;

    // 流派星云
    for (var i = 0; i < schoolNodes.length; i++) {
      var s = schoolNodes[i];
      for (var c = 0; c < s.clouds.length; c++) {
        var cl = s.clouds[c];
        cl.obj.rotation.y = t * cl.speed;
        cl.obj.material.opacity = cl.base + Math.sin(t * cl.freq + cl.phase) * cl.amp;
      }
      var isSelS = s.id === selectedId, isHovS = s.id === hoveredId;
      var gs = isHovS ? 1.12 : (isSelS ? 1.08 : 1);
      s.glow1.scale.setScalar(4.8 * gs + Math.sin(t * 1.2) * 0.22);
      s.glow2.scale.setScalar((isSelS ? 1.9 : 2.2) * gs + Math.sin(t * 1.8) * 0.1);
      s.glow1.material.opacity = (isSelS ? 0.58 : 0.46) + Math.sin(t * 0.9 + i) * 0.05;
      s.ring.rotation.z += 0.004;
      s.ring2.rotation.z -= 0.002;
      s.glow1.material.rotation = t * 0.05;
    }

    // 人物恒星
    for (var j = 0; j < peopleNodes.length; j++) {
      var p = peopleNodes[j];
      var sel = p.id === selectedId;
      p.hoverScale += ((p.targetHoverScale || 1) - p.hoverScale) * 0.14;
      var hs = p.hoverScale;
      var pulse = 1 + Math.sin(t * 1.6 + j) * 0.06;
      p.glow1.scale.setScalar(1.9 * hs * pulse);
      p.glow2.scale.setScalar(0.95 * hs * pulse);
      p.glow1.material.opacity = (sel ? 0.55 : (p.id === hoveredId ? 0.42 : 0.32)) + Math.sin(t * 1.2 + (p.id.charCodeAt(0) || 1)) * 0.06;
      p.glow1.material.rotation = t * 0.04;
      p.core.scale.setScalar(hs);
      p.ring.rotation.z += 0.005 + (sel ? 0.02 : 0);
      p.ring.scale.setScalar(sel ? 1.25 + Math.sin(t * 3) * 0.08 : hs);
      p.ring.material.opacity = sel ? (0.55 + Math.sin(t * 3) * 0.25) : (p.id === hoveredId ? 0.45 : 0.3);
      for (var h = 0; h < p.halos.length; h++) {
        var hl = p.halos[h];
        hl.obj.rotation.y += 0.0015 * (h % 2 === 0 ? 1 : -1);
        hl.obj.material.opacity = hl.base + Math.sin(t * hl.freq + hl.phase) * hl.amp;
      }
    }

    // 连线
    updateEdgeGeometry();

    // 流光粒子
    for (var f = 0; f < flowPool.length; f++) {
      var fm = flowPool[f];
      if (!fm.visible) continue;
      var e = fm.userData.edge;
      if (!e) { fm.visible = false; continue; }
      var k = ((now - selectedAt) / 1800 + fm.userData.phase) % 1;
      fm.position.set(
        e.a.pos.x + (e.b.pos.x - e.a.pos.x) * k,
        e.a.pos.y + (e.b.pos.y - e.a.pos.y) * k,
        e.a.pos.z + (e.b.pos.z - e.a.pos.z) * k
      );
      var sc = 0.8 + 0.5 * Math.sin(k * Math.PI);
      fm.scale.setScalar(sc);
    }

    // 相机动画
    if (introCam) {
      var ik = Math.min(1, (now - introCam.start) / introCam.dur);
      var ie = easeOutCubic(ik);
      camera.position.lerpVectors(introCam.from, introCam.to, ie);
      if (ik >= 1) introCam = null;
    } else if (camAnim) {
      var ak = Math.min(1, (now - camAnim.start) / camAnim.dur);
      var ae = camAnim.ease(ak);
      camera.position.lerpVectors(camAnim.fp, camAnim.tp, ae);
      controls.target.lerpVectors(camAnim.ft, camAnim.tt, ae);
      if (ak >= 1) { var cb = camAnim.done; camAnim = null; if (cb) cb(); }
    } else if (selectedId) {
      var node = N[selectedId];
      _desired.copy(node.pos);
      if (panelOpen) {
        _right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
        _desired.addScaledVector(_right, 1.45);
      }
      controls.target.lerp(_desired, 0.06);
    } else {
      controls.target.lerp(new THREE.Vector3(0, 0, 0), 0.03);
    }

    controls.update();
    renderer.render(scene, camera);

    frames++;
    if (frames === 2) finishLoading();
  }

  function finishLoading() {
    var title = document.getElementById('loadingTitle');
    var sub = document.getElementById('loadingSub');
    var dots = document.querySelector('.loading-dots');
    el.loading.classList.add('hidden');
    setTimeout(function () { el.loading.style.display = 'none'; }, 500);
    // 镜头推近开场
    introCam = { from: camera.position.clone(), to: new THREE.Vector3(0, 28, 62), start: performance.now(), dur: 2600 };
    setTimeout(function () { if (!selectedId) el.hint.classList.add('fade'); }, 9000);
  }

  window.addEventListener('resize', function () {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  });

  // 加载页文字依次显现（复刻 FoldNeb：200/800/1400ms）
  setTimeout(function () { document.getElementById('loadingTitle').classList.add('show'); }, 200);
  setTimeout(function () {
    document.getElementById('loadingSub').classList.add('show');
    document.querySelector('.loading-dots').classList.add('show');
  }, 700);

  // 暴露少量调试接口
  window.__atlas = {
    data: DATA, nodes: N, select: function (id) { if (N[id]) { selectNode(N[id], true); } },
    open: function (id) { var n = N[id]; if (n) { selectNode(n, true); openPanel(n); } },
    reset: resetView,
    screenOf: function (id) {
      var n = N[id]; if (!n) return null;
      camera.updateMatrixWorld();
      var v = n.pos.clone().project(camera);
      return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
    },
    state: function () { return { selected: selectedId, panelOpen: panelOpen, hovered: hoveredId }; }
  };

  function syncUrl() {
    try {
      var base = location.pathname;
      var url = selectedId
        ? base + '?star=' + encodeURIComponent(selectedId) + (panelOpen ? '&open=1' : '')
        : base;
      history.replaceState(null, '', url);
    } catch (e) { /* file:// 或隐私模式下忽略 */ }
  }
  var _openPanel = openPanel, _closePanel = closePanel, _selectNode = selectNode;
  openPanel = function (node) { _openPanel(node); syncUrl(); };
  closePanel = function (silent) { _closePanel(silent); syncUrl(); };
  selectNode = function (node, focus) { _selectNode(node, focus); syncUrl(); };

  // 深链：?star=安藤忠雄&open=1
  (function deepLink() {
    try {
      var q = new URLSearchParams(location.search);
      var name = q.get('star');
      if (name && N[name]) {
        setTimeout(function () {
          selectNode(N[name], true);
          if (q.get('open') === '1') openPanel(N[name]);
        }, 500);
      }
    } catch (e) { }
  })();

  // 关闭色调映射对自发光材质的影响，保持霓虹色（星光不被 ACES 洗白）
  scene.traverse(function (o) {
    if (o.material && 'toneMapped' in o.material) o.material.toneMapped = false;
  });

  // 首帧前给一次初始边状态
  refreshUI();
  animate();
})();
