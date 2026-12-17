export const uploaderMessages = {
  nickname: "我的昵称",
  admin: "管理员",
  trigger: "上传者",
  title: "按上传者筛选",
  close: "关闭",
  search: "搜索上传者昵称",
  clear: "清空",
  mine: "只看我的上传",
  empty: "还没有可筛选的上传者。",
  noMatch: "没有找到匹配的昵称。",
  selected: (count: number) => `已选 ${count} 人`,
  apply: "应用筛选",
} as const;
