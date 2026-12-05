'use strict';
// Movimento extra da landing (integração local, noel-backend), por cima da revisão 2733f3f do Codex.
// Não repete o que o Codex já faz (faixa, entrada das seções, celular flutuando) e obedece ao botão
// Ativar/Pausar movimento dele: só mexe quando o body tem "motion-enabled".
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ativo = () => document.body.classList.contains('motion-enabled') && !document.body.classList.contains('motion-paused');

  // ---------- poeira de estrelinhas caindo no topo ----------
  const hero = $('.hero');
  if (hero) {
    const cv = document.createElement('canvas');
    cv.className = 'poeira';
    cv.setAttribute('aria-hidden', 'true');
    hero.append(cv);
    const ctx = cv.getContext('2d');
    let w = 0, h = 0, graos = [];
    const novo = (topo) => ({
      x: Math.random() * w, y: topo ? -5 : Math.random() * h,
      r: 0.35 + Math.random() * 1.1, vy: 0.15 + Math.random() * 0.45, vx: (Math.random() - 0.5) * 0.2,
      fase: Math.random() * Math.PI * 2, cor: Math.random() < 0.7 ? '229,187,120' : '255,248,232',
    });
    const medir = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = hero.clientWidth; h = hero.clientHeight;
      cv.width = w * dpr; cv.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      graos = Array.from({ length: Math.round(Math.min(180, (w * h) / 5500)) }, () => novo(false));
    };
    medir();
    addEventListener('resize', medir);
    let visivel = true;
    new IntersectionObserver(([e]) => { visivel = e.isIntersecting; }).observe(hero);
    let limpo = false;
    const passo = (t) => {
      if (visivel && ativo()) {
        limpo = false;
        ctx.clearRect(0, 0, w, h);
        for (const g of graos) {
          g.y += g.vy; g.x += g.vx + Math.sin(t / 1400 + g.fase) * 0.12;
          if (g.y > h + 5) Object.assign(g, novo(true));
          const b = 0.3 + 0.55 * (0.5 + 0.5 * Math.sin(t / 380 + g.fase * 3));
          ctx.fillStyle = `rgba(${g.cor},${b.toFixed(2)})`;
          ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.fill();
          if (g.r > 1.15 && b > 0.72) { // algumas viram estrelinha em cruz
            ctx.fillRect(g.x - g.r * 2.6, g.y - 0.2, g.r * 5.2, 0.4);
            ctx.fillRect(g.x - 0.2, g.y - g.r * 2.6, 0.4, g.r * 5.2);
          }
        }
      } else if (!ativo() && !limpo) { ctx.clearRect(0, 0, w, h); limpo = true; }
      requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }

  // ---------- celular vibra e toca: ao rolar com o dedo e a cada ~4 s ----------
  const slot = $('#phone-slot');
  if (slot) {
    let ultimo = 0, noAr = false;
    const tocar = () => {
      const fone = $('.phone', slot);
      if (!fone || !noAr || !ativo() || fone.dataset.state !== 'ring') return;
      if (Date.now() - ultimo < 1500) return;
      ultimo = Date.now();
      fone.classList.remove('vibra'); void fone.offsetWidth; fone.classList.add('vibra');
      setTimeout(() => fone.classList.remove('vibra'), 1150);
    };
    new IntersectionObserver(([e]) => { noAr = e.isIntersecting; if (noAr) tocar(); }, { threshold: 0.35 }).observe(slot);
    addEventListener('scroll', tocar, { passive: true });
    addEventListener('touchmove', tocar, { passive: true });
    setInterval(tocar, 3800);
  }

  // ---------- preço sobe contando quando o plano aparece ----------
  const contar = (art) => {
    const s = $('.price strong', art);
    if (!s || !ativo()) return;
    const final = s.textContent, fim = Number(final.replace(',', '.'));
    const t0 = performance.now();
    const passo = (t) => {
      const p = Math.min(1, (t - t0) / 1100);
      s.textContent = p < 1 ? (fim * (1 - Math.pow(1 - p, 3))).toFixed(2).replace('.', ',') : final;
      if (p < 1) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  };
  const obs = new IntersectionObserver((itens) => {
    for (const e of itens) if (e.isIntersecting) { contar(e.target); obs.unobserve(e.target); }
  }, { threshold: 0.35 });
  $$('.plan').forEach((p) => obs.observe(p));

  // ---------- cartão dos planos: brilho segue o dedo/mouse ----------
  $$('.plan').forEach((art) => {
    art.addEventListener('pointermove', (e) => {
      const r = art.getBoundingClientRect();
      art.style.setProperty('--mx', (((e.clientX - r.left) / r.width) * 100).toFixed(1) + '%');
      art.style.setProperty('--my', (((e.clientY - r.top) / r.height) * 100).toFixed(1) + '%');
    });
  });

  // ---------- botões: onda no toque e estrelinhas ----------
  $$('.primary').forEach((b) => {
    b.addEventListener('pointerdown', (e) => {
      if (!ativo()) return;
      const r = b.getBoundingClientRect();
      const o = document.createElement('span');
      o.className = 'onda-toque';
      const d = Math.max(r.width, r.height) * 2.2;
      o.style.width = o.style.height = d + 'px';
      o.style.left = e.clientX - r.left + 'px';
      o.style.top = e.clientY - r.top + 'px';
      if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
      b.style.overflow = 'hidden';
      b.append(o);
      setTimeout(() => o.remove(), 650);
    });
  });
  function faiscas(el, n) {
    if (!ativo()) return;
    const r = el.getBoundingClientRect();
    for (let k = 0; k < n; k++) {
      const f = document.createElement('span');
      f.className = 'faisca';
      f.textContent = k % 3 ? '✦' : '✧';
      const ang = Math.random() * Math.PI * 2, dist = 30 + Math.random() * 60;
      f.style.left = r.left + r.width / 2 + 'px';
      f.style.top = r.top + r.height / 2 + 'px';
      f.style.fontSize = 8 + Math.random() * 10 + 'px';
      f.style.setProperty('--fx', Math.cos(ang) * dist + 'px');
      f.style.setProperty('--fy', Math.sin(ang) * dist + 'px');
      document.body.append(f);
      setTimeout(() => f.remove(), 850);
    }
  }
  const cta2 = $('.plan.family .plan-cta');
  if (cta2) { cta2.addEventListener('pointerenter', () => faiscas(cta2, 10)); cta2.addEventListener('click', () => faiscas(cta2, 18)); }
  const cta1 = $('.plan:not(.family) .plan-cta');
  if (cta1) cta1.addEventListener('click', () => faiscas(cta1, 10));

  // ---------- botão flutuante no celular ----------
  const flutua = document.createElement('a');
  flutua.href = '#planos';
  flutua.className = 'primary flutua';
  flutua.textContent = '🎅 Quero a ligação do Noel';
  document.body.append(flutua);
  let passouTopo = false, vendoPlanos = false;
  const atualizar = () => flutua.classList.toggle('mostra', passouTopo && !vendoPlanos);
  const acoes = $('.intro .actions'), planos = $('#planos');
  if (acoes) new IntersectionObserver(([e]) => { passouTopo = !e.isIntersecting && e.boundingClientRect.top < 0; atualizar(); }).observe(acoes);
  if (planos) new IntersectionObserver(([e]) => { vendoPlanos = e.isIntersecting; atualizar(); }, { threshold: 0.1 }).observe(planos);
})();
