/**
 * PLANEJAMENTO-IA.JS: "✨ Montar com IA" (admin.html, seção Planejamentos)
 * Padrão: script global (IIFE `PlanejamentoIAModule`). Sem import/export.
 * Depende de: supabaseClient, currentAdmin, allClientes, loadAllClientes,
 *             buscarTodasAsLinhas, showToast, formatCurrency (admin.js),
 *             CampoBuscaModule, CicloModule, grupoDashDaTransacao (dashboards.js),
 *             marcarSolicitacaoAtendida, renderPlanejamentos,
 *             renderSolicitacoesPendentes (planejamentos.js, em tempo de uso).
 *
 * COMO FUNCIONA
 *   1. O mentor escolhe o cliente (ou toca em "✨ Montar com IA" no pedido).
 *   2. montarDados() resume as finanças com as mesmas regras do painel.
 *   3. A edge function `planejamento-ia` devolve { resposta, atencao, plano }.
 *   4. O mentor lê, pede ajustes no chat ou edita, e aprova. Só na aprovação
 *      algo é gravado em `planejamentos` e o cliente passa a ver.
 *
 * AS CONTAS SÃO DO SISTEMA, NÃO DA IA: a divisão vem em porcentagem e os
 * valores em reais saem de linhasDaDivisao().
 *
 * PRIVACIDADE: os dados saem do sistema para a IA. Não vai nome, e-mail, CPF,
 * telefone, nome de carteira nem descrição de lançamento (tem nome de gente em Pix).
 *
 * As conversas ficam em sessionStorage, uma por cliente: sobrevivem a recarregar
 * a página e somem ao fechar a aba ou sair.
 */

