function conversationError(message) {
 const detail=String(message||'本轮执行失败。');
 if(/matched user group has no available model instance/i.test(detail))return {message:'模型服务未能为当前账号分配可用的模型实例。请在设置中检查模型名称及账号的模型使用权限，并测试连接；也可以切换到已确认可用的模型。',detail};
 if(/rate limit for free users|insufficient[_ ]quota|quota exceeded|Token Plan/i.test(detail))return {message:'模型服务的额度或调用频率已受限，请检查账号额度或切换可用模型后重试。',detail};
 return {message:detail};
}
module.exports={conversationError};
