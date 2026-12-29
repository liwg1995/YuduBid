'use strict';

(() => {
  const root = document.querySelector('.yd-stage');
  const $ = (name) => root.querySelector('.yd-' + name);
  const box = $('window');
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const bounds = { width: root.offsetWidth, height: root.offsetHeight };
  let scale = 1;

  // WebView2 在屏幕间移动时，宿主尺寸和缩放比例可能分两次改变。
  function fitWindow() {
    scale = Math.min(innerWidth / bounds.width, innerHeight / bounds.height) || 1;
    root.style.transform = 'scale(' + scale + ')';
  }
  fitWindow();
  window.addEventListener('resize', fitWindow);

  const post = (type, fields = {}) => window.chrome.webview.postMessage(JSON.stringify({ type, ...fields }));
  const focus = (el) => el.focus({ preventScroll: true });

  // 星点、波浪、开场光轨只在安装窗口内部绘制。
  let seed = 138;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const svg = (holder, tag, attrs) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    holder.append(e);
    return e;
  };
  const stars = root.querySelector('.yd-stars'),
    tides = root.querySelector('.yd-tides');
  for (let i = 0; i < 142; i++) {
    const x = random() * 660,
      y = 12 + random() * 372;
    if (x > 142 && x < 518 && y > 178) continue;
    svg(stars, 'circle', {
      cx: x,
      cy: y,
      r: 0.29 + random() ** 3 * 1.05,
      fill: '#b9ecff',
      opacity: 0.24 + random() * 0.65,
    });
  }
  for (let i = 0; i < 64; i++) {
    const t = i / 63;
    const d =
      'M -5 ' +
      (122 + 160 * t) +
      ' C 113 ' +
      (246 + 32 * t) +
      ' 139 ' +
      (68 + 202 * t) +
      ' 316 ' +
      (135 + 55 * t) +
      ' S 548 ' +
      (62 + 205 * t) +
      ' 665 ' +
      (229 - 101 * t);
    svg(tides, 'path', {
      d,
      opacity: (0.06 + 0.33 * (1 - t) ** 4 + 0.23 * t ** 8).toFixed(3),
      'stroke-width': i === 0 || i === 63 ? 1.45 : 0.68,
    });
  }
  for (let i = 0; i < 37; i++) {
    const t = i / 36;
    svg(tides, 'path', {
      d: 'M-8 ' + (286 + 36 * t) + ' Q 132 ' + (132 + 50 * t) + ' 290 214 T 668 ' + (144 + 180 * t),
      opacity: 0.1 + t * 0.08,
      'stroke-width': 0.72,
    });
  }
  const comet = root.querySelector('.yd-comet'),
    value = root.querySelector('.yd-value');
  function turn(angle) {
    const x = 156 * Math.cos(angle),
      y = 34 * Math.sin(angle);
    comet.setAttribute(
      'transform',
      'rotate(-15 330 116) translate(' +
        (330 + x) +
        ' ' +
        (116 + y) +
        ') rotate(' +
        (Math.atan2(34 * Math.cos(angle), -156 * Math.sin(angle)) * 180) / Math.PI +
        ')'
    );
  }
  turn(2.86);
  function lightTrails(canvas) {
    const ctx = canvas.getContext('2d');
    const tau = Math.PI * 2;
    const clamp = (x) => Math.max(0, Math.min(1, x));
    const ease = (x) => {
      x = clamp(x);
      return x * x * (3 - 2 * x);
    };
    ctx.setTransform(canvas.width / 380, 0, 0, canvas.height / 250, canvas.width / 2, canvas.height / 2);
    function glow(r, color) {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, color);
      g.addColorStop(1, color.slice(0, 7) + '00');
      ctx.fillStyle = g;
      ctx.fillRect(-r, -r, 2 * r, 2 * r);
    }
    function glint(x, y, r, tone) {
      ctx.save();
      ctx.translate(x, y);
      glow(r * 2.6, tone);
      ctx.fillStyle = '#f8ffff';
      ctx.beginPath();
      ctx.moveTo(0, -r);
      for (let i = 0; i < 4; i++) {
        ctx.quadraticCurveTo(0.08 * r, -0.08 * r, r, 0);
        ctx.rotate(tau / 4);
      }
      ctx.fill();
      ctx.restore();
    }
    function arc(t, rx, ry, tilt, origin, direction, tone) {
      if (t <= 0) return;
      const radius = 0.27 + 0.73 * (1 - (1 - clamp(t * 1.5)) ** 3);
      const angle = origin + direction * (t * 0.66 + 0.34 * (1 - (1 - t) ** 3)) * tau * 1.24;
      const from = angle - direction * Math.min(3.7, t * 19);
      ctx.save();
      ctx.rotate(tilt);
      const point = (a) => [rx * radius * Math.cos(a), ry * radius * Math.sin(a)];
      ctx.beginPath();
      ctx.ellipse(0, 0, rx * radius, ry * radius, 0, 0, tau);
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = '#ffffff6e';
      ctx.stroke();
      ctx.lineCap = 'round';
      let p = point(from);
      for (let i = 1; i <= 64; i++) {
        const v = i / 64,
          q = point(from + (angle - from) * v);
        ctx.beginPath();
        ctx.moveTo(...p);
        ctx.lineTo(...q);
        ctx.lineWidth = 0.6 + v * v * 2;
        ctx.strokeStyle =
          tone +
          Math.round(v * v * 240)
            .toString(16)
            .padStart(2, '0');
        ctx.stroke();
        if (v > 0.65) {
          ctx.lineWidth = 0.9;
          ctx.strokeStyle = '#ffffffdf';
          ctx.stroke();
        }
        p = q;
      }
      glint(...p, 8, tone);
      ctx.restore();
    }
    const motes = Array.from({ length: 14 }, (_, i) => [i * 2.399, random(), random()]);
    return (t) => {
      ctx.clearRect(-190, -125, 380, 250);
      ctx.save();
      ctx.globalAlpha = ease(t * 6) * (1 - ease((t - 0.62) / 0.38));
      ctx.scale(1.45, 1);
      glow(116, '#346af6ad');
      glow(87, '#28deff');
      ctx.scale(1 / 1.45, 1);
      for (const [a, d, z] of motes) {
        const f = clamp((t - d * 0.22) * 1.4),
          v = 1 - (1 - f) ** 2;
        const x = Math.cos(a) * (28 + (68 + 55 * z) * v),
          y = Math.sin(a) * (24 + (40 + 40 * z) * v);
        if (f > 0 && f < 1) glint(x, y, (1.5 + 3 * d) * Math.sin(f * Math.PI), z < 0.5 ? '#50ddff' : '#ad8aff');
      }
      arc(t, 154, 43, -0.28, -0.92, 1, '#16dafa');
      arc((t - 0.105) / 0.895, 128, 42, 0.32, 2.1, -1, '#956aff');
      ctx.restore();
    };
  }

  const ignition = $('ignition');
  const crest = $('ignition img');
  async function enter() {
    const duration = motion ? 1480 : 120;
    const animations = [];
    const run = (el, kf, start = 0, end = 1, easing = 'linear') => {
      const a = el.animate(kf, { delay: start * duration, duration: duration * (end - start), easing, fill: 'both' });
      animations.push(a);
      return a;
    };
    if (motion) {
      const trails = lightTrails($('ignition canvas'));
      ignition.hidden = false;
      const target = $('emblem').offsetTop + 64 - box.offsetHeight / 2;
      const ease = 'cubic-bezier(.24,.76,.18,1)';
      const rise = 'cubic-bezier(.49,0,.17,1)';
      run(ignition, [{ transform: 'translateY(0)' }, { transform: 'translateY(' + target + 'px)' }], 0.34, 0.79, rise);
      run(
        crest,
        [
          { transform: 'scale(.711)', easing: 'ease-in-out' },
          { transform: 'scale(.63)', offset: 0.12, easing: ease },
          { transform: 'scale(1.09)', offset: 0.63, easing: 'ease-in-out' },
          { transform: 'scale(1)' },
        ],
        0,
        0.65
      );
      const trace = run($('ignition canvas'), [{ opacity: 1 }, { opacity: 1 }], 0, 0.75);
      function paintSky() {
        if (trace.playState === 'idle') return;
        const t = trace.effect.getComputedTiming().progress ?? 0;
        trails(t);
        if (t < 1) requestAnimationFrame(paintSky);
      }
      paintSky();
      run(
        box,
        [
          { opacity: 0, transform: 'scale(.12,.20)', borderRadius: '50%' },
          { opacity: 1, transform: 'scale(.24,.34)', borderRadius: '30%', offset: 0.21, easing: ease },
          { opacity: 1, transform: 'scale(1)', borderRadius: '14px' },
        ],
        0.31,
        0.86
      );
      run($('logo'), [{ opacity: 0 }, { opacity: 0 }]);
      run(stars, [{ opacity: 0.1 }, { opacity: 1 }], 0.43, 0.8);
      run(
        tides,
        [
          { opacity: 0, transform: 'translateY(40px)' },
          { opacity: 1, transform: 'translateY(0px)' },
        ],
        0.46,
        1,
        ease
      );
      run($('satellites'), [{ opacity: 0 }, { opacity: 1 }], 0.57, 0.86);
      run($('titlebar'), [{ opacity: 0 }, { opacity: 1 }], 0.67, 0.88);
      for (const [i, el] of Array.from($('start').children).entries()) {
        const start = 0.615 + i * 0.045;
        run(
          el,
          [
            { opacity: 0, transform: 'translateY(12px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          start,
          start + 0.25,
          ease
        );
      }
    } else {
      run(box, [{ opacity: 0 }, { opacity: 1 }]);
    }
    await Promise.all(animations.map((a) => a.finished));
    ignition.hidden = true;
    for (const a of animations) a.cancel();

    box.inert = false;
    show('ready');
    cycle();
  }

  let collapse, waitingLight;
  async function launch() {
    if (!['done', 'affection'].includes(mode) || dialog || box.inert) return;
    show('done');
    box.inert = true;
    const duration = motion ? 820 : 135;
    const frames = motion
      ? [
          { transform: 'scale(1)', opacity: 1 },
          { opacity: 1, offset: 0.73 },
          { transform: 'scale(0)', opacity: 0 },
        ]
      : [{ opacity: 1 }, { opacity: 0 }];
    collapse = box.animate(frames, { duration, easing: 'cubic-bezier(.45,0,.56,1)', fill: 'both' });
    if (motion) {
      $('flare').animate(
        [
          { opacity: 0, transform: 'scale(.5)' },
          { opacity: 0.94, transform: 'scale(1)', offset: 0.48 },
          { opacity: 0, transform: 'scale(.01)' },
        ],
        { delay: duration * 0.69, duration: duration * 0.31, easing: 'ease-in-out' }
      );
    }
    await collapse.finished;
    post('launch');
    // Keep a small point of light on slow cold starts until the main window appears.
    waitingLight = $('flare').animate(
      motion
        ? [{ opacity: 0.25, transform: 'scale(.32)' }, { opacity: 0.92, transform: 'scale(.65)' }]
        : [{ opacity: 0.72, transform: 'scale(.5)' }],
      { delay: 400, duration: 880, direction: 'alternate', iterations: Infinity, easing: 'ease-in-out' }
    );
  }

  const feature = $('feature');
  const features = [
    [
      '招标文件解析',
      '#76e7ff',
      'M10 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8l5 5v2M13 3v5h5M7 8h2M7 12h3M19.5 15.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm-1 3L22 22',
    ],
    [
      '技术方案生成',
      '#ccaeff',
      'M11 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M7 10h4M7 14h8M7 17.5h5M17 2q.7 4.5 5 5-4.3.6-5 5-.6-4.4-5-5 4.4-.5 5-5Z',
    ],
    [
      '公文写作',
      '#6cf1dc',
      'M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M7 8h3M7 12h1M7 17l4.5-1 10-10-3.5-3.5-10 10Z M15.5 5l3.5 3.5',
    ],
    ['课题申报', '#ffd598', 'M2 9l10-5 10 5-10 5L2 9ZM6 11.2v5.3Q12 22 18 16.5v-5.3M22 9v7'],
    [
      '项目管理',
      '#86ceff',
      'M8 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M8 3h8v4H8zM7 14l3 3 7-7',
    ],
    [
      '专利生成',
      '#c7b4ff',
      'M9 17c0-3-4-3.5-4-8a7 7 0 1 1 14 0c0 4.5-4 5-4 8H9ZM10 21h4M12 17v-6M9.5 8.5 12 11l2.5-2.5',
    ],
  ];
  const idlePeriod = 2000;

  let rotation = null,
    current = 0,
    firstPassRate = 1;
  // 启动页每次只展示一项。根据已经展示的项数和宿主报告的进度调整剩余动画，
  // 到达完成事件立即停止，决不为展示功能而阻塞安装。
  function fitRotation() {
    if (!rotation || mode !== 'run') return;
    const unseen = features.length - current - (rotation.currentTime || 0) / idlePeriod;
    const rate = unseen > 0 ? firstPassRate : 1;
    const pace = elapsed > 1000 ? (target * idlePeriod * unseen) / Math.max(1, elapsed * (1 - target)) : 0;
    rotation.updatePlaybackRate(Math.min(2.12, Math.max(rate, pace)));
  }
  function stopFeatures() {
    rotation?.cancel();
    rotation = null;
    feature.hidden = true;
  }
  function cycle() {
    if (!['ready', 'run'].includes(mode)) return;
    if (mode === 'run' && target >= 0.88 && current >= features.length) {
      stopFeatures();
      return;
    }
    const [name, tone, path] = features[current % features.length];
    feature.dataset.edge = current % 2 ? 'right' : 'left';
    feature.style.setProperty('--tone', tone);
    feature.querySelector('span').textContent = name;
    feature.querySelector('path').setAttribute('d', path);
    feature.hidden = false;
    const frames = [
      { opacity: 0, transform: 'scale(.48)', offset: 0, easing: 'cubic-bezier(.16,.7,.25,1)' },
      { opacity: 1, transform: 'scale(1)', offset: 0.16 },
      { opacity: 1, transform: 'scale(1)', offset: 0.76, easing: 'cubic-bezier(.54,0,.8,.5)' },
      { opacity: 0, transform: 'scale(.42)', offset: 0.92 },
      { opacity: 0, transform: 'scale(.42)', offset: 1 },
    ];
    if (!motion) for (const k of frames) delete k.transform;
    const anim = (rotation = feature.animate(frames, { duration: idlePeriod, fill: 'both' }));
    fitRotation();
    anim.onfinish = () => {
      if (anim !== rotation) return;
      anim.cancel();
      current++;
      cycle();
    };
    if (!$('overlay').hidden) anim.pause();
  }

  const cat = $('cat'),
    track = $('track'),
    drawCat = createKitten(cat);
  const percent = $('percent'),
    gauge = $('gauge');
  const fill = track.firstElementChild;
  const palette = [
    [
      [45, 117, 255],
      [69, 188, 255],
      [74, 245, 250],
    ],
    [
      [36, 184, 252],
      [94, 120, 255],
      [174, 157, 255],
    ],
    [
      [91, 108, 254],
      [176, 116, 255],
      [236, 165, 255],
    ],
    [
      [137, 113, 255],
      [58, 194, 255],
      [78, 236, 227],
    ],
    [
      [65, 168, 253],
      [54, 223, 222],
      [85, 247, 177],
    ],
  ];
  function progressLight(p) {
    const x = p * (palette.length - 1),
      i = Math.min(palette.length - 2, Math.floor(x)),
      u = x - i,
      k = u * u * (3 - 2 * u);
    const [tail, middle, tip] = palette[i].map((a, j) => {
      const b = palette[i + 1][j];
      return 'rgb(' + a.map((v, c) => Math.round(v + (b[c] - v) * k)).join(',') + ')';
    });
    fill.style.setProperty('--tail', tail);
    fill.style.setProperty('--middle', middle);
    fill.style.setProperty('--tip', tip);
    value.style.stroke = percent.style.color = tip;
    gauge.style.filter = 'drop-shadow(0 0 5px color-mix(in srgb,' + tip + ' 34%,transparent))';
  }

  let frame = 0,
    last = 0,
    elapsed = 0,
    target = 0,
    drawn = 0;
  function paint(p) {
    const valueText = String(Math.floor(p * 100 + 1e-7));
    if (track.getAttribute('aria-valuenow') !== valueText) {
      percent.textContent = valueText + '%';
      track.setAttribute('aria-valuenow', valueText);
    }
    fill.style.width = cat.style.left = p * 100 + '%';
    progressLight(p);
    value.setAttribute('stroke-dashoffset', 100 - 100 * p);
  }

  // 仅平滑追踪已收到的百分比，耗时不参与安装完成判断。
  function tick(now) {
    const dt = Math.max(0, now - last);
    elapsed += dt;
    last = now;
    if (drawn !== target) {
      drawn = target - drawn < 0.0005 ? target : drawn + (target - drawn) * (1 - Math.exp(-dt / 85));
      paint(drawn);
    }
    // 解压期间可能暂时没有进度事件，只移动光效和小猫的步态。
    const phase = (elapsed % 6200) / 6200;
    fill.style.setProperty('--sweep', -105 + 405 * ((phase * 4) % 1) + '%');
    turn(2.86 + Math.PI * 4 * phase);
    stars.style.opacity = 0.84 + 0.16 * Math.cos(phase * Math.PI * 8);
    tides.style.transform = 'translateY(' + 10 * Math.sin(phase * Math.PI * 2) + 'px)';
    drawCat(elapsed, 0, drawn);
    frame = requestAnimationFrame(tick);
  }
  function resumeAnimation() {
    if (!motion) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  function arrive() {
    if (mode !== 'run') return;
    hideDialog();
    paint(1);
    show(motion ? 'affection' : 'done');
    focus($('startup'));
    if (!motion) return;
    const button = $('startup').getBoundingClientRect(),
      bar = track.getBoundingClientRect();
    const dx = (button.x + 0.82 * button.width - bar.right) / scale,
      dy = (button.y - bar.y) / scale;
    const begin = performance.now();
    function pet(time) {
      const ms = Math.max(0, time - begin);
      if (ms >= 2360) {
        show('done');
        return;
      }
      const t = Math.min(1, ms / 440),
        k = t * t * (3 - 2 * t);
      cat.style.transform = 'translate(-50%,-81.25%) translate(' + dx * k + 'px,' + dy * k + 'px)';
      drawCat(elapsed, ms, 1);
      frame = requestAnimationFrame(pet);
    }
    pet(begin);
  }

  let mode = 'waiting',
    dialog = null,
    config,
    upgrading = false,
    canCancel = false,
    pauseRequested = false;
  const dir = $('location input'),
    desktop = $('option input'),
    overlay = $('overlay');
  const warning = document.getElementById('path-error');
  const pathLimit = 180;
  const cancel = $('cancel'),
    close = $('close'),
    back = $('back'),
    save = $('save'),
    status = $('status'),
    action = $('action');
  function setUninstalling(active, title) {
    if (active === percent.hidden) return;
    percent.hidden = cancel.hidden = active;
    if (active) {
      action.textContent = title;
      track.setAttribute('aria-valuetext', title);
    } else {
      action.textContent = upgrading ? '正在升级' : '正在安装';
      track.removeAttribute('aria-valuetext');
    }
  }
  function show(next) {
    mode = box.dataset.mode = next;
    cancelAnimationFrame(frame);
    $('start').hidden = mode !== 'ready';
    $('progress').hidden = mode !== 'run';
    $('end').hidden = !['done', 'affection'].includes(mode);
    if (mode !== 'run') {
      setUninstalling(false);
      close.disabled = false;
    }
    if (!['ready', 'run'].includes(mode)) stopFeatures();
  }
  function hideDialog() {
    dialog = null;
    overlay.hidden = true;
    $('content').inert = $('titlebar').inert = false;
    if (rotation?.playState === 'paused') rotation.play();
  }
  function showDialog(kind, title, message, primary, secondary = '') {
    dialog = kind;
    rotation?.pause();
    $('content').inert = $('titlebar').inert = true;
    document.getElementById('dialog-title').textContent = title;
    $('config').hidden = kind !== 'config';
    $('message').hidden = !message;
    $('message').textContent = message;
    back.hidden = !secondary;
    back.textContent = secondary;
    save.textContent = primary;
    overlay.hidden = false;
    focus(kind === 'config' ? dir : kind === 'cancel' ? back : save);
  }
  function settings() {
    if (mode !== 'ready') return;
    dir.value = config.path;
    desktop.checked = config.desktop;
    warning.hidden = true;
    showDialog('config', upgrading ? '升级选项' : '自定义安装', '', '确认', '返回');
  }
  function setCancellable(enabled) {
    canCancel = enabled;
    if (!enabled) pauseRequested = false;
    cancel.disabled = close.disabled = !enabled || pauseRequested;
    cancel.textContent = pauseRequested ? '正在暂停…' : upgrading ? '取消升级' : '取消安装';
  }
  function requestClose() {
    if (box.inert && mode !== 'opening' && mode !== 'waiting') return;
    if (dialog === 'error' || (!dialog && mode !== 'run')) {
      post('close');
    } else if (dialog === 'cancel') {
      hideDialog();
      setCancellable(true);
      focus(cancel);
      post('resume');
      resumeAnimation();
    } else if (dialog) {
      hideDialog();
      focus($('custom'));
    } else if (canCancel && !pauseRequested) {
      pauseRequested = true;
      setCancellable(true);
      post('pause');
    }
  }
  function install() {
    if (mode !== 'ready' || dialog) return;
    show('run');
    elapsed = target = drawn = 0;
    pauseRequested = false;
    setCancellable(false);
    cat.style.removeProperty('transform');
    status.textContent = '正在准备安装文件';
    paint(0);
    drawCat(0, 0, 0, !motion);
    const remaining = features.length - current - (rotation?.currentTime || 0) / idlePeriod;
    firstPassRate = Math.max(1, (remaining * idlePeriod) / 5700);
    fitRotation();
    resumeAnimation();
    post('install', config);
  }
  function progress(data) {
    if (mode !== 'run' || dialog === 'cancel' || !Number.isFinite(data.percent) || data.percent / 100 < target) return;
    const uninstalling = data.uninstalling === true;
    setUninstalling(uninstalling, data.status);
    const message = uninstalling ? '卸载完成后将自动安装新版本' : data.status;
    if (typeof message === 'string' && message && message !== status.textContent) status.textContent = message;
    setCancellable(!uninstalling && data.cancellable === true);
    target = Math.min(99, data.percent) / 100;
    fitRotation();
    if (!motion) {
      paint(target);
      drawCat(0, 0, target, true);
    }
  }
  function failure(data) {
    const launching = !!collapse;
    waitingLight?.cancel();
    collapse?.cancel();
    collapse = null;
    box.inert = false;
    hideDialog();
    if (!launching) {
      show('ready');
      stopFeatures();
      current = 0;
      cycle();
    }
    const retry = !launching && data.retryable === true;
    showDialog(
      retry ? 'retry' : 'error',
      launching ? '启动失败' : upgrading ? '升级失败' : '安装失败',
      data.message || '操作未完成，请重新打开安装程序。',
      retry ? '返回设置' : '关闭',
      retry ? '退出安装' : ''
    );
  }
  function confirmDialog() {
    switch (dialog) {
      case 'config': {
        const path = dir.value.trim();
        if (!path || path.length > pathLimit) {
          warning.textContent = path ? '安装路径不能超过 ' + pathLimit + ' 个字符' : '请填写完整的安装目录';
          warning.hidden = false;
          focus(dir);
          return;
        }
        config = { path, desktop: desktop.checked };
        hideDialog();
        focus($('go'));
        break;
      }
      case 'cancel':
        box.inert = true;
        post('cancel');
        break;
      case 'retry':
        hideDialog();
        settings();
        break;
      case 'error':
        post('close');
        break;
    }
  }

  $('go').onclick = install;
  $('startup').onclick = launch;
  $('custom').onclick = settings;
  $('browse').onclick = () => {
    const path = dir.value.trim();
    post('browse', { path: path.length > pathLimit ? config.path : path });
  };
  $('classic').onclick = () => post('classic');
  $('exit').onclick = close.onclick = cancel.onclick = requestClose;
  back.onclick = () => (dialog === 'retry' ? post('close') : requestClose());
  save.onclick = confirmDialog;
  dir.oninput = () => {
    warning.hidden = true;
  };
  document.addEventListener('keydown', (event) => {
    if (event.isComposing || event.repeat) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      requestClose();
    } else if (event.key === 'Enter' && event.target === dir) {
      event.preventDefault();
      confirmDialog();
    }
  });
  box.addEventListener('pointerdown', (event) => {
    if (event.button === 0 && !dialog && !event.target.closest('button,input,label')) post('drag');
  });

  window.chrome.webview.addEventListener('message', ({ data }) => {
    switch (data?.type) {
      case 'init':
        if (mode !== 'waiting') return;
        mode = 'opening';
        config = { path: data.path, desktop: data.desktop === true };
        upgrading = data.upgrade === true || data.machine === true;
        if (upgrading) {
          $('go').firstChild.textContent = '立即升级';
          $('custom').firstChild.textContent = '升级选项';
          action.textContent = '正在升级';
          $('end h2').textContent = '升级完成';
          $('classic').textContent = '高级安装（更改安装方式）';
          dir.readOnly = true;
          $('browse').disabled = true;
          document.querySelector('label[for="directory"]').textContent = data.machine
            ? '安装位置（所有用户，升级需要管理员授权）'
            : '安装位置（升级时沿用原目录）';
        }
        document.title = data.productName + '安装程序';
        document.getElementById('product').textContent = data.productName;
        $('version b').textContent = '版本 ' + data.version;
        $('end .yd-meta').textContent = data.productName + '已就绪';
        enter();
        break;
      case 'path':
        if (dialog === 'config' && data.path) {
          dir.value = data.path;
          warning.hidden = true;
          focus(dir);
        }
        break;
      case 'progress':
        progress(data);
        break;
      case 'paused':
        if (mode !== 'run' || !pauseRequested) return;
        pauseRequested = false;
        cancelAnimationFrame(frame);
        if (upgrading) showDialog('cancel', '退出升级？', '升级尚未完成。', '退出升级', '继续升级');
        else showDialog('cancel', '退出安装？', '安装尚未完成。', '退出安装', '继续安装');
        break;
      case 'done':
        arrive();
        break;
      case 'error':
        failure(data);
        break;
      case 'close':
        requestClose();
        break;
    }
  });
  post('ready');
})();
