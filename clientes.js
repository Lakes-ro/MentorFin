/**
 * CLIENTES.JS — Módulo: Clientes (admin.html)
 * Padrão: script global. Sem import/export.
 * Depende de: supabaseClient, currentAdmin, allClientes,
 *             loadAllClientes, buscarTodasAsLinhas, openModal,
 *             closeModal, showToast (admin.js); diasSemLancar,
 *             buscarCarteirasDaSituacao, abrirDashboard (dashboards.js);
 *             situacao-cliente.js (risco e confiança dos dados).
 *
 * LISTA DE CLIENTES: uma linha por cliente, com quem precisa de atenção
 * primeiro. À vista ficam a situação (risco, último lançamento), "Ver
 * Dashboard" e "Mensagens"; o resto abre no "⋯". Os filtros e a busca
 * (admin.js) só escondem linhas já carregadas.
 *
 * `c.nome` é o rótulo de exibição ("Apelido (Nome)"); o nome real para
 * editar é `c.nomeCompleto`.
 *
 * ATUALIZAÇÃO — EXCLUSÃO SEGURA (out/2026): ver confirmarDeletar().
 */

let clienteEmEdicao     = null;
let clienteComentarioId = null;

function initClientes() {
  document.getElementById('btn-add-cliente')
    ?.addEventListener('click', () => abrirModalCliente(null));

  document.getElementById('btn-salvar-cliente')
    ?.addEventListener('click', salvarCliente);

  document.getElementById('cliente-cpf')?.addEventListener('input', (e) => {
    let v = e.target.value.replace(/\D/g, '').slice(0, 11);
    v = v.replace(/(\d{3})(\d)/, '$1.$2')
         .replace(/(\d{3})(\d)/, '$1.$2')
         .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    e.target.value = v;
  });

  document.getElementById('cliente-telefone')?.addEventListener('input', (e) => {
    let v = e.target.value.replace(/\D/g, '').slice(0, 11);
    v = v.replace(/(\d{2})(\d)/, '($1) $2')
         .replace(/(\d{5})(\d)/, '$1-$2');
    e.target.value = v;
  });

  document.getElementById('btn-salvar-comentario')
    ?.addEventListener('click', salvarComentario);

  window.addEventListener('section:change', ({ detail }) => {
    if (detail.section === 'clientes') renderClientes();
  });

  ligarBuscaClientes('clientes-busca', 'clientes-grid', 'clientes-busca-contador');

  renderClientes({ clientesProntos: true }); // admin.js acabou de carregá-los
}

/**
 * Situação de cada cliente, guardada para redesenhar a lista sem nova consulta:
 * { [id]: { risco, diasSem, mensagens, pediuPlanejamento } }.
 * `risco: null` = não deu para carregar (a lista não inventa "sem dados").
 */
let situacaoClientes = {};
let clienteAberto    = null; // id do cliente com "Mais opções" aberto

const FILTROS_CLIENTES = [
  { chave: 'esperando', rotulo: '💬 Esperando você', dica: 'Mandou mensagem ou pediu um planejamento' },
  { chave: 'vermelho',  rotulo: '🔴 No vermelho',    dica: 'Gastou mais do que ganhou nos últimos 3 meses' },
  { chave: 'parado',    rotulo: '💤 Parados',        dica: 'Sem lançar há 15 dias ou mais' }
];

/** Resume um cliente em risco, dias sem lançar e se faltam dados para confiar no risco. */
function situacaoPelosLancamentos(transacoes, carteiras) {
  return {
    risco:        SituacaoClienteModule.calcularRisco(transacoes),
    diasSem:      diasSemLancar(transacoes),
    faltamDados:  SituacaoClienteModule.calcularConfianca(transacoes, carteiras).nivel === 'baixa'
  };
}

