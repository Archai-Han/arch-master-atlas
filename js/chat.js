/* ============================================================
   星图问答 · 嵌入网页的问答机器人
   - 本地问答引擎：完全离线，从 data.js 的笔记内容检索 / 归纳回答
   - 可选大模型增强：在设置里填 OpenAI 兼容接口（密钥只存本机浏览器）
   ============================================================ */
(function () {
  'use strict';

  var DATA = window.ARCH_DATA, ATLAS = window.__atlas;
  if (!DATA || !ATLAS || !DATA.people || !DATA.people.length) return;

  var META = DATA.meta || {}, LB = META.labels || {};
  function L(k, fb) { return (LB[k] != null && LB[k] !== '') ? LB[k] : fb; }
  /* 主题称谓：通用模板由 meta.labels 注入；本项目（建筑大师图鉴）使用默认值 */
  var TERM = {
    person: L('person', '建筑师'),
    peopleTab: L('peopleTab', '建筑大师'),
    school: L('school', '流派'),
    era: L('eraLabel', '时代'),
    honor: L('honorLabel', '普利兹克')
  };

  var PEOPLE = DATA.people, SCHOOLS = DATA.schools, EDGES = DATA.edges || [];
  var N = ATLAS.nodes || {};
  var personById = {}, schoolById = {};
  PEOPLE.forEach(function (p) { personById[p.id] = p; });
  SCHOOLS.forEach(function (s) { schoolById[s.id] = s; });

  /* ---------------- 小工具 ---------------- */
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function tidy(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function clip(s, n) { s = tidy(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function uniq(arr) { var o = {}, out = []; arr.forEach(function (x) { if (!o[x]) { o[x] = 1; out.push(x); } }); return out; }
  function ownerName(id) { return (personById[id] && personById[id].name) || (schoolById[id] && schoolById[id].name) || (N[id] && N[id].name) || id; }
  function src(id) {
    if (personById[id] || schoolById[id]) {
      var node = N[id];
      return { id: id, name: ownerName(id), type: personById[id] ? 'person' : 'school', color: (node && node.color) || (personById[id] ? '#FFD166' : '#8FB6FF') };
    }
    return null;
  }
  function stripLead(t) { return tidy(t).replace(/^(一句话|提要|摘要)\s*[:：]\s*/, ''); }

  /* ---------------- 笔记正文 → 可检索的块 ---------------- */
  var blocks = [], blocksByOwner = {};
  function parseNote(owner, type) {
    if (!owner.html || typeof DOMParser === 'undefined') return;
    var doc = new DOMParser().parseFromString('<div id="__r">' + owner.html + '</div>', 'text/html');
    var root = doc.getElementById('__r');
    if (!root) return;
    var section = '';
    var arr = blocksByOwner[owner.id] = blocksByOwner[owner.id] || [];
    function push(text, sec) {
      text = tidy(text);
      if (!text || text.length < 2) return;
      var b = { owner: owner.id, type: type, section: sec == null ? section : sec, text: text };
      blocks.push(b); arr.push(b);
    }
    function walk(node) {
      for (var c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        var tag = c.tagName;
        if (tag === 'H3' || tag === 'H4') { section = tidy(c.textContent); continue; }
        if (tag === 'DIV' && c.classList && c.classList.contains('callout')) {
          var prev = section, lbl = c.querySelector('.callout-label');
          if (lbl) section = tidy(lbl.textContent);
          var ps = c.querySelectorAll('p');
          for (var i = 0; i < ps.length; i++) push(ps[i].textContent);
          section = prev; continue;
        }
        if (tag === 'P' || tag === 'LI' || tag === 'BLOCKQUOTE') { push(c.textContent); continue; }
        if (tag === 'TABLE') {
          var rows = c.querySelectorAll('tr');
          for (var r = 0; r < rows.length; r++) {
            var cells = rows[r].querySelectorAll('th,td'), t = [];
            for (var k = 0; k < cells.length; k++) t.push(tidy(cells[k].textContent));
            if (t.length) push(t.join(' | '), section);
          }
          continue;
        }
        walk(c);
      }
    }
    walk(root);
  }
  PEOPLE.forEach(function (p) { parseNote(p, 'person'); });
  SCHOOLS.forEach(function (s) { parseNote(s, 'school'); });

  function items(id, secRe) {
    var arr = blocksByOwner[id] || [], out = [];
    for (var i = 0; i < arr.length; i++) if (!secRe || secRe.test(arr[i].section)) out.push(arr[i].text);
    return out;
  }
  function firstText(id, secRe) { var a = items(id, secRe); return a.length ? a[0] : ''; }

  /* ---------------- 实体识别：别名索引（长词优先、命中后遮蔽） ---------------- */
  var aliasIndex = [];
  (function buildAlias() {
    var personNames = {}, schoolNames = {};
    PEOPLE.forEach(function (p) { personNames[p.id] = 1; personNames[p.name] = 1; });
    SCHOOLS.forEach(function (s) { schoolNames[s.id] = 1; schoolNames[s.name] = 1; });
    function add(tokens, id, type) {
      var seen = {};
      tokens.forEach(function (t) {
        t = tidy(t); if (!t) return;
        var key = t.toLowerCase();
        if (seen[key]) return; seen[key] = 1;
        aliasIndex.push({ text: t, lower: key, id: id, type: type });
      });
    }
    PEOPLE.forEach(function (p) {
      var toks = [p.id, p.name, p.fullName].concat(p.aliases || []);
      if (p.id.indexOf('·') < 0 && p.id.length >= 4) toks.push(p.id.slice(0, 2));   // 丹下、妹岛、山本、西泽这类两字简称
      toks = toks.filter(function (t) {
        if (!t) return false;
        if (t === p.id || t === p.name) return true;
        if (schoolNames[t] || personNames[t]) return false;   // 属于其他实体的全名，避免张冠李戴
        return true;
      });
      add(toks, p.id, 'person');
    });
    SCHOOLS.forEach(function (s) {
      var toks = [s.id, s.name, s.fullName].concat(s.aliases || []);
      toks = toks.filter(function (t) {
        if (!t) return false;
        if (t === s.id || t === s.name) return true;
        return !personNames[t] && !schoolNames[t];
      });
      add(toks, s.id, 'school');
    });
    aliasIndex.sort(function (a, b) { return b.text.length - a.text.length; });
  })();

  function detect(q) {
    var masked = q.toLowerCase(), persons = [], schools = [], pos = {};
    for (var i = 0; i < aliasIndex.length; i++) {
      var a = aliasIndex[i], idx = masked.indexOf(a.lower);
      if (idx < 0) continue;
      if (a.type === 'person') {
        if (!personById[a.id]) continue;
        if (persons.indexOf(a.id) < 0) { persons.push(a.id); pos['p:' + a.id] = idx; }
      } else {
        if (!schoolById[a.id]) continue;
        if (schools.indexOf(a.id) < 0) { schools.push(a.id); pos['s:' + a.id] = idx; }
      }
      masked = masked.split(a.lower).join(new Array(a.lower.length + 1).join('\u0001'));
    }
    function byPos(list, pre) { return list.sort(function (x, y) { return (pos[pre + x] || 0) - (pos[pre + y] || 0); }); }
    return { persons: byPos(persons, 'p:'), schools: byPos(schools, 's:') };
  }

  /* ---------------- 国别 / 时代 / 作品名识别 ---------------- */
  var NATION_LIST = [], ERA_LIST = [];
  (function () {
    var seen = {}, eseen = {};
    PEOPLE.forEach(function (p) {
      String(p.nation || '').split(/\s*\/\s*/).forEach(function (raw) {
        var n = raw.replace(/[（(].*?[）)]/g, '').trim();
        if (n && n.length >= 2 && !seen[n]) { seen[n] = 1; NATION_LIST.push(n); }
      });
      if (p.era && !eseen[p.era]) { eseen[p.era] = 1; ERA_LIST.push(p.era); }
    });
    NATION_LIST.sort(function (a, b) { return b.length - a.length; });
    ERA_LIST.sort(function (a, b) { return b.length - a.length; });
  })();
  function detectNations(q) {
    var masked = q.replace(/巴西利亚/g, '\u0001\u0001\u0001\u0001'), out = [];
    for (var i = 0; i < NATION_LIST.length; i++) {
      var n = NATION_LIST[i];
      if (masked.indexOf(n) < 0) continue;
      out.push(n);
      masked = masked.split(n).join(new Array(n.length + 1).join('\u0001'));
    }
    return out;
  }
  function detectEras(q) {
    var masked = q, out = [];
    for (var i = 0; i < ERA_LIST.length; i++) {
      var e = ERA_LIST[i];
      if (masked.indexOf(e) < 0) continue;
      out.push(e);
      masked = masked.split(e).join(new Array(e.length + 1).join('\u0001'));
    }
    return out;
  }
  function matchNation(p, nations) {
    if (!nations || !nations.length) return true;
    var s = String(p.nation || '');
    for (var i = 0; i < nations.length; i++) if (s.indexOf(nations[i]) >= 0) return true;
    return false;
  }

  function normWork(s) { return String(s || '').replace(/[\s《》「」『』·・\-—–()（）]/g, '').toLowerCase(); }
  function bigrams(s) { var out = []; for (var i = 0; i + 1 < s.length; i++) out.push(s.substr(i, 2)); return uniq(out); }
  var workIndex = [], workIdf = {};
  (function buildWorks() {
    var seen = {}, all = [];
    PEOPLE.forEach(function (p) {
      (p.works || []).forEach(function (w) {
        var norm = normWork(w);
        if (!norm || seen[p.id + '|' + norm]) return;
        seen[p.id + '|' + norm] = 1;
        var rec = { work: w, id: p.id, norm: norm };
        workIndex.push(rec); all.push(rec);
        var m = /[（(]([^）)]+)[）)]/.exec(w);
        if (m) {
          var al = normWork(m[1]);
          if (al.length >= 2 && al.length <= 8 && !seen[p.id + '|' + al]) {
            seen[p.id + '|' + al] = 1;
            workIndex.push({ work: w, id: p.id, norm: al, alias: true });
          }
        }
      });
    });
    var dfw = {}, n = all.length || 1;
    all.forEach(function (w) { bigrams(w.norm).forEach(function (b) { dfw[b] = (dfw[b] || 0) + 1; }); });
    Object.keys(dfw).forEach(function (b) { workIdf[b] = Math.log(1 + (n - dfw[b] + 0.5) / (dfw[b] + 0.5)); });
    workIndex.sort(function (a, b) { return b.norm.length - a.norm.length; });
  })();
  function detectWorks(q) {
    var nq = normWork(q), masked = nq, hits = [];
    workIndex.forEach(function (w) {
      if (!w.norm || masked.indexOf(w.norm) < 0) return;
      if (!hits.some(function (h) { return h.work === w.work; })) hits.push(w);
      masked = masked.split(w.norm).join(new Array(w.norm.length + 1).join('\u0001'));
    });
    if (hits.length) return hits;
    if (!/谁|设计|作品|出自|哪(座|个|栋|里)|什么建筑/.test(q)) return [];
    var qb = bigrams(nq), best = null, bestScore = 0;
    if (qb.length < 2) return [];
    workIndex.forEach(function (w) {
      if (w.norm.length < 4) return;
      var wb = bigrams(w.norm), s = 0, tot = 0;
      for (var i = 0; i < wb.length; i++) { var idf = workIdf[wb[i]] || 0.4; tot += idf; if (qb.indexOf(wb[i]) >= 0) s += idf; }
      var sc = tot > 0 ? s / tot : 0;
      if (sc > bestScore) { bestScore = sc; best = w; }
    });
    if (best && bestScore >= 0.55) return [best];
    return [];
  }

  /* ---------------- 成员 / 奖项 / 图邻接 ---------------- */
  function memberIds(sid) {
    var out = [], seen = {}, s = schoolById[sid];
    if (!s) return out;
    (s.architects || []).forEach(function (a) { if (!seen[a]) { seen[a] = 1; out.push(a); } });
    PEOPLE.forEach(function (p) { if ((p.schools || []).indexOf(sid) >= 0 && !seen[p.id]) { seen[p.id] = 1; out.push(p.id); } });
    return out;
  }
  function pritzkerYear(p) { var m = /^\s*(\d{4})/.exec(String(p.pritzker || '')); return m ? +m[1] : 0; }
  function pritzkerText(p) {
    var raw = String(p.pritzker || '').trim();
    var m = /^(\d{4})\s*(.*)$/.exec(raw);
    if (m) {
      var rest = m[2].trim();
      if (rest) rest = rest.charAt(0) === '（' || rest.charAt(0) === '(' ? rest : '（' + rest + '）';
      return m[1] + ' 年获普利兹克建筑奖' + rest;
    }
    var mm = /[（(]([^）)]+)[）)]/.exec(raw);
    return '未获普利兹克建筑奖' + (mm ? '（' + mm[1] + '）' : '');
  }
  var adjMap = {};
  EDGES.forEach(function (e) {
    (adjMap[e.s] = adjMap[e.s] || {})[e.t] = 1;
    (adjMap[e.t] = adjMap[e.t] || {})[e.s] = 1;
  });
  function isLinked(a, b) { return !!(adjMap[a] && adjMap[a][b]); }
  function schoolRanking() {
    return SCHOOLS.map(function (s) { return { id: s.id, name: s.name, n: memberIds(s.id).length, period: s.period || '' }; })
      .sort(function (a, b) { return b.n - a.n || (a.id < b.id ? -1 : 1); });
  }
  function fmtDate(ymd) {
    var m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/.exec(String(ymd || ''));
    if (!m) return String(ymd || '');
    return m[1] + ' 年' + (m[2] ? ' ' + (+m[2]) + ' 月' : '') + (m[3] ? ' ' + (+m[3]) + ' 日' : '');
  }
  function lifeText(p) {
    var life = tidy(p.life || '');
    if (!life) return '';
    var m = /^(\d{4}-\d{2}-\d{2})\s*至\s*(\d{4}-\d{2}-\d{2})$/.exec(life);
    if (m) {
      var b = m[1].split('-'), d = m[2].split('-');
      var age = (+d[0]) - (+b[0]) - ((+d[1] < +b[1] || (+d[1] === +b[1] && +d[2] < +b[2])) ? 1 : 0);
      return fmtDate(m[1]) + '出生，' + fmtDate(m[2]) + '逝世，享年 ' + age + ' 岁';
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(life)) return fmtDate(life) + '出生';
    if (/^\d{4}$/.test(life)) return life + ' 年出生';
    return '生卒：' + life.replace(/(\d{4})-(\d{2})-(\d{2})/g, function (mm, y, mo, dd) { return y + ' 年 ' + (+mo) + ' 月 ' + (+dd) + ' 日'; });
  }
  function quoteOf(id) {
    var a = items(id, /^一句话$/);
    if (a.length) return stripLead(a[0]);
    return stripLead(firstText(id, /^提要$|^摘要$/));
  }
  function bornLine(p) {
    var b = String(p.born || '').trim(), d = String(p.died || '').trim();
    if (b && d) return b + ' 年出生，' + d + ' 年逝世';
    if (b) return b + ' 年出生';
    if (d) return d + ' 年逝世';
    return '';
  }
  var ERA_DESC = {
    '先驱': '19 世纪末—20 世纪初的先驱',
    '第一代': '20 世纪初—中期的现代主义第一代',
    '战后': '1945 年后成名的战后一代',
    '当代': '1980 年代后活跃',
    '新生代': '21 世纪后活跃'
  };

  /* ---------------- 检索索引（BM25） ---------------- */
  var STOP2 = {};
  ('什么 怎么 哪些 哪个 哪位 哪一 一下 可以 请问 告诉 我们 你们 他们 这个 那个 如何 为什 么是 的是 了吗 是什 么样 多少 几个 几位 说说 讲讲 有哪 有什 知道 帮我 想问 一个 一些 关于 以及 的话 还是 是否 为什么 怎样 怎么样 呢吗').split(' ').forEach(function (w) { STOP2[w] = 1; });
  function tokenize(text) {
    var out = [], s = String(text || '').toLowerCase(), re = /[a-z0-9]+|[\u4e00-\u9fff]+/g, m;
    while ((m = re.exec(s))) {
      var t = m[0];
      if (t.charCodeAt(0) < 0x4e00) { if (t.length >= 2) out.push(t); continue; }
      if (t.length === 1) { out.push(t); continue; }
      for (var i = 0; i + 1 < t.length; i++) {
        var bg = t.substr(i, 2);
        if (!STOP2[bg]) out.push(bg);
      }
    }
    return out;
  }
  var df = {}, AVGDL = 1;
  (function buildIndex() {
    var total = 0, n = 0;
    blocks.forEach(function (b) {
      var toks = tokenize(b.text + ' ' + b.section), tf = {};
      for (var i = 0; i < toks.length; i++) tf[toks[i]] = (tf[toks[i]] || 0) + 1;
      b.tf = tf; b.dl = toks.length || 1; total += b.dl; n++;
      Object.keys(tf).forEach(function (k) { df[k] = (df[k] || 0) + 1; });
    });
    AVGDL = n ? total / n : 1;
  })();
  function idf(t) { var d = df[t] || 0; return Math.log(1 + (blocks.length - d + 0.5) / (d + 0.5)); }
  function retrieve(q, scopeIds) {
    var qt = uniq(tokenize(q));
    if (!qt.length) return [];
    var pool = blocks;
    if (scopeIds && scopeIds.length) {
      var set = {};
      scopeIds.forEach(function (id) { set[id] = 1; });
      pool = blocks.filter(function (b) { return set[b.owner]; });
    }
    var scored = [];
    for (var i = 0; i < pool.length; i++) {
      var d = pool[i], sc = 0;
      for (var j = 0; j < qt.length; j++) {
        var tf = d.tf[qt[j]] || 0;
        if (!tf) continue;
        sc += idf(qt[j]) * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * d.dl / AVGDL));
      }
      if (sc > 0) scored.push({ d: d, s: sc });
    }
    scored.sort(function (a, b) { return b.s - a.s; });
    return scored;
  }
  function snippet(text, qTokens, maxLen) {
    maxLen = maxLen || 120;
    text = tidy(text);
    if (text.length <= maxLen) return text;
    var sents = text.match(/[^。！？；\n]+[。！？；\n]?/g) || [text];
    var best = 0, bestScore = -1;
    for (var i = 0; i < sents.length; i++) {
      var sc = 0;
      for (var j = 0; j < qTokens.length; j++) if (sents[i].indexOf(qTokens[j]) >= 0) sc++;
      if (sc > bestScore) { bestScore = sc; best = i; }
    }
    var out = sents[best] || text;
    if (out.length < maxLen * 0.6 && sents[best + 1]) out += sents[best + 1];
    out = out.trim();
    return out.length > maxLen ? out.slice(0, maxLen - 1) + '…' : out;
  }

  /* ---------------- 意图正则 ---------------- */
  var RX = {
    relation: /关系|关联|联系|影响|师承|传承|渊源|交集|共同点|异同|区别|差异|比较|对比|相同|不同|相近|一样吗|像不像/,
    pritzker: /普利兹克|普利策|pritzker|获奖|拿过.{0,4}奖|得主|奖项|荣誉|金奖|最高奖/i,
    work: /代表作|代表作品|作品|名作|成名作|设计过|设计作品|哪座建筑|哪些建筑|哪个建筑|哪栋建筑|什么建筑|做过什么|建了什么|建筑作品/,
    school: /流派|学派|派别|属于|归入|哪一派|什么派|哪个派|哪个主义|什么主义/,
    nation: /哪国|国籍|哪个国家|哪里人|哪儿人|来自|什么地方人|哪国人/,
    era: /生卒|生于|出生|哪年|哪一年|几几年|什么时候生|生年|逝世|去世|卒于|寿命|享年|年代|时代|时期|何时|多大年纪|年龄/,
    core: /主张|理念|核心|特点|特征|风格|思想|观点|追求|美学|手法|设计哲学|哲学|方法论/,
    bio: /是谁|是什么人|介绍一下|介绍|简介|生平|背景|经历|履历|人物|故事|评价|成就|地位|贡献|厉害|牛在哪/,
    member: /哪些(建筑)?(大师|建筑师|人物|设计师|导演|哲学家|作家|代表|成员|人)|有谁|有哪(几|些)位?|包括谁|包含谁|有哪些人|成员|阵容|名单|代表人物|旗下|有哪些|有哪几位/,
    stats: /多少|几位|几个|统计|最多|最少|全部|所有|列出|盘点|排名|人数|一共|总共|分布|哪些流派|哪几个流派|哪个流派/,
    mentor: /导师|老师|恩师|师承|师从|师父|学生|弟子|门生|受谁影响|影响过谁|影响了谁|影响来源|启发了谁|传承|受其影响|影响了|影响了哪些/
  };
  function hasIntentFlag(q) {
    return RX.work.test(q) || RX.school.test(q) || RX.pritzker.test(q) || RX.era.test(q) || RX.nation.test(q) || RX.core.test(q) || RX.bio.test(q) || RX.member.test(q) || RX.stats.test(q) || RX.mentor.test(q);
  }

  /* ---------------- 回答生成 ---------------- */
  function mk(kind, text, sources, suggestions, extra) {
    var o = { kind: kind, text: text, sources: uniq(sources || []).filter(function (id) { return !!src(id); }), suggestions: suggestions || [] };
    if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
    return o;
  }

  function initialSuggestions() {
    if (initialSuggestions._c) return initialSuggestions._c;
    var out = [];
    var hero = personById['安藤忠雄'] || PEOPLE.filter(function (p) { return pritzkerYear(p) && p.works && p.works.length; })[0] || PEOPLE[0];
    var rank = schoolRanking();
    if (hero) out.push(hero.id + '的代表作有哪些？');
    if (rank.length) out.push(rank[0].name + '有哪些代表人物？');
    if (hero) {
      var cands = ['勒·柯布西耶', '密斯·凡·德·罗', '弗兰克·劳埃德·赖特', '路易斯·康'];
      var partner = null;
      for (var i = 0; i < cands.length; i++) {
        if (cands[i] !== hero.id && personById[cands[i]] && isLinked(hero.id, cands[i])) { partner = cands[i]; break; }
      }
      if (!partner) {
        var nb = Object.keys(adjMap[hero.id] || {}).filter(function (k) { return personById[k]; });
        partner = nb[0];
      }
      if (partner) out.push(hero.id + '和' + partner + '是什么关系？');
    }
    if (PEOPLE.some(function (p) { return pritzkerYear(p); })) out.push('普利兹克奖得主有哪些？');
    else if (rank.length > 1) out.push('哪个流派人数最多？');
    initialSuggestions._c = out.slice(0, 4);
    return initialSuggestions._c;
  }

  function personSuggs(id, mode) {
    var p = personById[id], n = p.name || id;
    if (mode === 'works') return [n + '属于哪些流派？', n + '的设计理念是什么？', n + '拿过普利兹克奖吗？'];
    if (mode === 'core') return [n + '的代表作有哪些？', n + '属于哪些流派？', '介绍一下' + n];
    if (mode === 'schools') return [n + '的代表作有哪些？', n + '的设计理念是什么？', '介绍一下' + n];
    if (mode === 'pritzker') return [n + '的代表作有哪些？', '介绍一下' + n, n + '属于哪些流派？'];
    return [n + '的代表作有哪些？', n + '属于哪些流派？', n + '的设计理念是什么？'];
  }
  function schoolSuggs(id, mode) {
    var s = schoolById[id], n = s.name || id;
    var mem = memberIds(id), first = mem.length && personById[mem[0]] ? mem[0] : '';
    if (mode === 'members') {
      var out = [n + '的核心主张是什么？', n + '有哪些代表作？'];
      if (first) out.unshift('介绍一下' + first);
      return out;
    }
    if (mode === 'core') {
      var o2 = [n + '有哪些代表人物？', n + '有哪些代表作？'];
      if (first) o2.push('介绍一下' + first);
      return o2;
    }
    return [n + '有哪些代表人物？', n + '的核心主张是什么？', n + '有哪些代表作？'];
  }

  function personAnswer(id, focus) {
    var p = personById[id];
    if (!p) return null;
    var nm = p.name || id;
    var en = (p.aliases || []).filter(function (a) { return /^[\x20-\x7E]+$/.test(a) && a !== id && a.indexOf(' ') >= 0; })[0];
    var lines = [];
    var quote = quoteOf(id);
    var factLine = [p.nation, p.era ? p.era : '', p.life ? lifeText(p) : ''].filter(Boolean).join(' · ');

    if (focus === 'works') {
      var works = p.works || [];
      lines.push('**' + nm + '** 的代表作（本站收录）：');
      works.forEach(function (w) { lines.push('· ' + w); });
      if (!works.length) lines.push('· 笔记里尚未列出代表作。');
      else if (p.keywords && p.keywords.length) lines.push('· 相关关键词：' + p.keywords.slice(0, 4).join('、'));
      return mk('person', lines.join('\n'), [id], personSuggs(id, 'works'));
    }
    if (focus === 'core') {
      var its = items(id, /核心主张|设计理念|设计哲学|理念/);
      lines.push('**' + nm + '** 的设计理念（摘自笔记）：');
      if (its.length) its.slice(0, 4).forEach(function (t) { lines.push('· ' + clip(t, 105)); });
      else if (p.keywords && p.keywords.length) lines.push('· 关键词：' + p.keywords.join('、'));
      else lines.push('· 笔记里没有单独列出设计理念，可以在右侧笔记查看详细内容。');
      return mk('person', lines.join('\n'), [id], personSuggs(id, 'core'));
    }
    if (focus === 'schools') {
      var sl = p.schools || [];
      if (sl.length) {
        lines.push('**' + nm + '** 属于以下 ' + sl.length + ' 个' + TERM.school + '：');
        sl.forEach(function (sid) {
          var s = schoolById[sid];
          lines.push('· ' + sid + (s ? '（' + (s.period || '') + '）' : '（笔记提及，未单独收录该' + TERM.school + '）'));
        });
        if (p.era || p.role) lines.push((p.era || '') + (p.role ? ' · ' + p.role : ''));
      } else {
        lines.push('**' + nm + '** 在本站笔记中暂未标注' + TERM.school + '归属。');
      }
      return mk('person', lines.join('\n'), [id].concat(sl), personSuggs(id, 'schools'));
    }
    if (focus === 'nation') {
      lines.push('**' + nm + '** 的国籍：' + (p.nation || '笔记未标注') + '。');
      if (p.life) lines.push('· ' + lifeText(p));
      if (p.era) lines.push('· ' + TERM.era + '：' + p.era);
      return mk('person', lines.join('\n'), [id], personSuggs(id, 'bio'));
    }
    if (focus === 'era') {
      lines.push('**' + nm + '** 的生卒：' + (lifeText(p) || '笔记未标注') + '。');
      if (p.nation) lines.push('· 国籍：' + p.nation);
      if (p.era) lines.push('· ' + TERM.era + '：' + p.era + (ERA_DESC[p.era] ? '（' + ERA_DESC[p.era] + '）' : ''));
      return mk('person', lines.join('\n'), [id], personSuggs(id, 'bio'));
    }
    // bio
    lines.push('**' + nm + '**' + (en ? '（' + en + '）' : ''));
    if (factLine) lines.push(factLine);
    if (quote) lines.push('一句话：' + quote);
    if (p.role) lines.push('· 身份：' + p.role);
    if (p.schools && p.schools.length) lines.push('· ' + TERM.school + '：' + p.schools.join('、'));
    if (p.pritzker) lines.push('· 荣誉：' + pritzkerText(p));
    if (p.works && p.works.length) lines.push('· 代表作：' + p.works.slice(0, 5).join('、'));
    if (p.keywords && p.keywords.length) lines.push('· 关键词：' + p.keywords.slice(0, 5).join('、'));
    return mk('person', lines.join('\n'), [id].concat(p.schools || []), personSuggs(id, 'bio'));
  }

  function personWorks(id) {
    var p = personById[id];
    var lines = ['**' + p.name + '** 的代表作（本站收录）：'];
    (p.works || []).forEach(function (w) { lines.push('· ' + w); });
    if (!p.works || !p.works.length) lines.push('· 笔记里尚未列出代表作。');
    else if (p.keywords && p.keywords.length) lines.push('· 相关关键词：' + p.keywords.slice(0, 4).join('、'));
    return mk('person', lines.join('\n'), [id], personSuggs(id, 'works'));
  }

  function personPritzker(id) {
    var p = personById[id];
    var lines = ['**' + p.name + '** 的普利兹克奖记录：'];
    if (pritzkerYear(p)) lines.push('· ' + pritzkerText(p) + '。');
    else lines.push('· ' + pritzkerText(p) + '。');
    if (p.life) lines.push('· ' + lifeText(p));
    if (p.schools && p.schools.length) lines.push('· ' + TERM.school + '：' + p.schools.join('、'));
    return mk('person', lines.join('\n'), [id], personSuggs(id, 'pritzker'));
  }

  function personNation(id) {
    var p = personById[id];
    var lines = ['**' + p.name + '** 的国籍：' + (p.nation || '笔记未标注') + '。'];
    if (p.life) lines.push('· ' + lifeText(p));
    if (p.era) lines.push('· ' + TERM.era + '：' + p.era);
    return mk('person', lines.join('\n'), [id], personSuggs(id, 'bio'));
  }

  function personLife(id) {
    var p = personById[id];
    var lines = ['**' + p.name + '** 的生卒：' + (lifeText(p) || '笔记未标注') + '。'];
    if (p.nation) lines.push('· 国籍：' + p.nation);
    if (p.era) lines.push('· ' + TERM.era + '：' + p.era + (ERA_DESC[p.era] ? '（' + ERA_DESC[p.era] + '）' : ''));
    return mk('person', lines.join('\n'), [id], personSuggs(id, 'bio'));
  }

  function personRelations(id, q) {
    var p = personById[id];
    var arr = blocksByOwner[id] || [];
    var re = /影响|师承|师从|继承|后继|同代|对照|关系|合作|比较|回应|提携|分野|血脉|谱系|争辩|论战|共鸣|启发|门下|被回应|受其/;
    var picked = [], seenSec = {};
    for (var i = 0; i < arr.length; i++) {
      var b = arr[i];
      if (!re.test(b.section)) continue;
      if (seenSec[b.section + '|' + b.text.slice(0, 10)]) continue;
      seenSec[b.section + '|' + b.text.slice(0, 10)] = 1;
      picked.push(b);
      if (picked.length >= 7) break;
    }
    var lines = [];
    if (!picked.length) {
      lines.push('**' + p.name + '** 的笔记里没有单独整理师承与影响关系，可以先看 TA 的简要档案：');
      var base = personAnswer(id, 'bio');
      return mk('person', lines.join('\n') + '\n' + base.text, [id], personSuggs(id, 'bio'));
    }
    picked = picked.slice(0, 4);
    var kj = (/导师|老师|恩师|师从|师父/.exec(q || '') || /学生|弟子|门生/.exec(q || '') || /影响|传承|启发/.exec(q || '') || [''])[0];
    var joined = picked.map(function (b) { return b.text; }).join(' ');
    if (kj && joined.indexOf(kj) < 0) lines.push('笔记里没有直接出现「' + kj + '」字样，下面是与师承 / 关系网络相关的记载：');
    else lines.push('**' + p.name + '** 的师承、影响与关系（摘自《' + p.name + '》笔记）：');
    picked.forEach(function (b) { lines.push('· ' + clip(b.text, 104)); });
    var ids = [id];
    var mem = ((p.links || []).filter(function (x) { return personById[x] || schoolById[x]; })).slice(0, 3);
    return mk('person', lines.join('\n'), ids.concat(mem), personSuggs(id, 'bio'));
  }

  function personSchools(id) {
    var p = personById[id], sl = p.schools || [];
    var lines = [];
    if (!sl.length) {
      lines.push('**' + p.name + '** 在本站笔记中暂未标注' + TERM.school + '归属。');
    } else {
      lines.push('**' + p.name + '** 属于以下 ' + sl.length + ' 个' + TERM.school + '：');
      sl.forEach(function (sid) {
        var s = schoolById[sid];
        lines.push('· ' + sid + (s ? '（' + (s.period || '') + '）' : '（笔记提及，未单独收录该' + TERM.school + '）'));
      });
    }
    return mk('person', lines.join('\n'), [id].concat(sl), personSuggs(id, 'schools'));
  }

  function personCore(id) {
    var p = personById[id];
    var its = items(id, /核心主张|设计理念|设计哲学|理念/);
    var lines = ['**' + p.name + '** 的设计理念（摘自笔记）：'];
    if (its.length) its.slice(0, 4).forEach(function (t) { lines.push('· ' + clip(t, 105)); });
    else if (p.keywords && p.keywords.length) lines.push('· 关键词：' + p.keywords.join('、'));
    else lines.push('· 笔记里没有单独列出设计理念，可以在右侧笔记查看详细内容。');
    return mk('person', lines.join('\n'), [id], personSuggs(id, 'core'));
  }

  function memberNames(ids) {
    return ids.map(function (a) { return personById[a] ? a : a + '（未收录）'; });
  }

  function schoolAnswer(id) {
    var s = schoolById[id];
    if (!s) return null;
    var en = (s.aliases || []).filter(function (a) { return /^[\x20-\x7E]+$/.test(a); })[0];
    var lines = ['**' + s.name + '**' + (en ? '（' + en + '）' : '') + (s.period ? ' · ' + s.period : '')];
    var quote = quoteOf(id);
    if (quote) lines.push('一句话：' + quote);
    if (s.core && s.core.length) lines.push('· 核心主张：' + s.core.join('、'));
    var mem = memberIds(id);
    if (mem.length) lines.push('· 代表' + TERM.person + '（' + mem.length + ' 位）：' + memberNames(mem).join('、'));
    return mk('school', lines.join('\n'), [id], schoolSuggs(id, 'summary'));
  }

  function schoolMembers(id) {
    var s = schoolById[id], mem = memberIds(id);
    var lines = ['「**' + s.name + '**」在本站收录 **' + mem.length + ' 位** ' + TERM.person + '：'];
    mem.forEach(function (a) { lines.push('· ' + (personById[a] ? a : a + '（笔记提及，未单独立条）')); });
    if (s.core && s.core.length) lines.push('· 核心主张：' + s.core.join('、'));
    if (s.period) lines.push('· 时期：' + s.period);
    var srcIds = [id].concat(mem.filter(function (a) { return personById[a]; }).slice(0, 4));
    return mk('school', lines.join('\n'), srcIds, schoolSuggs(id, 'members'));
  }

  function schoolCore(id) {
    var s = schoolById[id];
    var its = items(id, /核心主张/);
    var lines = ['**' + s.name + '** 的核心主张：'];
    if (its.length) its.slice(0, 5).forEach(function (t) { lines.push('· ' + clip(t, 100)); });
    else if (s.core && s.core.length) lines.push('· ' + s.core.join('、'));
    if (s.period) lines.push('· 时期：' + s.period);
    var mem = memberIds(id).filter(function (a) { return personById[a]; });
    if (mem.length) lines.push('· 代表' + TERM.person + '：' + mem.slice(0, 6).join('、') + (mem.length > 6 ? ' 等 ' + mem.length + ' 位' : ''));
    return mk('school', lines.join('\n'), [id], schoolSuggs(id, 'core'));
  }

  function schoolCount(id) {
    var s = schoolById[id], mem = memberIds(id);
    var lines = ['「**' + s.name + '**」在本站共收录 **' + mem.length + ' 位** ' + TERM.person + '（占全部 ' + PEOPLE.length + ' 位的 ' + Math.round(mem.length / PEOPLE.length * 100) + '%）。'];
    if (s.period) lines.push('· 时期：' + s.period);
    if (s.core && s.core.length) lines.push('· 核心主张：' + s.core.join('、'));
    return mk('school', lines.join('\n'), [id], schoolSuggs(id, 'members'));
  }

  function schoolWorks(id) {
    var s = schoolById[id];
    var mem = memberIds(id).filter(function (a) { return personById[a] && (personById[a].works || []).length; });
    var lines = ['「**' + s.name + '**」的代表作品（按收录的' + TERM.person + '列出）：'];
    if (mem.length) {
      mem.slice(0, 6).forEach(function (a) {
        lines.push('· ' + a + '：' + personById[a].works.slice(0, 3).join('、'));
      });
      lines.push('· 完整作品与解读可在各人物笔记中查看。');
    } else {
      lines.push('· 笔记里尚未列出具体作品。');
    }
    return mk('school', lines.join('\n'), [id].concat(mem.slice(0, 3)), schoolSuggs(id, 'works'));
  }

  function personSchoolRelation(pid, sid) {
    var p = personById[pid], s = schoolById[sid];
    var isMem = (p.schools || []).indexOf(sid) >= 0 || (s.architects || []).indexOf(pid) >= 0;
    var lines = [];
    if (isMem) {
      lines.push('**' + p.name + '** 属于「**' + s.name + '**」。');
      if (s.period) lines.push('· 该' + TERM.school + '时期：' + s.period);
      if (s.core && s.core.length) lines.push('· 核心主张：' + s.core.join('、'));
      var others = memberIds(sid).filter(function (x) { return x !== pid && personById[x]; });
      if (others.length) lines.push('· 同' + TERM.school + '的其他' + TERM.person + '（' + others.length + ' 位）：' + others.join('、'));
    } else {
      lines.push('**' + p.name + '** 不在「**' + s.name + '**」的成员名单里。');
      lines.push('· ' + p.name + ' 所属' + TERM.school + '：' + ((p.schools || []).join('、') || '未标注'));
      var mem = memberIds(sid);
      if (mem.length) lines.push('· 「' + s.name + '」的代表' + TERM.person + '：' + memberNames(mem).join('、'));
    }
    return mk('school', lines.join('\n'), [pid, sid], [
      p.name + '的代表作有哪些？', '介绍一下' + s.name, p.name + '的设计理念是什么？'
    ]);
  }

  function comparePersons(ids) {
    ids = ids.slice(0, 4);
    var a = personById[ids[0]], b = personById[ids[1]];
    if (!a || !b) return null;
    var shared = (a.schools || []).filter(function (s) { return (b.schools || []).indexOf(s) >= 0; });
    var onlyA = (a.schools || []).filter(function (s) { return shared.indexOf(s) < 0; });
    var onlyB = (b.schools || []).filter(function (s) { return (a.schools || []).indexOf(s) < 0; });
    var common = Object.keys(adjMap[a.id] || {}).filter(function (k) { return adjMap[b.id] && adjMap[b.id][k] && k !== a.id && k !== b.id; });
    var direct = isLinked(a.id, b.id);
    var aMentionsB = (a.links || []).indexOf(b.id) >= 0 || (a.html || '').indexOf('data-link="' + b.id + '"') >= 0;
    var bMentionsA = (b.links || []).indexOf(a.id) >= 0 || (b.html || '').indexOf('data-link="' + a.id + '"') >= 0;
    var lines = ['**' + a.name + '** 与 **' + b.name + '**：'];
    lines.push('· ' + TERM.era + '与国籍：' + a.name + ' — ' + [a.era, a.nation].filter(Boolean).join(' / ') + '；' + b.name + ' — ' + [b.era, b.nation].filter(Boolean).join(' / '));
    lines.push('· 同属' + TERM.school + '：' + (shared.length ? shared.join('、') : '无共同的收录' + TERM.school));
    if (onlyA.length || onlyB.length) {
      lines.push('· 各自独有：' + a.name + ' — ' + (onlyA.join('、') || '无') + '；' + b.name + ' — ' + (onlyB.join('、') || '无'));
    }
    var linkLine = '· 图谱连线：' + (direct ? '两人直接相连' : '两人没有直接连线');
    if (common.length) linkLine += '，共同关联 ' + common.length + ' 个节点（' + common.slice(0, 5).map(ownerName).join('、') + (common.length > 5 ? ' 等' : '') + '）';
    if (aMentionsB || bMentionsA) {
      var who = [];
      if (aMentionsB) who.push('《' + a.name + '》');
      if (bMentionsA) who.push('《' + b.name + '》');
      linkLine += '；' + who.join('与') + '笔记正文中相互提及';
    }
    lines.push(linkLine);
    var wa = (a.works || []).slice(0, 3), wb = (b.works || []).slice(0, 3);
    if (wa.length || wb.length) {
      lines.push('· 代表作：' + a.name + (wa.length ? '《' + wa.join('》《') + '》' : '未列出') + '；' + b.name + (wb.length ? '《' + wb.join('》《') + '》' : '未列出'));
    }
    if (ids.length > 2) lines.push('· 另外提到的：' + ids.slice(2).join('、'));
    return mk('relation', lines.join('\n'), ids, [
      '介绍一下' + a.name, a.name + '的代表作有哪些？', b.name + '属于哪些流派？'
    ]);
  }

  function compareSchools(ids) {
    ids = ids.slice(0, 3);
    var a = schoolById[ids[0]], b = schoolById[ids[1]];
    if (!a || !b) return schoolAnswer(ids[0]);
    var ma = memberIds(a.id).filter(function (x) { return personById[x]; });
    var mb = memberIds(b.id).filter(function (x) { return personById[x]; });
    var common = ma.filter(function (x) { return mb.indexOf(x) >= 0; });
    var lines = ['**' + a.name + '** 与 **' + b.name + '**：'];
    lines.push('· 时期：' + a.name + ' — ' + (a.period || '未标注') + '；' + b.name + ' — ' + (b.period || '未标注'));
    lines.push('· 人数：' + a.name + ' ' + ma.length + ' 位；' + b.name + ' ' + mb.length + ' 位');
    if (a.core && a.core.length) lines.push('· ' + a.name + '核心主张：' + a.core.join('、'));
    if (b.core && b.core.length) lines.push('· ' + b.name + '核心主张：' + b.core.join('、'));
    lines.push('· 共同成员：' + (common.length ? common.join('、') + '（' + common.length + ' 位）' : '无'));
    if (ids.length > 2) lines.push('· 另外提到的：' + ids.slice(2).join('、'));
    return mk('school', lines.join('\n'), ids, [
      a.name + '有哪些代表人物？', b.name + '有哪些代表人物？', '介绍一下' + a.name
    ]);
  }

  function pritzkerIntro() {
    var winners = PEOPLE.filter(function (p) { return pritzkerYear(p); });
    var earliest = winners.slice().sort(function (a, b) { return pritzkerYear(a) - pritzkerYear(b); })[0];
    var lines = ['普利兹克建筑奖（Pritzker Architecture Prize）设立于 1979 年，由凯悦基金会创办，每年表彰对建筑有突出贡献的在世建筑师，被誉为「建筑界的诺贝尔奖」。'];
    lines.push('· 本站 ' + PEOPLE.length + ' 位' + TERM.person + '中，有 ' + winners.length + ' 位获得该奖（含追授）。');
    lines.push('· 最早出现在本站名单中的是 ' + pritzkerYear(earliest) + ' 年的 ' + earliest.name + '。');
    return mk('list', lines.join('\n'), [], ['普利兹克奖得主有哪些？', '介绍一下' + earliest.name, earliest.name + '的代表作有哪些？']);
  }

  function pritzkerList(opts) {
    opts = opts || {};
    var list = PEOPLE.filter(function (p) { return pritzkerYear(p); });
    var desc = [];
    if (opts.schools && opts.schools.length) {
      var ids = {};
      opts.schools.forEach(function (s) { memberIds(s.id).forEach(function (pid) { ids[pid] = 1; }); });
      list = list.filter(function (p) { return ids[p.id]; });
      desc.push('「' + opts.schools[0].name + '」中');
    }
    if (opts.nations && opts.nations.length) { list = list.filter(function (p) { return matchNation(p, opts.nations); }); desc.push(opts.nations.join(' / ') + '的'); }
    if (opts.eras && opts.eras.length) { list = list.filter(function (p) { return opts.eras.indexOf(p.era) >= 0; }); desc.push(opts.eras.join(' / ') + '的'); }
    list.sort(function (a, b) { return pritzkerYear(a) - pritzkerYear(b); });
    if (!list.length) {
      return mk('list', '没有找到符合条件的普利兹克建筑奖得主。', [], initialSuggestions());
    }
    var lines = ['本站 ' + PEOPLE.length + ' 位' + TERM.person + '中，' + desc.join('') + '共有 **' + list.length + ' 位** 获得普利兹克建筑奖：'];
    var chunks = [];
    list.slice().reverse().forEach(function (p) { chunks.push(pritzkerYear(p) + ' ' + p.name); });
    for (var i = 0; i < chunks.length; i += 3) lines.push('· ' + chunks.slice(i, i + 3).join(' · '));
    var srcIds = list.slice().reverse().slice(0, 5).map(function (p) { return p.id; });
    if (opts.schools && opts.schools.length) srcIds.unshift(opts.schools[0].id);
    var latest = list[list.length - 1];
    return mk('list', lines.join('\n'), srcIds, [
      '介绍一下' + latest.name, latest.name + '的代表作有哪些？',
      opts.nations && opts.nations.length ? '哪个流派人数最多？' : (opts.schools && opts.schools.length ? opts.schools[0].name + '有哪些代表人物？' : '哪个流派人数最多？')
    ]);
  }

  function workOwnerAnswer(hit) {
    var p = personById[hit.id];
    if (!p) return null;
    var lines = ['《' + hit.work + '》是 **' + p.name + '** 的作品。'];
    lines.push('· ' + TERM.person + '：' + p.name + '（' + [p.nation, p.era].filter(Boolean).join(' / ') + '）');
    if (p.schools && p.schools.length) lines.push('· 所属' + TERM.school + '：' + p.schools.join('、'));
    var others = (p.works || []).filter(function (w) { return w !== hit.work; });
    if (others.length) lines.push('· 他的其他代表作：' + others.slice(0, 3).join('、'));
    return mk('person', lines.join('\n'), [p.id].concat(p.schools || []), [
      p.name + '的代表作有哪些？', '介绍一下' + p.name, p.name + '属于哪些流派？'
    ]);
  }

  function filterPeople(opts) {
    var out = PEOPLE.slice();
    if (opts.schools && opts.schools.length) {
      var set = {};
      opts.schools.forEach(function (s) { memberIds(s.id).forEach(function (pid) { set[pid] = 1; }); });
      out = out.filter(function (p) { return set[p.id]; });
    }
    if (opts.nations && opts.nations.length) out = out.filter(function (p) { return matchNation(p, opts.nations); });
    if (opts.eras && opts.eras.length) out = out.filter(function (p) { return opts.eras.indexOf(p.era) >= 0; });
    return out;
  }

  function peopleByFilter(q, opts) {
    var list = filterPeople(opts);
    var label = '';
    if (opts.schools && opts.schools.length) label += '「' + opts.schools[0].name + '」中的';
    if (opts.nations && opts.nations.length) label += opts.nations.join(' / ');
    if (opts.eras && opts.eras.length) label += opts.eras.join(' / ');
    var head = label + TERM.person;
    if (!list.length) {
      return mk('list', '本站暂时没有符合「' + head + '」条件的收录。', [], initialSuggestions());
    }
    var lines = ['本站收录的' + head + '共有 **' + list.length + ' 位**：'];
    list.forEach(function (p) {
      var bl = bornLine(p);
      lines.push('· ' + p.name + '（' + [bl, p.era || ''].filter(Boolean).join('，') + '）');
    });
    var srcIds = [].concat(opts.schools && opts.schools.length ? opts.schools[0].id : [], list.slice(0, 4).map(function (p) { return p.id; }));
    return mk('list', lines.join('\n'), srcIds, [
      '介绍一下' + list[0].name, list[0].name + '的代表作有哪些？', '哪个流派人数最多？'
    ]);
  }

  function statsAnswer(q) {
    var rank = schoolRanking();
    if (/哪个流派.*(最多|最少|最大|最小)|人数最多|人数最少|流派.*(排名|排行|人数|分布)|最多.*流派|最少.*流派/.test(q)) {
      var lines = ['按本站收录的' + TERM.person + '人数，' + SCHOOLS.length + ' 个' + TERM.school + '排名如下：'];
      rank.forEach(function (r) { lines.push('· ' + r.name + '：' + r.n + ' 位'); });
      var maxN = rank[0].n, minN = rank[rank.length - 1].n;
      var most = rank.filter(function (r) { return r.n === maxN; }).map(function (r) { return r.name; });
      var least = rank.filter(function (r) { return r.n === minN; }).map(function (r) { return r.name; });
      lines.push('人数最多的是 **' + most.join('、') + '**（' + maxN + ' 位）；最少的是 **' + least.join('、') + '**（各 ' + minN + ' 位）。');
      return mk('list', lines.join('\n'), [rank[0].id, rank[rank.length - 1].id], [
        rank[0].name + '有哪些代表人物？', '普利兹克奖得主有哪些？', '介绍一下' + rank[0].name
      ]);
    }
    if (/哪些流派|流派有哪些|哪些学派|有哪几个流派|流派列表|所有流派|全部流派/.test(q)) {
      var l2 = ['本站收录 ' + SCHOOLS.length + ' 个' + TERM.school + '（按人数排序）：'];
      rank.forEach(function (r) { l2.push('· ' + r.name + '（' + r.n + ' 位' + (r.period ? '，' + r.period : '') + '）'); });
      return mk('list', l2.join('\n'), rank.slice(0, 3).map(function (r) { return r.id; }), [
        rank[0].name + '有哪些代表人物？', '哪个流派人数最多？', '普利兹克奖得主有哪些？'
      ]);
    }
    var eras = {};
    PEOPLE.forEach(function (p) { var k = p.era || '未标注'; eras[k] = (eras[k] || 0) + 1; });
    var winners = PEOPLE.filter(function (p) { return pritzkerYear(p); }).length;
    var lines3 = ['本站共收录 **' + PEOPLE.length + ' 位' + TERM.person + '**、**' + SCHOOLS.length + ' 个' + TERM.school + '**、**' + EDGES.length + ' 条关联**。'];
    lines3.push('· ' + TERM.era + '分布：' + Object.keys(eras).map(function (k) { return k + ' ' + eras[k] + ' 位'; }).join('、'));
    lines3.push('· 人数最多的' + TERM.school + '：' + rank[0].name + '（' + rank[0].n + ' 位）');
    lines3.push('· 获普利兹克建筑奖：' + winners + ' 位');
    return mk('list', lines3.join('\n'), [rank[0].id], ['哪个流派人数最多？', '普利兹克奖得主有哪些？', '哪些流派？']);
  }

  function allPeopleAnswer() {
    var order = [], groups = {};
    PEOPLE.forEach(function (p) {
      var k = p.era || '其他';
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(p.name);
    });
    var pref = ['先驱', '第一代', '战后', '当代', '新生代'];
    order.sort(function (a, b) { var ia = pref.indexOf(a), ib = pref.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
    var lines = ['本站收录的 ' + PEOPLE.length + ' 位' + TERM.person + '（按' + TERM.era + '分组）：'];
    order.forEach(function (k) { lines.push('· ' + k + '（' + groups[k].length + '）：' + groups[k].join('、')); });
    return mk('list', lines.join('\n'), order.slice(0, 2).reduce(function (acc, k) { return acc.concat(groups[k].slice(0, 1)); }, []), [
      '普利兹克奖得主有哪些？', '哪个流派人数最多？', '介绍一下' + PEOPLE[0].name
    ]);
  }

  function allSchoolsAnswer() {
    var rank = schoolRanking();
    var lines = ['本站收录 ' + SCHOOLS.length + ' 个' + TERM.school + '：'];
    rank.forEach(function (r) { lines.push('· ' + r.name + '（' + r.n + ' 位' + (r.period ? '，' + r.period : '') + '）'); });
    return mk('list', lines.join('\n'), rank.slice(0, 3).map(function (r) { return r.id; }), [
      rank[0].name + '有哪些代表人物？', '哪个流派人数最多？', '普利兹克奖得主有哪些？'
    ]);
  }

  function composeHits(hits, q, suggestions) {
    var qt = uniq(tokenize(q));
    var picked = [], perOwner = {}, seenKey = {};
    for (var i = 0; i < hits.length && picked.length < 3; i++) {
      var h = hits[i], d = h.d, key = d.owner + '|' + d.section + '|' + d.text.slice(0, 14);
      if (seenKey[key]) continue;
      if ((perOwner[d.owner] || 0) >= 2) continue;
      if (picked.length && h.s < hits[0].s * 0.45) continue;
      picked.push(h); perOwner[d.owner] = (perOwner[d.owner] || 0) + 1; seenKey[key] = 1;
    }
    var lines = ['我在笔记里找到 ' + picked.length + ' 处相关记载：'];
    var sources = [];
    picked.forEach(function (h) {
      var d = h.d;
      lines.push('· 《' + ownerName(d.owner) + '》' + (d.section ? '「' + d.section + '」' : '') + '：' + snippet(d.text, qt, 120));
      if (sources.indexOf(d.owner) < 0) sources.push(d.owner);
    });
    return mk('search', lines.join('\n'), sources.slice(0, 4), suggestions || initialSuggestions());
  }

  function retrievalAnswer(q) {
    var hits = retrieve(q, null);
    if (hits.length && hits[0].s >= 3.2) return composeHits(hits, q);
    return mk('none', '我还没在笔记里找到和这个问题直接相关的记载。\n可以带上具体的大师或' + TERM.school + '名再问一次，或者试试下面的问题：', [], initialSuggestions());
  }

  function scopedRetrieval(q, type, id) {
    var hits = retrieve(q, [id]);
    if (hits.length && hits[0].s >= 2.2) {
      return composeHits(hits, q, type === 'person' ? personSuggs(id, 'bio') : schoolSuggs(id, 'summary'));
    }
    var base = type === 'person' ? personAnswer(id, 'bio') : schoolAnswer(id);
    if (!base) return retrievalAnswer(q);
    base.text = '笔记里没有直接写到这一点，先给出《' + (type === 'person' ? personById[id].name : schoolById[id].name) + '》的简要档案：\n' + base.text;
    return base;
  }

  function helpText() {
    var ex = initialSuggestions();
    var lines = ['我是「星图问答」✦ 已读完本站 **' + PEOPLE.length + ' 位' + TERM.person + '**、**' + SCHOOLS.length + ' 个' + TERM.school + '** 的全部笔记。'];
    lines.push('可以这样问我：');
    ex.forEach(function (t) { lines.push('· ' + t); });
    lines.push('也可以直接输入任意问题，比如某位大师的生卒、国籍、代表作、设计理念，或某个' + TERM.school + '的主张与成员。');
    lines.push('点击回答下方的来源标签，可以在星图里定位并展开对应笔记。');
    return lines.join('\n');
  }

  /* ---------------- 路由 ---------------- */
  function route(q, D) {
    var persons = D.persons, schools = D.schools, works = D.works, nations = D.nations, eras = D.eras, F = D.F;
    var r;

    // 1) 只提到作品名：归属
    if (!persons.length && !schools.length && works.length) {
      r = workOwnerAnswer(works[0]);
      if (r) return r;
    }

    // 2) 两位及以上人物：关系 / 对照
    if (persons.length >= 2) {
      r = comparePersons(persons);
      if (r) return r;
    }

    // 3) 一位人物 + 一个流派：归属
    if (persons.length === 1 && schools.length === 1) {
      return personSchoolRelation(persons[0], schools[0]);
    }

    // 4) 人物主体
    if (persons.length === 1) {
      var pid = persons[0];
      if (F.pritzker) return personPritzker(pid);
      if (F.work) return personWorks(pid);
      if (F.school) return personSchools(pid);
      if (F.mentor) return personRelations(pid, q);
      if (F.core) return personCore(pid);
      if (F.nation) return personNation(pid);
      if (F.era) return personLife(pid);
      if (F.relation && /和|与|跟|同/.test(q)) {
        var relBase = personAnswer(pid, 'bio');
        relBase.text = '只识别到一位' + TERM.person + '「' + personById[pid].name + '」，另一位可能未被本站收录；先给出 TA 的资料：\n' + relBase.text;
        return relBase;
      }
      if (F.bio || F.member) return personAnswer(pid, 'bio');
      if (/为什么|为何|怎么|如何|怎样|哪一年|何时|哪里|哪些/.test(q)) return scopedRetrieval(q, 'person', pid);
      return personAnswer(pid, 'bio');
    }

    // 5) 无实体：全局问题
    if (!schools.length) {
      if (F.pritzker && !(nations.length || eras.length)) return pritzkerList({});
      if (F.pritzker) return pritzkerList({ nations: nations, eras: eras });
      if (nations.length && (F.member || F.stats || /哪些|有谁|谁|几|名单|列出/.test(q))) return peopleByFilter(q, { nations: nations, eras: eras });
      if (eras.length && (F.member || F.stats || /哪些|有谁|谁|几|名单|列出/.test(q))) return peopleByFilter(q, { eras: eras });
      if (/(列出|所有|全部|名单|盘点)/.test(q) && /(建筑师|大师|人物|导演|哲学家|设计师|作家)/.test(q)) return allPeopleAnswer();
      if (/(哪些|有谁|哪几位)/.test(q) && /(建筑师|大师|人物|设计师|导演|哲学家)/.test(q)) return allPeopleAnswer();
      if (F.stats || /哪个流派|流派.*(最多|最少|排名|人数|分布)|流派有哪些|哪些流派/.test(q)) return statsAnswer(q);
      if (/(流派|学派)/.test(q) && /(有哪些|哪些|列表|介绍|都有)/.test(q)) return allSchoolsAnswer();
      return retrievalAnswer(q);
    }

    // 6) 流派主体
    var sid = schools[0];
    if (schools.length >= 2) return compareSchools(schools);
    if (F.work) return schoolWorks(sid);
    if (F.pritzker) return pritzkerList({ schools: [schoolById[sid]], nations: nations, eras: eras });
    if (nations.length || eras.length) return peopleByFilter(q, { schools: [schoolById[sid]], nations: nations, eras: eras });
    if (F.stats && /多少|几位|几个|人数|一共|总共/.test(q) && !/哪些|有谁|谁/.test(q)) return schoolCount(sid);
    var asksMembers = F.member || /(建筑师|大师|人物|代表|成员|谁)/.test(q);
    if (F.core && !asksMembers) return schoolCore(sid);
    if (asksMembers) return schoolMembers(sid);
    if (/是什么|什么是|介绍|简介/.test(q) || !/为什么|为何|怎么|如何|怎样|哪一年|何时/.test(q)) return schoolAnswer(sid);
    return scopedRetrieval(q, 'school', sid);
  }

  /* ---------------- 问答引擎入口（带多轮上下文） ---------------- */
  function freshCtx() { return { lastPerson: null, lastSchool: null, lastFocus: null }; }
  var ctx = freshCtx();

  function answer(q, opts) {
    opts = opts || {};
    var raw = String(q == null ? '' : q).trim();
    if (!raw) return mk('none', '想问点什么？可以直接输入问题，或点下面的推荐问题。', [], initialSuggestions());
    var qPlain = raw.replace(/\s+/g, ' ').replace(/[？?！!。.,，~～]+$/g, '');

    if (/^(你好|您好|hi|hello|嗨|哈喽|在吗|哈啰|hey)(呀|啊|哦|呀～)?$/i.test(qPlain)) {
      return mk('smalltalk', '你好！我是星图问答助手 ✦ 关于' + TERM.person + '与' + TERM.school + '的问题都可以问我。', [], initialSuggestions());
    }
    if (/^(谢谢|感谢|多谢|thanks|thank you|thx|好的谢谢)(你|啦|了)?$/i.test(qPlain)) {
      return mk('smalltalk', '不客气～ 还想了解什么，随时问我。', [], initialSuggestions());
    }
    if (/^(你是谁|你叫什么|你能做什么|你会什么|怎么用|如何使用|使用说明|帮助|help)/i.test(qPlain)) {
      return mk('help', helpText(), [], initialSuggestions());
    }

    var det = detect(qPlain);
    var persons = det.persons.slice(), schools = det.schools.slice();
    var qNoTa = qPlain.replace(/其他|其它|他人|吉他/g, '');

    // 「他和 X 是什么关系」：只识别到 X 时把上一轮人物一起带上
    if (persons.length >= 1 && ctx.lastPerson && personById[ctx.lastPerson] && persons.indexOf(ctx.lastPerson) < 0) {
      if (/(他|她|这位|此人|该大师|该建筑师)/.test(qNoTa) && /和|与|跟|同/.test(qNoTa)) persons.unshift(ctx.lastPerson);
    }
    // 指代 / 承接上一轮
    if (!persons.length && !schools.length) {
      var saysSchool = (/(这个|该|这一|这门|那个)(流派|学派)|它(的|有|是)?/.test(qPlain)) && ctx.lastSchool && schoolById[ctx.lastSchool];
      var saysPerson = /(他|她|这位|此人|该大师|该建筑师|这个人)/.test(qNoTa) && ctx.lastPerson && personById[ctx.lastPerson];
      if (saysSchool && !saysPerson) { schools = [ctx.lastSchool]; }
      else if (saysPerson) { persons = [ctx.lastPerson]; }
      else if (ctx.lastFocus) {
        var genericList = /普利兹克|得主|哪些流派|哪个流派|流派排名|流派有哪些|流派.*最多|多少位|一共|总共|所有|全部|列出|盘点|名单|哪个流派人数/.test(qPlain);
        if (hasIntentFlag(qPlain) && !genericList) {
          if (ctx.lastFocus.type === 'person' && personById[ctx.lastFocus.id]) persons = [ctx.lastFocus.id];
          else if (ctx.lastFocus.type === 'school' && schoolById[ctx.lastFocus.id]) schools = [ctx.lastFocus.id];
        }
      }
    }

    var works = persons.length ? [] : detectWorks(qPlain);
    var nations = detectNations(qPlain);
    var eras = detectEras(qPlain);
    var F = {
      relation: RX.relation.test(qPlain),
      pritzker: RX.pritzker.test(qPlain),
      work: RX.work.test(qPlain),
      school: RX.school.test(qPlain),
      nation: RX.nation.test(qPlain),
      era: RX.era.test(qPlain),
      core: RX.core.test(qPlain),
      bio: RX.bio.test(qPlain),
      member: RX.member.test(qPlain),
      stats: RX.stats.test(qPlain),
      mentor: RX.mentor.test(qPlain)
    };
    // 「普利兹克奖是什么」→ 奖项介绍
    if (!persons.length && !schools.length && F.pritzker && /是什么|什么是|介绍|含义/.test(qPlain) && !/得主|获奖|谁/.test(qPlain)) {
      var intro = pritzkerIntro();
      if (!opts.noCtx) { /* 不改上下文 */ }
      return intro;
    }

    var ans = route(qPlain, { persons: persons, schools: schools, works: works, nations: nations, eras: eras, F: F });
    if (!ans) ans = retrievalAnswer(qPlain);

    if (!opts.noCtx) {
      if (persons.length) { ctx.lastPerson = persons[persons.length - 1]; ctx.lastFocus = { type: 'person', id: ctx.lastPerson }; }
      if (schools.length) {
        ctx.lastSchool = schools[schools.length - 1];
        if (ans.kind === 'school' || !persons.length) ctx.lastFocus = { type: 'school', id: ctx.lastSchool };
      }
    }
    return ans;
  }

  /* 可选：大模型增强（默认走本站 Netlify Function 的 DeepSeek 代理；也可在设置里填自定义 OpenAI 兼容接口） */
  var LLM_KEY = 'arch_atlas_chat_llm';
  var PROXY_URL = './.netlify/functions/chat';
  var builtin = null, probePromise = null;
  function isProxyEndpoint(u) { return /(^|\/)\.netlify\/functions\/chat(\?|$)/.test(String(u || '')); }
  function normalizeEndpoint(u) {
    u = String(u || '').trim().replace(/\/+$/, '');
    if (!/\/chat\/completions$/i.test(u)) {
      if (/\/v\d+$/i.test(u)) u += '/chat/completions';
    }
    return u;
  }
  function readCfg() {
    try {
      var s = localStorage.getItem(LLM_KEY);
      if (!s) return null;
      var o = JSON.parse(s);
      if (!o || !o.endpoint || !o.model) return null;
      return o;
    } catch (e) { return null; }
  }
  function getLLM() {
    var c = readCfg();
    if (c) { c.endpoint = normalizeEndpoint(c.endpoint); c.proxy = isProxyEndpoint(c.endpoint); return c; }
    return builtin;
  }
  function probeBuiltin() {
    if (builtin) return Promise.resolve(builtin);
    if (probePromise) return probePromise;
    if (typeof fetch !== 'function' || location.protocol === 'file:') return Promise.resolve(null);
    probePromise = fetch(PROXY_URL, { method: 'GET', cache: 'no-store' }).then(function (res) {
      if (!res.ok) return null;
      return res.json().then(function (j) {
        if (j && j.ok) {
          builtin = { endpoint: PROXY_URL, model: j.model || 'deepseek-chat', key: '', proxy: true, provider: j.provider || 'deepseek' };
        }
        return builtin;
      });
    }).catch(function () { return null; }).then(function (b) {
      probePromise = null;
      updateSub();
      if (b && setPop && setPop.classList.contains('open')) refreshSettings();
      return b;
    });
    return probePromise;
  }
  var SYSTEM_PROMPT = '你是嵌入在星图网站里的问答助手「星图问答」。请只根据下方提供的本站笔记摘录回答用户问题：\n' +
    '1. 使用简体中文，语气亲切、简洁，先给结论再展开；列举时每行以「· 」开头。\n' +
    '2. 笔记没有写到的内容请明确说明「笔记中没有记载」，不要编造人名、年份或作品。\n' +
    '3. 必要时在句末用《笔记名》标注出处。\n' +
    '4. 回答尽量控制在 300 字以内，除非用户要求详细展开。';

  function factSheet(id, isPerson) {
    if (isPerson) {
      var p = personById[id], arr = [];
      arr.push('姓名：' + p.id + (p.aliases && p.aliases.length ? '（' + p.aliases.join('、') + '）' : ''));
      arr.push('生卒：' + (p.life || '未详') + '；国籍：' + (p.nation || '未详') + '；' + TERM.era + '：' + (p.era || '未详') + '；身份：' + (p.role || '未详'));
      arr.push(TERM.school + '：' + ((p.schools || []).join('、') || '未标注') + '；荣誉：' + (p.pritzker || '无'));
      arr.push('代表作：' + ((p.works || []).join('、') || '未列出') + '；关键词：' + ((p.keywords || []).join('、') || '无'));
      var q0 = quoteOf(id);
      if (q0) arr.push('一句话：' + q0);
      return arr.join('\n');
    }
    var s = schoolById[id];
    return ['名称：' + s.id + (s.aliases && s.aliases.length ? '（' + s.aliases.join('、') + '）' : ''),
      '时期：' + (s.period || '未详'),
      '核心主张：' + ((s.core || []).join('、') || '未列出'),
      '代表' + TERM.person + '：' + (memberIds(id).join('、') || '未列出')].join('\n');
  }
  function overviewLine() {
    var eras = {};
    PEOPLE.forEach(function (p) { var k = p.era || '未标注'; eras[k] = (eras[k] || 0) + 1; });
    var rank = schoolRanking();
    return '【全站概览】共 ' + PEOPLE.length + ' 位' + TERM.person + '、' + SCHOOLS.length + ' 个' + TERM.school + '、' + EDGES.length + ' 条关联。' +
      TERM.school + '人数：' + rank.map(function (r) { return r.name + ' ' + r.n; }).join('、') + '。' +
      TERM.era + '分布：' + Object.keys(eras).map(function (k) { return k + ' ' + eras[k]; }).join('、') + '。';
  }
  function contextPack(q) {
    var det = detect(q), parts = [overviewLine()];
    var ids = det.persons.concat(det.schools).slice(0, 3);
    if (!ids.length) {
      retrieve(q, null).slice(0, 5).forEach(function (h) {
        parts.push('《' + ownerName(h.d.owner) + '·' + h.d.section + '》' + clip(h.d.text, 220));
      });
    } else {
      ids.forEach(function (id) {
        var isP = !!personById[id];
        parts.push('【' + (isP ? '人物' : TERM.school) + '：' + ownerName(id) + '】\n' + factSheet(id, isP));
        retrieve(q, [id]).slice(0, 3).forEach(function (h) {
          parts.push('（《' + ownerName(id) + '·' + h.d.section + '》' + clip(h.d.text, 200) + '）');
        });
      });
    }
    return parts.join('\n');
  }
  var llmHist = [];
  function llmAsk(q, cfg, onDelta) {
    var messages = [{ role: 'system', content: SYSTEM_PROMPT + '\n\n【资料库摘录（来自本站笔记）】\n' + contextPack(q) }];
    llmHist.slice(-8).forEach(function (h) {
      messages.push({ role: h.role === 'user' ? 'user' : 'assistant', content: h.text });
    });
    messages.push({ role: 'user', content: q });
    var headers = { 'Content-Type': 'application/json' };
    if (cfg.key) headers['Authorization'] = 'Bearer ' + cfg.key;
    var reqBody = cfg.proxy
      ? { messages: messages }
      : { model: cfg.model, messages: messages, temperature: 0.35, stream: true };
    return fetch(cfg.endpoint, {
      method: 'POST', headers: headers,
      body: JSON.stringify(reqBody)
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          var em = '';
          try { var ej = JSON.parse(t); em = (ej && ej.error && (ej.error.message || ej.error)) || ''; } catch (e) { em = t; }
          throw new Error('HTTP ' + res.status + (em ? ' ' + String(em).slice(0, 90) : ''));
        });
      }
      var ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.indexOf('text/event-stream') < 0) {
        return res.text().then(function (t) {
          var j; try { j = JSON.parse(t); } catch (e) { throw new Error('返回格式无法解析'); }
          var ch = j && j.choices && j.choices[0];
          var c = (ch && ((ch.delta && ch.delta.content) || (ch.message && ch.message.content))) || (j && j.message && j.message.content);
          if (!c) throw new Error((j && j.error && j.error.message) || '没有返回内容');
          onDelta(c);
        });
      }
      var reader = res.body.getReader(), dec = new TextDecoder('utf-8'), buf = '';
      function handleLine(line) {
        line = line.trim();
        if (line.indexOf('data:') !== 0) return;
        var payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        var j; try { j = JSON.parse(payload); } catch (e) { return; }
        if (j.error) throw new Error(j.error.message || '接口报错');
        var ch = j.choices && j.choices[0];
        var c = ch && ((ch.delta && ch.delta.content) || (ch.message && ch.message.content));
        if (c) onDelta(c);
      }
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) { if (buf.trim()) handleLine(buf); return; }
          buf += dec.decode(r.value, { stream: true });
          var i;
          while ((i = buf.indexOf('\n')) >= 0) {
            var line = buf.slice(0, i); buf = buf.slice(i + 1);
            if (line.trim()) handleLine(line);
          }
          return pump();
        });
      }
      return pump();
    });
  }

  /* ---------------- 界面 ---------------- */
  var chatEl = document.getElementById('chat'), fabEl = document.getElementById('chatFab');
  if (!chatEl || !fabEl) return;
  var msgsEl = document.getElementById('chatMsgs'), suggEl = document.getElementById('chatSugg');
  var formEl = document.getElementById('chatForm'), inputEl = document.getElementById('chatInput'), sendEl = document.getElementById('chatSend');
  var subEl = document.getElementById('chatSub'), setPop = document.getElementById('chatSettings');
  var setEp = document.getElementById('chatSetEndpoint'), setModel = document.getElementById('chatSetModel'), setKey = document.getElementById('chatSetKey');
  var setStatus = document.getElementById('chatSetStatus');

  var TYPING_HTML = '<span class="chat-typing"><i></i><i></i><i></i></span>';
  var busy = false, generation = 0, curReveal = null, welcomed = false;

  function richHTML(text) {
    return esc(text)
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/^· /gm, '<span class="chat-bullet">·</span> ');
  }
  function scrollBottom() { if (msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight; }
  function msgEl(role) {
    var wrap = document.createElement('div'); wrap.className = 'chat-msg ' + role;
    var ava = document.createElement('div'); ava.className = 'chat-ava'; ava.textContent = role === 'bot' ? '✦' : '你';
    var col = document.createElement('div'); col.className = 'chat-col';
    var bub = document.createElement('div'); bub.className = 'chat-bub';
    col.appendChild(bub); wrap.appendChild(ava); wrap.appendChild(col);
    return { wrap: wrap, bub: bub, col: col };
  }
  function updateSub() {
    var cfg = getLLM();
    var mode = cfg ? (cfg.proxy ? 'DeepSeek' : '大模型') : '本地引擎';
    subEl.textContent = PEOPLE.length + ' 位' + TERM.person + ' · ' + SCHOOLS.length + ' 个' + TERM.school + ' · ' + mode;
  }
  function setSuggestions(list) {
    suggEl.innerHTML = '';
    (list || []).slice(0, 4).forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chat-sugg'; b.textContent = t;
      b.addEventListener('click', function () { askAndSend(t); });
      suggEl.appendChild(b);
    });
  }
  function jumpToNode(id) {
    if (!N[id]) return;
    closeChat();
    try { ATLAS.open(id); } catch (e) { }
  }
  function finishMsg(m, ans) {
    var meta = document.createElement('div'); meta.className = 'chat-meta';
    (ans.sources || []).forEach(function (id) {
      var s = src(id); if (!s) return;
      var chip = document.createElement('button'); chip.type = 'button'; chip.className = 'chat-src'; chip.title = '在星图中定位并展开笔记';
      var dot = document.createElement('i'); dot.style.background = s.color; dot.style.boxShadow = '0 0 7px ' + s.color;
      var nm = document.createElement('span'); nm.textContent = s.name;
      var kind = document.createElement('em'); kind.textContent = s.type === 'person' ? TERM.person : TERM.school;
      chip.appendChild(dot); chip.appendChild(nm); chip.appendChild(kind);
      chip.addEventListener('click', function () { jumpToNode(s.id); });
      meta.appendChild(chip);
    });
    if (meta.childNodes.length) m.col.appendChild(meta);
    if (ans.note) {
      var nt = document.createElement('div'); nt.className = 'chat-note'; nt.textContent = ans.note;
      m.col.appendChild(nt);
    }
    setSuggestions(ans.suggestions || []);
  }
  function addBotInstant(ans) {
    var m = msgEl('bot');
    m.bub.innerHTML = richHTML(ans.text || '');
    msgsEl.appendChild(m.wrap);
    if (ans.sources || ans.note) finishMsg(m, ans);
    setSuggestions(ans.suggestions || []);
    scrollBottom();
  }
  function finishReveal() { if (curReveal) { var r = curReveal; r.finish(); } }
  function addBotAnswer(ans) {
    var m = msgEl('bot');
    m.bub.innerHTML = TYPING_HTML;
    msgsEl.appendChild(m.wrap); scrollBottom();
    var text = String(ans.text || '');
    var finished = false, tmr = 0, raf = 0;
    function complete() {
      if (finished) return; finished = true;
      clearTimeout(tmr); if (raf) cancelAnimationFrame(raf);
      if (curReveal && curReveal.owner === m) curReveal = null;
      m.bub.innerHTML = richHTML(text);
      finishMsg(m, ans);
      scrollBottom();
    }
    curReveal = { owner: m, finish: complete, cancel: function () { finished = true; clearTimeout(tmr); if (raf) cancelAnimationFrame(raf); curReveal = null; } };
    tmr = setTimeout(function () {
      var start = performance.now(), dur = Math.min(1200, Math.max(240, text.length * 6));
      (function step() {
        if (finished) return;
        var k = Math.min(1, (performance.now() - start) / dur);
        var n = Math.min(text.length, Math.max(1, Math.floor(text.length * (1 - Math.pow(1 - k, 2)))));
        m.bub.innerHTML = richHTML(text.slice(0, n));
        scrollBottom();
        if (k < 1) raf = requestAnimationFrame(step); else complete();
      })();
    }, 200);
  }
  function welcomeText() {
    return '我是星图问答助手 ✦ 已读完本站 **' + PEOPLE.length + ' 位' + TERM.person + '**、**' + SCHOOLS.length + ' 个' + TERM.school + '** 的全部笔记。\n可以问我某位大师的代表作、生平、' + TERM.school + '与理念，某个' + TERM.school + '的代表人物与主张，或两位大师之间的关系；点击回答下方的来源标签，还能在星图里直接定位。';
  }

  function autoGrow() {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 96) + 'px';
  }
  function openChat() {
    var panel = document.getElementById('panel');
    if (panel && panel.classList.contains('open')) {
      var pc = document.getElementById('panelClose'); if (pc) pc.click();
    }
    chatEl.classList.add('open'); chatEl.setAttribute('aria-hidden', 'false');
    document.body.classList.add('chat-open');
    fabEl.setAttribute('aria-expanded', 'true');
    if (!welcomed) {
      welcomed = true;
      addBotInstant({ text: welcomeText(), sources: [], suggestions: initialSuggestions() });
    }
    if (window.innerWidth > 900) setTimeout(function () { try { inputEl.focus(); } catch (e) { } }, 260);
  }
  function closeChat() {
    if (!chatEl.classList.contains('open')) return;
    chatEl.classList.remove('open'); chatEl.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('chat-open');
    fabEl.setAttribute('aria-expanded', 'false');
    if (setPop) setPop.classList.remove('open');
    inputEl.blur();
  }
  function clearChat() {
    generation++;
    if (curReveal) curReveal.cancel();
    busy = false; sendEl.disabled = false; inputEl.disabled = false;
    llmHist = []; ctx = freshCtx(); msgsEl.innerHTML = ''; welcomed = true;
    addBotInstant({ text: welcomeText(), sources: [], suggestions: initialSuggestions() });
  }

  function askAndSend(text) {
    text = String(text || '').trim();
    if (!text || busy) return;
    finishReveal();
    closeSettings();
    var um = msgEl('user'); um.bub.textContent = text;
    msgsEl.appendChild(um.wrap); scrollBottom();
    setSuggestions([]);
    inputEl.value = ''; autoGrow();
    var gen = generation;
    var preHist = llmHist.slice(-8);
    var ans = window.__chat.ask(text);
    var cfg = getLLM();
    if (!cfg) {
      llmHist.push({ role: 'user', text: text });
      llmHist.push({ role: 'bot', text: ans.text });
      if (llmHist.length > 24) llmHist = llmHist.slice(-24);
      addBotAnswer(ans);
      return;
    }
    busy = true; sendEl.disabled = true; inputEl.disabled = true;
    var m = msgEl('bot'); m.bub.innerHTML = TYPING_HTML;
    msgsEl.appendChild(m.wrap); scrollBottom();
    var got = '';
    // 临时把历史换成不含本条的快照
    var savedHist = llmHist.slice();
    llmHist = preHist;
    llmAsk(text, cfg, function (delta) {
      if (gen !== generation) return;
      got += delta;
      m.bub.innerHTML = richHTML(got);
      scrollBottom();
    }).then(function () {
      llmHist = savedHist;
      if (gen !== generation) return;
      if (!got.trim()) throw new Error('没有返回内容');
      busy = false; sendEl.disabled = false; inputEl.disabled = false;
      m.bub.innerHTML = richHTML(got);
      finishMsg(m, ans);
      llmHist.push({ role: 'user', text: text });
      llmHist.push({ role: 'bot', text: got });
      if (llmHist.length > 24) llmHist = llmHist.slice(-24);
      scrollBottom();
    }).catch(function (err) {
      llmHist = savedHist;
      if (gen !== generation) return;
      busy = false; sendEl.disabled = false; inputEl.disabled = false;
      if (m.wrap.parentNode) m.wrap.parentNode.removeChild(m.wrap);
      ans.note = '大模型调用失败（' + String((err && err.message) || err || '网络错误').slice(0, 80) + '），已改用本地问答引擎。';
      llmHist.push({ role: 'user', text: text });
      llmHist.push({ role: 'bot', text: ans.text });
      addBotAnswer(ans);
    });
  }

  function settingsStatus() {
    var cfg = readCfg();
    if (cfg) return { text: '当前使用自定义大模型接口（' + cfg.model + '），优先于内置 DeepSeek；密钥只保存在本机浏览器。', model: cfg.model, endpoint: cfg.endpoint, key: cfg.key || '' };
    if (builtin) return { text: '当前已接入内置 DeepSeek（模型 ' + builtin.model + '）：问题会先检索本站笔记，再由 DeepSeek 回答，密钥保存在服务端、不会下发到浏览器。下方留空即使用它。', model: '', endpoint: '', key: '' };
    return { text: '当前使用内置本地问答引擎：完全离线、无需密钥。检测到本站部署了 DeepSeek 代理时会自动接入。', model: '', endpoint: '', key: '' };
  }
  function refreshSettings() {
    var st = settingsStatus();
    setEp.value = st.endpoint; setModel.value = st.model; setKey.value = st.key;
    setStatus.textContent = st.text;
  }
  function openSettings() {
    refreshSettings();
    setPop.classList.add('open');
    setEp.focus();
  }
  function closeSettings() { if (setPop) setPop.classList.remove('open'); }

  /* 事件绑定 */
  fabEl.addEventListener('click', function () { if (chatEl.classList.contains('open')) closeChat(); else openChat(); });
  document.getElementById('chatClose').addEventListener('click', closeChat);
  document.getElementById('chatClear').addEventListener('click', function () { clearChat(); });
  document.getElementById('chatSettingsBtn').addEventListener('click', function (ev) {
    ev.stopPropagation();
    if (setPop.classList.contains('open')) closeSettings(); else openSettings();
  });
  document.getElementById('chatSetClose').addEventListener('click', closeSettings);
  document.getElementById('chatSetSave').addEventListener('click', function () {
    var ep = setEp.value.trim(), model = setModel.value.trim(), key = setKey.value.trim();
    if (!/^https?:\/\//i.test(ep)) { setStatus.textContent = '请填写以 http:// 或 https:// 开头的接口地址。'; return; }
    if (!model) { setStatus.textContent = '请填写模型名称。'; return; }
    try { localStorage.setItem(LLM_KEY, JSON.stringify({ endpoint: ep, model: model, key: key })); } catch (e) { setStatus.textContent = '浏览器禁止写入本地存储，无法保存。'; return; }
    updateSub();
    setStatus.textContent = '已保存。之后的问题将先检索笔记，再交给 ' + model + ' 回答。';
    setTimeout(closeSettings, 900);
  });
  document.getElementById('chatSetClear').addEventListener('click', function () {
    try { localStorage.removeItem(LLM_KEY); } catch (e) { }
    updateSub();
    refreshSettings();
    setStatus.textContent = builtin
      ? '已清除自定义配置，回到内置 DeepSeek（' + builtin.model + '，经本站代理）。'
      : '已清除配置，切回本地问答引擎（完全离线）。';
  });
  formEl.addEventListener('submit', function (ev) { ev.preventDefault(); askAndSend(inputEl.value); });
  inputEl.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) {
      ev.preventDefault();
      askAndSend(inputEl.value);
    }
  });
  inputEl.addEventListener('input', autoGrow);
  chatEl.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
  window.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    if (setPop && setPop.classList.contains('open')) { closeSettings(); ev.stopPropagation(); ev.preventDefault(); return; }
    if (chatEl.classList.contains('open')) { closeChat(); ev.stopPropagation(); ev.preventDefault(); }
  }, true);

  updateSub();
  autoGrow();
  probeBuiltin();

  /* Netlify 免费套餐会在右下角注入「Powered by Netlify」徽标（iframe#nl-badge-frame），
     检测到就给 body 加 .nf-badge，把「问图鉴」按钮抬高，避免被遮挡。 */
  function syncNetlifyBadge() {
    var has = !!(document.getElementById('nl-badge-frame') || document.querySelector('iframe[src*="netlify"]'));
    if (has !== document.body.classList.contains('nf-badge')) document.body.classList.toggle('nf-badge', has);
  }
  syncNetlifyBadge();
  window.addEventListener('load', syncNetlifyBadge);
  if (typeof MutationObserver === 'function') {
    new MutationObserver(syncNetlifyBadge).observe(document.documentElement, { childList: true, subtree: true });
  }

  /* 调试 / 测试接口 */
  window.__chat = {
    answer: function (q) { return answer(q, { noCtx: true }); },
    ask: function (q) { return answer(q); },
    open: openChat,
    close: closeChat,
    clear: clearChat,
    send: askAndSend,
    probe: probeBuiltin,
    builtin: function () { return builtin ? JSON.parse(JSON.stringify(builtin)) : null; },
    ctx: function () { return JSON.parse(JSON.stringify(ctx)); },
    state: function () {
      return {
        open: chatEl.classList.contains('open'),
        messages: msgsEl.querySelectorAll('.chat-msg').length,
        suggestions: Array.prototype.map.call(suggEl.querySelectorAll('.chat-sugg'), function (b) { return b.textContent; }),
        busy: busy,
        llm: !!getLLM(),
        proxy: !!(getLLM() && getLLM().proxy),
        sub: subEl.textContent,
        settingsOpen: !!(setPop && setPop.classList.contains('open')),
        history: llmHist.length
      };
    },
    stats: function () { return { blocks: blocks.length, aliases: aliasIndex.length, works: workIndex.length, tokens: Object.keys(df).length }; }
  };
})();
