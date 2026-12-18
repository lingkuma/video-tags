# 拾影 · 视频收藏与标签

一个移动优先的视频图书馆，用标签和个人列表整理 YouTube、哔哩哔哩的视频与频道。

## 本地开发

```bash
npm install
cp .env.example .env.local
npm run dev
```

## 作品与权限

- 「添加视频」默认选中「私人」。游客保存在当前浏览器，登录后保存到自己的账号。在添加窗口选择「公开」并登录后即可发布到公共作品库，所有人可见。每个账号每分钟最多公开提交 20 次，重复提交也计数。
- 同一平台的视频编号只入库一次。首次发布的标题、作者和上传者保留，普通用户不能改写或删除公共作品。管理员在详情页确认下架后，作品从公共目录隐藏并禁止重发。系统示例执行相同的下架规则。
- 登录后可在公共作品卡片或详情点「加标签」。每部真实作品最多 20 个不同的公共标签。发布时填写的标签算作上传者的标记，同一人重复标记只计一次。每个人只能撤回自己的标记，最后一人撤回后该标签从作品消失。详情显示标记人数，筛选栏按当前列表的作品数统计。
- 账号使用数据库分配的固定随机昵称。作品作者来自原视频，上传者是本站首次提交账号。上传者只在作品详情及主动打开的筛选器中显示。筛选器支持搜索、多选和只看本人上传。
- 原有私人记录直接显示在「我的私人影片」。同一链接可以同时有公开和私人版本，收藏和播放列表优先显示私人版本。私人详情里可以编辑标题和标签，或在检查信息后另行公开发布。每个账号最多保留 500 条私人记录及收藏或列表引用，快照上限 2 MiB。
- YouTube 使用官方 oEmbed。B 站使用 Supabase Edge Function 从官方视频接口读取 BV 长链接对应的标题、UP 主和封面。旧记录可打开编辑器补全，已有自定义标题保留。接口不可用时允许手填。
- 标签按交集筛选。同一作品可以加入多个播放列表，未筛选时可拖动或上下移动排序。作者按名称匹配，简介仅自己可见。

## 启用账号

1. 在目标 Supabase 项目运行 `supabase db push --remote=<project-ref>`，或按顺序在 SQL Editor 执行 `supabase/migrations/` 中的 SQL。已有项目先核对迁移历史。
2. 在 `.env.local` 填写 `NEXT_PUBLIC_SUPABASE_URL` 和 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`。这两项会在构建时写入静态资源。只用公开的 publishable key，禁止使用服务端密钥。缺少配置时仍支持游客模式。
3. 在 Auth 中启用邮箱密码登录，将 Site URL 对准部署域名，将站点根路径加入允许回跳列表。当前使用 `https://video-tags.fugue.pro/`。邮件确认和密码重置从首页处理。面向公众发信前配置自有 SMTP，Supabase 内置邮件服务限制收件人和发送频率。用独立测试项目配置本地回跳。
4. 可选 Google 登录需要在 Supabase 配置并启用 Google 提供商，再设置 `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true` 重新构建。

管理员由项目维护者核实账号后在数据库中设置 `profiles.is_admin`，注册时默认关闭。部署 B 站公开元数据函数使用下列命令。

```bash
supabase functions deploy bilibili --remote=<project-ref> --use-api --no-verify-jwt --import-map supabase/functions/bilibili/deno.json
```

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