async function carregarSituacaoClientes() {
  const ids = allClientes.map(c => c.id);
  const [mensagens, pedidos, carteiras, lancamentos] = await Promise.all([
    contarMensagensNaoLidasPorCliente(ids),
    supabaseClient.from('solicitacoes_planejamento').select('client_id').eq('status', 'pendente'),
    buscarCarteirasDaSituacao(ids),
    buscarTodasAsLinhas(() => supabaseClient
      .from('transacoes')
      .select('valor, tipo, client_id, data_competencia, created_at, origem, categorias(grupo)')
      .in('client_id', ids)
      .order('id'))
  ]);

  if (lancamentos.error) {
    console.error('❌ carregarSituacaoClientes:', lancamentos.error.message);
    showToast('Não foi possível carregar o risco e os últimos lançamentos. Recarregue a página.', 'error');
  }

  // Sem as contas, o risco aparece do mesmo jeito; só o saldo deixa de contar na confiança.
  if (carteiras.error) console.error('❌ carteiras dos clientes:', carteiras.error.message);

  const contasPorCliente = {};
  (carteiras.data || []).forEach(c => (contasPorCliente[c.client_id] ||= []).push(c));
  const porCliente = {};
  (lancamentos.data || []).forEach(t => (porCliente[t.client_id] ||= []).push(t));
  const pediram = new Set((pedidos.data || []).map(p => p.client_id));

  situacaoClientes = {};
  ids.forEach(id => {
    situacaoClientes[id] = {
      ...(lancamentos.error ? { risco: null, diasSem: 0 } : situacaoPelosLancamentos(porCliente[id] || [], carteiras.error ? null : contasPorCliente[id] || [])),
      mensagens: mensagens[id] || 0,
      pediuPlanejamento: pediram.has(id)
    };
  });
}

/** Depois que o admin muda lançamentos pelo dashboard (dashboards.js). */
function atualizarSituacaoDoCliente(id, transacoes, carteiras) {
  if (!situacaoClientes[id]) return;
  Object.assign(situacaoClientes[id], situacaoPelosLancamentos(transacoes, carteiras));
  desenharClientes();
}

/** Mensagem lida ou recebida (mensagens-admin.js). `calcular` recebe a contagem atual. */
function definirMensagensNaoLidas(id, calcular) {
  const s = situacaoClientes[id];
  if (!s) return;
  const total = calcular(s.mensagens);
  if (total === s.mensagens) return;
  s.mensagens = total;
  desenharClientes();
}

/** Grupos dos filtros em que o cliente entra. */
function gruposDoCliente(s) {
  return [
    (s.mensagens || s.pediuPlanejamento) && 'esperando',
    s.risco?.classe === 'vermelho' && 'vermelho',
    clienteParado(s.diasSem) && 'parado'
  ].filter(Boolean);
}

/** Quem precisa de atenção primeiro: esperando resposta, no vermelho, parado, atenção. */
function prioridadeDoCliente(s) {
  const g = gruposDoCliente(s);
  return (g.includes('esperando') ? 8 : 0) + (g.includes('vermelho') ? 4 : 0)
       + (g.includes('parado') ? 2 : 0) + (s.risco?.classe === 'amarelo' ? 1 : 0);
}

async function renderClientes({ clientesProntos = false } = {}) {
  const grid = document.getElementById('clientes-grid');
  if (!grid) return;
  mostrarCarregando(grid);

  if (!clientesProntos || !allClientes.length) await loadAllClientes();
  if (allClientes.length) await carregarSituacaoClientes();
  desenharClientes();
}

/** Depois de lançar ou importar: junta várias gravações seguidas em uma atualização só. */
function atualizarClientesEmBreve() {
  clearTimeout(atualizarClientesEmBreve.espera);
  atualizarClientesEmBreve.espera = setTimeout(() => renderClientes({ clientesProntos: true }), 500);
}

function renderFiltrosClientes() {
  const area = document.getElementById('clientes-filtros');
  const grid = document.getElementById('clientes-grid');
  const grupos = allClientes.map(c => gruposDoCliente(situacaoClientes[c.id]));
  const contar = (chave) => grupos.filter(g => g.includes(chave)).length;

  // Filtro que ficou vazio some da tela, então volta para "Todos".
  if (grid.dataset.filtro && !contar(grid.dataset.filtro)) grid.dataset.filtro = '';

  const filtros = FILTROS_CLIENTES.map(f => ({ ...f, total: contar(f.chave) })).filter(f => f.total);
  const botoes  = filtros.length ? [{ chave: '', rotulo: 'Todos', dica: 'Todos os clientes', total: allClientes.length }, ...filtros] : [];
  area.innerHTML = botoes.map(f => {
    const ativo = (grid.dataset.filtro || '') === f.chave;
    return `<button type="button" class="clientes-filtro ${ativo ? 'active' : ''}" data-filtro="${f.chave}"
      aria-pressed="${ativo}" title="${f.dica}">${f.rotulo} <strong>${f.total}</strong></button>`;
  }).join('');

  area.querySelectorAll('.clientes-filtro').forEach(btn => btn.addEventListener('click', () => {
    grid.dataset.filtro = btn.dataset.filtro;
    renderFiltrosClientes();
    aplicarBuscaClientes('clientes-busca', 'clientes-grid', 'clientes-busca-contador');
  }));
}

