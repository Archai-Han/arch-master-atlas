# -*- coding: utf-8 -*-
"""
从 Obsidian 图鉴库生成站点数据：js/data.js
只纳入 01 人物（51）与 02 流派（13），不纳入 03 代表作。
"""
import os, re, json, html, glob

VAULT = r'E:/Obsidian/建筑大师图鉴'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'js', 'data.js')


# ---------------- frontmatter ----------------
def parse_frontmatter(text):
    if not text.startswith('---'):
        return {}, text
    parts = text.split('---', 2)
    if len(parts) < 3:
        return {}, text
    fm_raw, body = parts[1], parts[2]
    data, key = {}, None
    for raw in fm_raw.splitlines():
        if not raw.strip():
            continue
        if raw.lstrip().startswith('- ') and key is not None:
            val = raw.strip()[2:].strip()
            if not isinstance(data.get(key), list):
                data[key] = []
            data[key].append(val)
            continue
        m = re.match(r'^([^\s:][^:]*):\s*(.*)$', raw)
        if not m:
            continue
        key = m.group(1).strip()
        val = m.group(2).strip()
        if val == '':
            data[key] = []
        elif re.match(r'^\[.*\]$', val):
            inner = val[1:-1].strip()
            data[key] = [x.strip().strip('"\'') for x in inner.split(',')] if inner else []
        else:
            data[key] = val.strip('"\'')
    return data, body


def as_list(v):
    if isinstance(v, list):
        return v
    if v is None or v == '':
        return []
    return [str(v)]


# ---------------- inline markdown ----------------
def render_inline(text, node_names):
    out = []
    # wikilinks first (on raw text so that ** inside links still works)
    token = '§WL%d§'
    links = []

    def wl(m):
        inner = m.group(1)
        if '|' in inner:
            target, alias = inner.split('|', 1)
        else:
            target, alias = inner, inner
        target = target.strip()
        alias = alias.strip()
        links.append((target, alias))
        return token % (len(links) - 1)

    text = re.sub(r'\[\[([^\]]+)\]\]', wl, text)
    text = html.escape(text, quote=False)
    # bold
    text = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', text)
    # inline code
    text = re.sub(r'`([^`]+)`', r'<code>\1</code>', text)
    # italic sparingly: *text* (avoid ** already replaced)
    text = re.sub(r'(?<!\*)\*([^*\n]+)\*(?!\*)', r'<em>\1</em>', text)

    def restore(m):
        target, alias = links[int(m.group(1))]
        if target in node_names:
            kind = node_names[target]
            return '<a class="wl" data-link="%s" data-kind="%s">%s</a>' % (
                html.escape(target, quote=True), kind, html.escape(alias))
        return '<span class="wl-missing" title="未纳入本站图谱">%s</span>' % html.escape(alias)

    text = re.sub(r'§WL(\d+)§', restore, text)
    return text


def split_table_row(line):
    s = line.strip()
    if s.startswith('|'):
        s = s[1:]
    if s.endswith('|'):
        s = s[:-1]
    return [c.strip() for c in s.split('|')]


