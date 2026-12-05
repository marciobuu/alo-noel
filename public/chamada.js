'use strict';
// Chamada do Papai Noel. O código vem SÓ do caminho /c/{codigo}; parâmetros da URL são ignorados.
(function () {
  const TESTE = location.pathname.replace(/\/$/, '') === '/teste';
  const codigo = TESTE ? 'teste' : decodeURIComponent(location.pathname.split('/')[2] || '');
  const $ = (id) => document.getElementById(id);
  const tela = $('tela');
  const video = $('video');
  const fundo = $('fundo');
  const camera = $('camera');
  const camFundo = $('cam-fundo');
  const CENAS = ['carregando', 'indisponivel', 'convite', 'permissao', 'tocando', 'perdida', 'ativa', 'encerrada'];

  let dados = null;
  let fluxoCamera = null;
  let cameraLigada = true;
  let querCamera = false; // a familia tocou em Permitir na tela antes da chamada
  let inicioChamada = 0;
  let relogio = null;
  let timerQuieto = null;
  let timerEsperando = null;

  function mostrar(cena) {
    for (const c of CENAS) $('c-' + c).hidden = c !== cena;
    tela.dataset.estado = cena;
  }

  // ---------- neve ----------
  (function neve() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const caixa = $('neve');
    for (let i = 0; i < 34; i++) {
      const f = document.createElement('i');
      const t = 1.5 + Math.random() * 3.5;
      f.style.width = f.style.height = t + 'px';
      f.style.left = Math.random() * 100 + '%';
      f.style.animationDuration = 7 + Math.random() * 9 + 's';
      f.style.animationDelay = -Math.random() * 14 + 's';
      f.style.setProperty('--o', (0.35 + Math.random() * 0.5).toFixed(2));
      f.style.setProperty('--dx', (Math.random() * 60 - 30).toFixed(0) + 'px');
      caixa.append(f);
    }
  })();

  // ---------- toque do telefone (gerado no aparelho, sem arquivo) ----------
  let audio = null;
  let tocando = null;
  function tocarToque() {
    pararToque();
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      audio.resume();
    } catch { return; }
    const sino = (freq, quando, dur) => {
      const o = audio.createOscillator();
      const o2 = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      o2.type = 'triangle'; o2.frequency.value = freq * 2;
      const g2 = audio.createGain(); g2.gain.value = 0.18;
      o.connect(g); o2.connect(g2).connect(g); g.connect(audio.destination);
      g.gain.setValueAtTime(0.0001, quando);
      g.gain.exponentialRampToValueAtTime(0.22, quando + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, quando + dur);
      o.start(quando); o2.start(quando); o.stop(quando + dur); o2.stop(quando + dur);
    };
    const frase = () => {
      const t = audio.currentTime + 0.05;
      [[784, 0], [988, 0.16], [1175, 0.32], [988, 0.48], [1319, 0.7]].forEach(([f, d]) => sino(f, t + d, 0.55));
      [[784, 1.25], [988, 1.41], [1175, 1.57], [988, 1.73], [1319, 1.95]].forEach(([f, d]) => sino(f, t + d, 0.55));
      if (navigator.vibrate) navigator.vibrate([500, 250, 500]);
    };
    frase();
    tocando = setInterval(frase, 4200);
  }
  function pararToque() {
    clearInterval(tocando);
    tocando = null;
    if (navigator.vibrate) navigator.vibrate(0);
  }

  // ---------- dados ----------
  async function buscar() {
    if (TESTE) return { codigo: 'teste', nome: 'Renato' };
    const r = await fetch('/api/chamadas/' + encodeURIComponent(codigo), { cache: 'no-store' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('http ' + r.status);
    return r.json();
  }

  async function carregar() {
    mostrar('carregando');
    if (TESTE) tela.classList.add('modo-teste');
    try { dados = await buscar(); } catch {
      $('msg-indisponivel').textContent = 'Sem sinal com o Polo Norte agora. Confira a internet e tente de novo.';
      return mostrar('indisponivel');
    }
    if (!dados) return mostrar('indisponivel');
    document.querySelectorAll('.nome').forEach((n) => { n.textContent = dados.nome; });
    document.title = `Papai Noel está chamando ${dados.nome}`;
    if (!TESTE) {
      video.src = dados.video_url;
      fundo.src = dados.video_url;
    }
    mostrar(TESTE ? 'permissao' : 'convite');
  }

  // ---------- tocar ----------
  function chamar() {
    mostrar('tocando');
    if (!TESTE) {
      fundo.currentTime = 3;
      fundo.play().catch(() => {});
    }
    tocarToque();
  }
  $('receber').addEventListener('click', () => {
    // Este toque libera o som e o vídeo no iPhone.
    if (!TESTE) {
      video.muted = true;
      const p = video.play();
      if (p) p.then(() => { video.pause(); video.currentTime = 0; video.muted = false; }).catch(() => { video.muted = false; });
    }
    mostrar('permissao');
  });

  // Pede a câmera antes de tocar: com o aviso na tela, o "Permitir" do aparelho não pega ninguém de surpresa.
  $('permitir').addEventListener('click', () => {
    querCamera = true;
    const seguir = () => chamar();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return seguir();
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
      .then((s) => { fluxoCamera = s; camera.srcObject = s; camFundo.srcObject = s; tela.classList.add('com-camera'); })
      .catch(() => { querCamera = false; })
      .finally(seguir);
  });
  $('sem-camera').addEventListener('click', () => { querCamera = false; chamar(); });

  $('recusar').addEventListener('click', () => {
    pararToque();
    mostrar('perdida');
  });
  $('ligar-volta').addEventListener('click', () => {
    mostrar('carregando');
    setTimeout(chamar, 1100);
  });

  // ---------- atender ----------
  $('atender').addEventListener('click', () => {
    pararToque();
    fundo.pause();
    mostrar('ativa');
    const ativa = $('c-ativa');
    ativa.classList.remove('quieto');
    $('conectando').classList.remove('some');
    $('erro-video').hidden = true;
    $('esperando').hidden = true;
    if (TESTE) {
      video.hidden = true;
      $('foto-teste').hidden = false;
      $('conectando').classList.add('some');
      iniciarRelogio();
    } else {
      video.hidden = false;
      $('foto-teste').hidden = true;
      video.currentTime = 0;

      // Começa (sem som) dentro do toque, que é exigência do celular. Depois de um instante "conectando",
      // volta ao início com som: o Noel só fala depois de atender.
      video.muted = true;
      const p = video.play();
      const seguir = () => {
        video.pause();
        setTimeout(() => {
          $('conectando').classList.add('some');
          video.currentTime = 0;
          video.muted = false;
          atualizarSom();
          video.play().then(iniciarRelogio).catch(() => mostrarErro());
        }, 900);
      };
      if (p) p.then(seguir).catch(() => { $('conectando').classList.add('some'); mostrarErro(); });
      else seguir();
    }

    if (fluxoCamera && fluxoCamera.getVideoTracks().some((t) => t.readyState === 'live')) {
      camera.srcObject = fluxoCamera;
      $('pip').hidden = false;
      atualizarCamera();
    } else if (querCamera) ligarCamera();
    else atualizarCamera();
    agendarQuieto();
  });

  function iniciarRelogio() {
    if (relogio) return;
    inicioChamada = Date.now();
    const mostrarTempo = () => {
      const s = Math.floor((Date.now() - inicioChamada) / 1000);
      $('tempo').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    };
    mostrarTempo();
    relogio = setInterval(mostrarTempo, 500);
  }

  // ---------- câmera (opcional, só aparece no próprio aparelho) ----------
  function ligarCamera() {
    cameraLigada = true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { cameraLigada = false; return atualizarCamera(); }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
      .then((s) => {
        if (tela.dataset.estado !== 'ativa') { s.getTracks().forEach((t) => t.stop()); return; }
        fluxoCamera = s;
        camera.srcObject = s;
        $('pip').hidden = false;
        atualizarCamera();
      })
      .catch(() => { cameraLigada = false; atualizarCamera(); }); // recusou ou não tem câmera: a chamada segue
  }
  function desligarCamera() {
    if (fluxoCamera) fluxoCamera.getTracks().forEach((t) => t.stop());
    fluxoCamera = null;
    camera.srcObject = null;
    camFundo.srcObject = null;
    tela.classList.remove('com-camera');
    $('pip').hidden = true;
  }
  function atualizarCamera() {
    const ligada = !!fluxoCamera;
    $('bt-camera').classList.toggle('off', !ligada);
    $('bt-camera').querySelector('use').setAttribute('href', ligada ? '#i-camera' : '#i-camera-off');
    $('txt-camera').textContent = ligada ? 'Câmera' : 'Sem câmera';
  }
  $('bt-camera').addEventListener('click', (e) => {
    e.stopPropagation();
    if (fluxoCamera) { cameraLigada = false; desligarCamera(); atualizarCamera(); }
    else ligarCamera();
    agendarQuieto();
  });

  function atualizarSom() {
    $('bt-som').classList.toggle('off', video.muted);
    $('bt-som').querySelector('use').setAttribute('href', video.muted ? '#i-mudo' : '#i-som');
    $('txt-som').textContent = video.muted ? 'Sem som' : 'Som';
  }
  $('bt-som').addEventListener('click', (e) => { e.stopPropagation(); video.muted = !video.muted; atualizarSom(); agendarQuieto(); });

  // Controles somem sozinhos; um toque na tela traz de volta.
  function agendarQuieto() {
    clearTimeout(timerQuieto);
    $('c-ativa').classList.remove('quieto');
    timerQuieto = setTimeout(() => { if (!video.paused) $('c-ativa').classList.add('quieto'); }, 4000);
  }
  $('c-ativa').addEventListener('click', (e) => { if (!e.target.closest('button') && !e.target.closest('.pip')) agendarQuieto(); });

  // Janela da câmera pode ser arrastada e gruda no canto mais perto.
  (function arrastarPip() {
    const pip = $('pip');
    let ini = null;
    pip.addEventListener('pointerdown', (e) => {
      const r = pip.getBoundingClientRect();
      ini = { x: e.clientX - r.left, y: e.clientY - r.top };
      pip.setPointerCapture(e.pointerId);
      pip.style.transition = 'none';
    });
    pip.addEventListener('pointermove', (e) => {
      if (!ini) return;
      const t = tela.getBoundingClientRect();
      pip.style.left = e.clientX - t.left - ini.x + 'px';
      pip.style.top = e.clientY - t.top - ini.y + 'px';
      pip.style.right = 'auto';
    });
    pip.addEventListener('pointerup', () => {
      if (!ini) return;
      ini = null;
      const t = tela.getBoundingClientRect();
      const r = pip.getBoundingClientRect();
      const m = 14;
      const esquerda = r.left + r.width / 2 < t.left + t.width / 2;
      const cima = r.top + r.height / 2 < t.top + t.height / 2;
      pip.style.transition = 'left .25s, top .25s';
      pip.style.left = (esquerda ? m : t.width - r.width - m) + 'px';
      pip.style.top = (cima ? 104 : t.height - r.height - 140) + 'px';
    });
  })();

  // ---------- problemas de conexão ----------
  video.addEventListener('waiting', () => {
    clearTimeout(timerEsperando);
    timerEsperando = setTimeout(() => { if (tela.dataset.estado === 'ativa' && $('erro-video').hidden) $('esperando').hidden = false; }, 1500);
  });
  video.addEventListener('playing', () => { clearTimeout(timerEsperando); $('esperando').hidden = true; });
  video.addEventListener('error', () => { if (tela.dataset.estado === 'ativa') mostrarErro(); });

  function mostrarErro() {
    $('esperando').hidden = true;
    $('erro-video').hidden = false;
    $('c-ativa').classList.remove('quieto');
    clearTimeout(timerQuieto);
  }

  // Pede um endereço novo para o MESMO código e continua de onde parou. Nunca troca de chamada.
  $('tentar-video').addEventListener('click', async (e) => {
    e.stopPropagation();
    $('erro-video').hidden = true;
    $('esperando').hidden = false;
    try {
      const novo = await buscar();
      if (!novo || novo.codigo !== codigo) { encerrar(false); return mostrar('indisponivel'); }
      const t = video.currentTime || 0;
      video.src = novo.video_url;
      fundo.src = novo.video_url;
      video.currentTime = t;
      await video.play();
      iniciarRelogio();
      agendarQuieto();
    } catch { mostrarErro(); }
  });

  // ---------- encerrar ----------
  function encerrar(mostrarTela = true) {
    video.pause();
    desligarCamera();
    clearInterval(relogio);
    relogio = null;
    clearTimeout(timerQuieto);
    if (inicioChamada) {
      const s = Math.max(1, Math.round((Date.now() - inicioChamada) / 1000));
      $('duracao').textContent = 'Duração: ' + (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);
    } else $('duracao').textContent = '';
    inicioChamada = 0;
    if (mostrarTela) mostrar('encerrada');
  }
  $('desligar').addEventListener('click', (e) => { e.stopPropagation(); encerrar(); });
  video.addEventListener('ended', () => encerrar());
  $('rever').addEventListener('click', () => { $('tempo').textContent = '00:00'; chamar(); });
  $('tentar-indisponivel').addEventListener('click', carregar);
  window.addEventListener('pagehide', () => { pararToque(); encerrar(false); });

  carregar();
})();