function linhaDoCliente(c) {
  const s = situacaoClientes[c.id];
  const titulo     = c.apelido || c.nomeCompleto || 'Cliente';
  const mostraNome = c.apelido && c.nomeCompleto && c.apelido.toLowerCase() !== c.nomeCompleto.toLowerCase();
  const aberto     = clienteAberto === c.id;
  const quando     = s.diasSem === null ? 'Nunca lançou' : `Lançou ${textoDiasSemLancar(s.diasSem)}`;

  return `
    <div class="card cliente-linha" data-id="${c.id}" data-busca="${textoBuscaCliente(c)}" data-grupos="${gruposDoCliente(s).join(' ')}">
      <div class="cliente-linha__quem">
        <p class="card-name dado-sensivel">${escaparHtml(titulo)}</p>
        <p class="card-sub dado-sensivel">${escaparHtml(mostraNome ? c.nomeCompleto : c.email) || 'Sem email'}</p>
      </div>
      <div class="cliente-linha__situacao">
        ${s.risco ? `<span class="risk-badge ${s.risco.classe}" title="Classificação de risco financeiro">${s.risco.emoji} ${s.risco.label}</span>
        <span class="cliente-linha__quando ${clienteParado(s.diasSem) ? 'cliente-linha__quando--parado' : ''}">${quando}</span>` : ''}
        ${s.faltamDados && s.risco?.classe !== 'cinza' ? '<span class="cliente-linha__dados" title="Abra o dashboard para ver o que conferir">⚠️ Faltam dados</span>' : ''}
        ${s.pediuPlanejamento ? '<button type="button" class="cliente-linha__pedido" data-acao="planejamento">📋 Pediu planejamento</button>' : ''}
      </div>
      <div class="cliente-linha__acoes">
        <button class="btn-card ver-dashboard" data-acao="dashboard">📊 Ver Dashboard</button>
        <button class="btn-card mensagens" data-acao="mensagens">
          💬 Mensagens
          <span class="mensagens-nao-lidas ${s.mensagens ? '' : 'hidden'}">${s.mensagens}</span>
        </button>
        <button class="btn-card comentarios cliente-linha__mais" data-acao="mais" aria-expanded="${aberto}"
          title="Mais opções" aria-label="Mais opções de ${escaparHtml(titulo)}">⋯</button>
      </div>
      <div class="cliente-linha__extra ${aberto ? '' : 'hidden'}">
        <p class="card-sub dado-sensivel">${escaparHtml([c.email, c.telefone].filter(Boolean).join(' · '))}</p>
        <button class="btn-card lancamentos" data-acao="lancamentos">📥 Lançamentos</button>
        <button class="btn-card comentarios" data-acao="comentarios">📝 Comentários</button>
        <button class="btn-card editar" data-acao="editar">✏️ Editar</button>
        <button class="btn-card deletar" data-acao="deletar">🗑️ Deletar</button>
        <button type="button" class="btn-olho" data-olho-card
          title="Mostrar/ocultar nome e email deste cliente"
          aria-label="Mostrar ou ocultar dados deste cliente">👁️</button>
      </div>
    </div>`;
}

const ACOES_CLIENTE = {
  dashboard:    (c) => abrirDashboard(c.id, c.nome),
  mensagens:    (c) => abrirModalMensagensCliente(c.id, c.nome),
  lancamentos:  (c) => abrirModalLancamentosAdmin(c.id),
  comentarios:  (c) => abrirModalComentarios(c.id, c.nome),
  editar:       (c) => abrirModalCliente(c),
  deletar:      (c) => confirmarDeletar(c.id, c.nome),
  planejamento: ()  => document.querySelector('.nav-item[data-section="planejamentos"]')?.click(),
  mais:         (c) => {
    clienteAberto = clienteAberto === c.id ? null : c.id;
    document.querySelectorAll('#clientes-grid .cliente-linha').forEach(linha => {
      const aberto = linha.dataset.id === clienteAberto;
      linha.querySelector('.cliente-linha__extra').classList.toggle('hidden', !aberto);
      linha.querySelector('[data-acao="mais"]').setAttribute('aria-expanded', aberto);
    });
  }
};

