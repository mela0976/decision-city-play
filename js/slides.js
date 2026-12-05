(() => {
  const UI = {
    zh: {
      page: (n, title) => `第 ${n} 頁：${title}`,
      announce: (n, total, title) => `第 ${n} 頁，共 ${total} 頁：${title}`,
      goal: '目標 03:00',
      resume: '繼續計時',
      pause: '暫停計時'
    },
    en: {
      page: (n, title) => `Slide ${n}: ${title}`,
      announce: (n, total, title) => `Slide ${n} of ${total}: ${title}`,
      goal: 'Target 03:00',
      resume: 'Resume Timer',
      pause: 'Pause Timer'
    },
    ja: {
      page: (n, title) => `${n} 枚目：${title}`,
      announce: (n, total, title) => `${total} 枚中 ${n} 枚目：${title}`,
      goal: '目標 03:00',
      resume: '計測を再開',
      pause: '計測を一時停止'
    }
  };
  const t = UI[(document.documentElement.lang || 'zh').slice(0, 2)] || UI.zh;
  const slides = Array.from(document.querySelectorAll('.slide'));
  const dotsEl = document.getElementById('dots');
  const prevBtn = document.getElementById('prevBtn');
  const nextBtn = document.getElementById('nextBtn');
  const counterEl = document.getElementById('counter');
  const pacePill = document.getElementById('pacePill');
  const timerBtn = document.getElementById('timerBtn');
  const restartDeckBtn = document.getElementById('restartDeckBtn');
  const announcer = document.getElementById('liveAnnouncer');
  const langLinks = Array.from(document.querySelectorAll('.lang-switch a'));

  let index = 0;
  let timerId = null;
  let elapsedSec = 0;

  // 建立頁碼按鈕
  const dots = slides.map((slide, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dot';
    btn.textContent = String(i + 1);
    btn.setAttribute('aria-label', t.page(i + 1, slide.dataset.title || ''));
    btn.addEventListener('click', () => go(i));
    dotsEl.appendChild(btn);
    return btn;
  });

  function formatTime(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s} / 03:00`;
  }

  function go(nextIndex) {
    index = Math.max(0, Math.min(slides.length - 1, nextIndex));
    slides.forEach((slide, i) => {
      const active = i === index;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
      if (active) slide.scrollTop = 0;
    });
    dots.forEach((dot, i) => {
      if (i === index) dot.setAttribute('aria-current', 'step');
      else dot.removeAttribute('aria-current');
    });
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === slides.length - 1;
    counterEl.textContent = `${index + 1} / ${slides.length}`;
    const activeSlide = slides[index];
    if (!timerId && elapsedSec === 0 && activeSlide.dataset.pace) {
      pacePill.textContent = `${activeSlide.dataset.pace} · ${t.goal}`;
    }
    announcer.textContent = t.announce(index + 1, slides.length, activeSlide.dataset.title || '');
    history.replaceState(null, '', `#slide-${index + 1}`);
    // 切換語言時停在同一頁
    langLinks.forEach((link) => { link.hash = `slide-${index + 1}`; });
  }

  prevBtn.addEventListener('click', () => go(index - 1));
  nextBtn.addEventListener('click', () => go(index + 1));
  if (restartDeckBtn) restartDeckBtn.addEventListener('click', () => go(0));

  timerBtn.addEventListener('click', () => {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
      timerBtn.textContent = t.resume;
      timerBtn.setAttribute('aria-pressed', 'false');
      return;
    }
    timerBtn.textContent = t.pause;
    timerBtn.setAttribute('aria-pressed', 'true');
    pacePill.textContent = formatTime(elapsedSec);
    timerId = setInterval(() => {
      elapsedSec += 1;
      pacePill.textContent = formatTime(elapsedSec);
    }, 1000);
  });

  // 鍵盤換頁
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      go(index + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      go(index - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      go(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      go(slides.length - 1);
    }
  });

  // 觸控水平滑動（保留垂直捲動）
  let touchStartX = null;
  let touchStartY = null;
  const stage = document.getElementById('stage');
  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (touchStartX === null || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    touchStartX = null;
    touchStartY = null;
    if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      go(dx < 0 ? index + 1 : index - 1);
    }
  }, { passive: true });

  const match = /^#slide-(\d+)$/.exec(location.hash);
  go(match ? Number(match[1]) - 1 : 0);
})();
