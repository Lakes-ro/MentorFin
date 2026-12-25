/**
 * SITUACAO-CLIENTE.JS: "Situação hoje", no topo do dashboard do cliente (admin.html)
 * Padrão: script global (IIFE `SituacaoClienteModule`). Sem import/export.
 * Depende de: ciclo.js (CicloModule.iso), diasSemLancar e clienteParado
 *             (dashboards.js, em tempo de uso), formatCurrency (admin.js),
 *             escaparHtml (seguranca.js).
 *
 * QUATRO NÚMEROS, sem seguir o filtro de período:
 *   1. Confiança dos dados: dá para acreditar no resto?
 *   2. Sobra depois das dívidas: contas e investimentos menos o que deve no cartão.
 *   3. Meses de fôlego: o que tem ÷ gasto médio dos meses fechados.
 *   4. Risco e tendência: os 3 últimos meses fechados.
 *
 * O RISCO TAMBÉM EXISTE NO BANCO (calcular_risco_cliente, que dispara os
 * avisos). Por isso a janela usa mês-calendário, e não o ciclo do cliente.
 * Mudou a regra aqui? Mude lá também.
 */

const SituacaoClienteModule = (() => {
  const MESES_JANELA      = 3;
  const POUCOS_LANCAMENTOS = 10; // por mês
  const MUDANCA_MINIMA    = 5;   // pontos da taxa de poupança para contar como tendência
  const APLICACAO = /\b(aplica[cç][aã]o|rdb|cdb|caixinha)\b/i;

  const valorDe = (t) => Math.abs(parseFloat(t.valor) || 0);
  const grupoDe = (t) => t.categorias?.grupo;
  const mesDe   = (t) => (t.data_competencia || '').slice(0, 7);
  const plural  = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  /** 'AAAA-MM' de N meses atrás. */
  function mesAnterior(hoje, n) {
    return CicloModule.iso(new Date(hoje.getFullYear(), hoje.getMonth() - n, 1)).slice(0, 7);
  }

  function nomeDoMes(chave) {
    const [ano, mes] = chave.split('-').map(Number);
    return new Date(ano, mes - 1, 1).toLocaleDateString('pt-BR', { month: 'long' });
  }

  /** Entrou, gastou (sem aporte nem transferência) e quantos lançamentos, em um mês. */
  function resumirMes(transacoes, chave) {
    const m = { chave, renda: 0, gasto: 0, validos: 0, lancamentos: 0 };
    transacoes.forEach(t => {
      if (mesDe(t) !== chave) return;
      m.lancamentos++;
      if (grupoDe(t) === 'transferencia') return;
      m.validos++;
      if (t.tipo === 'receita') m.renda += valorDe(t);
      else if (grupoDe(t) !== 'investimento') m.gasto += valorDe(t);
    });
    return m;
  }

  /** Os 3 meses fechados, do mais antigo ao mais recente, a partir do 1º lançamento do cliente. */
  function mesesFechados(transacoes, hoje) {
    const primeiro = transacoes.reduce((menor, t) => {
      const mes = mesDe(t);
      return mes && (!menor || mes < menor) ? mes : menor;
    }, '');
    const chaves = [];
    for (let n = MESES_JANELA; n >= 1; n--) chaves.push(mesAnterior(hoje, n));
    return chaves.filter(c => primeiro && c >= primeiro).map(c => resumirMes(transacoes, c));
  }

  const taxa = (renda, gasto) => ((renda - gasto) / renda) * 100;

  /** Cliente sem nenhum lançamento nos meses fechados: vale o mês atual (cliente novo). */
  function calcularRisco(transacoes, hoje = new Date()) {
    let meses = mesesFechados(transacoes, hoje).filter(m => m.validos);
    if (!meses.length) meses = [resumirMes(transacoes, mesAnterior(hoje, 0))].filter(m => m.validos);
    if (!meses.length) return { classe: 'cinza', emoji: '⚪', label: 'Sem dados recentes', meses };

    const renda = meses.reduce((s, m) => s + m.renda, 0);
    const gasto = meses.reduce((s, m) => s + m.gasto, 0);
    if (renda <= 0) return { classe: 'cinza', emoji: '⚪', label: 'Sem renda lançada', meses };

    const base = { meses, taxa: taxa(renda, gasto) };
    if (renda < gasto)  return { ...base, classe: 'vermelho', emoji: '🔴', label: 'Risco Alto' };
    if (base.taxa < 10) return { ...base, classe: 'amarelo',  emoji: '🟡', label: 'Atenção' };
    return                     { ...base, classe: 'verde',    emoji: '🟢', label: 'Saudável' };
  }

  /** Último mês fechado contra os anteriores da janela. Mês sem renda lançada não entra. */
  function calcularTendencia(transacoes, hoje = new Date()) {
    const meses  = mesesFechados(transacoes, hoje);
    const ultimo = meses.at(-1);
    const antes  = meses.slice(0, -1).filter(m => m.renda > 0);
    if (!ultimo?.renda || !antes.length) return null;

    const taxaAntes = taxa(antes.reduce((s, m) => s + m.renda, 0), antes.reduce((s, m) => s + m.gasto, 0));
    const taxaAgora = taxa(ultimo.renda, ultimo.gasto);
    const diferenca = taxaAgora - taxaAntes;
    return {
      taxaAntes, taxaAgora, mes: ultimo.chave,
      sentido: Math.abs(diferenca) < MUDANCA_MINIMA ? 'estavel' : diferenca > 0 ? 'melhorou' : 'piorou'
    };
  }

  /** `carteiras: null` = não deu para carregar; o saldo não vira motivo. */
  function calcularConfianca(transacoes, carteiras, hoje = new Date()) {
    const motivos = [];
    const meses = mesesFechados(transacoes, hoje);

    meses.forEach(m => {
      const nome = nomeDoMes(m.chave);
      if (!m.lancamentos)                          motivos.push(`Nenhum lançamento em ${nome}`);
      else if (m.renda <= 0)                       motivos.push(`Nenhuma renda lançada em ${nome}`);
      else if (m.lancamentos < POUCOS_LANCAMENTOS) motivos.push(`Só ${plural(m.lancamentos, 'lançamento', 'lançamentos')} em ${nome}`);
    });

    const semSaldo = contasSemSaldo(carteiras || []).length;
    if (carteiras && !carteiras.length) motivos.push('Nenhuma conta cadastrada');
    if (semSaldo) motivos.push(`${plural(semSaldo, 'conta', 'contas')} sem o saldo real informado`);

    const dias = diasSemLancar(transacoes);
    if (clienteParado(dias)) motivos.push(dias === null ? 'O cliente nunca lançou nada' : `O cliente não lança há ${dias} dias`);

    if (!meses.length) {
      motivos.unshift('Ainda não há um mês fechado para analisar');
      return { nivel: 'baixa', motivos };
    }
    return { nivel: !motivos.length ? 'alta' : motivos.length < 3 ? 'media' : 'baixa', motivos };
  }

  // ── Quanto tem e quanto deve ────────────────────────────────
  const ehCartao = (c) => c.tipo === 'cartao_credito';
  const contasSemSaldo = (carteiras) => carteiras.filter(c => !ehCartao(c) && !c.saldo_inicial_definido);

  /** Conta sem saldo informado fica fora da soma: o número dela não é o real. `tem: null` = nenhuma informada. */
  function calcularPatrimonio(carteiras) {
    const numero     = (c) => parseFloat(c.saldo_atual) || 0;
    const informadas = carteiras.filter(c => !ehCartao(c) && c.saldo_inicial_definido);
    const investido  = informadas.filter(c => c.tipo === 'investimento').reduce((s, c) => s + numero(c), 0);
    const total      = informadas.reduce((s, c) => s + numero(c), 0);
    return {
      tem: informadas.length ? total : null,
      investido,
      deve: carteiras.filter(ehCartao).reduce((s, c) => s + Math.max(0, -numero(c)), 0),
      semSaldo: contasSemSaldo(carteiras).length
    };
  }

  /** Meses que o cliente aguenta sem renda, ou null quando falta saldo ou gasto. */
  function calcularFolego(transacoes, patrimonio, hoje = new Date()) {
    const meses = mesesFechados(transacoes, hoje).filter(m => m.gasto > 0);
    const gastoMedio = meses.length ? meses.reduce((s, m) => s + m.gasto, 0) / meses.length : 0;
    if (patrimonio.tem === null || !gastoMedio) return { meses: null, gastoMedio };
    return { meses: Math.max(0, patrimonio.tem) / gastoMedio, gastoMedio };
  }

  /** Aplicação que veio do extrato como transferência, sem dizer para onde foi. */
  function aplicacoesSemDestino(transacoes) {
    return transacoes
      .filter(t => t.tipo === 'despesa' && grupoDe(t) === 'transferencia' && !t.transferencia_id && APLICACAO.test(t.descricao || ''))
      .reduce((s, t) => s + valorDe(t), 0);
  }

  // ── Tela ────────────────────────────────────────────────────
  const pct = (n) => `${n.toFixed(0).replace('-0', '0')}%`;

  const guardou = (t) => (t < 0 ? `gastou ${pct(-t)} além da renda` : `guardou ${pct(t)} da renda`);

  const CONFIANCA = {
    alta:  { texto: 'Alta',  classe: 'bom' },
    media: { texto: 'Média', classe: 'atencao' },
    baixa: { texto: 'Baixa', classe: 'ruim' }
  };
  const TENDENCIA = {
    melhorou: { texto: '▲ Melhorando', classe: 'bom' },
    piorou:   { texto: '▼ Piorando',   classe: 'ruim' },
    estavel:  { texto: 'Estável',      classe: '' }
  };

  function cartao({ rotulo, valor, classe = '', sub }) {
    return `
      <div class="situacao-item ${classe ? `situacao-item--${classe}` : ''}">
        <span class="situacao-item__rotulo">${rotulo}</span>
        <strong>${valor}</strong>
        <span class="situacao-item__sub">${sub}</span>
      </div>`;
  }

  function cartaoConfianca(c) {
    const n = c.motivos.length;
    return cartao({
      rotulo: 'Confiança dos dados', valor: CONFIANCA[c.nivel].texto, classe: CONFIANCA[c.nivel].classe,
      sub: n ? `${plural(n, 'ponto', 'pontos')} a conferir` : 'Registros em dia'
    });
  }

  function cartaoPatrimonio(p) {
    const rotulo = 'Sobra depois das dívidas';
    if (!p) return cartao({ rotulo, valor: '—', sub: 'Não foi possível carregar as contas' });
    if (p.tem === null) {
      return cartao({
        rotulo, valor: 'Sem saldo', classe: 'atencao',
        sub: p.deve > 0 ? `Deve ${formatCurrency(p.deve)} no cartão` : 'O cliente não informou o saldo real'
      });
    }
    const liquido = p.tem - p.deve;
    return cartao({
      rotulo: p.semSaldo ? `${rotulo} (parcial)` : rotulo,
      valor: formatCurrency(liquido), classe: liquido < 0 ? 'ruim' : 'bom',
      sub: `Tem ${formatCurrency(p.tem)} · deve ${formatCurrency(p.deve)}`
    });
  }

  function cartaoFolego(f, p) {
    const rotulo = 'Fôlego sem renda';
    if (f.meses === null) {
      return cartao({ rotulo, valor: '—', sub: p && p.tem !== null ? 'Falta um mês fechado com gastos' : 'Depende do saldo das contas' });
    }
    const meses = Math.floor(f.meses * 10) / 10;
    return cartao({
      rotulo,
      valor: meses < 1 ? 'Menos de 1 mês' : `${meses.toLocaleString('pt-BR')} ${meses < 2 ? 'mês' : 'meses'}`,
      classe: meses < 1 ? 'ruim' : meses < 6 ? 'atencao' : 'bom',
      sub: `Gasta em média ${formatCurrency(f.gastoMedio)} por mês`
    });
  }

  function cartaoRisco(r, t) {
    const tendencia = t && TENDENCIA[t.sentido];
    const sub = [
      r.taxa === undefined ? '' : r.taxa < 0 ? 'Gastou mais do que ganhou' : `Guardou ${pct(r.taxa)} da renda`,
      tendencia ? `<b class="situacao-tendencia--${t.sentido}">${tendencia.texto}</b>` : ''
    ].filter(Boolean).join(' · ');
    return cartao({
      rotulo: 'Risco dos últimos 3 meses', valor: `${r.emoji} ${r.label}`,
      classe: { verde: 'bom', amarelo: 'atencao', vermelho: 'ruim' }[r.classe] || '',
      sub: sub || 'Peça ao cliente para lançar a renda'
    });
  }

  function detalhes({ confianca, patrimonio, risco, tendencia, semDestino }) {
    const itens = [...confianca.motivos];
    if (risco.meses.length) {
      itens.push(`O risco olha ${risco.meses.map(m => nomeDoMes(m.chave)).join(', ')}`);
    }
    if (tendencia) {
      itens.push(`Em ${nomeDoMes(tendencia.mes)} ${guardou(tendencia.taxaAgora)}; antes, ${guardou(tendencia.taxaAntes)}`);
    }
    if (patrimonio?.investido > 0) itens.push(`Do que tem, ${formatCurrency(patrimonio.investido)} estão investidos`);
    if (patrimonio?.deve > 0) itens.push('A dívida é a do cartão, com as parcelas futuras. Empréstimos ainda não têm cadastro');
    if (semDestino > 0) itens.push(`${formatCurrency(semDestino)} em aplicações do extrato estão como transferência e não contam como investimento`);
    return itens;
  }

  /** `carteiras: null` = não deu para carregar. */
  function render(transacoes, carteiras, hoje = new Date()) {
    const area = document.getElementById('dash-situacao');
    if (!area) return;

    const patrimonio = carteiras ? calcularPatrimonio(carteiras) : null;
    const dados = {
      patrimonio,
      confianca: calcularConfianca(transacoes, carteiras, hoje),
      risco:     calcularRisco(transacoes, hoje),
      tendencia: calcularTendencia(transacoes, hoje),
      semDestino: aplicacoesSemDestino(transacoes)
    };
    const folego = calcularFolego(transacoes, patrimonio || { tem: null }, hoje);
    const itens  = detalhes(dados);
    const aberto = area.querySelector('details')?.open;

    area.innerHTML = `
      <div class="situacao-grade">
        ${cartaoConfianca(dados.confianca)}
        ${cartaoPatrimonio(patrimonio)}
        ${cartaoFolego(folego, patrimonio)}
        ${cartaoRisco(dados.risco, dados.tendencia)}
      </div>
      ${itens.length ? `<details class="situacao-porque" ${aberto ? 'open' : ''}>
        <summary>Entenda os números</summary>
        <ul>${itens.map(i => `<li>${escaparHtml(i)}</li>`).join('')}</ul>
      </details>` : ''}`;
  }

  return { render, calcularRisco, calcularTendencia, calcularConfianca, calcularPatrimonio, calcularFolego, aplicacoesSemDestino };
})();

console.log('✅ situacao-cliente.js carregado');
