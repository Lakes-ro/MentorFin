/**
 * CLIENTES.JS — Módulo: Clientes (admin.html)
 * Padrão: script global. Sem import/export.
 * Depende de: supabaseClient, currentAdmin, allClientes,
 *             loadAllClientes, openModal, closeModal, showToast
 *             (admin.js).
 *
 * ATUALIZAÇÃO — BOTÃO "📥 Lançamentos" EM CADA CARD:
 * Abre o modal "Lançamentos para Cliente" (ver admin.html +
 * lancamentos-admin.js) já com ESTE cliente pré-selecionado — dali o
 * admin pode lançar uma transação manualmente ou importar um extrato
 * (OFX/CSV/PDF) que o cliente mandou, reaproveitando toda a inteligência
 * de classificação automática já usada no painel do próprio cliente.
 *
 * ATUALIZAÇÃO — BUSCA: campo "Buscar cliente" acima da grade filtra
 * os cards por apelido, nome, e-mail, telefone ou CPF (ver
 * ligarBuscaClientes/aplicarBuscaClientes em admin.js).
 *
 * ATUALIZAÇÃO — APELIDOS:
 * O card mostra o apelido em destaque e o nome completo logo abaixo
 * (vindos de `clients_admin_view`, ver loadAllClientes em admin.js).
 * `c.nome` já é o rótulo de exibição; o nome real para editar é
 * `c.nomeCompleto`.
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

async function renderClientes({ clientesProntos = false } = {}) {
  const grid = document.getElementById('clientes-grid');
  if (!grid) return;
  mostrarCarregando(grid);

  if (!clientesProntos || !allClientes.length) await loadAllClientes();

  if (!allClientes.length) {
    grid.innerHTML = '<p class="empty-state">Nenhum cliente cadastrado. Clique em + Adicionar Cliente.</p>';
    return;
  }

  // Contagem de mensagens não lidas por cliente — uma ÚNICA consulta
  // pra todos, em vez de uma por card (ver mensagens-admin.js).
  const mensagensNaoLidas = typeof contarMensagensNaoLidasPorCliente === 'function'
    ? await contarMensagensNaoLidasPorCliente(allClientes.map(c => c.id))
    : {};

  // ESTRUTURA FIXA DO CARD (ver .card--uniforme em admin.css): todo
  // card tem exatamente as mesmas faixas, na mesma ordem e na mesma
  // altura — identidade (apelido/nome/email), espaçador elástico e o
  // bloco de ações colado na base.
  grid.innerHTML = allClientes.map(c => {
    const naoLidas   = mensagensNaoLidas[c.id] || 0;
    const titulo     = c.apelido || c.nomeCompleto || 'Cliente';
    const mostraNome = c.apelido && c.nomeCompleto && c.apelido.toLowerCase() !== c.nomeCompleto.toLowerCase();
    return `
    <div class="card card--uniforme" data-busca="${textoBuscaCliente(c)}">
      <div class="card-identidade">
        <div class="card-identidade__texto">
          <p class="card-name dado-sensivel">${escaparHtml(titulo)}</p>
          ${mostraNome ? `<p class="card-sub dado-sensivel">${escaparHtml(c.nomeCompleto)}</p>` : ''}
          <p class="card-sub dado-sensivel">${escaparHtml(c.email) || 'Sem email'}</p>
        </div>
        <button type="button" class="btn-olho" data-olho-card
          title="Mostrar/ocultar nome e email deste cliente"
          aria-label="Mostrar ou ocultar dados deste cliente">👁️</button>
      </div>
      <div class="card-espacador"></div>
      <div class="card-actions card-actions--grid">
        <button class="btn-card editar" data-id="${c.id}">✏️ Editar</button>
        <button class="btn-card comentarios" data-id="${c.id}" data-nome="${escaparHtml(c.nome)}">💬 Comentários</button>
        <button class="btn-card lancamentos" data-id="${c.id}">📥 Lançamentos</button>
        <button class="btn-card mensagens" data-id="${c.id}" data-nome="${escaparHtml(c.nome)}">
          💬 Mensagens
          <span class="mensagens-nao-lidas ${naoLidas ? '' : 'hidden'}" data-client-id="${c.id}">${naoLidas}</span>
        </button>
      </div>
      <div class="card-actions card-actions--full">
        <button class="btn-card deletar" data-id="${c.id}" data-nome="${escaparHtml(c.nome)}">🗑️ Deletar</button>
      </div>
    </div>
  `;
  }).join('');

  if (typeof aplicarPrivacidadeNaGrade === 'function') aplicarPrivacidadeNaGrade(grid);

  // Mantém o filtro digitado quando a grade é redesenhada (ex: depois
  // de salvar ou deletar um cliente).
  aplicarBuscaClientes('clientes-busca', 'clientes-grid', 'clientes-busca-contador');

  grid.querySelectorAll('.btn-card.editar').forEach(btn => {
    btn.addEventListener('click', () => {
      const cliente = allClientes.find(c => c.id === btn.dataset.id);
      if (cliente) abrirModalCliente(cliente);
    });
  });

  grid.querySelectorAll('.btn-card.comentarios').forEach(btn => {
    btn.addEventListener('click', () => {
      abrirModalComentarios(btn.dataset.id, btn.dataset.nome);
    });
  });

  grid.querySelectorAll('.btn-card.lancamentos').forEach(btn => {
    btn.addEventListener('click', () => {
      if (typeof abrirModalLancamentosAdmin === 'function') {
        abrirModalLancamentosAdmin(btn.dataset.id);
      } else {
        showToast('Módulo de lançamentos não carregou — recarregue a página.', 'error');
        console.warn('⚠️ abrirModalLancamentosAdmin não está definida (lancamentos-admin.js carregado?).');
      }
    });
  });

  grid.querySelectorAll('.btn-card.mensagens').forEach(btn => {
    btn.addEventListener('click', () => {
      if (typeof abrirModalMensagensCliente === 'function') {
        abrirModalMensagensCliente(btn.dataset.id, btn.dataset.nome);
      } else {
        showToast('Módulo de mensagens não carregou — recarregue a página.', 'error');
        console.warn('⚠️ abrirModalMensagensCliente não está definida (mensagens-admin.js carregado?).');
      }
    });
  });

  grid.querySelectorAll('.btn-card.deletar').forEach(btn => {
    btn.addEventListener('click', () => {
      confirmarDeletar(btn.dataset.id, btn.dataset.nome);
    });
  });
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
