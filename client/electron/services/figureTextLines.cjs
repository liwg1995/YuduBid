// 固定行数内消除图内中文孤字。仅移动连续汉字，不拆英文、标准编号和量值。
function balanceLastLine(rows, fits) {
  if (rows.length < 2 || !/^\p{Script=Han}$/u.test(rows.at(-1))) return rows;
  const prev = [...rows.at(-2)];
  for (let n = Math.floor(prev.length / 2); n > 0; n--) {
    const tail = prev.slice(-n).join('');
    if (prev.length - n < 2 || !/^\p{Script=Han}+$/u.test(tail)) continue;
    if (/[0-9]/.test(prev[prev.length - n - 1])) continue;
    const last = tail + rows.at(-1);
    if (fits(last)) return [...rows.slice(0,-2), prev.slice(0,-n).join(''), last];
  }
  return rows;
}

module.exports = { balanceLastLine };
