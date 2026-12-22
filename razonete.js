/**
 * RAZONETE.JS — Módulo: Razonete Consolidado (admin.html)
 * Padrão: script global. Sem import/export.
 * Depende de: supabaseClient, allClientes, loadAllClientes,
 *             showToast, formatCurrency, formatDate (admin.js)
 *
 * ═══════════════════════════════════════════════════════════════
 * CORREÇÃO — OS PILLS DE PERÍODO NÃO FUNCIONAVAM:
 * ═══════════════════════════════════════════════════════════════
 * Os botões "Hoje / Ontem / 7 dias / Este mês / Mês passado / Tudo"
 * já existiam em admin.html (`.razonete-periodo-pill`), mas este
 * arquivo nunca registrava NENHUM listener de clique neles — a lista
 * sempre mostrava tudo, independente do pill "ativo" visualmente.
 * Agora cada clique: (1) marca o pill como `.active`, (2) calcula o
 * intervalo de datas correspondente, (3) re-renderiza a lista.
 *
 * NOVO — PERÍODO "PERSONALIZADO": adicionado um pill extra
 * "Personalizado" que revela dois campos de data (`#razonete-data-
 * inicio`/`#razonete-data-fim`, ver admin.html) para o admin escolher
 * livremente o intervalo, sem ficar preso às opções fixas.
 */

const RAZONETE_POR_VEZ = 50;

let razonetePeriodoAtual = 'mes';
let razonetePedido       = 0; // só a resposta do último filtro escolhido vai para a tela

function initRazonete() {
  document.getElementById('razonete-filter-cliente')
    ?.addEventListener('change', () => renderRazonete());
  document.getElementById('razonete-filter-tipo')
    ?.addEventListener('change', () => renderRazonete());

  document.querySelectorAll('.razonete-periodo-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.razonete-periodo-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');

      razonetePeriodoAtual = pill.dataset.periodo;

      const linhaPersonalizada = document.getElementById('razonete-periodo-personalizado-row');
      linhaPersonalizada?.classList.toggle('hidden', razonetePeriodoAtual !== 'personalizado');

      // Se acabou de abrir "Personalizado" e ainda não há datas
      // escolhidas, não refiltra ainda (evita mostrar 0 resultados por
      // um instante) — só aplica quando o admin escolher uma data.
      if (razonetePeriodoAtual === 'personalizado') {
        const temDatas = document.getElementById('razonete-data-inicio')?.value ||
                          document.getElementById('razonete-data-fim')?.value;
        if (!temDatas) return;
      }

      renderRazonete();
    });
  });

  document.getElementById('razonete-data-inicio')?.addEventListener('change', () => {
    if (razonetePeriodoAtual === 'personalizado') renderRazonete();
  });
  document.getElementById('razonete-data-fim')?.addEventListener('change', () => {
    if (razonetePeriodoAtual === 'personalizado') renderRazonete();
  });

  window.addEventListener('section:change', ({ detail }) => {
    if (detail.section === 'razonete') {
      popularFiltroClientes();
      renderRazonete();
    }
  });
}

async function popularFiltroClientes() {
  if (!allClientes.length) await loadAllClientes();

  const select = document.getElementById('razonete-filter-cliente');
  if (!select) return;
  const valorAtual = select.value;

  select.innerHTML = '<option value="">Todos</option>' +
    allClientes.map(c =>
      `<option value="${c.id}" ${valorAtual === c.id ? 'selected' : ''}>${escaparHtml(c.nome)}</option>`
    ).join('');
}

