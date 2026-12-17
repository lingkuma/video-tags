# 拾影 · 视频收藏与标签

一个移动优先的视频图书馆，用标签和个人列表整理 YouTube、哔哩哔哩的视频与频道。

## 本地开发

```bash
npm install
cp .env.example .env.local
npm run dev
```

## 当前进度

- 游客可以直接使用本机视频库。链接、标签、收藏保存在当前浏览器的 `localStorage`，清除站点数据会删除本机记录。
- 配置 Supabase 后，使用右上角「登录」注册或登录邮箱账号。账号视频库独立保存，换设备登录或刷新时读取最新版本。退出会恢复本机视图。新账号首次保存前可选择「导入本机视频库」，保留本机副本。其他设备已修改时，页面会提示冲突，放弃本次修改才会重载云端版本。
- 当前每个视频库最多 500 条，支持 YouTube 视频、Shorts 和 B 站 BV 长链接，手动标题、标签、搜索、AND 筛选、平台筛选和收藏。六条示例和意境配图为虚构内容。
- M1 仍需接入频道和视频元数据、公共标签、分页和添加限流。当前标签只随私人视频库同步。频道关注、更新流和 Takeout 导入尚未开放。

## 启用账号

1. 在目标 Supabase 项目运行 `supabase db push --remote=<project-ref>`，或按顺序在 SQL Editor 执行 `supabase/migrations/` 中的 SQL。已有项目先核对迁移历史。
2. 在 `.env.local` 填写 `NEXT_PUBLIC_SUPABASE_URL` 和 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`。这两项会在构建时写入静态资源。只用公开的 publishable key，禁止使用服务端密钥。缺少配置时仍支持游客模式。
3. 在 Auth 中启用邮箱密码登录，将 Site URL 对准部署域名，将站点根路径加入允许回跳列表。当前使用 `https://video-tags.fugue.pro/`。邮件确认和密码重置从首页处理。面向公众发信前配置自有 SMTP，Supabase 内置邮件服务限制收件人和发送频率。用独立测试项目配置本地回跳。
4. 可选 Google 登录需要在 Supabase 配置并启用 Google 提供商，再设置 `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true` 重新构建。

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

登录 Fugue 后，在构建通过的工作区执行以下命令更新[预览站点](https://video-tags.fugue.pro)。平台自动分配 CPU 和内存。发布前核对账号配置并重新构建，只上传 `out/`。

```bash
fugue deploy ./out --app video-tags --build static-site --wait
```

架构决策见 [`docs/architecture-decisions.md`](docs/architecture-decisions.md)。
