# 拾影 · 视频收藏与标签

一个移动优先的视频图书馆，用标签和个人列表整理 YouTube、哔哩哔哩的视频与频道。

## 本地开发

```bash
npm install
cp .env.example .env.local
npm run dev
```

当前版本是 Next.js 静态导出的交互式本机视频库，支持 YouTube 视频、Shorts、B 站 BV 长链接，编辑标签、搜索、AND 筛选、平台筛选和收藏。新增链接可到原站打开；不会联网抓取元数据或制作预览，标题需要手动填写。新增链接、标签与收藏写入当前浏览器的 `localStorage`，不上传服务器、不跨设备同步，也没有多用户隔离。清理浏览器站点数据会删除本机记录。六条示例及其意境配图为虚构内容。

开发预览无需配置环境变量。连接 Supabase Auth/RLS、跨设备同步、服务器端元数据服务或定时任务后，再切换到 Fugue 的 Node.js 服务部署模式。

## 环境变量

参见 `.env.example`。`SUPABASE_SECRET_KEY`、`YOUTUBE_API_KEY` 和 `CRON_SECRET` 仅用于服务端，禁止使用 `NEXT_PUBLIC_` 前缀。

## 技术栈

- Next.js App Router、TypeScript strict、Tailwind CSS
- Supabase Postgres、Auth 和 Row Level Security
- 移动优先的响应式视频卡片与个人标签图书馆

## 验证

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

使用 Node.js 22.21 或更高版本。构建后运行 `npm start` 即可在 http://127.0.0.1:4183 预览导出的站点。

## 发布到 Fugue

登录 Fugue 后，在构建通过的工作区执行以下命令更新[预览站点](https://video-tags.fugue.pro)。平台自动分配 CPU 和内存。当前版本只上传 `out/`，无需 Supabase 项目或密钥。

```bash
fugue deploy ./out --app video-tags --build static-site --wait
```

架构决策见 [`docs/architecture-decisions.md`](docs/architecture-decisions.md)。