/** Desenha a lista com o que já foi carregado. */
function desenharClientes() {
  const grid = document.getElementById('clientes-grid');
  if (!grid) return;

  if (!allClientes.length) {
    grid.innerHTML = '<p class="empty-state">Nenhum cliente cadastrado. Clique em + Adicionar Cliente.</p>';
    document.getElementById('clientes-filtros').innerHTML = '';
    return;
  }

  // Olhinhos abertos ou fechados à mão continuam como estavam.
  const olhinhos = {};
  grid.querySelectorAll('.card--revelado, .card--ocultado').forEach(l => {
    olhinhos[l.dataset.id] = l.classList.contains('card--revelado') ? 'card--revelado' : 'card--ocultado';
  });

  // allClientes já vem em ordem de nome, que desempata a prioridade.
  grid.innerHTML = [...allClientes]
    .filter(c => situacaoClientes[c.id])
    .sort((a, b) => prioridadeDoCliente(situacaoClientes[b.id]) - prioridadeDoCliente(situacaoClientes[a.id]))
    .map(linhaDoCliente).join('');

  grid.querySelectorAll('.cliente-linha').forEach(linha => {
    if (olhinhos[linha.dataset.id]) linha.classList.add(olhinhos[linha.dataset.id]);
    linha.querySelectorAll('[data-acao]').forEach(btn => btn.addEventListener('click', () => {
      const cliente = allClientes.find(c => c.id === linha.dataset.id);
      if (cliente) ACOES_CLIENTE[btn.dataset.acao](cliente);
    }));
  });

  aplicarPrivacidadeNaGrade(grid);
  renderFiltrosClientes();
  // Mantém a busca digitada quando a lista é redesenhada.
  aplicarBuscaClientes('clientes-busca', 'clientes-grid', 'clientes-busca-contador');
}

function abrirModalCliente(cliente) {
  clienteEmEdicao = cliente;

  document.getElementById('modal-cliente-title').textContent =
    cliente ? '✏️ Editar Cliente' : '📋 Adicionar Cliente';

  document.getElementById('cliente-id').value       = cliente?.id           || '';
  document.getElementById('cliente-nome').value     = cliente?.nomeCompleto || '';
  document.getElementById('cliente-email').value    = cliente?.email        || '';
  document.getElementById('cliente-cpf').value      = cliente?.cpf          || '';
  document.getElementById('cliente-telefone').value = cliente?.telefone     || '';

  openModal('modal-cliente');
}

async function salvarCliente() {
  const nome      = document.getElementById('cliente-nome').value.trim();
  const email     = document.getElementById('cliente-email').value.trim();
  const cpf       = document.getElementById('cliente-cpf').value.trim();
  const telefone  = document.getElementById('cliente-telefone').value.trim();
  const clienteId = document.getElementById('cliente-id').value;

  if (!nome) { showToast('Informe o nome do cliente.', 'error'); return; }

  // EMAIL OBRIGATÓRIO + AVISO DE DUPLICIDADE: o email é a única forma
  // confiável do sistema reconhecer "essa é a mesma pessoa" quando ela
  // se registra depois — sem ele, a fusão automática (ver
  // provision_client no banco) não tem como funcionar.
  if (!email) {
    showToast('Informe o email do cliente — sem ele, se a pessoa criar a própria conta depois, vai virar um cadastro duplicado.', 'error');
    return;
  }

  // O nome nunca pode ser o próprio e-mail (mesma regra do cadastro).
  const emailNorm = email.toLowerCase();
  if (nome.includes('@') || [emailNorm, emailNorm.split('@')[0]].includes(nome.toLowerCase())) {
    showToast('O nome do cliente não pode ser igual ao e-mail.', 'error');
    return;
  }

  const { data: existente } = await supabaseClient
    .from('clientes')
    .select('id, nome')
    .ilike('email', email)
    .maybeSingle();

  if (existente && existente.id !== clienteId) {
    showToast(`Já existe um cliente com esse email: "${existente.nome}". Edite aquele em vez de criar outro.`, 'error');
    return;
  }

  const payload = {
    nome,
    email,
    cpf:      cpf      || null,
    telefone: telefone || null,
    admin_id: currentAdmin.id,
  };

  let error;

  if (clienteId) {
    ({ error } = await supabaseClient.from('clientes').update(payload).eq('id', clienteId));
  } else {
    ({ error } = await supabaseClient.from('clientes').insert(payload));
  }

  if (error) {
    showToast('Erro ao salvar cliente: ' + error.message, 'error');
    return;
  }

  showToast(clienteId ? 'Cliente atualizado!' : 'Cliente adicionado!');
  closeModal('modal-cliente');
  renderClientes();
}

