// 一轮任务只读取一次当前文本配置。保留原服务的图片生成和能力检测接口。
function planWritingAi(aiService, configStore) {
  if (!aiService.withTextConfig || !configStore?.load) return aiService;
  const text = aiService.withTextConfig(configStore.load());
  return Object.assign(Object.create(aiService), text);
}

module.exports = { planWritingAi };
