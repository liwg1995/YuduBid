function blindInstructions(policy) {
  return [
    policy?.anonymous &&
      '本节执行已确认的匿名要求。禁止出现投标人或人员真实名称、证号、联系方式、商标、徽标、署名和其他可识别身份的信息。使用岗位或职责称谓，引用资料也须匿名。',
    policy?.mono && '本节仅使用黑色文字和黑白灰度图表。禁止彩色标识、彩色图示和颜色编码，改用编号或不同线型区分。',
  ]
    .filter(Boolean)
    .join('\n');
}
module.exports = { blindInstructions };
