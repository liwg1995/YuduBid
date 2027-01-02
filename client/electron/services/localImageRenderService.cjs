const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, nativeImage } = require('electron');
const { mermaidAppearance, mermaidRenderCandidates } = require('../../src/shared/utils/mermaidSource.mjs');

const { createRenderWindowQueue } = require('./renderWindowQueue.cjs');
const MAX_CAPTURE_DIMENSION = 8192;
let mermaidScriptPath = null;
const renderQueue = createRenderWindowQueue(createWindow, { label: 'Mermaid 图' });
// 滚动阅读时的预览不能排在批量导出后面，也不能改变导出的布局、主题和窗口尺寸。
const previewQueue = createRenderWindowQueue(createWindow, { label: '图表预览', idleMs: 60000 });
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
      backgroundThrottling: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  return win;
}

function registerLifecycle() {
  if (lifecycleRegistered || !app?.once) return;
  lifecycleRegistered = true;
  app.once('before-quit', renderQueue.shutdown);
  app.once('before-quit', previewQueue.shutdown);
}

async function loadRenderer(win) {
  const scriptUrl = pathToFileURL(resolveMermaidScript()).toString();
  await win.loadFile(path.join(__dirname, 'mermaidRender.html'));
  await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.onload = () => resolve(true);
    script.onerror = () => reject(new Error('未加载本地图表资源'));
    script.src = ${JSON.stringify(scriptUrl)};
    document.head.appendChild(script);
  })`);
}

async function renderMermaid(code, { capturePng = false, documentLayout = false, preview = false, dark = false } = {}) {
  const candidates = mermaidRenderCandidates(code);
  if (!candidates.length) throw new Error('Mermaid 内容为空');
  const queue = preview ? previewQueue : renderQueue;
  return queue.run(async (renderWindow, needsLoad) => {
    let diagramError;
    try {
      if (needsLoad) await loadRenderer(renderWindow);
      const result = await renderWindow.webContents.executeJavaScript(`(async () => {
          const api = window.mermaid && (window.mermaid.default || window.mermaid);
          if (!api) throw new Error('未加载 Mermaid 浏览器脚本');
          api.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: ${JSON.stringify(dark ? 'dark' : 'default')},
            htmlLabels: false,
            flowchart: { htmlLabels: false },
            ...(${JSON.stringify(documentLayout)} ? { fontSize: 20, themeVariables: { fontSize: '20px' }, flowchart: { htmlLabels: false, nodeSpacing: 24, rankSpacing: 36 } } : {}),
            ...${JSON.stringify(mermaidAppearance(code))},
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
          if (${preview}) {
            // 返回独立 SVG 图片，主界面无需插入数百个图形元素或执行其样式。
            const svg = new XMLSerializer().serializeToString(svgElement);
            root.replaceChildren();
            return { svg };
          }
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
          let smallestFont = 0;
          if (${documentLayout}) {
            for (const node of root.querySelectorAll('text, tspan')) {
              if (!node.textContent.trim() || !node.getBoundingClientRect().height) continue;
              const matrix = node.getScreenCTM();
              const px = parseFloat(getComputedStyle(node).fontSize) * (matrix ? Math.hypot(matrix.c, matrix.d) : 1);
              if (px > 0 && (!smallestFont || px < smallestFont)) smallestFont = px;
            }
          }
          return {
            svg: normalizedSvg,
            smallestFont,
            nodeRanges: [...root.querySelectorAll('.node, .edgeLabel')].map(node=>{const box=node.getBoundingClientRect();return {top:box.top-bounds.top,bottom:box.bottom-bounds.top};}),
            clip: {
              x: Math.max(0, Math.floor(bounds.x)),
              y: Math.max(0, Math.floor(bounds.y)),
              width: Math.max(1, Math.ceil(bounds.width)),
              height: Math.max(1, Math.ceil(bounds.height)),
            },
          };
        })()`);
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
      return { svg, png: image.toPNG(), nodeRanges: result.nodeRanges, clip: result.clip, smallestFont: result.smallestFont };
    } catch (error) {
      // Reuse the healthy renderer after a diagram's syntax fails.
      if (error !== diagramError) queue.dispose(renderWindow);
      throw error;
    }
  });
}

function createLocalImageRenderService() {
  registerLifecycle();
  return {
    async previewMermaid(code, dark) {
      if (typeof code !== 'string' || code.length > 50000) throw new Error('图表代码最多支持 5 万字');
      const { svg } = await renderMermaid(code, { preview: true, dark: dark === true });
      return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    },
    async renderMermaidToSvg(code) {
      const { svg } = await renderMermaid(code);
      return svg;
    },
    async renderMermaidToDataUrl(code) {
      const { png } = await renderMermaid(code, { capturePng: true });
      return `data:image/png;base64,${png.toString('base64')}`;
    },
    async previewMermaidForDocument(code) {
      const { png, clip, smallestFont } = await renderMermaid(code, { capturePng: true, documentLayout: true });
      const points = smallestFont * Math.min(0.75, 390 / clip.width);
      const notices = points > 0 && points < 8
        ? ['按常用版心估算，最小文字约 ' + points.toFixed(1) + ' 磅，建议减少并列节点或拆分配图。']
        : [];
      return { preview: 'data:image/png;base64,' + png.toString('base64'), notices };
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
      renderQueue.dispose();
      previewQueue.dispose();
    },
  };
}

module.exports = { createLocalImageRenderService };
