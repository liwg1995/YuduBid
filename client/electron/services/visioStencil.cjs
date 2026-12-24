const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

// 只读打开用户选定的模具，禁用宏、事件和自动刷新。名称作为数据写入索引，不作文件名。
const script = String.raw`
On Error Resume Next
Set app = CreateObject("Visio.InvisibleApp")
If Err.Number <> 0 Then WScript.Quit 2
app.AlertResponse = 1
app.EventsEnabled = False
Err.Clear
Set doc = app.Documents.OpenEx(WScript.Arguments(0), 2+8+64+128+256+1024)
If Err.Number <> 0 Then
  app.Quit
  WScript.Quit 3
End If
Set fso = CreateObject("Scripting.FileSystemObject")
Set idx = fso.CreateTextFile("index.txt", True, True)
i = 0
For Each m In doc.Masters
  i = i + 1
  If i > 512 Then Exit For
  Err.Clear
  m.Export fso.GetAbsolutePathName(i & ".png")
  If Err.Number = 0 Then idx.WriteLine i & vbTab & Clean(m.Name) & vbTab & Clean(m.NameU)
Next
idx.Close
doc.Close
app.Quit
Function Clean(name)
  Clean = Trim(Replace(Replace(Replace(name,vbCr," "),vbLf," "),vbTab," "))
End Function
`;

async function importStencil(file, accept) {
  if (process.platform !== 'win32') throw Error('直接导入模具需要 Windows 桌面版 Visio，也可以导入 PNG 或 JPG 图标。');
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'visio-icons-'));
  try {
    const runner = path.join(cwd,'read.vbs');
    await fs.writeFile(runner, script, 'utf8');
    await promisify(execFile)(path.join(process.env.SystemRoot,'System32','cscript.exe'),
      ['//NoLogo','//B','//T:120',runner,file], { cwd, windowsHide:true, timeout:130000 });
    await readStencilIndex(cwd,accept);
  } catch {
    throw Error('无法读取模具。请检查桌面版 Visio 和 Windows 脚本支持，或改用 PNG、JPG 图标。');
  } finally {
    await fs.rm(cwd, { recursive:true, force:true });
  }
}

async function readStencilIndex(cwd, accept) {
  const index = await fs.readFile(path.join(cwd,'index.txt'),'utf16le');
  for (const line of index.replace(/^\uFEFF/,'').split(/\r?\n/)) {
    const [id,...names] = line.split('\t');
    const name = [...new Set(names.filter(Boolean))].join(' ');
    const image = path.join(cwd,id+'.png');
    if (/^\d+$/.test(id) && name) accept(name,image);
  }
}
module.exports = { importStencil, readStencilIndex };