// ── Cálculo de intervalo de datas por período ───────────────────
function formatarDataLocalAdmin(d) {
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function calcularIntervaloPeriodo(periodo) {
  const hoje    = new Date();
  const hojeStr = formatarDataLocalAdmin(hoje);

  switch (periodo) {
    case 'hoje':
      return { inicio: hojeStr, fim: hojeStr };

    case 'ontem': {
      const ontem = new Date(hoje);
      ontem.setDate(ontem.getDate() - 1);
      const s = formatarDataLocalAdmin(ontem);
      return { inicio: s, fim: s };
    }

    case '7dias': {
      const seteDiasAtras = new Date(hoje);
      seteDiasAtras.setDate(seteDiasAtras.getDate() - 6); // inclui hoje = 7 dias no total
      return { inicio: formatarDataLocalAdmin(seteDiasAtras), fim: hojeStr };
    }

    case 'mes': {
      const primeiroDia = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
      return { inicio: formatarDataLocalAdmin(primeiroDia), fim: CicloModule.fimDoPeriodoAtual() };
    }

    case 'mes_passado': {
      const primeiroDiaMesPassado = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
      const ultimoDiaMesPassado   = new Date(hoje.getFullYear(), hoje.getMonth(), 0);
      return {
        inicio: formatarDataLocalAdmin(primeiroDiaMesPassado),
        fim:    formatarDataLocalAdmin(ultimoDiaMesPassado)
      };
    }

    case 'personalizado': {
      const inicio = document.getElementById('razonete-data-inicio')?.value || null;
      const fim    = document.getElementById('razonete-data-fim')?.value    || null;
      return { inicio, fim };
    }

    case 'tudo':
    default:
      // Parcelas do cartão têm data futura: "tudo" vai até o fim do mês atual.
      return { inicio: null, fim: CicloModule.fimDoPeriodoAtual() };
  }
}

/**
 * @param {number} aPartirDe - quantas linhas já estão na tela. 0 recomeça a
 *   lista; acima disso, acrescenta a próxima leva ("Mostrar mais").
 */
async function renderRazonete(aPartirDe = 0) {
  const lista = document.getElementById('razonete-list');
  const mais  = document.getElementById('razonete-mais');
  if (!lista) return;
  const pedido        = ++razonetePedido;
  const filtroCliente = document.getElementById('razonete-filter-cliente')?.value || '';
  const filtroTipo    = document.getElementById('razonete-filter-tipo')?.value    || '';

  if (!aPartirDe) {
    lista.innerHTML = '<p class="empty-state">Carregando...</p>';
    mais.innerHTML = '';
  }

  if (!allClientes.length) await loadAllClientes();

  const clienteIds = filtroCliente ? [filtroCliente] : allClientes.map(c => c.id);

  if (!clienteIds.length) {
    lista.innerHTML = '<p class="empty-state">Nenhum cliente cadastrado.</p>';
    return;
  }

  const { inicio, fim } = calcularIntervaloPeriodo(razonetePeriodoAtual);

  let query = ordenarLancamentos(supabaseClient
    .from('transacoes')
    .select(`id, valor, tipo, descricao, data_competencia, client_id, ${filtroTipo ? 'categorias!inner' : 'categorias'}(nome, grupo)`, { count: 'exact' })
    .in('client_id', clienteIds))
    .range(aPartirDe, aPartirDe + RAZONETE_POR_VEZ - 1);

  // Aporte é dinheiro guardado e transferência só muda de conta: cada um tem
  // filtro próprio e não entra em "Receita" nem em "Despesa".
  if (filtroTipo === 'investimento' || filtroTipo === 'transferencia') query = query.eq('categorias.grupo', filtroTipo);
  else if (filtroTipo) query = query.eq('tipo', filtroTipo).not('categorias.grupo', 'in', '(investimento,transferencia)');
  if (inicio) query = query.gte('data_competencia', inicio);
  if (fim)    query = query.lte('data_competencia', fim);

  const { data, error, count } = await query;
  if (pedido !== razonetePedido) return; // o filtro mudou enquanto esta busca corria

  if (error) { mostrarErroAoCarregar(lista, error); return; }

  if (!aPartirDe && !data.length) {
    lista.innerHTML = '<p class="empty-state">Nenhuma transação encontrada para o período/filtro selecionado.</p>';
    return;
  }

  const linhas = data.map(linhaDoRazonete).join('');
  if (aPartirDe) lista.insertAdjacentHTML('beforeend', linhas);
  else lista.innerHTML = linhas;

  const naTela = aPartirDe + data.length;
  mais.innerHTML = `<p class="panel-subtitle">${naTela < count ? `Mostrando ${naTela} de ${count}` : count} lançamento${count === 1 ? '' : 's'}</p>
    ${naTela < count ? '<button type="button" class="btn-secondary">Mostrar mais</button>' : ''}`;
  mais.querySelector('button')?.addEventListener('click', (e) => {
    e.currentTarget.disabled = true;
    renderRazonete(naTela);
  });
}

function linhaDoRazonete(t) {
  const cliente   = allClientes.find(c => c.id === t.client_id);
  const grupo     = t.categorias?.grupo;
  const isReceita = t.tipo === 'receita';
  const estilo    = grupo === 'transferencia' ? 'transferencia'
                  : !isReceita && grupo === 'investimento' ? 'aporte' : t.tipo;
  const corValor  = { receita: 'positivo', despesa: 'negativo' }[estilo] || estilo;
  const categoria = t.categorias?.nome || '';
  const descricao = t.descricao && t.descricao !== categoria ? t.descricao : '';

  return `
    <div class="razonete-item ${estilo}">
      <div class="razonete-item-info">
        <span class="razonete-cliente-nome ${estilo === 'receita' ? '' : 'despesa'}"><span class="dado-sensivel">${escaparHtml(cliente?.nome || '—')}</span></span>
        <span class="razonete-descricao">${escaparHtml([categoria, descricao].filter(Boolean).join(' · ') || '—')}</span>
      </div>
      <span class="razonete-data">${formatDate(t.data_competencia)}</span>
      <span class="razonete-valor ${corValor}">
        ${isReceita ? '+' : '-'}${formatCurrency(Math.abs(t.valor))}
      </span>
    </div>
  `;
}

console.log('✅ razonete.js carregado');
