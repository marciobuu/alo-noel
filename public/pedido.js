'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  const form = $('#form');
  const PRECOS = { nome: 'R$ 19,90', familia: 'R$ 49,90' };
  const VALORES = { nome: 19.9, familia: 49.9 };
  const px = (ev, dados, id) => { try { if (window.alomPixel) window.alomPixel(ev, dados, id); } catch {} };
  const ROTULOS = { nome: 'Pelo nome', familia: 'Do seu jeito' };
  let pagamentoTeste = false;
  let pagamentoOnline = false;

  // Plano vindo do botão da landing (/pedido?plano=nome|familia). Só escolhe o plano marcado.
  const pedido = new URLSearchParams(location.search).get('plano');
  form.elements.plano.value = pedido === 'familia' ? 'familia' : 'nome';

  function atualizarPlano() {
    const p = form.elements.plano.value;
    $('.so-familia').hidden = p !== 'familia';
    $('#total').textContent = PRECOS[p];
  }
  form.addEventListener('change', (e) => { if (e.target.name === 'plano') atualizarPlano(); });
  atualizarPlano();
  if (!new URLSearchParams(location.search).get('ref')) px('InitiateCheckout', { value: VALORES[form.elements.plano.value], currency: 'BRL' });

  const planosProntos = fetch('/api/planos').then((r) => r.json()).then((d) => {
    if (d.aviso_link) $('#aviso-link').textContent = d.aviso_link;
    pagamentoTeste = !!d.pagamento_teste;
    pagamentoOnline = !!d.pagamento_online;
  }).catch(() => {});

  // Volta do Mercado Pago: /pedido?ref=NOEL-XXXX&payment_id=...&status=...
  const volta = new URLSearchParams(location.search);
  if (volta.get('ref')) planosProntos.then(() => voltouDoPagamento(volta.get('ref'), volta.get('payment_id') || volta.get('collection_id'), volta.get('status') || volta.get('collection_status')));

  // Mesmo pedido enviado duas vezes (toque duplo, internet ruim) vira um pedido só.
  function chave() {
    let c = sessionStorage.getItem('noel-chave');
    if (!c) {
      c = 'web-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
      sessionStorage.setItem('noel-chave', c);
    }
    return c;
  }

  const NOMES = {
    nome_exibicao: 'nome da criança', pronuncia: 'como se fala', detalhes: 'o que o Papai Noel pode comentar',
    responsavel_nome: 'seu nome', responsavel_whatsapp: 'WhatsApp', aceite_link_publico: 'aviso do link',
  };
  const CAMPO = { detalhes: 'd1', aceite_link_publico: 'aceite' };

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
    $('#erro').textContent = '';
    const v = (n) => form.elements[n].value.trim();
    const corpo = {
      plano: form.elements.plano.value,
      nome_exibicao: v('nome_exibicao'),
      pronuncia: v('pronuncia'),
      responsavel_nome: v('responsavel_nome'),
      responsavel_whatsapp: v('responsavel_whatsapp'),
      aceite_link_publico: form.elements.aceite.checked,
      chave_origem: chave(),
    };
    if (corpo.plano === 'familia') corpo.detalhes = ['d1', 'd2', 'd3'].map(v).filter(Boolean);

    const botao = $('#enviar');
    botao.disabled = true;
    botao.textContent = 'Enviando…';
    try {
      const r = await fetch('/api/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (d.erros) {
          d.erros.forEach((e) => { const el = form.elements[CAMPO[e.campo] || e.campo]; if (el && el.setAttribute) el.setAttribute('aria-invalid', 'true'); });
          $('#erro').textContent = 'Confira: ' + d.erros.map((e) => `${NOMES[e.campo] || e.campo} (${e.erro})`).join('; ') + '.';
          const primeiro = form.querySelector('[aria-invalid=true]');
          if (primeiro && primeiro.focus) primeiro.focus();
        } else $('#erro').textContent = d.mensagem || 'Não deu para enviar agora. Tente de novo.';
        return;
      }
      sessionStorage.removeItem('noel-chave');
      mostrarConfirmacao(d);
    } catch {
      $('#erro').textContent = 'Sem conexão. Confira a internet e tente de novo.';
    } finally {
      botao.disabled = false;
      botao.textContent = 'Fazer pedido';
    }
  });

  function mostrarConfirmacao(d) {
    $('#etapa-form').hidden = true;
    $('#etapa-ok').hidden = false;
    $('#ok-ref').textContent = d.referencia;
    $('#ok-plano').textContent = ROTULOS[d.plano];
    $('#ok-preco').textContent = d.preco_formatado;
    px('Lead', { value: VALORES[d.plano], currency: 'BRL' }, 'lead-' + d.referencia);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (d.pagamento_status === 'confirmado') return marcarPago();
    if (pagamentoOnline) return oferecerPagamento(d.referencia);
    if (!pagamentoTeste) {
      $('#simular').hidden = true;
      $('#pag-texto').textContent = 'Pedido recebido! Em instantes chamamos você no WhatsApp com o Pix para pagamento.';
      return;
    }
    $('#simular').onclick = async () => {
      $('#simular').disabled = true;
      try {
        const r = await fetch(`/api/pedidos/${encodeURIComponent(d.referencia)}/pagamento-teste`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (!r.ok) throw new Error();
        marcarPago();
      } catch {
        $('#simular').disabled = false;
        $('#pag-texto').textContent = 'Não deu para simular agora. Tente de novo.';
      }
    };
  }

  function oferecerPagamento(ref, texto) {
    $('#pag-teste').hidden = true;
    $('#pag-online').hidden = false;
    if (texto) $('#online-texto').textContent = texto;
    const b = $('#pagar');
    b.hidden = false;
    b.onclick = async () => {
      px('AddPaymentInfo', { currency: 'BRL' });
      b.disabled = true;
      b.textContent = 'Abrindo o pagamento…';
      try {
        const r = await fetch(`/api/pedidos/${encodeURIComponent(ref)}/checkout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const d = await r.json().catch(() => ({}));
        if (d.ja_pago) return location.reload();
        if (!r.ok || !d.url) throw new Error();
        location.href = d.url;
      } catch {
        b.disabled = false;
        b.textContent = 'Pagar agora';
        $('#online-texto').textContent = 'O pagamento não abriu agora. Tente de novo em instantes.';
      }
    };
  }

  async function voltouDoPagamento(ref, pid, st) {
    $('#etapa-form').hidden = true;
    $('#etapa-ok').hidden = false;
    $('#ok-ref').textContent = ref;
    $('#pag-teste').hidden = true;
    $('#pag-online').hidden = false;
    $('#pagar').hidden = true;
    if (!pid || pid === 'null') return oferecerPagamento(ref, 'O pagamento não foi concluído. Você pode tentar de novo.');
    $('#online-texto').textContent = 'Conferindo o pagamento com o Mercado Pago…';
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`/api/pedidos/${encodeURIComponent(ref)}/retorno?payment_id=${encodeURIComponent(pid)}`);
        if (r.ok) {
          const d = await r.json();
          $('#ok-plano').textContent = ROTULOS[d.plano] || '';
          $('#ok-preco').textContent = d.preco_formatado || '';
          if (d.pagamento_status === 'confirmado') return marcarPagoOnline(ref, d.plano);
          if (d.pagamento_status === 'recusado') return oferecerPagamento(ref, 'O pagamento foi recusado. Tente de novo com outro cartão ou pelo Pix.');
          $('#online-texto').textContent = 'Aguardando a confirmação do pagamento. Se foi Pix, pode levar alguns instantes…';
        } else if (r.status === 404) {
          return oferecerPagamento(ref, 'Não encontramos esse pagamento. Você pode tentar de novo.');
        }
      } catch {}
      await new Promise((ok) => setTimeout(ok, 5000));
    }
    $('#online-texto').textContent = 'Ainda não recebemos a confirmação. Assim que o pagamento cair, avisamos você pelo WhatsApp.';
  }

  function marcarPagoOnline(ref, plano) {
    // Compra conta uma vez só por pedido (o ID evita contar de novo se a página recarregar).
    try {
      if (ref && !localStorage.getItem('px-compra-' + ref)) {
        px('Purchase', { value: VALORES[plano] || 19.9, currency: 'BRL', content_name: ROTULOS[plano] || 'Chamada do Papai Noel' }, 'compra-' + ref);
        localStorage.setItem('px-compra-' + ref, '1');
      }
    } catch {}
    $('#pag-online').classList.add('pago');
    $('#pagar').hidden = true;
    $('#online-texto').textContent = 'Pagamento confirmado! Obrigado. Agora o Papai Noel vai gravar a sua chamada.';
    $('#passo-pag').textContent = 'confirmado';
    $('.proximos li').classList.add('feito');
  }

  function marcarPago() {
    $('#pag-teste').classList.add('pago');
    $('#simular').hidden = true;
    $('#pag-texto').textContent = 'Pagamento de teste confirmado. Nenhum valor foi cobrado.';
    $('#passo-pag').textContent = 'confirmado (teste)';
    $('.proximos li').classList.add('feito');
  }
})();
