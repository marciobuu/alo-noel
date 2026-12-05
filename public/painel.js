'use strict';
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const celular = () => matchMedia('(max-width: 820px)').matches;
  const estado = { pedidos: [], sel: null, aba: 'conferir', atualizando: null };

  // ---------- utilidades ----------
  function el(tag, attrs = {}, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k in e && typeof v !== 'string') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f != null && f !== false) e.append(f instanceof Node ? f : document.createTextNode(String(f)));
    return e;
  }

  async function api(metodo, url, corpo) {
    const opts = { method: metodo, headers: { 'X-Painel': '1' }, credentials: 'same-origin' };
    if (corpo !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(corpo); }
    const r = await fetch(url, opts);
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && url !== '/api/admin/login') { mostrarLogin(); throw new Error('Entre de novo.'); }
    if (!r.ok) { const e = new Error(d.mensagem || d.erro || 'Erro ' + r.status); e.dados = d; throw e; }
    return d;
  }

  function aviso(msg, erro = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = erro ? 'erro' : '';
    t.hidden = false;
    clearTimeout(aviso.t);
    aviso.t = setTimeout(() => { t.hidden = true; }, 3800);
  }

  const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  function haQuanto(iso) {
    const min = Math.round((Date.now() - new Date(iso)) / 60000);
    if (min < 1) return 'agora';
    if (min < 60) return `há ${min} min`;
    const h = Math.round(min / 60);
    return h < 24 ? `há ${h} h` : dataHora(iso);
  }
  const ehHoje = (iso) => iso && new Date(iso).toDateString() === new Date().toDateString();
  const reais = (c) => 'R$ ' + (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  function fone(n) {
    const d = String(n || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 3)} ${d.slice(3, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return n;
  }
  const pillPlano = (p, comPreco) => el('span', { class: 'pill ' + p.plano }, (p.plano === 'nome' ? 'Pelo nome' : 'Família') + (comPreco ? ' · ' + p.preco_formatado : ''));
  function pillPagamento(p) {
    if (p.pagamento_status === 'confirmado') return el('span', { class: 'pill ok' }, 'Pago');
    if (p.pagamento_status === 'recusado') return el('span', { class: 'pill warn' }, 'Pagamento recusado');
    return el('span', { class: 'pill warn' }, 'Aguardando pagamento');
  }
  const pillAberturas = (p) => p.aberturas
    ? el('span', { class: 'pill ok', title: p.ultima_abertura_em ? 'Última: ' + dataHora(p.ultima_abertura_em) : '' }, `👁 Abriu ${p.aberturas}×`)
    : el('span', { class: 'pill cinza' }, 'Ainda não abriu');

  function miniatura(p) {
    if (!p.video_previa) return el('div', { class: 'thumb vazio', 'aria-hidden': 'true' }, '🎬');
    const dur = el('span', { class: 'dur', hidden: true });
    const v = el('video', { muted: true, playsInline: true, preload: 'metadata', src: p.video_previa + '#t=0.6' });
    v.addEventListener('loadedmetadata', () => {
      if (!isFinite(v.duration)) return;
      const s = Math.round(v.duration);
      dur.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      dur.hidden = false;
    });
    return el('div', { class: 'thumb' }, v, dur);
  }

  // ---------- etapas ----------
  function etapa(p) {
    if (p.entregue_em) return 'entregue';
    if (p.producao_status === 'aguardando_video') return 'video';
    if (p.producao_status === 'em_revisao') return 'conferir';
    return 'liberar';
  }
  const COLUNAS = [
    { id: 'video', titulo: 'Sem vídeo', aba: 'Vídeo' },
    { id: 'conferir', titulo: 'Para conferir', aba: 'Conferir' },
    { id: 'liberar', titulo: 'Liberar e enviar', aba: 'Liberar' },
    { id: 'entregue', titulo: 'Entregue', aba: 'Feitos' },
  ];

  // ---------- login ----------
  function mostrarLogin() { $('#login').hidden = false; $('#app').hidden = true; setTimeout(() => $('#senha').focus(), 0); }
  function mostrarApp() {
    $('#login').hidden = true; $('#app').hidden = false;
    $('#hoje').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    carregar();
    clearInterval(estado.atualizando);
    estado.atualizando = setInterval(() => { if (!document.hidden) carregar(); }, 30000);
  }
  $('#form-login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('#erro-login').textContent = '';
    try { await api('POST', '/api/admin/login', { senha: $('#senha').value }); $('#senha').value = ''; mostrarApp(); }
    catch (e) { $('#erro-login').textContent = e.message; }
  });
  $('#sair').addEventListener('click', async () => {
    if (!confirm('Sair do painel?')) return;
    await api('POST', '/api/admin/logout').catch(() => {});
    clearInterval(estado.atualizando);
    mostrarLogin();
  });

  // ---------- quadro ----------
  async function carregar() {
    const { pedidos } = await api('GET', '/api/admin/pedidos');
    estado.pedidos = pedidos;
    if (!estado.abaEscolhida) {
      estado.abaEscolhida = true;
      const tem = (id) => pedidos.some((p) => etapa(p) === id);
      estado.aba = tem('liberar') ? 'liberar' : tem('conferir') ? 'conferir' : 'video';
    }
    desenharQuadro();
  }

  function filtrados() {
    const b = $('#busca').value.trim().toLowerCase();
    if (!b) return estado.pedidos;
    return estado.pedidos.filter((p) => [p.nome_exibicao, p.referencia, p.responsavel_nome].some((x) => String(x).toLowerCase().includes(b)));
  }

  function desenharQuadro() {
    const lista = filtrados();
    const grupos = Object.fromEntries(COLUNAS.map((c) => [c.id, []]));
    for (const p of lista) grupos[etapa(p)].push(p);
    grupos.entregue.sort((a, b) => (b.entregue_em || '').localeCompare(a.entregue_em || ''));
    const prontos = grupos.liberar.filter((p) => p.pode_liberar);

    // números do topo
    const pagosHoje = estado.pedidos.filter((p) => ehHoje(p.pagamento_confirmado_em));
    const total = pagosHoje.reduce((s, p) => s + p.preco_centavos, 0);
    const kpi = (cls, ic, n, txt) => el('div', { class: 'kpi ' + cls }, el('i', {}, ic), el('b', {}, n), el('span', {}, txt));
    $('#kpis').replaceChildren(
      kpi('k1', '🎬', grupos.video.length, 'esperando vídeo'),
      kpi('k2', '👀', grupos.conferir.length, 'para conferir'),
      kpi('k3', '✅', grupos.liberar.length, 'para liberar e enviar'),
      kpi('k4', '💰', reais(total), `${pagosHoje.length} pago${pagosHoje.length === 1 ? '' : 's'} hoje`));

    // abas (celular)
    $('#abas').replaceChildren(...COLUNAS.map((c) => el('button', {
      type: 'button', class: estado.aba === c.id ? 'on' : '',
      onclick: () => { estado.aba = c.id; desenharQuadro(); window.scrollTo({ top: 0 }); },
    }, c.aba + ' ', el('b', {}, grupos[c.id].length))));

    // colunas
    $('#board').replaceChildren(...COLUNAS.map((c) => {
      const col = el('section', { class: `col ${c.id}${estado.aba === c.id ? ' on' : ''}` },
        el('h3', {}, el('span', { class: 'dot' }), c.titulo, el('span', { class: 'n' }, grupos[c.id].length)));
      if (c.id === 'liberar' && prontos.length > 1) {
        col.append(el('button', { type: 'button', class: 'btn pine lote so-pc', onclick: () => liberarLote(prontos) }, `Liberar os ${prontos.length} prontos`));
      }
      const itens = c.id === 'entregue' ? grupos[c.id].slice(0, 30) : grupos[c.id];
      if (!itens.length) col.append(el('p', { class: 'nada' }, c.id === 'entregue' ? 'Nenhuma chamada entregue ainda.' : 'Nada aqui agora. 🎄'));
      for (const p of itens) col.append(cartao(p));
      return col;
    }));

    // botão de baixo (celular)
    const rod = $('#rodape-cel');
    if (estado.aba === 'liberar' && prontos.length) {
      rod.replaceChildren(el('button', { type: 'button', class: 'btn berry', onclick: () => liberarLote(prontos) }, prontos.length === 1 ? 'Liberar 1 pedido pronto' : `Liberar os ${prontos.length} prontos`));
      rod.hidden = false;
    } else if (estado.aba === 'video' || estado.aba === 'conferir') {
      rod.replaceChildren(el('button', { type: 'button', class: 'btn berry', onclick: abrirNovo }, '＋ Novo pedido'));
      rod.hidden = false;
    } else rod.hidden = true;
  }

  function cartao(p) {
    const e = etapa(p);
    let txt, txtOk = false, botao = null;
    const btn = (rotulo, fn, cls) => el('button', { type: 'button', class: cls || '', onclick: (ev) => { ev.stopPropagation(); fn(); } }, rotulo);
    if (e === 'video') {
      txt = p.pagamento_status !== 'confirmado' ? 'Pagamento pendente' : p.plano === 'familia' ? `${p.qtd_detalhes} detalhe${p.qtd_detalhes === 1 ? '' : 's'}` : 'Esperando gravação';
      botao = btn('Anexar →', () => abrir(p.id));
    } else if (e === 'conferir') {
      txt = p.pronuncia ? `Pronúncia: ${p.pronuncia}` : p.plano === 'familia' ? 'Conferir nome e detalhes' : 'Conferir o nome';
      botao = btn('Conferir →', () => abrir(p.id));
    } else if (e === 'liberar') {
      if (p.liberado) { txt = 'Liberado · falta enviar'; txtOk = true; botao = btn('WhatsApp →', () => copiarMensagem(p), 'verde'); }
      else if (p.pagamento_status !== 'confirmado') { txt = 'Vídeo ok · falta pagamento'; botao = btn('Abrir →', () => abrir(p.id)); }
      else { txt = '✓ Vídeo aprovado'; txtOk = true; botao = btn('Liberar →', () => liberarUm(p)); }
    }
    const meta = e === 'entregue' ? `Enviada ${ehHoje(p.entregue_em) ? 'às ' + hora(p.entregue_em) : 'em ' + dataHora(p.entregue_em)}` : `${p.referencia} · ${haQuanto(p.criado_em)}`;
    const pills = e === 'entregue' ? [pillPlano(p), pillAberturas(p)] : [pillPlano(p), pillPagamento(p)];
    return el('div', {
      class: 'card' + (estado.sel === p.id ? ' sel' : ''), role: 'button', tabindex: '0',
      onclick: () => abrir(p.id), onkeydown: (ev) => { if (ev.key === 'Enter') abrir(p.id); },
    },
    miniatura(p),
    el('div', {}, el('div', { class: 'nm' }, p.nome_exibicao), el('div', { class: 'meta' }, meta), el('div', { class: 'linha' }, pills)),
    e === 'entregue' ? null : el('div', { class: 'acao' }, el('span', { class: 'txt' + (txtOk ? ' ok' : '') }, txt), botao));
  }

  $('#busca').addEventListener('input', () => desenharQuadro());

  // ---------- ações ----------
  async function rodar(fn, okMsg) {
    try {
      const r = await fn();
      if (okMsg) aviso(typeof okMsg === 'function' ? okMsg(r) : okMsg);
      await carregar();
      if (estado.sel) await abrir(estado.sel, true);
      return r;
    } catch (e) { aviso(e.message, true); }
  }

  const liberarUm = (p) => rodar(() => api('POST', `/api/admin/pedidos/${p.id}/liberar`), `${p.nome_exibicao} liberado. Agora é só mandar no WhatsApp.`);

  function liberarLote(lista) {
    const nomes = lista.map((p) => p.nome_exibicao).join(', ');
    if (!confirm(`Liberar ${lista.length} pedido(s)?\n${nomes}\n\nDepois é só copiar a mensagem de cada um.`)) return;
    rodar(() => api('POST', '/api/admin/liberar-lote', { ids: lista.map((p) => p.id) }), (r) => {
      const ok = r.resultados.filter((x) => x.ok).length;
      const falha = r.resultados.length - ok;
      return falha ? `${ok} liberado(s), ${falha} não puderam ser liberados.` : `${ok} liberado(s). Copie a mensagem de cada um.`;
    });
  }

  async function copiarMensagem(p) {
    try {
      const m = await api('GET', `/api/admin/pedidos/${p.id}/mensagem`);
      await navigator.clipboard.writeText(m.texto);
      aviso(m.ja_enviado_em ? 'Copiada. Atenção: essa já foi marcada como enviada.' : `Mensagem de ${p.nome_exibicao} copiada. Cole no WhatsApp do responsável.`);
      if (estado.sel !== p.id) abrir(p.id);
    } catch (e) { aviso(e.message || 'Não deu para copiar.', true); }
  }

  // ---------- detalhe ----------
  async function abrir(id, manterRolagem) {
    const mudou = estado.sel !== id;
    estado.sel = id;
    desenharQuadro();
    const { pedido } = await api('GET', '/api/admin/pedidos/' + id);
    if (estado.sel !== id) return;
    const painel = $('#detalhe');
    const rolagem = painel.scrollTop;
    desenharDetalhe(pedido);
    painel.classList.add('aberto');
    painel.scrollTop = manterRolagem && !mudou ? rolagem : 0;
  }
  function fecharDetalhe() {
    estado.sel = null;
    $('#detalhe').classList.remove('aberto');
    desenharQuadro();
  }

  function passos(p) {
    const lista = [
      ['Pedido', true],
      ['Pago', p.pagamento_status === 'confirmado'],
      ['Vídeo', !!p.video],
      ['Conferir', p.producao_status === 'aprovado'],
      ['Entregar', !!p.entregue_em],
    ];
    const atual = lista.findIndex(([, f]) => !f);
    return el('div', { class: 'passos' }, lista.map(([n, feito], i) =>
      el('div', { class: 'passo' + (feito ? ' feito' : i === atual ? ' atual' : '') }, el('i', {}, feito ? '✓' : i + 1), n)));
  }

  function blocoVideo(p) {
    const caixa = el('div');
    if (p.video) {
      const itens = [];
      const conferindo = p.producao_status === 'em_revisao';
      const marca = (rotulo, extra) => {
        const cb = el('input', { type: 'checkbox', checked: !conferindo, disabled: !conferindo });
        itens.push(cb);
        return el('label', { class: 'check' }, cb, el('span', {}, rotulo, extra ? el('strong', {}, ' ' + extra) : null));
      };
      const conf = el('div', { class: 'conf' }, el('div', { class: 'bloco-tit' }, conferindo ? 'Conferir no vídeo' : 'Conferido'),
        marca('Nome falado:', p.nome_falado),
        p.pronuncia ? marca('Pronúncia:', p.pronuncia) : null,
        p.plano === 'familia' ? [marca(`Os ${p.detalhes.length} detalhes da família`), el('div', { class: 'det' }, p.detalhes.map((d) => el('p', {}, '• ' + d)))] : null,
        marca('Som e imagem ok até o fim'),
        conferindo ? null : el('p', { class: 'aprovado' }, '✓ Aprovado ' + dataHora(p.video_aprovado_em)));
      caixa.append(el('div', { class: 'player' },
        el('video', { class: 'grande', src: p.video.url_previa, controls: true, playsInline: true, preload: 'metadata' }), conf));
      if (conferindo) {
        const aprovar = el('button', { type: 'button', class: 'btn pine', disabled: true, onclick: () => rodar(() => api('POST', `/api/admin/pedidos/${p.id}/aprovar-video`), 'Vídeo aprovado ✓') }, '✓ Aprovar vídeo');
        const atualizar = () => { aprovar.disabled = !itens.every((c) => c.checked); };
        itens.forEach((c) => c.addEventListener('change', atualizar));
        caixa.append(el('div', { class: 'duas' }, aprovar,
          el('button', {
            type: 'button', class: 'btn ghost', onclick: () => {
              const motivo = prompt('O que precisa refazer no vídeo?');
              if (motivo === null) return;
              rodar(() => api('POST', `/api/admin/pedidos/${p.id}/reprovar-video`, { motivo }), 'Vídeo devolvido para refazer.');
            },
          }, '↺ Pedir refação')));
      }
      const trocar = el('button', { type: 'button', class: 'trocar' }, 'Trocar o vídeo');
      const area = envio(p);
      area.hidden = true;
      trocar.addEventListener('click', () => { area.hidden = !area.hidden; });
      caixa.append(trocar, area);
    } else {
      caixa.append(el('div', { class: 'bloco-tit' }, 'Vídeo da chamada'), envio(p));
    }
    return caixa;
  }

  function envio(p) {
    const arquivo = el('input', { type: 'file', accept: 'video/mp4,video/quicktime,video/webm' });
    const prog = el('progress', { max: 100, value: 0, hidden: true });
    const zona = el('label', { class: 'soltar' }, arquivo, el('span', {}, '⬆️'), el('b', {}, 'Arraste o vídeo aqui ou toque para escolher'), el('span', { class: 'muted' }, 'MP4, MOV ou WEBM · até 300 MB'), prog);
    const mandar = (f) => {
      if (!f) return;
      let q = '';
      if (p.liberado) {
        if (!confirm('Este pedido já está liberado. Trocar o vídeo tira a chamada do ar até conferir e liberar de novo (o link continua o mesmo). Continuar?')) return;
        q = '?confirmar_troca=1';
      }
      const x = new XMLHttpRequest();
      x.open('PUT', `/api/admin/pedidos/${p.id}/video${q}`);
      x.setRequestHeader('X-Painel', '1');
      x.setRequestHeader('Content-Type', f.type || 'application/octet-stream');
      x.setRequestHeader('X-Nome-Arquivo', encodeURIComponent(f.name));
      prog.hidden = false;
      x.upload.onprogress = (e) => { if (e.lengthComputable) prog.value = Math.round((e.loaded / e.total) * 100); };
      x.onload = () => {
        let d = {}; try { d = JSON.parse(x.responseText); } catch {}
        prog.hidden = true;
        if (x.status === 200) rodar(async () => d, 'Vídeo anexado. Assista e confira antes de aprovar.');
        else aviso(d.mensagem || `Falha no envio (${x.status}).`, true);
      };
      x.onerror = () => { prog.hidden = true; aviso('Falha de conexão no envio.', true); };
      x.send(f);
    };
    arquivo.addEventListener('change', () => mandar(arquivo.files[0]));
    zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('arrastando'); });
    zona.addEventListener('dragleave', () => zona.classList.remove('arrastando'));
    zona.addEventListener('drop', (e) => { e.preventDefault(); zona.classList.remove('arrastando'); mandar(e.dataTransfer.files[0]); });
    const caixa = el('div', {}, zona);

    if (p.plano === 'nome') {
      const sel = el('select', {}, el('option', { value: '' }, 'Procurando gravações aprovadas…'));
      const usar = el('button', { type: 'button', class: 'btn ghost', disabled: true }, 'Usar');
      sel.addEventListener('change', () => { usar.disabled = !sel.value; });
      usar.addEventListener('click', () => {
        if (p.liberado && !confirm('Pedido já liberado. Trocar o vídeo tira a chamada do ar até liberar de novo. Continuar?')) return;
        rodar(() => api('POST', `/api/admin/pedidos/${p.id}/reutilizar-video`, { video_id: sel.value, confirmar_troca: p.liberado }), 'Gravação reaproveitada. Confira e aprove.');
      });
      api('GET', `/api/admin/pedidos/${p.id}/videos-compativeis`).then(({ videos }) => {
        const outros = videos.filter((v) => v.id !== p.video?.id);
        sel.replaceChildren(el('option', { value: '' }, outros.length ? `Reaproveitar gravação de “${p.nome_falado}”…` : `Nenhuma gravação aprovada de “${p.nome_falado}” ainda`),
          ...outros.map((v) => el('option', { value: v.id }, `${v.nome_original || 'gravação'} · em ${v.pedidos_usando} pedido(s)`)));
        sel.disabled = !outros.length;
      }).catch(() => {});
      caixa.append(el('div', { class: 'reuso' }, sel, usar));
    }
    return caixa;
  }

  function blocoPagamento(p) {
    if (p.pagamento_status === 'confirmado') return null;
    return el('div', { class: 'blk' }, el('div', { class: 'bloco-tit' }, 'Pagamento'),
      el('div', { class: 'pago-box' }, el('span', {}, pillPagamento(p), ' ', p.preco_formatado),
        el('button', { type: 'button', class: 'btn ghost', onclick: () => rodar(() => api('POST', `/api/admin/pedidos/${p.id}/pagamento-teste`, { status: 'confirmado' }), 'Pagamento de teste confirmado.') }, 'Confirmar pagamento (teste)')),
      el('p', { class: 'nota' }, 'Piloto sem cobrança real: este botão simula a confirmação.'));
  }

  function blocoEntrega(p) {
    const link = el('div', { class: 'blk' }, el('div', { class: 'bloco-tit' }, 'Link fixo da chamada'),
      el('div', { class: 'link' }, '🔗', el('span', {}, p.link.replace(/^https?:\/\//, '')),
        el('button', { type: 'button', onclick: () => navigator.clipboard.writeText(p.link).then(() => aviso('Link copiado.')) }, 'Copiar')),
      p.liberado ? null : el('p', { class: 'nota' }, 'O link já existe e nunca muda. Até liberar, ele mostra só “chamada ainda não disponível”.'));

    const msg = el('div', { class: 'blk' }, el('div', { class: 'bloco-tit' }, 'Mensagem para a família'),
      el('div', { class: 'wa-bolha' + (p.liberado ? '' : ' apagada') }, p.mensagem_previa));
    if (!p.liberado) {
      const faltando = [];
      if (p.pagamento_status !== 'confirmado') faltando.push('pagamento');
      if (p.producao_status !== 'aprovado') faltando.push('vídeo aprovado');
      msg.append(el('div', { class: 'duas' }, el('button', { type: 'button', class: 'btn berry', disabled: !p.pode_liberar, onclick: () => liberarUm(p) }, 'Liberar pedido'),
        el('a', { class: 'btn ghost', href: p.link, target: '_blank', rel: 'noopener noreferrer' }, 'Abrir chamada')));
      msg.append(el('p', { class: 'nota' }, p.pode_liberar ? 'Tudo certo. Liberar coloca a chamada no ar.' : `Para liberar falta: ${faltando.join(' e ')}.`));
    } else {
      msg.append(el('div', { class: 'duas' },
        el('button', { type: 'button', class: 'btn wa', onclick: () => copiarMensagem(p) }, 'Copiar para WhatsApp'),
        el('a', { class: 'btn ghost', href: p.link, target: '_blank', rel: 'noopener noreferrer' }, 'Abrir chamada')));
      if (p.entregue_em) {
        msg.append(el('p', { class: 'nota' }, `Enviada em ${dataHora(p.entregue_em)} · `, pillAberturas(p)));
      } else {
        msg.append(el('button', { type: 'button', class: 'btn ghost largo', onclick: () => rodar(() => api('POST', `/api/admin/pedidos/${p.id}/marcar-enviado`), 'Marcada como enviada ✓') }, 'Já mandei no WhatsApp · marcar como enviada'));
        msg.querySelector('.largo').classList.add('mt');
        msg.append(el('p', { class: 'nota' }, `Mande para ${p.responsavel_nome} · ${fone(p.responsavel_whatsapp)}`));
      }
    }
    return [link, msg];
  }

  // No celular, a ação principal fica presa embaixo da tela.
  function acaoFixaCelular(p) {
    let b = null;
    if (p.liberado && !p.entregue_em) b = el('button', { type: 'button', class: 'btn wa', onclick: () => copiarMensagem(p) }, 'Copiar mensagem do WhatsApp');
    else if (p.pode_liberar) b = el('button', { type: 'button', class: 'btn berry', onclick: () => liberarUm(p) }, 'Liberar pedido');
    return b ? el('div', { class: 'acao-fixa so-cel' }, b) : null;
  }

  const NOMES_ACAO = {
    pedido_criado: 'Pedido criado', pagamento_confirmado: 'Pagamento confirmado', pagamento_recusado: 'Pagamento recusado',
    pagamento_valor_divergente: 'Valor pago diferente', pagamento_evento_sem_efeito: 'Aviso de pagamento repetido',
    video_anexado: 'Vídeo anexado', video_reaproveitado: 'Gravação reaproveitada', video_aprovado: 'Vídeo aprovado',
    video_reprovado: 'Vídeo devolvido', liberado: 'Liberado', liberacao_suspensa: 'Tirado do ar para trocar vídeo', mensagem_enviada: 'Mensagem enviada',
  };

  function desenharDetalhe(p) {
    $('#detalhe').replaceChildren(
      el('div', { class: 'det-cab' },
        el('button', { type: 'button', class: 'icone voltar', 'aria-label': 'Voltar', onclick: fecharDetalhe }, '‹'),
        el('h2', {}, p.nome_exibicao), pillPlano(p, true)),
      el('div', { class: 'det-corpo' },
        el('div', { class: 'det-ref' }, `${p.referencia} · ${p.responsavel_nome} · ${fone(p.responsavel_whatsapp)}`),
        passos(p),
        blocoVideo(p),
        blocoPagamento(p),
        blocoEntrega(p),
        acaoFixaCelular(p),
        el('details', { class: 'hist' }, el('summary', {}, 'Histórico do pedido'),
          el('ul', {}, p.historico.map((h) => el('li', {}, `${dataHora(h.em)} · ${NOMES_ACAO[h.acao] || h.acao}${h.detalhe && !/^[0-9a-f-]{36}$/.test(h.detalhe) ? ' · ' + h.detalhe : ''}`))))));
  }

  // ---------- novo pedido ----------
  const dlg = $('#dlg-novo');
  const form = $('#form-novo');
  function abrirNovo() {
    form.reset();
    $('#erro-novo').textContent = '';
    $('.so-familia', form).hidden = true;
    dlg.showModal();
    form.elements.nome_exibicao.focus();
  }
  $('#novo').addEventListener('click', abrirNovo);
  $('#novo-topo').addEventListener('click', abrirNovo);
  $('#fechar-novo').addEventListener('click', () => dlg.close());
  $('#cancelar-novo').addEventListener('click', () => dlg.close());
  form.addEventListener('change', (e) => { if (e.target.name === 'plano') $('.so-familia', form).hidden = form.elements.plano.value !== 'familia'; });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = (n) => form.elements[n].value.trim();
    const corpo = {
      plano: form.elements.plano.value, nome_exibicao: v('nome_exibicao'), nome_falado: v('nome_falado') || undefined,
      pronuncia: v('pronuncia'), responsavel_nome: v('responsavel_nome'), responsavel_whatsapp: v('responsavel_whatsapp'),
      aceite_link_publico: form.elements.aceite.checked,
    };
    if (corpo.plano === 'familia') corpo.detalhes = ['d1', 'd2', 'd3'].map(v).filter(Boolean);
    try {
      const { pedido } = await api('POST', '/api/admin/pedidos', corpo);
      dlg.close();
      aviso(`Pedido de ${pedido.nome_exibicao} criado (${pedido.referencia}).`);
      estado.aba = 'video';
      await carregar();
      abrir(pedido.id);
    } catch (e) {
      const CAMPOS = { nome_exibicao: 'nome', responsavel_whatsapp: 'WhatsApp', responsavel_nome: 'responsável', detalhes: 'detalhes', aceite_link_publico: 'aviso do link', pronuncia: 'pronúncia', nome_falado: 'nome falado' };
      $('#erro-novo').textContent = e.dados?.erros ? 'Confira: ' + e.dados.erros.map((x) => `${CAMPOS[x.campo] || x.campo} (${x.erro})`).join('; ') : e.message;
    }
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && celular() && $('#detalhe').classList.contains('aberto') && !dlg.open) fecharDetalhe(); });

  // ---------- início ----------
  fetch('/api/admin/sessao', { credentials: 'same-origin' }).then((r) => (r.ok ? mostrarApp() : mostrarLogin())).catch(mostrarLogin);
})();