/**
 * Excluir cliente. As categorias PESSOAIS dele são apagadas junto
 * (cascata no banco) — mas se algum OUTRO cliente tiver lançamentos
 * numa delas (vazamento antigo da importação), o banco recusava com
 * "violates foreign key constraint transacoes_categoria_id_fkey".
 * Agora, antes de excluir, essas categorias viram GLOBAIS e os
 * lançamentos dos outros clientes ficam intactos.
 */
async function confirmarDeletar(id, nome) {
  if (!confirm(`Tem certeza que deseja deletar o cliente "${nome}"?\n\nTodos os lançamentos, metas, mensagens e planejamentos dele serão apagados. Esta ação não pode ser desfeita.`)) return;

  try {
    const { data: catsPessoais, error: errCats } = await supabaseClient
      .from('categorias').select('id, nome').eq('cliente_id', id);
    if (errCats) throw errCats;

    const idsCats = (catsPessoais || []).map(c => c.id);
    if (idsCats.length) {
      const { data: usadasPorOutros, error: errUso } = await supabaseClient
        .from('transacoes').select('categoria_id').in('categoria_id', idsCats).neq('client_id', id);
      if (errUso) throw errUso;

      const manter = [...new Set((usadasPorOutros || []).map(t => t.categoria_id))];
      if (manter.length) {
        const { error: errGlobal } = await supabaseClient
          .from('categorias').update({ cliente_id: null, revisado: true }).in('id', manter);
        if (errGlobal) throw errGlobal;
      }
    }

    const { error } = await supabaseClient.from('clientes').delete().eq('id', id);
    if (error) throw error;

    showToast('Cliente removido.');
    renderClientes();
  } catch (error) {
    showToast('Erro ao deletar: ' + error.message, 'error');
  }
}

async function abrirModalComentarios(clienteId, nome) {
  clienteComentarioId = clienteId;
  document.getElementById('modal-comentarios-title').textContent = `💬 Comentários — ${nome}`;
  document.getElementById('novo-comentario').value = '';

  await carregarComentarios(clienteId);
  openModal('modal-comentarios');
}

async function carregarComentarios(clienteId) {
  const lista = document.getElementById('comentarios-list');
  lista.innerHTML = '<p class="empty-state">Carregando...</p>';

  const { data, error } = await supabaseClient
    .from('comentarios_clientes')
    .select('texto, created_at')
    .eq('client_id', clienteId)
    .order('created_at', { ascending: false });

  if (error || !data?.length) {
    lista.innerHTML = '<p class="empty-state">Nenhum comentário ainda.</p>';
    return;
  }

  lista.innerHTML = data.map(c => `
    <div class="comentario-item">
      <p class="comentario-data">${formatDataComentario(c.created_at)}</p>
      <p class="comentario-texto">${escaparHtml(c.texto)}</p>
    </div>
  `).join('');
}

async function salvarComentario() {
  const texto = document.getElementById('novo-comentario').value.trim();
  if (!texto) { showToast('Escreva um comentário antes de enviar.', 'error'); return; }

  const { error } = await supabaseClient.from('comentarios_clientes').insert({
    client_id: clienteComentarioId,
    admin_id:  currentAdmin.id,
    texto,
  });

  if (error) { showToast('Erro ao enviar: ' + error.message, 'error'); return; }

  document.getElementById('novo-comentario').value = '';
  showToast('Comentário enviado!');
  await carregarComentarios(clienteComentarioId);
}

function formatDataComentario(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

console.log('✅ clientes.js carregado (com apelidos + exclusão segura)');