const PlanejamentoIAModule = (() => {
  const MESES_COMPLETOS = 3;
  const MAX_CATEGORIAS  = 25;
  const SUGESTOES = [
    'Aplicar o 50-30-20',
    'Sair das dívidas',
    'Montar uma reserva de emergência',
    'Encontrar onde dá para economizar'
  ];
  const GRUPOS = { essencial: 'essencial', estilo: 'estilo_de_vida', divida: 'divida', investimento: 'investido' };

  /** clienteId → { dados, solicitacaoId, mensagens: [{ de, texto }], plano, atencao, erro, texto, pensando, editando } */
  let conversas = null;
  let clienteAtual = '';

  const el  = (id) => document.getElementById(id);
  const r2  = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const pct = (parte, todo) => (todo > 0 ? Math.round((parte / todo) * 1000) / 10 : null);
  const chaveSalva = () => `mentorfin-ia-${currentAdmin.id}`;

  // ── Conversas guardadas ─────────────────────────────────────
  function carregarConversas() {
    if (conversas) return;
    try { conversas = JSON.parse(sessionStorage.getItem(chaveSalva())) || {}; }
    catch (_) { conversas = {}; }
  }

  function salvarConversas() {
    // `pensando` não é guardado: depois de recarregar, a resposta não chega mais.
    const limpas = Object.fromEntries(Object.entries(conversas).map(([id, c]) => [id, { ...c, pensando: false }]));
    try { sessionStorage.setItem(chaveSalva(), JSON.stringify(limpas)); }
    catch (err) { console.warn('⚠️ Conversa com a IA não foi guardada:', err.message); }
  }

  const conversaDe = (clienteId) =>
    (conversas[clienteId] ||= { dados: null, solicitacaoId: null, mensagens: [], plano: null, atencao: [], erro: '', texto: '' });

  // ── Resumo financeiro enviado à IA ──────────────────────────
  function somarPeriodo(transacoes) {
    const s = { renda: 0, essencial: 0, estilo_de_vida: 0, divida: 0, investido: 0 };
    transacoes.forEach(t => {
      const valor = Math.abs(parseFloat(t.valor) || 0);
      if (t.tipo === 'receita') s.renda += valor;
      else s[GRUPOS[grupoDashDaTransacao(t)]] += valor;
    });
    return s;
  }

  /** Mesmas fórmulas do painel: aporte é dinheiro guardado, não gasto. */
  function fecharContas(soma, divisor = 1) {
    const v = Object.fromEntries(Object.entries(soma).map(([k, n]) => [k, r2(n / divisor)]));
    const gastos = r2(v.essencial + v.estilo_de_vida + v.divida);
    return { ...v, gastos, guardado: r2(v.renda - gastos) };
  }

  function mediaPorCategoria(transacoes, divisor) {
    const mapa = new Map();
    transacoes.forEach(t => {
      const nome  = t.categorias?.nome || 'Sem categoria';
      const grupo = t.tipo === 'receita' ? 'renda' : GRUPOS[grupoDashDaTransacao(t)];
      const chave = `${grupo}|${nome}`;
      const item  = mapa.get(chave) || { nome, grupo, media_mensal: 0 };
      item.media_mensal += Math.abs(parseFloat(t.valor) || 0) / divisor;
      mapa.set(chave, item);
    });
    return [...mapa.values()]
      .sort((a, b) => b.media_mensal - a.media_mensal)
      .slice(0, MAX_CATEGORIAS)
      .map(c => ({ ...c, media_mensal: r2(c.media_mensal) }));
  }

  function calcularResumo(transacoes, ciclo, hoje = new Date()) {
    const dia = (t) => (t.data_competencia || '').slice(0, 10);
    const validas = transacoes.filter(t => t.categorias?.grupo !== 'transferencia');
    const fimAgora = CicloModule.fimDoPeriodoAtual(ciclo, hoje);

    const periodos = [];
    for (let i = -MESES_COMPLETOS; i <= 0; i++) {
      const c = CicloModule.cicloPorOffset(ciclo, hoje, i);
      const linhas = validas.filter(t => dia(t) >= c.inicio && dia(t) <= c.fim);
      if (linhas.length) periodos.push({ inicio: c.inicio, fim: c.fim, completo: i < 0, linhas });
    }

    // A média usa só períodos completos; cliente novo ainda não tem nenhum.
    const completos = periodos.filter(p => p.completo);
    const base   = completos.length ? completos : periodos;
    const linhas = base.flatMap(p => p.linhas);
    const media  = fecharContas(somarPeriodo(linhas), base.length || 1);

    const parcelas = {};
    validas.filter(t => dia(t) > fimAgora && t.tipo === 'despesa').forEach(t => {
      const mes = dia(t).slice(0, 7);
      parcelas[mes] = (parcelas[mes] || 0) + Math.abs(parseFloat(t.valor) || 0);
    });

    return {
      media_mensal: {
        ...media,
        periodos_usados: base.length,
        so_periodo_incompleto: !completos.length,
        porcentagem_da_renda: {
          essencial: pct(media.essencial, media.renda), estilo_de_vida: pct(media.estilo_de_vida, media.renda),
          divida: pct(media.divida, media.renda), guardado: pct(media.guardado, media.renda)
        }
      },
      periodos: periodos.map(p => ({
        inicio: p.inicio, fim: p.fim, completo: p.completo, lancamentos: p.linhas.length, ...fecharContas(somarPeriodo(p.linhas))
      })),
      categorias: mediaPorCategoria(linhas, base.length || 1),
      parcelas_ja_marcadas: Object.entries(parcelas).sort().slice(0, 12).map(([mes, valor]) => ({ mes, valor: r2(valor) }))
    };
  }

  async function montarDados(clienteId) {
    const cliente = allClientes.find(c => c.id === clienteId);
    const ciclo   = CicloModule.deLinha(cliente);
    const hoje    = new Date();
    const desde   = CicloModule.cicloPorOffset(ciclo, hoje, -MESES_COMPLETOS).inicio;

    const consultas = await Promise.all([
      buscarTodasAsLinhas(() => supabaseClient
        .from('transacoes')
        .select('id, valor, tipo, data_competencia, categorias(nome, grupo)')
        .eq('client_id', clienteId)
        .gte('data_competencia', desde)
        .order('data_competencia')
        .order('id')),
      supabaseClient.from('v_carteiras_saldo')
        .select('tipo, instituicao, saldo_atual, saldo_inicial_definido, limite, dia_vencimento')
        .eq('client_id', clienteId).eq('ativa', true),
      supabaseClient.from('metas')
        .select('nome, valor_necessario, valor_economizado, data_prazo, status')
        .eq('client_id', clienteId),
      supabaseClient.from('planejamentos')
        .select('titulo, recomendacoes, created_at')
        .eq('client_id', clienteId).order('created_at', { ascending: false }).limit(1),
      supabaseClient.from('solicitacoes_planejamento')
        .select('id, mensagem, created_at')
        .eq('client_id', clienteId).eq('status', 'pendente')
        .order('created_at', { ascending: false }).limit(1)
    ]);
    const falha = consultas.find(c => c.error);
    if (falha) throw new Error('Não foi possível ler os dados do cliente: ' + falha.error.message);
    const [transacoes, carteiras, metas, anteriores, pedidos] = consultas.map(c => c.data || []);

    return {
      solicitacaoId: pedidos[0]?.id || null,
      dados: {
        hoje: CicloModule.iso(hoje),
        mes_do_cliente: CicloModule.descrever(ciclo),
        pedido_do_cliente: pedidos[0]?.mensagem || null,
        ...calcularResumo(transacoes, ciclo, hoje),
        contas: carteiras.map(c => ({
          tipo: c.tipo, instituicao: c.instituicao, saldo: r2(Number(c.saldo_atual) || 0),
          saldo_informado: c.saldo_inicial_definido,
          ...(c.tipo === 'cartao_credito' ? { limite: c.limite, dia_vencimento: c.dia_vencimento } : {})
        })),
        metas: metas.map(m => ({
          nome: m.nome, valor: Number(m.valor_necessario), ja_guardado: Number(m.valor_economizado) || 0,
          prazo: m.data_prazo, situacao: m.status
        })),
        planejamento_anterior: anteriores[0]
          ? { data: anteriores[0].created_at?.slice(0, 10), titulo: anteriores[0].titulo, texto: (anteriores[0].recomendacoes || '').slice(0, 2000) }
          : null
      }
    };
  }

  // ── Plano: contas e texto final ─────────────────────────────
  function linhasDaDivisao(plano, media) {
    return (plano.divisao || []).map(d => ({
      nome: d.nome,
      percentual: d.percentual,
      valor: r2(plano.renda_base * d.percentual / 100),
      hoje: d.grupos?.length ? r2(d.grupos.reduce((s, g) => s + (media?.[g] || 0), 0)) : null
    }));
  }

  const textoPct = (n) => `${String(r2(n)).replace('.', ',')}%`;

  /** O que o mentor precisa saber e a IA pode não ter percebido. */
  function conferirPlano(plano) {
    if (!plano.divisao?.length) return [];
    const avisos = [];
    const soma = r2(plano.divisao.reduce((s, d) => s + d.percentual, 0));
    if (Math.abs(soma - 100) > 0.1) avisos.push(`A divisão soma ${textoPct(soma)}, e deveria somar 100%. Peça para corrigir.`);
    if (!(plano.renda_base > 0)) avisos.push('O plano está sem uma renda de base. Peça para corrigir.');
    return avisos;
  }

  /** Texto que o cliente lê: a divisão calculada aqui e depois as recomendações. */
  function textoParaCliente(plano) {
    const linhas = linhasDaDivisao(plano).map(l => `• ${l.nome} (${textoPct(l.percentual)}): ${formatCurrency(l.valor)}`);
    const divisao = linhas.length ? `Como dividir ${formatCurrency(plano.renda_base)} por mês:\n${linhas.join('\n')}` : '';
    return [divisao, plano.recomendacoes.trim()].filter(Boolean).join('\n\n');
  }

  // ── Conversa ────────────────────────────────────────────────
  async function chamarIA(corpo) {
    const { data, error } = await supabaseClient.functions.invoke('planejamento-ia', { body: corpo });
    if (error) {
      const detalhe = await error.context?.json?.().catch(() => null);
      throw new Error(detalhe?.erro
        || (error.context?.status === 404 ? 'A IA ainda não foi ativada no Supabase.' : 'Não consegui falar com a IA. Confira a internet e tente de novo.'));
    }
    if (data?.erro) throw new Error(data.erro);
    if (typeof data?.resposta !== 'string') throw new Error('A resposta da IA veio com defeito. Tente de novo.');
    return data;
  }

  async function enviar(texto) {
    const pedido = texto.trim();
    if (!pedido) return;
    if (!clienteAtual) {
      showToast('Escolha o cliente primeiro.', 'error');
      CampoBuscaModule.focar('ia-cliente');
      return;
    }
    const clienteId = clienteAtual;
    const conversa  = conversaDe(clienteId);
    if (conversa.pensando) return;

    guardarEdicao(conversa);
    conversa.mensagens.push({ de: 'mentor', texto: pedido });
    Object.assign(conversa, { pensando: true, editando: false, erro: '', texto: '' });
    desenhar();

    try {
      if (!conversa.dados) Object.assign(conversa, await montarDados(clienteId));
      const r = await chamarIA({ dados: conversa.dados, mensagens: conversa.mensagens, rascunho: conversa.plano });
      conversa.mensagens.push({ de: 'ia', texto: r.resposta });
      if (r.plano) { conversa.plano = r.plano; conversa.atencao = r.atencao || []; }
    } catch (err) {
      console.error('❌ planejamento-ia:', err.message);
      conversa.mensagens.pop();       // o pedido volta para o campo, pronto para reenviar
      conversa.texto = [pedido, conversa.texto].filter(Boolean).join('\n');
      conversa.erro  = err.message;
    }
    conversa.pensando = false;
    if (conversas[clienteId] !== conversa) return; // o mentor recomeçou enquanto a IA pensava
    salvarConversas();
    if (clienteId === clienteAtual) {
      desenhar();
      el('ia-rascunho').firstElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else {
      showToast('A IA terminou o planejamento de outro cliente.');
    }
  }

  /** "✨ Montar com IA" em um pedido: escolhe o cliente e já começa. */
  function atenderPedido(clienteId) {
    escolherCliente(clienteId);
    el('ia-planejamento').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const conversa = conversaDe(clienteId);
    if (!conversa.mensagens.length) enviar('Monte o planejamento que o cliente pediu.');
  }

  async function aprovar() {
    const clienteId = clienteAtual;
    const conversa  = conversaDe(clienteId);
    if (!conversa.plano || conversa.pensando) return;
    guardarEdicao(conversa);
    const { plano } = conversa;
    if (!plano.titulo.trim()) { showToast('Informe o título.', 'error'); return; }
    if (!textoParaCliente(plano)) { showToast('O planejamento está vazio.', 'error'); return; }

    const botao = el('ia-aprovar');
    botao.disabled = true;
    botao.textContent = 'Enviando...';
    const { error } = await supabaseClient.from('planejamentos').insert({
      client_id:     clienteId,
      titulo:        plano.titulo.trim(),
      recomendacoes: textoParaCliente(plano),
      detalhes:      plano.detalhes.trim() || null
    });
    if (error) {
      showToast('Não foi enviado: ' + error.message, 'error');
      desenhar();
      return;
    }

    // Publicado: a conversa sai da tela antes de tudo, para não ser enviada em dobro.
    delete conversas[clienteId];
    salvarConversas();
    escolherCliente('');
    if (conversa.solicitacaoId) {
      const { error: erroPedido } = await marcarSolicitacaoAtendida(conversa.solicitacaoId);
      if (erroPedido) console.error('❌ Pedido não foi marcado como atendido:', erroPedido.message);
    }
    showToast('Planejamento enviado ao cliente!');
    renderPlanejamentos();
    renderSolicitacoesPendentes();
  }

  function recomecar() {
    const conversa = conversaDe(clienteAtual);
    if (conversa.plano && !confirm('Descartar este rascunho e começar de novo?')) return;
    delete conversas[clienteAtual];
    salvarConversas();
    desenhar();
  }

  // ── Tela ────────────────────────────────────────────────────
  function guardarEdicao(conversa) {
    if (!conversa.editando || !el('ia-edit-titulo')) return;
    conversa.plano.titulo        = el('ia-edit-titulo').value;
    conversa.plano.recomendacoes = el('ia-edit-recomendacoes').value;
    conversa.plano.detalhes      = el('ia-edit-detalhes').value;
  }

  function htmlDivisao(plano, media) {
    const linhas = linhasDaDivisao(plano, media);
    if (!linhas.length) return '';
    return `
      <table class="ia__divisao">
        <caption>Renda usada: ${formatCurrency(plano.renda_base)} por mês</caption>
        <thead><tr><th>Parte</th><th>%</th><th>Hoje</th><th>Proposto</th></tr></thead>
        <tbody>${linhas.map(l => `
          <tr><td>${escaparHtml(l.nome)} <span class="ia__pct">${textoPct(l.percentual)}</span></td><td>${textoPct(l.percentual)}</td><td>${l.hoje === null ? '—' : formatCurrency(l.hoje)}</td><td>${formatCurrency(l.valor)}</td></tr>`).join('')}
        </tbody>
      </table>`;
  }

  function htmlRascunho(conversa) {
    const { plano, editando, pensando } = conversa;
    if (!plano) return '';
    const atencao = [...conferirPlano(plano), ...(conversa.atencao || [])];
    const corpo = editando ? `
      <div class="ia__campo"><label for="ia-edit-titulo">Título</label>
        <input type="text" id="ia-edit-titulo" value="${escaparHtml(plano.titulo)}" /></div>
      ${htmlDivisao(plano, conversa.dados?.media_mensal)}
      <div class="ia__campo"><label for="ia-edit-recomendacoes">Recomendações</label>
        <textarea id="ia-edit-recomendacoes" rows="12">${escaparHtml(plano.recomendacoes)}</textarea></div>
      <div class="ia__campo"><label for="ia-edit-detalhes">Detalhes</label>
        <textarea id="ia-edit-detalhes" rows="7">${escaparHtml(plano.detalhes)}</textarea></div>` : `
      <h3>${escaparHtml(plano.titulo)}</h3>
      ${htmlDivisao(plano, conversa.dados?.media_mensal)}
      <p class="ia__plano-texto">${escaparHtml(plano.recomendacoes)}</p>
      ${plano.detalhes ? `<p class="ia__plano-texto ia__plano-texto--detalhes">${escaparHtml(plano.detalhes)}</p>` : ''}`;
    return `
      <div class="ia__plano">
        <div class="ia__topo">
          <p class="ia__aviso">Rascunho. O cliente só vê depois que você aprovar.</p>
          <button type="button" class="btn-calc" data-calculadora title="Calculadora" aria-label="Abrir a calculadora"></button>
        </div>
        ${atencao.length ? `<div class="ia__atencao"><strong>Confira antes de aprovar</strong><ul>${atencao.map(a => `<li>${escaparHtml(a)}</li>`).join('')}</ul></div>` : ''}
        ${corpo}
        <div class="ia__botoes">
          <button type="button" class="btn-primary-sm" id="ia-aprovar" ${pensando ? 'disabled' : ''}>✓ Aprovar e enviar ao cliente</button>
          <button type="button" class="btn-secondary" id="ia-editar" ${pensando ? 'disabled' : ''}>${editando ? 'Concluir edição' : '✏️ Editar'}</button>
        </div>
      </div>`;
  }

  function desenhar() {
    const conversa = clienteAtual ? conversaDe(clienteAtual) : { mensagens: [], texto: '' };
    const { mensagens, pensando, erro } = conversa;

    el('ia-conversa').innerHTML = mensagens
      .map(m => `<div class="ia__fala ia__fala--${m.de}">${escaparHtml(m.texto)}</div>`)
      .concat(pensando ? '<div class="ia__fala ia__fala--ia ia__fala--pensando">Analisando as finanças do cliente... Pode levar até 2 minutos.</div>' : [])
      .concat(erro ? `<div class="ia__fala ia__fala--ia ia__fala--erro">${escaparHtml(erro)}</div>` : [])
      .join('');
    el('ia-rascunho').innerHTML = htmlRascunho(conversa);
    el('ia-sugestoes').innerHTML = clienteAtual && !mensagens.length && !pensando
      ? SUGESTOES.map(s => `<button type="button" class="ia__sugestao">${s}</button>`).join('') : '';
    el('ia-recomecar').classList.toggle('hidden', !mensagens.length);

    const campo = el('ia-texto');
    campo.value = conversa.texto || '';
    campo.placeholder = conversa.plano ? 'Peça um ajuste. Ex.: diminua o lazer' : 'Ex.: aplique o 50-30-20 para este cliente';
    el('ia-enviar').disabled = !!pensando;
  }

  function escolherCliente(clienteId) {
    const select = el('ia-cliente');
    if (clienteAtual) guardarEdicao(conversaDe(clienteAtual));
    clienteAtual = clienteId;
    if (select.value !== clienteId) select.value = clienteId;
    CampoBuscaModule.sincronizar('ia-cliente');
    desenhar();
  }

  /** Chamada ao abrir a seção: a lista de clientes pode ter mudado. */
  async function abrir() {
    if (!allClientes.length) await loadAllClientes();
    carregarConversas();
    if (clienteAtual && !allClientes.some(c => c.id === clienteAtual)) clienteAtual = '';
    el('ia-cliente').innerHTML = '<option value=""></option>' + allClientes.map(c =>
      `<option value="${c.id}" data-busca="${textoBuscaCliente(c)}">${escaparHtml(c.nome)}</option>`).join('');
    if (clienteAtual) guardarEdicao(conversaDe(clienteAtual));
    escolherCliente(clienteAtual);
  }

  function init() {
    CampoBuscaModule.ligarSelect('ia-cliente', { placeholder: '🔎 Digite o nome do cliente' });
    el('ia-cliente').addEventListener('change', (e) => escolherCliente(e.target.value));
    el('ia-recomecar').addEventListener('click', recomecar);
    el('ia-sugestoes').addEventListener('click', (e) => {
      const botao = e.target.closest('.ia__sugestao');
      if (botao) enviar(botao.textContent);
    });
    el('ia-form').addEventListener('submit', (e) => { e.preventDefault(); enviar(el('ia-texto').value); });
    el('ia-texto').addEventListener('input', (e) => { if (clienteAtual) conversaDe(clienteAtual).texto = e.target.value; });
    el('ia-texto').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); enviar(e.target.value); }
    });
    el('ia-rascunho').addEventListener('click', (e) => {
      if (e.target.closest('#ia-aprovar')) aprovar();
      if (e.target.closest('#ia-editar')) {
        const conversa = conversaDe(clienteAtual);
        guardarEdicao(conversa);
        conversa.editando = !conversa.editando;
        salvarConversas();
        desenhar();
      }
    });
  }

  return { init, abrir, atenderPedido, calcularResumo, linhasDaDivisao, textoParaCliente };
})();

console.log('✅ planejamento-ia.js carregado');
