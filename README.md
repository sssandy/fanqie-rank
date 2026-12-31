# 口碑榜 · 小说 / 短剧绝对评分排行榜

先按频道（**小说** / **短剧**）划分，再按**不同厂商/平台**自由筛选的高口碑绝对评分排行榜。

在线访问：**[https://fanqie-top.cloud.run](https://fanqie-top.cloud.run)**

---

## ✨ 功能亮点

### 📚 番茄小说绝对评分榜
- 默认严格按**用户评分从高到低**排序（同分按评分人数降序），收录 **2,514** 本作品（含 **243** 本 ≥9.0 高分佳作）
- **多维筛选**：
  - 分类标签（悬疑脑洞、都市高武、玄幻仙侠、历史穿越、科幻末世、现言甜宠、古言宅斗、规则怪谈、轻小说）
  - 频道（全部 / 男频 / 女频）与完结状态（全部 / 已完结 / 连载中）
  - 评分门槛（全部作品 / ≥ 9.0 分）
  - **字数筛选**（单位：万字）：`> 50` / `> 100` / `> 200` 万字 + **自定义最小字数**
  - **只看网文**：一键过滤出版书籍
- **排序切换**：绝对评分 / 评分人数 / 在读热度 / 字数规模
- **互动能力**：书单收藏（Google 登录同步）、读者实时打分与书评、新书推荐投稿

### 🎬 红果短剧绝对评分榜
- 收录 **2,779** 部带真实评分数据的短剧（含 **374** 部 ≥9.0 高分作品）
- 支持按绝对评分、峰值热度、评分人数、点赞数排序及分类/评分筛选
- 详情弹窗展示评分人数、峰值热度、集数/在榜天数、历史最高排名、主演阵容，支持站内打分与评论

### 📊 管理后台 & 统计
- 内置管理员专属后台（数据看板、CSV/JSON 批量导入、系统概览）
- 接入 Google Analytics 4（GA4）进行访问统计

### 💰 低成本高可用设计
- 部署于 **Google Cloud Run**（按请求计费，空闲自动缩容到 0，单实例限流）
- 服务端内置 **10 分钟内存缓存** + 本地 JSON 快照自动降级：即使 Firestore 免费额度耗尽，榜单与接口仍可稳定返回 HTTP 200

---

## 🛠️ 技术栈

- **前端**：React 18 + Vite 6 + Tailwind CSS + Lucide Icons
- **后端**：Node.js 22 + Express 4
- **数据与认证**：Firebase Auth（Google 登录）+ Cloud Firestore + `firebase-admin`
- **托管与分析**：Google Cloud Run + GA4

---

## 🚀 本地运行

```bash
# 1. 安装依赖
npm install

# 2. 开发模式（前端 Vite）
npm run dev

# 3. 构建并启动完整服务
npm run build
npm start
```

> 说明：本仓库**仅托管源代码**，不包含榜单数据集与缓存快照文件。完整的线上持久化、管理员后台与 Google 登录功能需要配置你自己的 Firebase 项目、`firebase-applet-config.json`（及对应的 `firestore.rules`），并参考 `.env.example` 设置 `OWNER_EMAIL` 与 `VITE_OWNER_EMAIL`。

---

## 📁 项目结构

```text
.
├── server.js                    # Express 后端服务（缓存、快照降级、API 路由）
├── src/
│   ├── App.jsx                  # 番茄小说榜主页面 & 平台切换
│   ├── components/
│   │   ├── HongguoSection.jsx   # 红果短剧榜单
│   │   ├── BookDetailModal.jsx  # 书籍详情与打分
│   │   ├── DramaDetailModal.jsx # 短剧详情与打分
│   │   ├── AddBookModal.jsx     # 推荐新书弹窗
│   │   └── AdminPage.jsx        # 管理员后台（看板 / 批量导入 / 系统概览）
│   ├── analytics.js             # GA4 事件封装
│   └── firebase.js              # Firebase 客户端初始化
├── firestore.rules              # Firestore 最小权限安全规则
├── scripts/import_novels.py     # 本地批量导入辅助脚本
└── .env.example                 # 环境变量示例（管理员邮箱等）
```

---

## 🙏 数据说明

- 本站仅做数据整理与口碑展示，所有作品版权归原作者及原平台所有，评分仅供参考。
- 部分初始书目参考开源项目 `WindXRan/fanqie-radar`（MIT License）。
- 无真实评分数据的作品统一标注为「待评分」，不伪造评分。
