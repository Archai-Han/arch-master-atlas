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
  // 场景比例：本站布局约是 FoldNeb 的 1.6 倍，光效尺寸按比例同步放大
  var VS = 1.6;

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
  // 星云名称悬停放大后的统一高度（世界单位），放大前各星云保持各自基础尺寸
  var SCHOOL_HOVER_H = 2.6;
  var SCHOOL_BASE_H = 1.22;
  // 人物名称：悬停时同样放大到统一的固定高度，未悬停保持基础尺寸
  var PERSON_BASE_H = 0.44;
  var PERSON_HOVER_H = 1.0;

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
  // 同流派下的恒星做轻微色相 / 明度扰动，让星团色彩更有层次
  function varyColor(hex, seed) {
    var c = new THREE.Color(hex), hsl = {};
    c.getHSL(hsl);
    var dh = ((seed % 5) - 2) * 0.014;
    var dl = ((seed % 3) - 1) * 0.055;
    var ds = ((seed % 4) - 1.5) * 0.05;
    c.setHSL((hsl.h + dh + 1) % 1, clamp(hsl.s + ds, 0, 1), clamp(hsl.l + dl + 0.03, 0, 0.93));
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
      starColor: color,
      lanternColor: lighten(color, .35),
      deg: degree[s.id] || 0,
      index: i,
      pos: new THREE.Vector3(), anchor: new THREE.Vector3()
    };
    N[s.id] = node; nodes.push(node); schoolNodes.push(node);
  });

  var personIndex = 0;
  DATA.people.forEach(function (p) {
    var primary = (p.schools || []).find(function (x) { return N[x] && N[x].type === 'school'; }) || null;
    var color = primary ? N[primary].color : '#BCD2FF';
    var node = {
      id: p.id, type: 'person', name: p.name, data: p, color: color,
      starColor: varyColor(color, personIndex),
      lanternColor: lighten(color, .2),
      primary: primary,
      deg: degree[p.id] || 0,
      index: personIndex,
      pos: new THREE.Vector3(), anchor: new THREE.Vector3()
    };
    personIndex++;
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
  scene.fog = new THREE.Fog('#000010', 60, 200);

  var camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 420);
  camera.position.set(0, 38, 96);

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

  // 灯光（复刻 FoldNeb Z6）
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
  // 星芒光晕贴图：复刻 E6（径向光晕 + 白色核 + 横向光条 + 纵向光条，形成十字星芒）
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
    g.addColorStop(0.6, 'rgba(' + Math.floor(c.r * 128) + ',' + Math.floor(c.g * 128) + ',' + Math.floor(c.b * 128) + ',0.15)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    g = x.createRadialGradient(cx, cy, 0, cx, cy, r * 0.2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.1, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.3, 'rgba(' + R + ',' + G + ',' + B + ',0.7)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    x.globalCompositeOperation = 'lighter';
    // 横向光条
    var lg = x.createLinearGradient(0, cy, 128, cy);
    lg.addColorStop(0, 'rgba(255,255,255,0)');
    lg.addColorStop(0.35, 'rgba(255,255,255,0.5)');
    lg.addColorStop(0.5, 'rgba(255,255,255,0.8)');
    lg.addColorStop(0.65, 'rgba(255,255,255,0.5)');
    lg.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = lg; x.fillRect(cx - r * 0.7, cy - 1.5, r * 1.4, 3);
    // 纵向光条
    var vg = x.createLinearGradient(0, 0, 0, 128);
    vg.addColorStop(0, 'rgba(255,255,255,0)');
    vg.addColorStop(0.35, 'rgba(255,255,255,0.5)');
    vg.addColorStop(0.5, 'rgba(255,255,255,0.8)');
    vg.addColorStop(0.65, 'rgba(255,255,255,0.5)');
    vg.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = vg; x.fillRect(cx - 1.5, cy - r * 0.7, 3, r * 1.4);
    x.globalCompositeOperation = 'source-over';
    var tex = new THREE.CanvasTexture(cv);
    tex.needsUpdate = true;
    glowCache[color] = tex;
    return tex;
  }

  // 柔光圆点贴图：给粒子云 / 尘埃 / 轨道光尘用，避免放大后出现方形点
  var _softDotTex = null;
  function softDotTexture() {
    if (_softDotTex) return _softDotTex;
    var cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
    var x = cv.getContext('2d');
    var g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.65)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.14)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    _softDotTex = new THREE.CanvasTexture(cv);
    _softDotTex.needsUpdate = true;
    return _softDotTex;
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
    mat.toneMapped = false;
    var sp = new THREE.Sprite(mat);
    var aspect = w / h;
    sp.scale.set(aspect * worldHeight, worldHeight, 1);
    sp.userData.aspect = aspect;
    sp.userData.h = worldHeight;
    return sp;
  }

  // 光晕粒子壳：复刻 u_（人物恒星的三层粒子晕）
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
      size: psize * 1.35, map: softDotTexture(), vertexColors: true, transparent: true, opacity: 0.3,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    return new THREE.Points(geo, mat);
  }

  // 星云环带粒子：复刻 O6 的 x()，提高亮度与密度，让星云光效更明显
  function ringCloud(color, count, rMin, rMax, tint, psize, opt) {
    opt = opt || {};
    var pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    var g = new THREE.Color(color), w = new THREE.Color('#ffffff');
    var spreadK = opt.spread == null ? 0.2 : opt.spread;
    var white = opt.white == null ? 0.04 : opt.white;
    var bright = opt.bright == null ? 1 : opt.bright;
    for (var i = 0; i < count; i++) {
      var ang = Math.random() * Math.PI * 2;
      var r = rMin + Math.random() * (rMax - rMin);
      var spread = (rMax - rMin) * spreadK;
      pos[i * 3] = Math.cos(ang) * r + (Math.random() - 0.5) * 0.3;
      pos[i * 3 + 1] = (Math.random() - 0.5) * spread;
      pos[i * 3 + 2] = Math.sin(ang) * r + (Math.random() - 0.5) * 0.3;
      var O = (r - rMin) / Math.max(rMax - rMin, 0.01);
      var k = (Math.random() - 0.5) * 0.15;
      var b = bright * (0.72 + Math.random() * 0.5) * (1 - O * 0.42);
      var t = tint * (1 - O * 0.45) + 0.06;
      var mix = Math.random() < white ? (0.45 + Math.random() * 0.5) : 0;
      col[i * 3] = Math.min(1, g.r * t * b * (1 - mix) + w.r * mix + k);
      col[i * 3 + 1] = Math.min(1, g.g * t * b * (1 - mix) + w.g * mix + k * 0.5);
      col[i * 3 + 2] = Math.min(1, g.b * t * b * (1 - mix) + w.b * mix + k * 0.3);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    var mat = new THREE.PointsMaterial({
      size: psize * 1.35, map: softDotTexture(), vertexColors: true, transparent: true,
      opacity: opt.opacity == null ? 0.55 : opt.opacity,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false
    });
    return new THREE.Points(geo, mat);
  }

  // 星云周围星屑：围绕整朵星云的三维球壳微粒（比环带更疏、更亮，用于闪烁与外围晕）
  function nebulaMotes(color, count, rMin, rMax, psize, opt) {
    opt = opt || {};
    var pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    var g = new THREE.Color(color), w = new THREE.Color('#ffffff');
    var squash = opt.squash == null ? 0.58 : opt.squash;
    var bright = opt.bright == null ? 1 : opt.bright;
    var white = opt.white == null ? 0.18 : opt.white;
    for (var i = 0; i < count; i++) {
      var th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      var r = rMin + Math.pow(Math.random(), 0.7) * (rMax - rMin);
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * r;
      pos[i * 3 + 1] = Math.cos(ph) * r * squash;
      pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r;
      var mix = Math.random() < white ? (0.5 + Math.random() * 0.5) : 0;
      var b = bright * (0.62 + Math.random() * 0.5);
      col[i * 3] = Math.min(1, g.r * b * (1 - mix) + w.r * mix);
      col[i * 3 + 1] = Math.min(1, g.g * b * (1 - mix) + w.g * mix);
      col[i * 3 + 2] = Math.min(1, g.b * b * (1 - mix) + w.b * mix);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    var mat = new THREE.PointsMaterial({
      size: psize * 1.35, map: softDotTexture(), vertexColors: true, transparent: true,
      opacity: opt.opacity == null ? 0.45 : opt.opacity,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false
    });
    return new THREE.Points(geo, mat);
  }

  // 星云尘埃球：复刻 T6（每个流派暗色尘埃，随星云呼吸；已加密加亮）
  function districtDust(color, radius) {
    var count = 900;
    var pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    var d = new THREE.Color(color);
    for (var i = 0; i < count; i++) {
      var g = Math.random() * Math.PI * 2, x = Math.acos(2 * Math.random() - 1);
      var b = radius * (0.15 + Math.pow(Math.random(), 0.85) * 1.65);
      pos[i * 3] = Math.sin(x) * Math.cos(g) * b;
      pos[i * 3 + 1] = Math.sin(x) * Math.sin(g) * b * 0.5;
      pos[i * 3 + 2] = Math.cos(x) * b;
      var S = Math.random() * 0.5;
      var db = 0.34 * (1 - S);
      col[i * 3] = Math.min(1, d.r * db);
      col[i * 3 + 1] = Math.min(1, d.g * db);
      col[i * 3 + 2] = Math.min(1, d.b * db);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    var mat = new THREE.PointsMaterial({
      size: 0.15, map: softDotTexture(), vertexColors: true, transparent: true, opacity: 0.15,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false
    });
    return new THREE.Points(geo, mat);
  }

  /* ---------- 3.4 流派：星云（粒子环带 + 尘埃 + 核心 + 标题星） ---------- */
  schoolNodes.forEach(function (node) {
    var grp = new THREE.Group();
    grp.position.copy(node.pos);
    var color = node.color;
    var radius = 3.2 + (schoolCount[node.id] || 1) * 0.17;

    // 大团柔光：给星云垫一层可见的气体光晕，让星云本体与粒子更醒目
    var haloWide = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDotTexture(), color: lighten(color, .12), transparent: true, opacity: 0.17, blending: THREE.AdditiveBlending, depthWrite: false }));
    haloWide.material.toneMapped = false;
    haloWide.scale.set(radius * 3.4, radius * 2.5, 1);
    grp.add(haloWide);
    var haloInner = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDotTexture(), color: lighten(color, .3), transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false }));
    haloInner.material.toneMapped = false;
    haloInner.scale.set(radius * 1.75, radius * 1.35, 1);
    grp.add(haloInner);

    // 多层环带粒子 + 星屑 + 外围微尘：加密并提亮（760 / 1000 / 900 / 340 / 520）
    var core = ringCloud(color, 760, 0.18, radius * 0.5, 1.0, 0.2, { opacity: 0.62, white: 0.05 });
    var mid = ringCloud(color, 1000, radius * 0.3, radius * 0.85, 0.72, 0.15, { opacity: 0.44, white: 0.05 });
    var outer = ringCloud(color, 900, radius * 0.6, radius * 1.25, 0.42, 0.12, { opacity: 0.28, white: 0.06, spread: 0.3 });
    var sparks = ringCloud(color, 340, radius * 0.35, radius * 1.3, 0.9, 0.32, { opacity: 0.78, white: 0.55, spread: 0.55 });
    var aura = nebulaMotes(color, 520, radius * 0.95, radius * 2.2, 0.19, { opacity: 0.34, white: 0.22, bright: 0.95 });
    grp.add(core); grp.add(mid); grp.add(outer); grp.add(sparks); grp.add(aura);

    // 星云尘埃（T6：900 颗，半径 .15—1.8 倍）
    var dustPts = districtDust(color, radius);
    grp.add(dustPts);

    // 核心大星：光晕 + 亮核 + 光环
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
      worldHeight: SCHOOL_BASE_H, weight: 700,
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

    // 命中球（放大到 2.3，悬停星云更易触发）
    var hit = new THREE.Mesh(new THREE.SphereGeometry(2.3, 14, 14), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    hit.userData.nodeId = node.id;
    grp.add(hit);

    node.group = grp;
    node.hit = hit;
    node.core = coreMesh;
    node.glow1 = glow1; node.glow2 = glow2;
    node.ring = ring; node.ring2 = ring2;
    node.label = label;
    node.kicker = kicker;
    node.dustPts = dustPts;
    node.haloWide = haloWide; node.haloInner = haloInner;
    node.auraW = radius * 3.4; node.auraH = radius * 2.5;
    node.labelBaseH = SCHOOL_BASE_H;
    node.labelH = SCHOOL_BASE_H;
    node.labelAspect = label.userData.aspect;
    node.clouds = [
      { obj: core, speed: 0.02, base: 0.62, amp: 0.1, freq: 0.6, phase: node.pos.x },
      { obj: mid, speed: -0.016, base: 0.44, amp: 0.08, freq: 0.45, phase: node.pos.z },
      { obj: outer, speed: 0.01, base: 0.28, amp: 0.065, freq: 0.35, phase: node.pos.x + node.pos.z },
      { obj: sparks, speed: -0.028, base: 0.78, amp: 0.2, freq: 1.25, phase: node.pos.z * 2.1 },
      { obj: aura, speed: 0.006, base: 0.34, amp: 0.1, freq: 0.5, phase: node.pos.x * 1.7 }
    ];
    node.baseGlow = 0.55;
    scene.add(grp);
  });

  /* ---------- 3.5 人物：恒星（复刻 SC + A6 + U6） ---------- */
  peopleNodes.forEach(function (node) {
    var grp = new THREE.Group();
    grp.position.copy(node.pos);
    var color = node.starColor;
    var X = 1;

    // 星芒：内星芒（0.9）+ 外星芒（1.6），同一张十字星芒贴图
    var flareTex = glowTexture(color);
    var flareInner = new THREE.Sprite(new THREE.SpriteMaterial({ map: flareTex, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    flareInner.scale.set(0.9 * VS, 0.9 * VS, 1);
    grp.add(flareInner);
    var flareOuter = new THREE.Sprite(new THREE.SpriteMaterial({ map: flareTex, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false }));
    flareOuter.scale.set(1.6 * VS, 1.6 * VS, 1);
    grp.add(flareOuter);

    // 彩色细环（.35—.42，随状态缩放）
    var ring = new THREE.Mesh(
      new THREE.RingGeometry(0.35 * VS, 0.42 * VS, 64),
      new THREE.MeshBasicMaterial({ color: color, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.3 })
    );
    ring.rotation.x = Math.PI / 2;
    grp.add(ring);

    // 选中金环（.55—.62，仅选中时显示）
    var goldRing = new THREE.Mesh(
      new THREE.RingGeometry(0.55 * VS, 0.62 * VS, 64),
      new THREE.MeshBasicMaterial({ color: '#FFD700', side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.15 })
    );
    goldRing.rotation.x = Math.PI / 2;
    goldRing.visible = false;
    grp.add(goldRing);

    // 三层粒子晕（复刻 A6：700 / 500 / 300，l = .6 + influence/10）
    var influence = clamp(3 + node.deg * 0.32, 3, 9);
    var l = (0.6 + influence / 10) * VS;
    var haloGrp = new THREE.Group();
    var h1 = haloShell(color, 700, 0.5 * l, 2.5 * l, 0.75, 0.05 * l);
    var h2 = haloShell(color, 500, 1.5 * l, 4.0 * l, 0.4, 0.035 * l);
    var h3 = haloShell(color, 300, 3.0 * l, 6.0 * l, 0.2, 0.045 * l);
    h1.material.opacity = 0.3; h2.material.opacity = 0.15; h3.material.opacity = 0.08;
    haloGrp.add(h1); haloGrp.add(h2); haloGrp.add(h3);
    grp.add(haloGrp);

    // 环绕光尘（复刻 U6：12 颗随星环绕的微粒）
    var motesCount = 12;
    var motesArr = new Float32Array(motesCount * 3);
    for (var q = 0; q < motesCount; q++) {
      var ang0 = q / motesCount * Math.PI * 2;
      var dd0 = 0.5 + Math.random() * 0.4;
      motesArr[q * 3] = Math.cos(ang0) * dd0 * VS;
      motesArr[q * 3 + 1] = (0.1 + Math.random() * 0.5) * VS;
      motesArr[q * 3 + 2] = Math.sin(ang0) * dd0 * VS;
    }
    var motesGeo = new THREE.BufferGeometry();
    motesGeo.setAttribute('position', new THREE.BufferAttribute(motesArr, 3));
    var motes = new THREE.Points(motesGeo, new THREE.PointsMaterial({
      size: 0.06 * VS, map: softDotTexture(), color: color, transparent: true, opacity: 0.5,
      sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    grp.add(motes);

    var label = textSprite(node.name, {
      fontSize: 64, color: '#e8f0ff', outlineWidth: 3, outlineColor: '#000000',
      worldHeight: PERSON_BASE_H, weight: 600
    });
    label.position.set(0, 1.12, 0);
    grp.add(label);

    var hit = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 12), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    hit.userData.nodeId = node.id;
    grp.add(hit);

    node.group = grp;
    node.hit = hit;
    node.flareInner = flareInner;
    node.flareOuter = flareOuter;
    node.ring = ring;
    node.goldRing = goldRing;
    node.haloGrp = haloGrp;
    node.halos = [
      { obj: h1, base: 0.3, amp: 0.06, freq: 1.2, phase: (node.id.charCodeAt(0) || 65) },
      { obj: h2, base: 0.15, amp: 0.04, freq: 0.8, phase: (node.id.charCodeAt(2) || 65) },
      { obj: h3, base: 0.08, amp: 0.03, freq: 0.5, phase: 1.7 }
    ];
    node.motes = motes;
    node.motesArr = motesArr;
    node.motesGeo = motesGeo;
    node.motePhase = (node.index * 2.399) % (Math.PI * 2);
    node.label = label;
    node.labelBaseH = PERSON_BASE_H;
    node.labelH = PERSON_BASE_H;
    node.labelAspect = label.userData.aspect;
    // 状态平滑量：F 内星芒缩放 / G 内星芒透明度 / O 细环缩放 / k 细环透明度 / z 外星芒透明度
    node.s = { F: 1, G: 0.8, O: 1, k: 0.3, z: 0.2 };
    node.baseGlow = 0.32;
    scene.add(grp);
  });

  /* ---------- 3.5b 中心核心：星河之心（复刻 q6 的发光球体 / 双环 / 粒子云） ---------- */
  var coreCenter = (function () {
    var g = new THREE.Group();
    var gold = '#FFD700';
    var outer = new THREE.Mesh(
      new THREE.SphereGeometry(0.5 * VS, 24, 24),
      new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    g.add(outer);
    var coreMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: gold, emissiveIntensity: 1.0, toneMapped: false });
    var core = new THREE.Mesh(new THREE.SphereGeometry(0.3 * VS, 32, 32), coreMat);
    g.add(core);
    var pl = new THREE.PointLight(gold, 2, 6 * VS * 2, 2);
    core.add(pl);
    var tor1 = new THREE.Mesh(
      new THREE.TorusGeometry(0.55 * VS, 0.025 * VS, 16, 64),
      new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    tor1.rotation.x = Math.PI / 2;
    g.add(tor1);
    var tor2 = new THREE.Mesh(
      new THREE.TorusGeometry(0.85 * VS, 0.015 * VS, 16, 64),
      new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    tor2.rotation.x = Math.PI / 2;
    g.add(tor2);
    var n = 120;
    var pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    var c = new THREE.Color(gold);
    for (var i = 0; i < n; i++) {
      var th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1), r = (0.8 + Math.random() * 1.5) * VS;
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * r;
      pos[i * 3 + 1] = Math.sin(ph) * Math.sin(th) * r * 0.7;
      pos[i * 3 + 2] = Math.cos(ph) * r;
      var k = 0.3 + Math.random() * 0.7;
      col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    var pts = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.085 * VS, map: softDotTexture(), vertexColors: true, transparent: true, opacity: 0.4,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    }));
    g.add(pts);
    var halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(gold), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.set(6.4, 6.4, 1);
    g.add(halo);
    scene.add(g);
    return { group: g, core: core, outer: outer, tor1: tor1, tor2: tor2, pts: pts, halo: halo };
  })();

  var hitList = nodes.map(function (n) { return n.hit; });

  /* ---------- 3.6 连线（复刻 R6：细芯 + 柔光晕两层圆柱，源色着色） ---------- */
  var cylGeoCache = {};
  function getCylGeo(r) {
    var key = r.toFixed(3);
    if (!cylGeoCache[key]) cylGeoCache[key] = new THREE.CylinderGeometry(r, r, 1, 8, 1, true);
    return cylGeoCache[key];
  }
  var EDGE_CORE_R = 0.01 * VS;
  var EDGE_GLOW_R = 0.03 * VS;

  DATA.edges.forEach(function (e) {
    var a = N[e.s], b = N[e.t];
    if (!a || !b) return;
    var color = a.starColor || a.color;

    var coreMesh = new THREE.Mesh(getCylGeo(EDGE_CORE_R), new THREE.MeshBasicMaterial({
      color: color, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.NormalBlending
    }));
    var glowMesh = new THREE.Mesh(getCylGeo(EDGE_GLOW_R), new THREE.MeshBasicMaterial({
      color: color, transparent: true, opacity: 0.06, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    coreMesh.frustumCulled = false;
    glowMesh.frustumCulled = false;
    scene.add(coreMesh); scene.add(glowMesh);

    var rec = {
      a: a, b: b, k: e.k, color: color,
      core: coreMesh, glow: glowMesh,
      f: 1,         // 选中 / 关联状态下的亮度系数（平滑）
      gs: 1         // 光晕层粗细系数（平滑）
    };
    a.edges = a.edges || []; a.edges.push(rec);
    b.edges = b.edges || []; b.edges.push(rec);
    edges.push(rec);
  });

  // 连线流光粒子（复刻 Ab：1800ms 一圈，颜色取连线源色）
  var flowGeo = new THREE.SphereGeometry(0.05 * VS, 10, 10);
  var flowPool = [];
  function getFlow() {
    for (var i = 0; i < flowPool.length; i++) if (!flowPool[i].visible) return flowPool[i];
    var m = new THREE.Mesh(flowGeo, new THREE.MeshBasicMaterial({ color: '#FFD700', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.userData.birth = 0;
    scene.add(m); flowPool.push(m);
    return m;
  }
  function clearFlows() { flowPool.forEach(function (m) { m.visible = false; }); }

  var _dir = new THREE.Vector3(), _mid = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _q = new THREE.Quaternion();

  /* ---------------------------------------------------------
     4. 交互状态与相机动画
     --------------------------------------------------------- */
  var selectedId = null, hoveredId = null, hoverSet = null, panelOpen = false;
  var camAnim = null;
  var introCam = null;
  var fitHold = false;   // 自动取景完成后冻结相机，避免视角继续漂移
  var selectedAt = 0;
  var catalogCollapsed = false;
  try { if (localStorage.getItem('arch_atlas_catalog') === '1') catalogCollapsed = true; } catch (e) { }
  if (window.innerWidth <= 900) catalogCollapsed = true;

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
    toast: document.getElementById('toast'),
    catalog: document.getElementById('catalog'),
    catList: document.getElementById('catList'),
    catCollapse: document.getElementById('catCollapse'),
    catOpen: document.getElementById('catOpen'),
    catTabs: document.getElementById('catTabs'),
    tabPeopleN: document.getElementById('tabPeopleN'),
    tabSchoolsN: document.getElementById('tabSchoolsN')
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

  // 节点当前视觉状态：selected / hovered / neighbor / dimmed / normal
  function nodeState(n) {
    if (n.id === selectedId) return 'selected';
    if (n.id === hoveredId) return 'hovered';
    if (hoverSet) return hoverSet[n.id] ? 'neighbor' : 'dimmed';
    if (selectedId) return areConnected(selectedId, n.id) ? 'neighbor' : 'dimmed';
    return 'normal';
  }

  function refreshUI() {
    var node = selectedId ? N[selectedId] : null;
    // 流光
    clearFlows();
    if (node) {
      selectedAt = performance.now();
      var related = edges.filter(function (e) { return e.a.id === node.id || e.b.id === node.id; });
      related.slice(0, 64).forEach(function (e, i) {
        var m = getFlow();
        m.visible = true;
        m.material.color.set(e.color);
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
    updateCatalog();
  }

  // 邻接判断
  var adj = {};
  edges.forEach(function (e) {
    (adj[e.a.id] = adj[e.a.id] || {})[e.b.id] = true;
    (adj[e.b.id] = adj[e.b.id] || {})[e.a.id] = true;
  });
  function areConnected(a, b) { return !!(adj[a] && adj[a][b]); }

  function setHover(id) {
    if (hoveredId === id) return;
    hoveredId = id;
    hoverSet = null;
    if (id) {
      hoverSet = {};
      hoverSet[id] = true;
      if (adj[id]) Object.keys(adj[id]).forEach(function (k) { hoverSet[k] = true; });
      canvas.style.cursor = 'pointer';
    } else {
      canvas.style.cursor = 'grab';
    }
    markCatalogHover(id);
  }

  function animateCamera(toPos, toTarget, dur, ease, done) {
    camAnim = {
      fp: camera.position.clone(), tp: toPos.clone(),
      ft: controls.target.clone(), tt: toTarget.clone(),
      start: performance.now(), dur: dur || 1200, ease: ease || easeInOutCubic, done: done || null
    };
    selectedAt = performance.now();
  }

  // 点击星体时：把该星体与所有与它直接相连的星体一起框进可见区域
  var lastFitPanel = false;
  var _fitCam = new THREE.PerspectiveCamera(50, 1, 0.1, 600);
  var _fitV = new THREE.Vector3();
  var _fitCenter = new THREE.Vector3();
  var _fitDir = new THREE.Vector3();
  function relatedIds(node) {
    var ids = [node.id];
    if (adj[node.id]) {
      Object.keys(adj[node.id]).forEach(function (id) { if (N[id]) ids.push(id); });
    }
    return ids;
  }
  // 在给定朝向与视口留白下，用二分法求「刚好框住全部点」的相机距离
  function fitDistance(pts, center, dir, willPanel) {
    var w = window.innerWidth, h = window.innerHeight;
    var sbW = 0, pnW = 0;
    if (w > 900) {
      if (!catalogCollapsed) sbW = 276;
      if (willPanel) pnW = 452;
    }
    var vx = (pnW - sbW) / 2;
    _fitCam.fov = camera.fov;
    _fitCam.setViewOffset(w, h, vx, 0, w, h);
    var xLim = Math.max(0.12, (w - sbW - pnW) / w) * 0.88;
    var yLim = Math.max(0.12, (h - 150) / h) * 0.92;
    function fits(d) {
      _fitCam.position.copy(center).addScaledVector(dir, d);
      _fitCam.up.set(0, 1, 0);
      _fitCam.lookAt(center);
      _fitCam.updateMatrixWorld(true);
      for (var i = 0; i < pts.length; i++) {
        _fitV.copy(pts[i]).project(_fitCam);
        if (_fitV.z < -1 || _fitV.z > 1) return false;
        if (Math.abs(_fitV.x) > xLim || Math.abs(_fitV.y) > yLim) return false;
      }
      return true;
    }
    var lo = 2, hi = 160;
    if (fits(lo)) return lo;
    for (var it = 0; it < 26; it++) {
      var mid = (lo + hi) * 0.5;
      if (fits(mid)) hi = mid; else lo = mid;
    }
    return hi;
  }
  function focusNode(node, opts) {
    var willPanel = panelOpen || !!(opts && opts.panel);
    var ids = relatedIds(node);
    // 包围盒中心 + 各星体的可见范围（星芒 / 名称）一并纳入取景
    var minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    ids.forEach(function (id) {
      var p = N[id].pos;
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
    });
    _fitCenter.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    _fitDir.subVectors(camera.position, _fitCenter);
    if (_fitDir.lengthSq() < 0.0001) _fitDir.set(0.2, 0.45, 1);
    _fitDir.normalize();
    var pts = [];
    ids.forEach(function (id) {
      var n = N[id], p = n.pos;
      var isSchool = n.type === 'school';
      var r = isSchool ? 4.6 : 1.5;
      var top = isSchool ? 3.4 : 1.9;
      pts.push(new THREE.Vector3(p.x + r, p.y, p.z), new THREE.Vector3(p.x - r, p.y, p.z));
      pts.push(new THREE.Vector3(p.x, p.y, p.z + r), new THREE.Vector3(p.x, p.y, p.z - r));
      pts.push(new THREE.Vector3(p.x, p.y + top, p.z), new THREE.Vector3(p.x, p.y - r, p.z));
    });
    var dist = fitDistance(pts, _fitCenter, _fitDir, willPanel);
    var minD = node.type === 'school' ? 13 : 6.5;
    if (dist < minD) dist = minD;
    if (dist > 150) dist = 150;
    var dest = _fitCenter.clone().addScaledVector(_fitDir, dist);
    lastFitPanel = willPanel;
    fitHold = true;
    animateCamera(dest, _fitCenter.clone(), 1300, easeInOutCubic, function () {
      // 动画结束后把控制器阻尼残留清掉，并把目标钉死在取景中心
      controls.target.copy(_fitCenter);
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = true;
    });
  }

  function resetView() {
    closePanel(true);
    selectedId = null;
    fitHold = false;
    setHover(null);
    refreshUI();
    syncUrl();
    if (el.searchInput) { el.searchInput.value = ''; el.search.classList.remove('has-value'); el.searchResults.classList.remove('open'); }
    animateCamera(new THREE.Vector3(0, 31, 70), new THREE.Vector3(0, 0, 0), 1400, easeInOutCubic, function () {
      controls.autoRotate = true;
    });
  }

  function selectNode(node, focus, opts) {
    selectedId = node.id;
    refreshUI();
    if (focus !== false) focusNode(node, opts);
  }

  function deselectAll() {
    selectedId = null;
    camAnim = null;
    fitHold = false;
    refreshUI();
    syncUrl();
    controls.autoRotate = true;
    // 若当前贴近某颗星，缓缓退回全景
    if (camera.position.length() < 26) {
      animateCamera(new THREE.Vector3(0, 31, 70), new THREE.Vector3(0, 0, 0), 1300, easeInOutCubic);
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
    // 面板打开后可见区域变窄，重新取景以框住选中星体及其关联星体
    if (selectedId === node.id && !lastFitPanel) focusNode(node);
  }

  function closePanel(silent) {
    panelOpen = false;
    el.panel.classList.remove('open');
    el.panel.setAttribute('aria-hidden', 'true');
    if (!silent && selectedId) {
      refreshUI();
      focusNode(N[selectedId]);
    }
  }

  function jumpTo(name) {
    var node = N[name];
    if (!node) { showToast('「' + name + '」未纳入本站图谱'); return; }
    selectNode(node, true, { panel: panelOpen });
    if (panelOpen) {
      fillPanel(node);
      el.panelContent.scrollTop = 0;
    }
  }

  /* ---------------------------------------------------------
     6. 左侧目录栏：建筑大师 / 流派 两个独立页签
     --------------------------------------------------------- */
  var catSections = {};    // 'people' | 'schools' -> { sec, inner, open }
  var catPersonRows = {};  // 人物 id -> 「建筑大师」页签中的行
  var schoolGroups = {};   // 流派 id -> { group, row, body, inner, open, persons }
  var schoolPersonRows = {}; // 人物 id -> 「流派」页签里所属各流派的行（一人可属多个流派）
  var catTab = 'schools';  // 当前页签：schools | people（默认流派）

  function setSectionOpen(key, open) {
    var sec = catSections[key];
    if (!sec) return;
    sec.open = open == null ? !sec.open : !!open;
    sec.sec.classList.toggle('open', sec.open);
    sec.sec.style.maxHeight = sec.open ? (sec.inner.scrollHeight + 'px') : '0px';
  }

  function refreshGroupHeights() {
    Object.keys(catSections).forEach(function (k) {
      var sec = catSections[k];
      if (sec.open) {
        sec.inner.style.minHeight = '0';
        sec.sec.style.maxHeight = sec.inner.scrollHeight + 'px';
      }
    });
  }

  function setSchoolGroupOpen(id, open) {
    var g = schoolGroups[id];
    if (!g) return;
    g.open = open == null ? !g.open : !!open;
    g.group.classList.toggle('open', g.open);
    g.body.style.maxHeight = g.open ? (g.inner.scrollHeight + 'px') : '0px';
    updateSchoolFoldLabel();
  }

  function refreshSchoolHeights() {
    Object.keys(schoolGroups).forEach(function (id) {
      var g = schoolGroups[id];
      if (g.open) {
        g.inner.style.minHeight = '0';
        g.body.style.maxHeight = g.inner.scrollHeight + 'px';
      }
    });
  }

  function updateSchoolFoldLabel() {
    if (!el.catSchoolFoldAll) return;
    var ids = Object.keys(schoolGroups);
    var allOpen = ids.length > 0 && ids.every(function (id) { return schoolGroups[id].open; });
    el.catSchoolFoldAll.textContent = allOpen ? '收起全部' : '展开全部';
  }

  // 把目录行滚到可见位置：直接算 scrollTop；在展开动画/字体加载/首帧延迟后反复校正
  function scrollCatRow(row) {
    if (!row || !el.catList) return;
    var list = el.catList;
    list._scrollRow = row;
    function stop() {
      if (list._scrollRow === row) list._scrollRow = null;
      list.removeEventListener('transitionend', onEnd, true);
    }
    function fix() {
      if (list._scrollRow !== row) return true;
      var ch = list.clientHeight;
      if (!ch) return false;
      var top = row.offsetTop, bottom = top + row.offsetHeight;
      var st = list.scrollTop;
      if (top < st) list.scrollTop = Math.max(0, top - 10);
      else if (bottom > st + ch) list.scrollTop = bottom - ch + 10;
      var r = row.getBoundingClientRect(), l = list.getBoundingClientRect();
      var vis = row.offsetHeight > 8 && r.top >= l.top - 1 && r.bottom <= l.bottom + 1;
      if (vis) stop();
      return vis;
    }
    var onEnd = function () { fix(); };
    // 首帧、字体替换与展开动画都可能改变行高，反复校正直到真正可见（用户滚动时停止）
    [0, 40, 120, 260, 450, 750, 1100, 1600, 2200, 3000, 4000, 5200].forEach(function (ms) {
      setTimeout(fix, ms);
    });
    list.addEventListener('transitionend', onEnd, true);
  }

  // 让目录滚动/展开到当前选中节点所在的行
  function resyncCatalogScroll() {
    if (!selectedId || !N[selectedId] || !el.catList) return;
    var node = N[selectedId];
    if (catTab === 'schools') {
      if (node.type === 'school' && node._cat) scrollCatRow(node._cat.row);
      else if (node.type === 'person') {
        var rows = schoolPersonRows[node.id] || [];
        if (!rows.length) return;
        var gid = rows[0].dataset.school;
        if (gid && schoolGroups[gid] && !schoolGroups[gid].open) setSchoolGroupOpen(gid, true);
        scrollCatRow(rows[0]);
      }
    } else if (node.type === 'person' && catPersonRows[node.id]) {
      scrollCatRow(catPersonRows[node.id]);
    }
  }

  function showCatTab(key) {
    if (!catSections[key]) return;
    catTab = key;
    Object.keys(catSections).forEach(function (k) { setSectionOpen(k, k === key); });
    if (el.catTabs) {
      Array.prototype.forEach.call(el.catTabs.querySelectorAll('.cat-tab'), function (btn) {
        var on = btn.dataset.tab === key;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    if (el.catList) el.catList.scrollTop = 0;
    // 若当前选中的节点属于这个页签，展开并滚动到它（不强制切回）
    if (selectedId && N[selectedId]) {
      var node = N[selectedId];
      if (key === 'schools') {
        if (node.type === 'school' && node._cat) scrollCatRow(node._cat.row);
        else if (node.type === 'person') {
          var srows = schoolPersonRows[node.id] || [];
          if (srows.length) {
            var gid = srows[0].dataset.school;
            if (gid && schoolGroups[gid] && !schoolGroups[gid].open) setSchoolGroupOpen(gid, true);
            scrollCatRow(srows[0]);
          }
        }
      } else if (node.type === 'person' && catPersonRows[node.id]) {
        scrollCatRow(catPersonRows[node.id]);
      }
    }
  }

  function makeCatPane(key) {
    var sec = document.createElement('div');
    sec.className = 'cat-pane';
    sec.dataset.section = key;
    var inner = document.createElement('div');
    inner.className = 'cat-pane-inner';
    sec.appendChild(inner);
    catSections[key] = { sec: sec, inner: inner, open: false };
    return catSections[key];
  }

  function makePersonRow(p, ctx) {
    var pr = document.createElement('div');
    pr.className = 'cat-person';
    pr.dataset.id = p.id;
    pr.dataset.ctx = ctx;
    pr.innerHTML = '<span class="pdot"></span><span class="pnm"></span><span class="pyr"></span>';
    pr.querySelector('.pdot').style.background = p.starColor;
    pr.querySelector('.pdot').style.color = p.starColor;
    pr.querySelector('.pnm').textContent = p.name;
    pr.querySelector('.pyr').textContent = (p.data.born || '').slice(0, 4);
    pr.addEventListener('click', function (ev) {
      ev.stopPropagation();
      chooseNode(p.id);
    });
    pr.addEventListener('mouseenter', function () { setHover(p.id); });
    pr.addEventListener('mouseleave', function () { if (hoveredId === p.id) setHover(null); });
    return pr;
  }

  function buildCatalog() {
    if (!el.catList) return;
    el.catList.innerHTML = '';
    el.catList.classList.add('no-anim');
    catSections = {};
    catPersonRows = {};
    schoolGroups = {};
    schoolPersonRows = {};
    if (el.tabPeopleN) el.tabPeopleN.textContent = peopleNodes.length;
    if (el.tabSchoolsN) el.tabSchoolsN.textContent = schoolNodes.length;

    // —— 页签一（左）：流派（按包含的建筑大师人数排列，展开可看大师名单） ——
    var spane = makeCatPane('schools');
    var schoolPeople = {};
    schoolNodes.forEach(function (s) { schoolPeople[s.id] = []; });
    peopleNodes.forEach(function (p) {
      (p.data.schools || []).forEach(function (sid) {
        if (schoolPeople[sid]) schoolPeople[sid].push(p);
      });
    });
    Object.keys(schoolPeople).forEach(function (sid) {
      schoolPeople[sid].sort(function (a, b) {
        var ya = parseInt((a.data.born || '').slice(0, 4), 10) || 9999;
        var yb = parseInt((b.data.born || '').slice(0, 4), 10) || 9999;
        return (ya - yb) || a.name.localeCompare(b.name, 'zh');
      });
    });

    var tools = document.createElement('div');
    tools.className = 'cat-stools';
    tools.innerHTML = '<button id="catSchoolFoldAll" class="cat-link-btn" type="button">收起全部</button>';
    spane.inner.appendChild(tools);
    el.catSchoolFoldAll = tools.querySelector('#catSchoolFoldAll');
    el.catSchoolFoldAll.addEventListener('click', function () {
      var ids = Object.keys(schoolGroups);
      var allOpen = ids.length > 0 && ids.every(function (id) { return schoolGroups[id].open; });
      ids.forEach(function (id) { setSchoolGroupOpen(id, !allOpen); });
      updateSchoolFoldLabel();
    });

    var schoolsSorted = schoolNodes.slice().sort(function (a, b) {
      return (schoolPeople[b.id].length - schoolPeople[a.id].length) || a.name.localeCompare(b.name, 'zh');
    });
    schoolsSorted.forEach(function (s) {
      var people = schoolPeople[s.id];
      var group = document.createElement('div');
      group.className = 'cat-sgroup open';
      group.dataset.id = s.id;

      var row = document.createElement('div');
      row.className = 'cat-school';
      row.dataset.id = s.id;
      row.innerHTML = '<span class="cat-schev" role="button" title="展开 / 收起该流派的建筑师">▸</span><span class="sdot"></span><span class="snm"></span><span class="scnt"></span>';
      row.querySelector('.sdot').style.color = s.color;
      row.querySelector('.snm').textContent = s.name;
      row.querySelector('.scnt').textContent = people.length + ' 位';
      row.title = s.name + ' · 包含建筑师 ' + people.length + ' 位';
      row.querySelector('.cat-schev').addEventListener('click', function (ev) {
        ev.stopPropagation();
        setSchoolGroupOpen(s.id);
      });
      row.addEventListener('click', function () { chooseNode(s.id); });
      row.addEventListener('mouseenter', function () { setHover(s.id); });
      row.addEventListener('mouseleave', function () { if (hoveredId === s.id) setHover(null); });

      var body = document.createElement('div');
      body.className = 'cat-sbody';
      var inner = document.createElement('div');
      inner.className = 'cat-sinner';
      var rows = {};
      if (!people.length) {
        var em = document.createElement('div');
        em.className = 'cat-empty';
        em.textContent = '暂无关联建筑师';
        inner.appendChild(em);
      }
      people.forEach(function (p) {
        var pr = makePersonRow(p, 'school');
        pr.dataset.school = s.id;
        rows[p.id] = pr;
        (schoolPersonRows[p.id] = schoolPersonRows[p.id] || []).push(pr);
        inner.appendChild(pr);
      });
      body.appendChild(inner);
      group.appendChild(row);
      group.appendChild(body);
      spane.inner.appendChild(group);

      s._cat = { row: row };
      schoolGroups[s.id] = { group: group, row: row, body: body, inner: inner, open: true, persons: rows };
    });
    el.catList.appendChild(spane.sec);

    // —— 页签二（右）：建筑大师（按出生年份平铺排列） ——
    var ppane = makeCatPane('people');
    var peopleSorted = peopleNodes.slice().sort(function (a, b) {
      var ya = parseInt((a.data.born || '').slice(0, 4), 10) || 9999;
      var yb = parseInt((b.data.born || '').slice(0, 4), 10) || 9999;
      return (ya - yb) || a.name.localeCompare(b.name, 'zh');
    });
    peopleSorted.forEach(function (p) {
      var pr = makePersonRow(p, 'people');
      catPersonRows[p.id] = pr;
      ppane.inner.appendChild(pr);
    });
    el.catList.appendChild(ppane.sec);

    if (el.catTabs && !el.catTabs._bound) {
      el.catTabs._bound = true;
      Array.prototype.forEach.call(el.catTabs.querySelectorAll('.cat-tab'), function (btn) {
        btn.addEventListener('click', function () { showCatTab(btn.dataset.tab); });
      });
    }
    refreshSchoolHeights();
    refreshGroupHeights();
    updateSchoolFoldLabel();
    showCatTab(catTab || 'schools');
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { el.catList.classList.remove('no-anim'); });
    });
  }

  function cssEsc(s) {
    if (window.CSS && CSS.escape) return CSS.escape(s);
    return String(s).replace(/["\\]/g, '\\$&');
  }

  function updateCatalog() {
    if (!el.catList) return;
    el.catList.querySelectorAll('.active').forEach(function (e) { e.classList.remove('active'); });
    if (!selectedId) return;
    var node = N[selectedId];
    if (!node) return;
    if (node.type === 'school' && node._cat) {
      if (catTab !== 'schools') showCatTab('schools');
      if (schoolGroups[node.id] && !schoolGroups[node.id].open) setSchoolGroupOpen(node.id, true);
      node._cat.row.classList.add('active');
      scrollCatRow(node._cat.row);
    } else if (node.type === 'person') {
      var pr = catPersonRows[node.id];
      if (pr) pr.classList.add('active');
      var rows = schoolPersonRows[node.id] || [];
      rows.forEach(function (r) { r.classList.add('active'); });
      if (catTab === 'schools' && rows.length) {
        var gid = rows[0].dataset.school;
        if (gid && schoolGroups[gid] && !schoolGroups[gid].open) setSchoolGroupOpen(gid, true);
        scrollCatRow(rows[0]);
      } else if (catTab === 'people' && pr) {
        scrollCatRow(pr);
      }
    }
  }

  function markCatalogHover(id) {
    if (!el.catList) return;
    el.catList.querySelectorAll('.hot').forEach(function (e) { e.classList.remove('hot'); });
    if (!id) return;
    var node = N[id];
    if (!node) return;
    if (node.type === 'school' && node._cat) node._cat.row.classList.add('hot');
    else if (node.type === 'person') {
      if (catPersonRows[node.id]) catPersonRows[node.id].classList.add('hot');
      (schoolPersonRows[node.id] || []).forEach(function (r) { r.classList.add('hot'); });
    }
  }

  function chooseNode(id) {
    var n = N[id];
    if (!n) return;
    selectNode(n, true, { panel: true });
    openPanel(n);
  }

  function setCatalogCollapsed(v) {
    catalogCollapsed = !!v;
    if (el.catalog) el.catalog.classList.toggle('collapsed', catalogCollapsed);
    try { localStorage.setItem('arch_atlas_catalog', catalogCollapsed ? '1' : '0'); } catch (e) { }
    if (el.catOpen) el.catOpen.setAttribute('aria-expanded', catalogCollapsed ? 'false' : 'true');
  }

  if (el.catalog) {
    el.catalog.classList.toggle('collapsed', catalogCollapsed);
    if (el.catList) {
      var cancelRowScroll = function () { el.catList._scrollRow = null; };
      el.catList.addEventListener('wheel', cancelRowScroll, { passive: true });
      el.catList.addEventListener('pointerdown', cancelRowScroll, { passive: true });
      el.catList.addEventListener('touchstart', cancelRowScroll, { passive: true });
    }
    if (el.catCollapse) el.catCollapse.addEventListener('click', function () { setCatalogCollapsed(true); });
    if (el.catOpen) el.catOpen.addEventListener('click', function () { setCatalogCollapsed(false); });
    if (el.catTabs) {
      el.catTabs.addEventListener('keydown', function (ev) {
        if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
        var keys = ['schools', 'people'];
        var idx = keys.indexOf(catTab);
        var next = keys[(idx + (ev.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length];
        showCatTab(next);
        var on = el.catTabs.querySelector('.cat-tab.active');
        if (on) on.focus();
      });
    }
  }

  /* ---------------------------------------------------------
     7. 指针拾取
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
    // 最近命中；星云命中球更大，稍作惩罚让近处人物恒星优先
    var best = null, bestD = Infinity;
    for (var i = 0; i < hits.length; i++) {
      var id = hits[i].object.userData.nodeId;
      var n = N[id];
      if (!n) continue;
      var dd = camera.position.distanceTo(n.pos);
      if (n.type === 'school') dd += 2.1;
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
      setHover(n ? n.id : null);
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
    // 星云（流派）：点击即展开右侧详情，并取景框住所有与它相连的星体
    if (n.type === 'school') {
      selectNode(n, true, { panel: true });
      if (panelOpen) { fillPanel(n); }
      else openPanel(n);
      return;
    }
    // 恒星（人物）：第一次点击聚焦，再点一次展开笔记
    if (!selectedId) { selectNode(n, true, { panel: false }); return; }
    if (selectedId === n.id) {
      if (!panelOpen) openPanel(n);
      else focusNode(n);
      return;
    }
    selectNode(n, true, { panel: panelOpen });
    if (panelOpen) fillPanel(n);
  });
  canvas.addEventListener('pointerleave', function () {
    setHover(null);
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
     8. 搜索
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
    chooseNode(id);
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
     9. 渲染循环
     --------------------------------------------------------- */
  var clock = new THREE.Clock();
  var frames = 0;
  var viewOX = 0;
  var viewAnim = null;
  var _tick = 0;
  var _lastNow = performance.now();

  function animate() {
    requestAnimationFrame(animate);
    var now = performance.now();
    var t = clock.getElapsedTime();
    _tick++;
    var _dt = clamp((now - _lastNow) / 1000, 0.004, 0.06);
    _lastNow = now;
    var TAB = 1 - Math.pow(1 - 0.12, _dt * 60);   // 状态平滑（对应 FoldNeb SC 的 .12 缓动，按帧率校正）
    var KSLOW = 1 - Math.pow(1 - 0.16, _dt * 60);

    // 投影偏移：让星图重心落在「目录栏」与「笔记面板」之间的可见区域中央
    var w = window.innerWidth, h = window.innerHeight;
    var sbW = (w > 900 && !catalogCollapsed) ? 276 : 0;
    var pnW = (panelOpen && w > 900) ? 452 : 0;
    var targetOX = (pnW - sbW) / 2;
    // 投影偏移用定时缓动（700ms 内完成，早于取景动画结束），避免取景完成后画面继续横向漂移
    if (!viewAnim || viewAnim.to !== targetOX) {
      if (Math.abs(targetOX - viewOX) < 0.05) { viewOX = targetOX; viewAnim = null; }
      else viewAnim = { from: viewOX, to: targetOX, start: now, dur: 700 };
    }
    if (viewAnim) {
      var vk = clamp((now - viewAnim.start) / viewAnim.dur, 0, 1);
      viewOX = viewAnim.from + (viewAnim.to - viewAnim.from) * easeOutCubic(vk);
      if (vk >= 1) { viewOX = viewAnim.to; viewAnim = null; }
    }
    camera.setViewOffset(w, h, viewOX, 0, w, h);

    // 星空 / 星尘
    starField.rotation.y = t * 0.01;
    starField.material.opacity = 0.7 + Math.sin(t * 0.12) * 0.08;
    dust.rotation.y = t * 0.02;
    dust.material.opacity = 0.07 + Math.sin(t * 0.3) * 0.02;

    // 中心核心（复刻 q6）
    coreCenter.core.scale.setScalar(1 + Math.sin(t * 2) * 0.08);
    coreCenter.core.material.emissiveIntensity = 0.8 + Math.sin(t * 1.5) * 0.3;
    coreCenter.outer.scale.setScalar(1.8 + Math.sin(t * 1.2) * 0.4);
    coreCenter.outer.material.opacity = 0.12 + Math.sin(t * 1.8) * 0.04;
    coreCenter.tor1.rotation.x = Math.PI / 2 + Math.sin(t * 0.6) * 0.15;
    coreCenter.tor1.rotation.z += 0.005;
    coreCenter.tor1.material.opacity = 0.35 + Math.sin(t * 1.8) * 0.1;
    coreCenter.tor2.rotation.x = Math.PI / 2 + Math.sin(t * 0.4 + 1) * 0.2;
    coreCenter.tor2.rotation.z -= 0.003;
    coreCenter.tor2.material.opacity = 0.15 + Math.sin(t * 2.2) * 0.06;
    coreCenter.pts.rotation.y += 0.002;
    coreCenter.pts.rotation.x = Math.sin(t * 0.3) * 0.1;
    coreCenter.pts.material.opacity = 0.4 + Math.sin(t * 0.8) * 0.1;
    coreCenter.halo.material.opacity = 0.38 + Math.sin(t * 1.1) * 0.06;

    // 流派星云
    for (var i = 0; i < schoolNodes.length; i++) {
      var s = schoolNodes[i];
      var stS = nodeState(s);
      var hovS = s.id === hoveredId;
      var selS = stS === 'selected';
      var mult = stS === 'hovered' ? 1.34 : (selS ? 1.14 : (stS === 'neighbor' ? 1.08 : (stS === 'dimmed' ? 0.3 : 1)));
      for (var c = 0; c < s.clouds.length; c++) {
        var cl = s.clouds[c];
        cl.obj.rotation.y = t * cl.speed;
        cl.obj.material.opacity = (cl.base + Math.sin(t * cl.freq + cl.phase) * cl.amp) * mult;
      }
      // 星云尘埃（T6）
      s.dustPts.material.opacity = (0.15 + Math.sin(t * 0.4 + s.pos.x) * 0.035) * mult;

      var gs = hovS ? 1.16 : (selS ? 1.1 : (stS === 'neighbor' ? 1.04 : (stS === 'dimmed' ? 0.82 : 1)));
      var gOp = hovS ? 1.32 : (selS ? 1.06 : (stS === 'neighbor' ? 1.05 : (stS === 'dimmed' ? 0.32 : 1)));
      // 星云柔光气团（大范围气体光晕，缓慢呼吸）
      var hb = 1 + Math.sin(t * 0.8 + i * 1.3) * 0.05;
      s.haloWide.scale.set(s.auraW * hb, s.auraH * hb, 1);
      s.haloWide.material.opacity = (0.17 + Math.sin(t * 0.7 + i) * 0.045) * gOp;
      s.haloInner.material.opacity = (0.28 + Math.sin(t * 1.1 + i) * 0.06) * gOp;
      s.glow1.scale.setScalar(4.8 * gs + Math.sin(t * 1.2) * 0.22);
      s.glow2.scale.setScalar((selS ? 1.9 : 2.2) * gs + Math.sin(t * 1.8) * 0.1);
      s.glow1.material.opacity = 0.46 * gOp + Math.sin(t * 0.9 + i) * 0.05;
      s.glow2.material.opacity = 0.72 * gOp + Math.sin(t * 1.3 + i) * 0.04;
      s.glow1.material.rotation = t * 0.05;
      s.core.scale.setScalar(hovS ? 1.55 : (selS ? 1.35 : 1));
      s.ring.rotation.z += 0.004 * (hovS ? 2.4 : 1);
      s.ring2.rotation.z -= 0.002 * (hovS ? 2.4 : 1);
      s.ring.material.opacity = (selS ? 0.85 : (hovS ? 0.8 : 0.55)) * (stS === 'dimmed' ? 0.4 : 1);
      s.ring2.material.opacity = (selS ? 0.5 : 0.22) * (stS === 'dimmed' ? 0.4 : 1);

      // 星云名称：悬停或选中时放大到统一的固定尺寸（SCHOOL_HOVER_H），默认保持各自基础尺寸
      var targetH = (hovS || selS) ? SCHOOL_HOVER_H : s.labelBaseH;
      s.labelH += (targetH - s.labelH) * KSLOW;
      s.label.scale.set(s.labelAspect * s.labelH, s.labelH, 1);
      s.label.position.y = 2.45 + (s.labelH - s.labelBaseH) * 0.42;
      var labOp = stS === 'dimmed' ? 0.26 : 1;
      s.label.material.opacity += (labOp - s.label.material.opacity) * 0.18;
      var kickOp = (hovS || selS) ? 0 : (stS === 'dimmed' ? 0.16 : 0.82);
      s.kicker.material.opacity += (kickOp - s.kicker.material.opacity) * KSLOW;
    }

    // 人物恒星
    for (var j = 0; j < peopleNodes.length; j++) {
      var p = peopleNodes[j];
      var st = nodeState(p);
      var sel = st === 'selected';
      var hov = st === 'hovered';
      var nb = st === 'neighbor';
      var dim = st === 'dimmed';

      // FoldNeb SC 的状态参数
      var tF, tG, tO, tK, tZ;
      if (sel) { tF = 1.35; tG = 0.85; tO = 1.8; tK = 0.9; tZ = 0.65; }
      else if (hov) { tF = 1.3; tG = 0.85; tO = 1.5; tK = 0.7; tZ = 0.5; }
      else if (nb) { tF = 1.15; tG = 0.85; tO = 1.3; tK = 0.55; tZ = 0.32; }
      else if (dim) { tF = 0.85; tG = 0.4; tO = 1; tK = 0.12; tZ = 0.08; }
      else { tF = 1; tG = 0.8; tO = 1; tK = 0.3; tZ = 0.2; }

      var S = p.s;
      S.F += (tF - S.F) * TAB;
      S.G += (tG - S.G) * TAB;
      S.O += (tO - S.O) * TAB;
      S.k += (tK - S.k) * TAB;
      S.z += (tZ - S.z) * TAB;

      p.flareInner.scale.setScalar(0.9 * VS * S.F);
      p.flareInner.material.opacity = S.G;
      p.flareOuter.material.opacity = S.z;
      p.ring.scale.setScalar(S.O);
      var twinkle = nb ? 0.12 * Math.sin(t * 3) : 0;
      p.ring.material.opacity = S.k + twinkle;
      p.ring.rotation.z += 0.005;

      // 选中金环（仅选中时可见，自转 + 呼吸）
      if (sel) {
        p.goldRing.visible = true;
        p.goldRing.rotation.z += 0.008;
        p.goldRing.material.opacity = 0.15 + Math.sin(t * 2) * 0.08;
        p.goldRing.scale.setScalar(1 + Math.sin(t * 2.5) * 0.06);
      } else {
        p.goldRing.visible = false;
      }

      // 三层粒子晕（A6）
      p.haloGrp.rotation.y += 0.001;
      p.haloGrp.rotation.x = Math.sin(t * 0.25) * 0.04;
      var hMult = sel ? 1.3 : (hov ? 1.25 : (nb ? 1.1 : (dim ? 0.32 : 1)));
      for (var hi = 0; hi < p.halos.length; hi++) {
        var hl = p.halos[hi];
        hl.obj.material.opacity = (hl.base + Math.sin(t * hl.freq + hl.phase) * hl.amp) * hMult;
      }

      // 环绕光尘（U6）
      var arr = p.motesArr;
      for (var q = 0; q < 12; q++) {
        var ang = q / 12 * Math.PI * 2 + t * (0.5 + q * 0.15) + p.motePhase;
        var rr2 = 0.5 + Math.sin(t * 1.5 + q * 0.7) * 0.15;
        arr[q * 3] = Math.cos(ang) * rr2 * VS;
        arr[q * 3 + 1] = (0.15 + Math.sin(t * 2 + q * 1.3) * 0.3) * VS;
        arr[q * 3 + 2] = Math.sin(ang) * rr2 * VS;
      }
      p.motesGeo.attributes.position.needsUpdate = true;
      p.motes.material.opacity = (0.4 + Math.sin(t * 2 + p.motePhase) * 0.2) * (dim ? 0.3 : 1);

      // 名称：悬停或选中时放大到统一的固定高度（PERSON_HOVER_H），默认保持基础尺寸
      var pTargetH = (hov || sel) ? PERSON_HOVER_H : p.labelBaseH;
      p.labelH += (pTargetH - p.labelH) * KSLOW;
      p.label.scale.set(p.labelAspect * p.labelH, p.labelH, 1);
      p.label.position.y = 1.12 + (p.labelH - p.labelBaseH) * 0.55;
      p.label.material.opacity += ((dim ? 0.26 : 1) - p.label.material.opacity) * 0.18;
    }

    // 连线（R6：细芯 + 柔光晕；选中时关联边 ×2.4、其余 ×0.24）
    for (var ei = 0; ei < edges.length; ei++) {
      var e = edges[ei];
      _dir.subVectors(e.b.pos, e.a.pos);
      var len = _dir.length() || 0.001;
      _mid.addVectors(e.a.pos, e.b.pos).multiplyScalar(0.5);
      _q.setFromUnitVectors(_up, _dir.normalize());

      var tf = 1, tg = 1;
      if (selectedId) {
        var rel = e.a.id === selectedId || e.b.id === selectedId;
        tf = rel ? 2.4 : 0.24;
        tg = rel ? 1.667 : 1;
      }
      e.f += (tf - e.f) * TAB;
      e.gs += (tg - e.gs) * TAB;

      e.core.position.copy(_mid); e.core.quaternion.copy(_q); e.core.scale.set(1, len, 1);
      e.glow.position.copy(_mid); e.glow.quaternion.copy(_q); e.glow.scale.set(e.gs, len, e.gs);
      e.core.material.opacity = 0.25 * e.f;
      e.glow.material.opacity = 0.06 * e.f;
    }

    // 流光粒子（Ab）
    for (var f = 0; f < flowPool.length; f++) {
      var fm = flowPool[f];
      if (!fm.visible) continue;
      var fe = fm.userData.edge;
      if (!fe) { fm.visible = false; continue; }
      var k = ((now - selectedAt) / 1800 + fm.userData.phase) % 1;
      fm.position.set(
        fe.a.pos.x + (fe.b.pos.x - fe.a.pos.x) * k,
        fe.a.pos.y + (fe.b.pos.y - fe.a.pos.y) * k,
        fe.a.pos.z + (fe.b.pos.z - fe.a.pos.z) * k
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
      // 自动取景完成后保持机位不动，只有非取景态才缓慢对准选中星体
      if (!fitHold) {
        var node = N[selectedId];
        controls.target.lerp(node.pos, 0.06);
      }
    } else {
      controls.target.lerp(new THREE.Vector3(0, 0, 0), 0.03);
    }

    controls.update();
    renderer.render(scene, camera);

    frames++;
    if (frames === 2) finishLoading();
  }

  function finishLoading() {
    el.loading.classList.add('hidden');
    setTimeout(function () { el.loading.style.display = 'none'; }, 500);
    // 镜头推近开场
    introCam = { from: camera.position.clone(), to: new THREE.Vector3(0, 31, 70), start: performance.now(), dur: 2600 };
    setTimeout(function () { if (!selectedId) el.hint.classList.add('fade'); }, 9000);
  }

  window.addEventListener('resize', function () {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    refreshGroupHeights();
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
    hover: function (id) { setHover(id || null); },
    reset: resetView,
    screenOf: function (id) {
      var n = N[id]; if (!n) return null;
      camera.updateMatrixWorld();
      var v = n.pos.clone().project(camera);
      return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
    },
    state: function () { return { selected: selectedId, panelOpen: panelOpen, hovered: hoveredId }; },
    labelH: function (id) { return N[id] ? N[id].labelH : null; },
    catalogCollapsed: function () { return catalogCollapsed; },
    catalogState: function () {
      var open = {};
      Object.keys(catSections).forEach(function (k) { open[k] = catSections[k].open; });
      return {
        open: open,
        tab: catTab,
        sections: Array.prototype.map.call(el.catList.querySelectorAll('.cat-pane'), function (sec) {
          return { key: sec.dataset.section, rows: sec.querySelectorAll('.cat-person, .cat-school').length };
        }),
        people: Object.keys(catPersonRows).length,
        peopleNestedUnderSchool: el.catList.querySelectorAll('.cat-sgroup .cat-person').length,
        personRows: Object.keys(catPersonRows),
        schoolGroups: Object.keys(schoolGroups).map(function (id) {
          return { id: id, open: schoolGroups[id].open, people: Object.keys(schoolGroups[id].persons).length };
        })
      };
    },
    setSection: function (key, open) { setSectionOpen(key, open); },
    showTab: function (key) { showCatTab(key); }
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

  // 目录与首帧初始化
  buildCatalog();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      refreshGroupHeights();
      refreshSchoolHeights();
      resyncCatalogScroll();
      setTimeout(resyncCatalogScroll, 500);
    }).catch(function () { });
  }

  // 首帧前给一次初始状态
  refreshUI();
  animate();
})();
