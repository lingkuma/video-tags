# 拾影 · 视频收藏与标签

一个移动优先的视频图书馆，用标签和个人列表整理 YouTube、哔哩哔哩的视频与频道。

## 本地开发

```bash
npm install
cp .env.example .env.local
npm run dev
```

## 作品与权限

- 电脑左下角的「设置」和手机底栏的「我」打开同一个[设置页](https://video-tags.fugue.pro/#/settings)，可切换账号、Telegram 和 API，也能进入[关注](https://video-tags.fugue.pro/#/updates)、导入等常用功能。
- 在[播放列表](https://video-tags.fugue.pro/#/playlists)页新建和管理列表，点列表进入详情。在作品旁点列表按钮，可将它加入多个列表。
- 每次打开「添加视频」时默认选中左侧的「公开」。登录后即可发布到公共作品库，所有人可见。选择右侧的「私人」后，游客保存到当前浏览器，登录用户保存到自己的账号。每个账号每分钟最多公开提交 20 次，重复提交也计数。
- 同一平台的视频编号只入库一次。首次发布的标题、作者和上传者保留，普通用户不能改写或删除公共作品。管理员在详情页确认下架后，作品从公共目录隐藏并禁止重发。系统示例执行相同的下架规则。
- 登录后可在公共作品卡片或详情点「加标签」。每部真实作品最多 20 个不同的公共标签。发布时填写的标签算作上传者的标记，同一人重复标记只计一次。每个人只能撤回自己的标记，最后一人撤回后该标签从作品消失。详情显示标记人数，筛选栏按当前列表的作品数统计。
- 账号使用数据库分配的固定随机昵称。作品作者来自原视频，上传者是本站首次提交账号。上传者只在作品详情及主动打开的筛选器中显示。筛选器支持搜索、多选和只看本人上传。
- 原有私人记录直接显示在「我的私人影片」。同一链接可以同时有公开和私人版本，收藏和播放列表优先显示私人版本。私人详情里可以编辑标题和标签，或在检查信息后另行公开发布。每个账号最多保留 500 条私人记录及收藏或列表引用，快照上限 2 MiB。
- YouTube 使用官方 oEmbed。B 站使用 Supabase Edge Function 从官方视频接口读取 BV 长链接对应的标题、UP 主和封面。旧记录可打开编辑器补全，已有自定义标题保留。接口不可用时允许手填。
- 标签按交集筛选。同一作品可以加入多个播放列表，未筛选时可拖动或上下移动排序。作者按名称匹配，简介仅自己可见。

## AI 大类和详细标签

新入库的公开作品自动按标题分类，覆盖网页、Telegram、API、频道和播放列表公开导入。只向模型发送标题，不发送链接、作者、账号、备注、私人影片或关注提醒。已有作品不批量回填。空标题或只有平台编号的占位标题需等标题实际补齐后再分类。

- 首页「大类」多选时匹配任意一项，「标签」多选时需全部匹配。搜索涵盖两层，上传导出 JSON 中的 `categories`、`aiTags` 和人工 `tags` 分开保存。
- 例如「ASMR Ear Cleaning Whisper」可归入 ASMR，细标签为采耳、轻语。模型通常给一个大类，最多两个，细标签最多六个。信息不足可归入「其他」。自动标签不占人工标签名额，也不算入标记人数。
- 原上传者和管理员可在「公共标签 → 调整大类」手动选择，清除选择后恢复原有预测。修改大类不会重新请求模型。手动标记同名细标签后，撤回自己的标记仍会保留 AI 标签。

## 备注与评价

- 在公开作品详情中，原上传者和管理员可以修改同一条全局备注，最多 500 字。首页标题下方显示前两行，清空后隐藏。
- 每个登录账号可以给同一部作品各写一条公开评价和私人评价，包括自己上传的作品。每条最多 2000 字，可分别编辑或删除。公开评价随昵称展示，游客可读。私人评价只对本人可见，管理员也看不到他人的私人评价。
- 私人影片的备注和私人评价跟随个人库保存。游客仅保存在本机浏览器中。公开发布视频时两者都不会带到公共作品库。

## 邀请注册与导出

管理员在「设置」（手机「我」）展开「注册邀请码」，可暂停或恢复邀请注册、创建邀请码、复制注册链接、调整总次数（1–10000）或停用单个码。新用户用链接打开注册页，或在注册表单手填邀请码。创建账号时扣一次，等待邮箱确认的账号也占用次数。暂停期间已有账号仍可登录。新用户先用邮箱注册，Google 入口供已有账号登录。

登录后在[我的上传](https://video-tags.fugue.pro/#/added)可导出全部本人公开作品，筛选后也可仅导出匹配项。JSON 包含版本、导出时间、条数及视频信息列表，涵盖尚未滚动到的结果，不含私人影片和视频文件。

## 管理公开库

管理员在电脑侧栏或手机「我」里打开[作品管理](https://video-tags.fugue.pro/#/manage)。按上传者、视频作者、关联频道、平台、公共标签和关键词组合筛选。选多个标签时只显示同时命中的作品。点击作品行里的作者、上传者、频道或标签也能筛选。

要处理某个账号导入的一个频道，先选「上传者」，再选「关联频道」，核对匹配数量。频道有时会在作品首次发布之后才被关联。只按频道筛选可能选中其他人先发布的作品。

- 每页 50 部，可选本页或跨页全选匹配结果。用「只看已选」逐条核对、取消勾选。缩小范围会清除筛选范围外的勾选。
- 点「下架已选」后再次确认，10 部及以上还要输入数量。一次最多 10,000 部。仅提交预览中选中的作品 ID，新进库的作品不会自动加入。未知 ID 会中止整批操作。
- 下架会在公开库隐藏作品并阻止再次公开发布。用户独立保存的私人影片不受影响。遇到网络中断请先刷新、核对剩余作品，再决定是否重新提交。

## 批量导入与站内追更

- 桌面侧栏和手机「我」中都能看到「导入频道」和「导入播放列表」。普通账号默认没有这两项权限，登录后可分别申请。管理员可直接使用，在「批量导入」中展开「导入权限管理」即可通过、拒绝申请或撤销已开通的权限。被拒绝或撤销后可以重新申请。撤销会停止该账号对应类型的进行中任务，保留已入库作品。单条添加、浏览、关注已有频道都无需申请。
- 「导入播放列表」支持 YouTube 公开播放列表 ID、播放列表链接和带 `list` 参数的视频链接。一次性将公开视频逐页添加到公共作品库，保留各视频的作者，不自动关注。完成后可点「保存为我的播放列表」，按原顺序保存去重后的作品，包括库中已有的作品。个人库仍受 500 部上限约束。
- 「导入频道」支持 YouTube 的 @用户名、频道 ID 或频道主页，以及 B 站 UID 或空间链接。默认选中「只关注更新」。通过链接解析频道需要频道导入权限，直接关注站内已有频道无需申请。
- 「导入全部视频」把平台可访问的公开视频逐页加入公共作品库。关掉页面也会继续。YouTube 每批最多 50 条，B 站每批 20 条。标题和作者自动读取，封面使用平台外链。重复作品保留已有属性与上传者，已下架作品不会恢复。
- 关注只提醒你在关注之后发布的新视频。可以在「关注」里点开播放或全部标为已读。提醒不会自动公开、收藏或存入私人库。取消关注后该频道的提醒消失，再次关注从新的关注时间算起。每个账号独立保留全部未读和最近 100 条已读。
- 后台约每小时检查一次有人关注的频道，同一频道只查一次。按发布时间筛选近期投稿，按频道和视频编号去重。首次检查从最早的有效关注时间算起，后续检查最多向上次成功检查之前回看 6 小时，兼顾平台延迟。只有近期投稿超过一页才继续翻页。没有准确发布时间的作品不会触发提醒。
- 首页提示进行中的任务。「批量导入」按类型展示本人有权查看的最近 30 个任务的新增、跳过、错误和预计重试时间。停止保留已入库的作品，继续从已提交的页恢复。每账号同时最多 3 个任务，每小时最多新建 12 个。暂时性失败会在 1、2、4、8 分钟后依次重试。平台限制、列表变化和已删除的投稿可能导致无法获取全部作品。

## 通过 Telegram 添加

1. 私聊 [@video_tags_bot](https://t.me/video_tags_bot?start=bind)，点「开始」或发送 `/bind`。打开一次性链接，用已验证邮箱的拾影账号登录，核对 Telegram 名字和 ID 后确认。链接 10 分钟内有效，新链接会令旧链接失效。不要转发链接。
2. 绑定后把视频链接发到私聊或[指定群](https://t.me/b27f85c63dcb41e5ab49dbe45ec7f2c5)。首次绑定前发送的链接需要重发。默认保存到公开库，上传者使用绑定账号的拾影昵称。机器人忽略其他群、非视频群消息、匿名身份和其他机器人。
3. 私聊 `/settings` 查看当前账号和保存位置，`/private` 改为私人，`/public` 改回公开。也可在「设置 → Telegram」（手机「我 → Telegram」）切换或解除绑定。设置只影响以后通过 Telegram 添加的作品，群里发的原消息仍对群成员可见。

每条 Telegram 消息最多处理 3 个不同的链接。支持消息正文、图片或视频说明、文字超链接，以及带跟踪参数的 YouTube、Shorts、直播、youtu.be、B 站 BV、AV 和 b23.tv。B 站短链无法展开时可改发完整视频网址。

## 单条上传 API

登录并验证邮箱，在「设置 → API」（手机「我 → API」）创建个人上传密钥。完整密钥只显示一次。重置或撤销后旧密钥失效，数据库只保留其摘要和识别前缀。请勿把密钥写入网址、前端代码或公开仓库。

请求 `POST https://vypwaiyezclrhqissecv.supabase.co/functions/v1/upload-video`。将个人密钥放在 `Authorization: Bearer <API_KEY>` 请求头。一次提交一个视频，`visibility` 可填 `private` 或 `public`，省略时公开，独立于网页和 Telegram 默认设置。

```bash
curl https://vypwaiyezclrhqissecv.supabase.co/functions/v1/upload-video \
  -H "Authorization: Bearer $VIDEO_TAGS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://youtu.be/jNQXAC9IVRw","visibility":"private"}'
```

新建返回 HTTP 201，重复添加返回 200 和 `created: false`。重复公开不会覆盖原上传者。接口只允许 `url` 和 `visibility` 两个字段。

```json
{"ok":true,"workId":"youtube-jNQXAC9IVRw","visibility":"private","created":true}
```

请求失败返回 `{"ok":false,"error":"错误代码"}`。401 表示缺少密钥或密钥失效，409 表示私人库已满或授权已变更，410 表示作品已下架，422 表示无法识别单个视频。网页公开提交、API 和 Telegram 共用每账号每分钟 20 次的额度，含重复提交。429 时请稍后重试。

## 启用账号

1. 在目标 Supabase 项目运行 `supabase db push --remote=<project-ref>`，或按顺序在 SQL Editor 执行 `supabase/migrations/` 中的 SQL。已有项目先核对迁移历史。
2. 在 `.env.local` 填写 `NEXT_PUBLIC_SUPABASE_URL` 和 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`。这两项会在构建时写入静态资源。只用公开的 publishable key，禁止使用服务端密钥。缺少配置时仍支持游客模式。
3. 在 Auth 中启用邮箱密码登录，将 Site URL 对准部署域名，将站点根路径加入允许回跳列表。当前使用 `https://video-tags.fugue.pro/`。邮件确认和密码重置从首页处理。面向公众发信前配置自有 SMTP，Supabase 内置邮件服务限制收件人和发送频率。用独立测试项目配置本地回跳。
4. 可选 Google 登录需要在 Supabase 配置并启用 Google 提供商，再设置 `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true` 重新构建。

管理员由项目维护者核实账号后在数据库中设置 `profiles.is_admin`，注册时默认关闭。部署 B 站公开元数据函数使用下列命令。

```bash
supabase functions deploy bilibili --remote=<project-ref> --use-api --no-verify-jwt --import-map supabase/functions/bilibili/deno.json
```

## 启用后台导入

已有 0011 或更高版本的项目先部署兼容旧任务的处理函数，按顺序应用剩余迁移至 0016，再发布静态站点。已启用的频道调度器可直接复用。全新项目应用到 0016 后部署处理函数并启用调度器。

```bash
supabase functions deploy channel-import --remote=<project-ref> --use-api --no-verify-jwt --import-map supabase/functions/channel-import/deno.json
```

在 Supabase SQL Editor 中将 `supabase/channel-scheduler.sql` 的 `PROJECT_REF` 替换为项目编号再执行。任务队列每分钟调度一页，空闲时不会发起外部请求。每次请求由数据库签发一次性票据，90 秒后失效。普通用户没有领取任务和写入批次的权限。

YouTube 播放列表导入、通过链接只关注频道和定时检查新视频需要在 Edge Function 配置已启用 YouTube Data API v3 的 `YOUTUBE_API_KEY`。缺少密钥时这些任务会报告错误，配置后可重试。显式导入全部频道视频仍可读取公开上传列表。B 站使用公开投稿播放列表，云端可能触发限流。每批独立提交，刷新不会重新发布。

## 部署自动分类

应用迁移至 0018。将 `VIDEO_AI_API_KEY` 设为 Supabase Edge Functions Secret，仅在服务端使用。下列命令中的环境文件应放在仓库外。模型和接口在 `supabase/functions/classify-video/model.ts`，大类词表在 `supabase/functions/_shared/categories.ts`，手动调整的数据库校验需与词表保持一致。

```bash
supabase secrets set --remote=<project-ref> --env-file <private-env-file>
supabase functions deploy classify-video --remote=<project-ref> --use-api --no-verify-jwt --import-map supabase/functions/classify-video/deno.json
```

将 `supabase/ai-scheduler.sql` 中的 `PROJECT_REF` 替换为项目编号，在 SQL Editor 中执行一次。每分钟最多领取十条任务，空队列不调用云函数。函数核销一次性票据后按条请求模型，只接受当前租约的结果。失败后按 1、5、15 分钟间隔重试，最多尝试四次。可在 SQL Editor 查询 `video_tags_private.ai_classifications` 的 `status`、`attempts` 和 `last_error`。

## 部署上传入口

先应用迁移，在 Supabase Edge Functions 设置独立生成的 `TELEGRAM_WEBHOOK_SECRET`。使用 32 个随机字节的十六进制表示。以下两个入口分别验证个人 API Key 和 Telegram 的 Webhook 密钥，网关无需校验 Supabase 用户 JWT。

```bash
supabase functions deploy upload-video --remote=<project-ref> --use-api --no-verify-jwt --import-map supabase/functions/upload-video/deno.json
supabase functions deploy telegram-webhook --remote=<project-ref> --use-api --no-verify-jwt --import-map supabase/functions/telegram-webhook/deno.json
```

通过 Telegram Bot API 的 `setWebhook` 设置 `url` 为 `https://<project-ref>.supabase.co/functions/v1/telegram-webhook`，`secret_token` 与上述密钥一致，`allowed_updates` 只包含 `message`。用 `getWebhookInfo` 检查地址和错误状态。使用 `setMyCommands` 仅向 `all_private_chats` 注册 `start`、`settings`、`private`、`public`、`bind`。

保留 Telegram 群隐私模式，并让机器人在指定群拥有管理员身份，以接收普通成员发的视频。更换站点、机器人或群时，更新 `telegram-webhook/handler.ts` 的站点地址、私聊入口、命令名和群 ID，同时更新前端入口。机器人以 Webhook 响应直接回复。Bot Token 只在配置 Telegram 时使用，无需写入项目或 Edge 环境。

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
