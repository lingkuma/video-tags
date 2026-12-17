export const editorMessages = {
  publicNotice: "发布后所有人可见，只有管理员能下架。请勿添加私密链接。",
  publish: "公开发布",
  publishing: "正在发布…",
  fetched: (platform: string) => "已读取" + platform + "信息，可自行修改。",
  readFailed: "暂时无法读取视频信息。可以重试，也可以手动填写。",
} as const;
