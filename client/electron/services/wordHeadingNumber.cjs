// 模板生成的静态标题、Word 目录缓存和扩写重读按同一份 OOXML 编号格式展示。
function formatHeadingNumber(value, format) {
  if (!Number.isSafeInteger(value) || value < 1) return String(value);
  switch (format) {
    case 'chineseCounting':
    case 'chineseCountingThousand':
      return value <= 9999 ? numberToChinese(value) : String(value);
    case 'decimalEnclosedCircle': return numberToCircled(value);
    case 'upperLetter':
    case 'lowerLetter':
      return numberToAlpha(value, format === 'upperLetter');
    case 'upperRoman':
    case 'lowerRoman':
      return value <= 3999 ? numberToRoman(value, format === 'upperRoman') : String(value);
    case 'decimalZero': return String(value).padStart(2, '0');
    default: return String(value);
  }
}

function numberToChinese(number) {
  const digits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const units = ['', '十', '百', '千'];
  const source = String(number);
  let result = '';
  let pendingZero = false;
  for (let index = 0; index < source.length; index += 1) {
    const digit = Number(source[index]);
    const unitIndex = source.length - index - 1;
    if (digit === 0) {
      pendingZero = result.length > 0;
      continue;
    }
    if (pendingZero) result += '零';
    if (!(digit === 1 && unitIndex === 1 && result === '')) result += digits[digit];
    result += units[unitIndex];
    pendingZero = false;
  }
  return result;
}

function numberToCircled(value) {
  const circled = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳'];
  return circled[value - 1] || String(value);
}

function numberToAlpha(number, upper = false) {
  let result = '';
  while (number > 0) {
    number -= 1;
    result = String.fromCharCode(97 + (number % 26)) + result;
    number = Math.floor(number / 26);
  }
  return upper ? result.toUpperCase() : result;
}

function numberToRoman(number, upper = false) {
  const pairs = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let result = '';
  for (const [amount, symbol] of pairs) {
    while (number >= amount) {
      result += symbol;
      number -= amount;
    }
  }
  return upper ? result.toUpperCase() : result;
}

module.exports = { formatHeadingNumber };
