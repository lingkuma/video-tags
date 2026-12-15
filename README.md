# 拾影 · 视频收藏与标签

一个移动优先的视频图书馆，用标签和个人列表整理 YouTube、哔哩哔哩的视频与频道。

## 本地开发

```bash
npm install
cp .env.example .env.local
npm run dev
```

当前主页是可独立浏览的界面原型。接入 Supabase 前，可不配置环境变量运行；服务端集成完成后，将对应 Supabase URL 和 key 填入 `.env.local`。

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
npm run build
```

部署目标为 Fugue，由其提供应用域名。预览资源初始请求计划为 250m CPU / 512 MiB，限额 1000m CPU / 1024 MiB，后续按实际用量调整。Supabase 项目需单独创建并在 SQL Editor 执行 `supabase/migrations` 下的迁移。

架构决策见 [`docs/architecture-decisions.md`](docs/architecture-decisions.md)。
