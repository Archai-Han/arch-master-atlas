# 建筑大师图鉴 · 星图（Arch-Master-Atlas）

> 51 位建筑师 · 13 个流派 · 284 条关联 —— 一张可以点开的建筑思想星河。

把个人 Obsidian 知识库《建筑大师图鉴》中的「人物」与「流派」两章，做成了一颗可按流派聚合、带星云与连线光效的三维星图。视觉与动效复刻 [foldneb.netlify.app](https://foldneb.netlify.app/)，交互逻辑对齐 Obsidian 的关系图谱：每个层级是一种星体，星与星由双链关系相连，点进去是一颗星，再点一次展开它的笔记。

![星图全景](preview.png)

![打开人物笔记](preview-person.png)

## 特性

- **群星界面**：2500 颗背景星、500 颗暗尘、13 朵流派星云（每朵三层环带粒子）、51 颗人物恒星（双层星芒 + 光环 + 三层粒子晕）、284 条圆柱形连线，全部使用加法混合与呼吸动画。
- **关系图谱**：连线来自 Obsidian 笔记里的 `[[双链]]`，人物—人物、人物—流派、流派—流派三类关系分开着色、分档亮度。
- **两级点击**：第一次点击星体 → 镜头拉近、流光沿关联线跑动；再点同一颗星（或点底部信息条）→ 右侧滑出该人物的完整笔记，标题、提要、列表、表格与双链都按 Obsidian 的阅读视图渲染。
- **笔记内跳转**：面板里的双链可点击，直接跳到对应人物或流派的星与笔记；源自 Obsidian，所以人物页与流派页之间天然双向互链。
- **搜索与深链**：右上搜索框可按姓名、别名、流派名过滤；支持 `?star=安藤忠雄&open=1` 直接定位到某颗星并打开笔记。
- **零后端**：纯静态站点，Three.js 与 OrbitControls 已本地化到 `vendor/`，双击 `index.html` 即可运行。

## 打开方式

直接双击 `index.html`；或者起一个本地静态服务：

```bash
python -m http.server 8000
# 浏览器访问 http://localhost:8000
```

## 目录结构

```
archsite/
├── index.html          页面骨架、加载页、搜索、图例与笔记面板
├── css/style.css       全套样式：加载动画、面板、信息条、响应式
├── js/app.js           Three.js 场景、星体/星云/连线/流光、交互与镜头动画
├── js/data.js          由 Obsidian 库生成的数据（人物 51 · 流派 13 · 边 284）
├── vendor/             three.js r128、OrbitControls
├── build_data.py       从 Obsidian 库重建 js/data.js 的脚本
└── preview*.png        预览截图
```

## 关于数据

- 收录范围：`01 人物`（51 篇）与 `02 流派`（13 篇），**不含** `03 代表作`。
- 节点主键使用 Obsidian 笔记的**文件名**（双链指向的目标），frontmatter 里的全称作为别名显示在笔记面板顶部。
- `js/data.js` 是 `build_data.py` 的产物；修改 `build_data.py` 顶部的 `VAULT` 路径指向你的 Obsidian 库后重跑，即可更新站点数据：

```bash
python build_data.py
```

- 本次快照：**V1.0**（2026-12-20）。

## 版本

- `v1.0` — 首个版本：人物与流派星图、点击聚焦、二次点击展开 Obsidian 笔记、搜索、深链、重置视角。

## 说明与致谢

- 视觉与动效参考 [FoldNeb](https://foldneb.netlify.app/)（加载页、星空、粒子星云、星芒、连线与流光参数按源码移植）。
- 三维渲染依赖 [three.js](https://threejs.org/) r128（MIT License）。
- 笔记文字来自个人 Obsidian 知识库《建筑大师图鉴》，仅供学习与个人整理之用。