def render_markdown(body, node_names):
    lines = body.splitlines()
    # drop leading H1
    i = 0
    while i < len(lines) and not lines[i].strip():
        i += 1
    if i < len(lines) and lines[i].startswith('# '):
        lines = lines[i + 1:]

    out = []
    n = len(lines)
    i = 0
    while i < n:
        line = lines[i]
        s = line.strip()
        if not s:
            i += 1
            continue
        # horizontal rule
        if re.match(r'^-{3,}$', s):
            out.append('<hr/>')
            i += 1
            continue
        # heading
        m = re.match(r'^(#{2,4})\s+(.*)$', s)
        if m:
            lvl = len(m.group(1)) - 1  # ## -> h2? keep h3 for ##, h4 for ###
            tag = 'h3' if len(m.group(1)) == 2 else ('h4' if len(m.group(1)) == 3 else 'h5')
            out.append('<%s>%s</%s>' % (tag, render_inline(m.group(2), node_names), tag))
            i += 1
            continue
        # callout / blockquote
        if s.startswith('>'):
            buf = []
            while i < n and lines[i].strip().startswith('>'):
                buf.append(lines[i].strip()[1:].strip())
                i += 1
            first = buf[0] if buf else ''
            cm = re.match(r'^\[!(\w+)\]\s*(.*)$', first)
            if cm:
                ctype = cm.group(1).lower()
                title_txt = cm.group(2).strip()
                content = ([title_txt] if title_txt else []) + [b for b in buf[1:]]
                kind = 'quote' if ctype in ('quote', 'cite') else 'note'
                label = {'note': '提要', 'quote': '引语'}.get(kind, ctype)
                paras = []
                for b in content:
                    if b:
                        paras.append(render_inline(b, node_names))
                inner = ''.join('<p>%s</p>' % p for p in paras)
                out.append('<div class="callout %s"><div class="callout-label">%s</div>%s</div>' % (
                    kind, label, inner))
            else:
                inner = ''.join('<p>%s</p>' % render_inline(b, node_names) for b in buf if b)
                out.append('<blockquote>%s</blockquote>' % inner)
            continue
        # table
        if s.startswith('|'):
            rows = []
            while i < n and lines[i].strip().startswith('|'):
                rows.append(lines[i].strip())
                i += 1
            parsed = [split_table_row(r) for r in rows]
            parsed = [r for r in parsed if not all(re.match(r'^:?-{2,}:?$', c or '---') for c in r)]
            if not parsed:
                continue
            head, body_rows = parsed[0], parsed[1:]
            t = ['<div class="table-wrap"><table><thead><tr>']
            for c in head:
                t.append('<th>%s</th>' % render_inline(c, node_names))
            t.append('</tr></thead><tbody>')
            for r in body_rows:
                t.append('<tr>' + ''.join('<td>%s</td>' % render_inline(c, node_names) for c in r) + '</tr>')
            t.append('</tbody></table></div>')
            out.append(''.join(t))
            continue
        # list
        if re.match(r'^\s*-\s+', line):
            items = []
            while i < n and re.match(r'^\s*-\s+', lines[i]):
                items.append(re.sub(r'^\s*-\s+', '', lines[i]).strip())
                i += 1
            out.append('<ul>' + ''.join('<li>%s</li>' % render_inline(it, node_names) for it in items) + '</ul>')
            continue
        # ordered list
        if re.match(r'^\s*\d+\.\s+', line):
            items = []
            while i < n and re.match(r'^\s*\d+\.\s+', lines[i]):
                items.append(re.sub(r'^\s*\d+\.\s+', '', lines[i]).strip())
                i += 1
            out.append('<ol>' + ''.join('<li>%s</li>' % render_inline(it, node_names) for it in items) + '</ol>')
            continue
        # paragraph
        para = [s]
        i += 1
        while i < n:
            nxt = lines[i].strip()
            if (not nxt or nxt.startswith('#') or nxt.startswith('|') or nxt.startswith('>')
                    or nxt.startswith('- ') or re.match(r'^\s*-\s+', lines[i])
                    or re.match(r'^\s*\d+\.\s+', lines[i]) or re.match(r'^-{3,}$', nxt)):
                break
            para.append(nxt)
            i += 1
        out.append('<p>' + render_inline(' '.join(para), node_names) + '</p>')
    return '\n'.join(out)


# ---------------- collect notes ----------------
def read_note(path):
    raw = open(path, encoding='utf-8').read()
    return parse_frontmatter(raw)


