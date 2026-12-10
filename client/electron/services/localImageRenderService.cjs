const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, nativeImage } = require('electron');
const { mermaidRenderCandidates } = require('../../src/shared/utils/mermaidSource.mjs');

const RENDER_TIMEOUT_MS = 30000;
const MAX_CAPTURE_DIMENSION = 8192;
let renderWindow = null;
let mermaidScriptPath = null;
let renderQueue = Promise.resolve();
let lifecycleRegistered = false;

function resolveMermaidScript() {
  if (mermaidScriptPath && fs.existsSync(mermaidScriptPath)) return mermaidScriptPath;
  mermaidScriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'mermaid', 'mermaid.min.js')
    : require.resolve('mermaid/dist/mermaid.min.js');
  if (!fs.existsSync(mermaidScriptPath)) {
    throw new Error(`Mermaid 浏览器资源不存在：${mermaidScriptPath}`);
  }
  return mermaidScriptPath;
}

function createWindow() {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 900,
    frame: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: false,
      backgroundThrottling: false,
    },
  });
  win.setMenuBarVisibility(false);
  return win;
}

function disposeRenderWindow() {
  if (renderWindow && !renderWindow.isDestroyed()) {
    renderWindow.destroy();
  }
  renderWindow = null;
}

function registerLifecycle() {
  if (lifecycleRegistered || !app?.once) return;
  lifecycleRegistered = true;
  app.once('before-quit', disposeRenderWindow);
}

function enqueueRender(task) {
  const next = renderQueue.then(task, task);
  renderQueue = next.catch(() => undefined);
  return next;
}

function waitForLoad(win) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      win.webContents.removeListener('did-finish-load', onFinish);
      win.webContents.removeListener('did-fail-load', onFail);
    };
    const onFinish = () => {
      cleanup();
      resolve();
    };
    const onFail = (_event, code, description) => {
      cleanup();
      reject(new Error(`本地 Mermaid 页面加载失败：${code} ${description || ''}`.trim()));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('本地 Mermaid 渲染超时'));
    }, RENDER_TIMEOUT_MS);
    win.webContents.once('did-finish-load', onFinish);
    win.webContents.once('did-fail-load', onFail);
  });
}

async function withRenderTimeout(operation) {
  let timer;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('本地 Mermaid 执行超时')), RENDER_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function createRenderDocument() {
  const scriptUrl = pathToFileURL(resolveMermaidScript()).toString();
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;min-width:0;min-height:0;overflow:hidden;background:#fff}#root{display:inline-block;padding:24px;overflow:visible;background:#fff}</style></head><body><div id="root"></div><script src="${escapeHtml(scriptUrl)}"></script></body></html>`;
}

async function renderMermaid(code, { capturePng = false, documentLayout = false } = {}) {
  const candidates = mermaidRenderCandidates(code);
  if (!candidates.length) throw new Error('Mermaid 内容为空');
  return enqueueRender(async () => {
    let needsLoad = false;
    if (!renderWindow || renderWindow.isDestroyed()) {
      renderWindow = createWindow();
      needsLoad = true;
    }

    let diagramError;
    try {
      if (needsLoad) {
        const url = `data:text/html;charset=utf-8,${encodeURIComponent(createRenderDocument())}`;
        await Promise.all([waitForLoad(renderWindow), renderWindow.loadURL(url)]);
      }
      const result = await withRenderTimeout(renderWindow.webContents.executeJavaScript(`(async () => {
          const api = window.mermaid && (window.mermaid.default || window.mermaid);
          if (!api) throw new Error('未加载 Mermaid 浏览器脚本');
          api.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: 'default',
            htmlLabels: false,
            flowchart: { htmlLabels: false },
            ...(${JSON.stringify(documentLayout)} ? { fontSize: 20, themeVariables: { fontSize: '20px' }, flowchart: { htmlLabels: false, nodeSpacing: 24, rankSpacing: 36 } } : {}),
          });
          const candidates = ${JSON.stringify(candidates)};
          let rendered, renderedSource;
          for (const [index, source] of candidates.entries()) {
            const staging = document.body.appendChild(document.createElement('div'));
            try {
              rendered = await api.render('yibiao-mermaid-${Date.now()}-' + index, source, staging);
              renderedSource = source;
              break;
            } catch (error) {
              if (index === candidates.length - 1) return { diagramError: error?.message || String(error) };
            } finally {
              staging.remove();
            }
          }
          const root = document.getElementById('root');
          if (${JSON.stringify(documentLayout)} && /^\\s*(?:flowchart|graph)\\s+(?:TD|TB|BT|LR|RL)\\b/i.test(renderedSource || '')) {
            const probe=document.createElement('div');probe.innerHTML=rendered.svg;
            const box=probe.querySelector('svg')?.viewBox.baseVal;
            if(box?.width>900 && box.width/box.height>2.5) {
              const alternative=renderedSource.replace(/^(\\s*(?:flowchart|graph)\\s+)(TD|TB|BT|LR|RL)\\b/i,(_match,prefix,direction)=>prefix+(/LR|RL/i.test(direction)?'TD':'LR'));
              const staging=document.body.appendChild(document.createElement('div'));
              try {
                const candidate=await api.render('yibiao-document-'+Date.now(),alternative,staging);
                probe.innerHTML=candidate.svg;
                if(probe.querySelector('svg')?.viewBox.baseVal.width<box.width*.8)rendered=candidate;
              } catch (_error) { /* Keep the valid original layout. */ } finally {staging.remove();}
            }
          }
          const normalizedSvg = rendered.svg.replace(/(<style(?:\\s[^>]*)?>)([\\s\\S]*?)(<\\/style>)/gi, (_match, open, css, close) => (
            open + css.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&') + close
          ));
          root.innerHTML = normalizedSvg;
          const svgElement = root.querySelector('svg');
          if (!svgElement) throw new Error('Mermaid 未返回有效 SVG');
          const viewBox = svgElement.viewBox?.baseVal;
          // Flowcharts usually use a positive viewBox with width="100%". Give
          // those SVGs an intrinsic size so long diagrams are not stretched or
          // clipped by the render viewport. Sequence diagrams commonly use a
          // negative viewBox origin; overriding their intrinsic size makes
          // Chromium paint the diagram outside the captured area.
          if (viewBox?.width > 0 && viewBox?.height > 0 && viewBox.x >= 0 && viewBox.y >= 0) {
            svgElement.setAttribute('width', String(viewBox.width));
            svgElement.setAttribute('height', String(viewBox.height));
            svgElement.style.width = String(viewBox.width) + 'px';
            svgElement.style.height = String(viewBox.height) + 'px';
          }
          svgElement.style.display = 'block';
          svgElement.style.maxWidth = 'none';
          if (document.fonts?.ready) await document.fonts.ready;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const bounds = root.getBoundingClientRect();
          return {
            svg: normalizedSvg,
            nodeRanges: [...root.querySelectorAll('.node, .edgeLabel')].map(node=>{const box=node.getBoundingClientRect();return {top:box.top-bounds.top,bottom:box.bottom-bounds.top};}),
            clip: {
              x: Math.max(0, Math.floor(bounds.x)),
              y: Math.max(0, Math.floor(bounds.y)),
              width: Math.max(1, Math.ceil(bounds.width)),
              height: Math.max(1, Math.ceil(bounds.height)),
            },
          };
        })()`));
      if (result?.diagramError) {
        diagramError = new Error(result.diagramError);
        throw diagramError;
      }
      const svg = String(result?.svg || '').trim();
      if (!svg.startsWith('<svg')) throw new Error('Mermaid 未返回有效 SVG');
      if (!capturePng) return { svg };
      const captureWidth = Math.min(MAX_CAPTURE_DIMENSION, Math.max(1, Math.ceil(result.clip.width)));
      const captureHeight = Math.min(MAX_CAPTURE_DIMENSION, Math.max(1, Math.ceil(result.clip.height)));
      if (captureWidth !== result.clip.width || captureHeight !== result.clip.height) {
        throw new Error(`Mermaid 图尺寸过大（${result.clip.width}×${result.clip.height}），请精简图表后重试`);
      }
      // capturePage 只能稳定截取当前渲染窗口覆盖的内容。先把隐藏窗口扩展到
      // Mermaid 的完整边界，避免宽图、高图在生成 PNG 时已被固定视口裁掉。
      renderWindow.setContentSize(captureWidth, captureHeight);
      await renderWindow.webContents.executeJavaScript(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      renderWindow.webContents.invalidate();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const image = await renderWindow.webContents.capturePage({
        x: 0,
        y: 0,
        width: captureWidth,
        height: captureHeight,
      });
      if (!image || image.isEmpty()) throw new Error('Mermaid PNG 截图为空');
      return { svg, png: image.toPNG(), nodeRanges: result.nodeRanges, clip: result.clip };
    } catch (error) {
      // Reuse the healthy renderer after a diagram's syntax fails.
      if (error !== diagramError) disposeRenderWindow();
      throw error;
    }
  });
}

function createLocalImageRenderService() {
  registerLifecycle();
  return {
    async renderMermaidToSvg(code) {
      const { svg } = await renderMermaid(code);
      return svg;
    },
    async renderMermaidToDataUrl(code) {
      const { png } = await renderMermaid(code, { capturePng: true });
      return `data:image/png;base64,${png.toString('base64')}`;
    },
    async renderMermaidToDocumentImages(code) {
      const result=await renderMermaid(code,{capturePng:true,documentLayout:true});
      const image=nativeImage.createFromBuffer(result.png),size=image.getSize();
      const scale=Math.min(1,520/size.width),maxHeight=Math.floor(600/scale);
      const coordinateScale=size.width/result.clip.width;
      const ranges=(result.nodeRanges || []).map(range=>({top:range.top*coordinateScale,bottom:range.bottom*coordinateScale}));
      const pages=[];
      for(let top=0;top<size.height;) {
        let bottom=Math.min(size.height,top+maxHeight);
        if(bottom<size.height)for(let attempt=0;attempt<20;attempt++) {
          const crossing=ranges.filter(range=>range.top<bottom+4&&range.bottom>bottom-4);
          if(!crossing.length)break;
          const next=Math.floor(Math.min(...crossing.map(range=>range.top))-6);
          if(next<top+maxHeight*.4)break;
          bottom=next;
        }
        pages.push(image.crop({x:0,y:top,width:size.width,height:bottom-top}).toDataURL());
        top=bottom;
      }
      return pages;
    },
    dispose() {
      disposeRenderWindow();
    },
  };
}

module.exports = { createLocalImageRenderService };