def main():
    person_files = sorted(glob.glob(os.path.join(VAULT, '01 人物', '*.md')))
    school_files = sorted(glob.glob(os.path.join(VAULT, '02 流派', '*.md')))

    people, schools = [], []
    node_names = {}

    raw_notes = []
    for p in person_files:
        fm, body = read_note(p)
        # 以文件名为主键：Obsidian 的 [[双链]] 指向文件名
        name = os.path.splitext(os.path.basename(p))[0]
        people.append({'id': name, 'name': name, 'fm': fm, 'body': body})
        node_names[name] = 'person'
        raw_notes.append(('person', name, body))
    for p in school_files:
        fm, body = read_note(p)
        name = os.path.splitext(os.path.basename(p))[0]
        schools.append({'id': name, 'name': name, 'fm': fm, 'body': body})
        node_names[name] = 'school'
        raw_notes.append(('school', name, body))

    # links
    links_out = {}
    edges = {}
    for kind, name, body in raw_notes:
        targets = []
        for m in re.finditer(r'\[\[([^\]]+)\]\]', body):
            t = m.group(1).split('|')[0].strip()
            if t in node_names and t != name and t not in targets:
                targets.append(t)
        links_out[(kind, name)] = targets
        for t in targets:
            a, b = sorted([name, t])
            k = node_names[a] + '-' + node_names[b]
            if (a, b) in edges or (b, a) in edges:
                continue
            edges[(a, b)] = True

    edge_list = []
    for (a, b) in edges:
        ka, kb = node_names[a], node_names[b]
        if ka == 'person' and kb == 'person':
            typ = 'pp'
        elif ka == 'school' and kb == 'school':
            typ = 'ss'
        else:
            typ = 'ps'
        edge_list.append({'s': a, 't': b, 'k': typ})

    # people payload
    people_out = []
    for item in people:
        fm = item['fm']
        name = item['name']
        aliases = as_list(fm.get('aliases'))
        life = str(fm.get('生卒') or '')
        birth = life.split('-')[0] if life else ''
        death = life.split('至')[-1].strip()[:4] if '至' in life else ''
        school_list = as_list(fm.get('流派'))
        fm_name = str(fm.get('姓名') or '')
        people_out.append({
            'id': name,
            'name': name,
            'fullName': fm_name if fm_name and fm_name != name else '',
            'aliases': aliases,
            'life': life,
            'born': birth,
            'died': death if death and death != birth else '',
            'nation': str(fm.get('国籍') or ''),
            'role': str(fm.get('身份') or ''),
            'schools': school_list,
            'era': str(fm.get('时代') or ''),
            'pritzker': str(fm.get('普利兹克') or ''),
            'works': as_list(fm.get('代表作')),
            'keywords': as_list(fm.get('关键词')),
            'html': render_markdown(item['body'], node_names),
            'links': links_out[('person', name)],
        })

    schools_out = []
    for item in schools:
        fm = item['fm']
        name = item['name']
        fm_name = str(fm.get('名称') or '')
        schools_out.append({
            'id': name,
            'name': name,
            'fullName': fm_name if fm_name and fm_name != name else '',
            'aliases': as_list(fm.get('aliases')),
            'period': str(fm.get('时期') or ''),
            'core': as_list(fm.get('核心主张')),
            'architects': as_list(fm.get('代表建筑师')),
            'html': render_markdown(item['body'], node_names),
            'links': links_out[('school', name)],
        })

    data = {
        'meta': {
            'title': '建筑大师图鉴',
            'subtitle': '思想星河',
            'people': len(people_out),
            'schools': len(schools_out),
            'edges': len(edge_list),
        },
        'people': people_out,
        'schools': schools_out,
        'edges': edge_list,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('window.ARCH_DATA = ')
        json.dump(data, f, ensure_ascii=False)
        f.write(';\n')
    print('people', len(people_out), 'schools', len(schools_out), 'edges', len(edge_list))
    from collections import Counter
    print(Counter(e['k'] for e in edge_list))
    print('people without school', [p['name'] for p in people_out if not p['schools']])
    print('sizes', os.path.getsize(OUT))


if __name__ == '__main__':
    main()
