/**
 * DASHBOARD.JS - LÓGICA DO DASHBOARD
 * ================================================
 * ATUALIZAÇÃO — CAIXINHAS/METAS (ALOCAÇÃO DE SALDO):
 * A matemática do saldo NÃO mudou — ela já estava correta. Despesas de
 * categoria 'investimento' (Aporte em Investimentos, Previdência
 * Privada, Reserva de Emergência) já eram do tipo 'despesa' e já
 * entravam em totalDespesas, então o dinheiro alocado a elas já era
 * subtraído do saldo. O que estava faltando era o VÍNCULO entre essa
 * despesa e uma Meta específica (ver transacoes.meta_id e os triggers
 * `trg_validar_meta_id`/`trg_sync_valor_economizado_meta` no banco,
 * mais o seletor "Vincular a uma Meta" em app.js) — isso é o que agora
 * mantém `metas.valor_economizado` sincronizado automaticamente.
 *
 * ATUALIZAÇÃO — APORTE NÃO É GASTO:
 * No banco o aporte continua com tipo 'despesa' (o dinheiro sai da
 * carteira), mas na tela ele é dinheiro GUARDADO: fica fora de
 * totalDespesas e de "Maiores Gastos", e não é descontado do
 * "Sobrou": saldoDisponivel = receitas − despesas. Só fica negativo
 * quando a pessoa gastou mais do que recebeu.
 *
 * ATUALIZAÇÃO — GRUPOS 'divida' E 'transferencia':
 *   - 'divida' (Dívidas e Financiamentos): despesa real, dinheiro que
 *     sai de verdade do controle da pessoa — continua contando em
 *     totalDespesas/saldo normalmente. A diferença é só de EXIBIÇÃO:
 *     ganha um bucket próprio (custoDivida), isolado de
 *     custoDeSobrevivencia/custoDeVida, para não distorcer essas duas
 *     métricas com pagamento de empréstimo/financiamento.
 *   - 'transferencia' (Transferências Internas): dinheiro que só MUDOU
 *     DE LUGAR entre contas da mesma pessoa — não é receita nem
 *     despesa de verdade. Fica de FORA do totalReceitas/totalDespesas/
 *     saldoDisponivel por completo (soma à parte, em
 *     totalTransferencias, só para efeito informativo).
 *
 * ATUALIZAÇÃO — DASHBOARD FILTRÁVEL POR PERÍODO:
 * Antes, o "Resumo do Mês"/"Análise Financeira" sempre somava TODAS as
 * transações do cliente desde o início (apesar do título dizer "do
 * Mês"). Agora load()/renderClientDashboard() aceitam um `filtro`
 * opcional ({ dataInicio, dataFim }, mesmo formato usado pelo filtro
 * do Histórico em app.js) — os totais/BI passam a refletir só o
 * período escolhido no novo seletor acima do Resumo (ver
 * initDashboardFilters()/getFiltroDashboardAtual() em app.js). Sem
 * filtro (dataInicio/dataFim ausentes), o comportamento é idêntico ao
 * anterior — todas as transações.
 *
 * ATUALIZAÇÃO — MOEDA NO PADRÃO BRASILEIRO:
 * Todo valor monetário exibido agora passa por
 * `UIModule.formatCurrency()` (separador de milhar "." e decimal ",",
 * ex: "R$ 150.132.456,00") em vez de `R$ ${valor.toFixed(2)}`
 * ("R$ 150132456.00").
 */

const DashboardModule = (() => {
    let cachedData = null;

    // Ícone por categoria — comparação simples por palavra-chave no
    // nome da categoria. Puramente decorativo (não afeta nenhum
    // cálculo); usado só pelos cartões de "Maiores Gastos" abaixo.
    const ICONES_CATEGORIA = [
        [/mercado|supermercado|feira|a[çc]ougue|hortifruti|sacol[aã]o/i, '🛒'],
        [/aluguel|condom[ií]nio|iptu|financiamento imobili[aá]rio|moradia/i, '🏠'],
        [/luz|energia/i, '💡'],
        [/[aá]gua|esgoto/i, '🚿'],
        [/g[aá]s\b|botij[aã]o/i, '🔥'],
        [/internet|wifi|banda larga|telefonia/i, '📶'],
        [/combust[ií]vel|gasolina|posto|uber|99\b|[oô]nibus|metr[oô]|transporte/i, '🚗'],
        [/oficina|mec[aâ]nico|pneu|revis[aã]o do carro|ipva|seguro (do carro|auto)/i, '🔧'],
        [/farm[aá]cia|rem[eé]dio|medicamento|plano de sa[uú]de|m[eé]dico|dentista|consulta|exame|sa[uú]de/i, '💊'],
        [/restaurante|delivery|ifood|rappi|lanche|bar\b|cafe|padaria/i, '🍔'],
        [/streaming|netflix|spotify|assinatura/i, '🎬'],
        [/viagem|hotel|passagem|airbnb/i, '✈️'],
        [/academia|personal|crossfit|pilates/i, '💪'],
        [/cinema|show|teatro|balada|festa/i, '🎉'],
        [/roupa|sapato|t[eê]nis|cal[çc]ado|moda|bolsa/i, '👕'],
        [/celular|smartphone|eletr[oô]nico|notebook|gadget|computador/i, '📱'],
        [/sal[aã]o|beleza|manicure|pedicure|est[eé]tica|cabelo/i, '💅'],
        [/escola|faculdade|curso|mensalidade|educa[çc][aã]o|livro/i, '📚'],
        [/pet\b|veterin[aá]rio|ra[çc][aã]o/i, '🐾'],
        [/investimento|aporte|reserva|previd[eê]ncia|poupan[çc]a/i, '💰'],
        [/d[íi]vida|financiamento|empr[eé]stimo|fatura|cart[aã]o de cr[eé]dito/i, '💳'],
        [/doa[çc][aã]o|d[íi]zimo|oferta|caridade|presente/i, '🎁'],
    ];

    function iconeParaCategoria(nome) {
        const alvo = (nome || '').toLowerCase();
        for (const [regex, icone] of ICONES_CATEGORIA) {
            if (regex.test(alvo)) return icone;
        }
        return '🧩';
    }

    /**
     * Em qual cartão de "Para onde foi o dinheiro" o lançamento entra, ou
     * null (renda e transferência). É a mesma regra para o valor do cartão e
     * para a lista que ele abre: os dois têm sempre de bater.
     */
    const cartaoDoLancamento = (t) => {
        const grupo = t.categorias?.grupo;
        if (grupo === 'transferencia' || t.tipo === 'receita') return null;
        return ['essencial', 'divida', 'investimento'].includes(grupo) ? grupo : 'estilo_de_vida';
    };

    const calculateMetrics = (transactions) => {
        const metrics = {
            custoDeSobrevivencia: 0,
            custoDeVida:          0,
            custoDivida:          0, // categorias.grupo === 'divida' — empréstimos/financiamentos, isolado
            aportesInvestimento:  0, // categorias.grupo === 'investimento' — dinheiro já protegido/alocado
            totalTransferencias:  0, // categorias.grupo === 'transferencia' — NÃO entra em receita/despesa/saldo
            rendaPassiva:         0, // categorias não distingue ativa/passiva hoje — fica sempre 0 (ver nota abaixo)
            rendaAtiva:           0,
            totalReceitas:        0,
            totalDespesas:        0, // essencial + estilo_de_vida + divida (aporte e transferencia NUNCA entram aqui)
            saldo:                0, // ALIAS de saldoDisponivel — mantido para não quebrar quem já lê `.saldo`
            saldoDisponivel:      0, // = totalReceitas - totalDespesas (o que foi guardado não é descontado)
            totalAlocado:         0, // ALIAS de aportesInvestimento — nome explícito p/ exibição no dashboard
            cobertura:            0
        };

        // NOTA: a tabela `categorias` (correta, com RLS liberado pro
        // cliente) usa um único campo `grupo` para receitas: todas as
        // categorias de receita hoje vêm marcadas como 'renda', sem
        // separar renda ativa de passiva (diferente da extinta
        // `plano_de_contas`, que tinha `tipo_renda`). Por isso toda
        // receita entra como rendaAtiva; rendaPassiva fica em 0 até
        // que exista uma forma de marcar isso em `categorias`.
        transactions.forEach(t => {
            const valor = parseFloat(t.valor || 0);
            const grupo = t.categorias?.grupo;

            // Transferência interna: dinheiro só mudou de lugar — não é
            // receita nem despesa de verdade. Registrada à parte, fora
            // do cálculo de saldo, para não inflar nem distorcer nada
            // (independe do tipo ser 'receita' ou 'despesa').
            if (grupo === 'transferencia') {
                metrics.totalTransferencias += valor;
                return;
            }

            if (t.tipo === 'receita') {
                metrics.totalReceitas += valor;
                metrics.rendaAtiva    += valor;
                return;
            }

            const cartao = cartaoDoLancamento(t);
            if (cartao === 'investimento') {
                metrics.aportesInvestimento += valor; // guardado, não gasto
            } else {
                metrics.totalDespesas += valor;
                if (cartao === 'essencial') {
                    metrics.custoDeSobrevivencia += valor;
                } else if (cartao === 'divida') {
                    metrics.custoDivida += valor;
                } else {
                    metrics.custoDeVida += valor;
                }
            }
        });

        // saldoDisponivel = o que entrou menos o que foi gasto (fora
        // transferências — ver return acima). O que foi guardado continua
        // sendo da pessoa: descontar deixava o "Sobrou" negativo sem gasto.
        metrics.saldoDisponivel = metrics.totalReceitas - metrics.totalDespesas;
        metrics.saldo           = metrics.saldoDisponivel; // alias retrocompatível
        metrics.totalAlocado    = metrics.aportesInvestimento; // alias com nome explícito

        if (metrics.custoDeSobrevivencia > 0) {
            metrics.cobertura = (metrics.rendaPassiva / metrics.custoDeSobrevivencia) * 100;
        }

        return metrics;
    };

    const getCategoryBreakdown = (transactions) => {
        const breakdown = {};

        transactions
            .filter(t => t.tipo === 'despesa' && !['transferencia', 'investimento'].includes(t.categorias?.grupo))
            .forEach(t => {
                const category = t.categorias?.nome || 'Sem Categoria';
                breakdown[category] = (breakdown[category] || 0) + parseFloat(t.valor || 0);
            });

        return Object.entries(breakdown)
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 10);
    };

    /**
     * Filtra transações por `data_competencia` dentro do intervalo
     * [dataInicio, dataFim] (ambos opcionais, formato 'YYYY-MM-DD').
     * Sem filtro (objeto vazio/undefined), retorna a lista inteira —
     * é isso que preserva o comportamento antigo (dashboard sem
     * período nenhum aplicado) quando ninguém mexeu no seletor novo.
     */
    const filterByPeriod = (transactions, filtro = {}) => {
        if (!filtro || (!filtro.dataInicio && !filtro.dataFim)) return transactions;
        return transactions.filter(t => {
            if (!t.data_competencia) return false;
            if (filtro.dataInicio && t.data_competencia < filtro.dataInicio) return false;
            if (filtro.dataFim && t.data_competencia > filtro.dataFim) return false;
            return true;
        });
    };

    /**
     * "🏆 Maiores Gastos do Período" — cartões com ícone por categoria.
     * Reaproveita getCategoryBreakdown(), que já vem ordenado. Só
     * renderiza se o HTML tiver o container (#dashTopGastosGrid) —
     * senão não faz nada, sem lançar erro (permite que este módulo
     * continue funcionando em qualquer página que não tenha esse bloco).
     */
    function renderMaioresGastos(categories, totalReceitas) {
        const container = document.getElementById('dashTopGastosGrid');
        if (!container) return;

        const top5 = categories.slice(0, 5);

        if (!top5.length) {
            container.innerHTML = '<p class="empty-state">Nenhum gasto lançado neste período ainda.</p>';
            return;
        }

        container.innerHTML = top5.map(cat => {
            const percentual = totalReceitas > 0 ? (cat.value / totalReceitas) * 100 : null;
            return `
                <div class="gasto-icon-card">
                    <span class="gasto-icon-card__icone">${iconeParaCategoria(cat.name)}</span>
                    <div class="gasto-icon-card__corpo">
                        <span class="gasto-icon-card__nome">${escaparHtml(cat.name)}</span>
                        <span class="gasto-icon-card__valor">${UIModule.formatCurrency(cat.value)}</span>
                        ${percentual !== null ? `<span class="gasto-icon-card__percentual">${percentual.toFixed(1)}% do que entrou</span>` : ''}
                    </div>
                </div>
            `;
        }).join('');
    }

    // ── Lançamentos de cada cartão ("Para onde foi o dinheiro") ──

    const TITULO_DO_CARTAO = {
        essencial:      '🏠 Contas obrigatórias',
        estilo_de_vida: '🎯 Lazer, delivery e compras',
        investimento:   '💰 Guardado e investido',
        divida:         '💳 Parcelas e dívidas'
    };

    // Até aqui a lista cabe inteira na tela; acima disso as categorias nascem fechadas.
    const MAX_LANCAMENTOS_ABERTOS = 8;

    /** Conta de onde saiu; no dinheiro guardado, também para onde foi. */
    function carteirasDoLancamento(t) {
        const origem = CarteirasModule.nomeDaCarteira(t.carteira_id);
        const entrada = cartaoDoLancamento(t) === 'investimento' && t.transferencia_id
            ? cachedData.todasTransacoes.find(o => o.transferencia_id === t.transferencia_id && o.id !== t.id)
            : null;
        return [origem, CarteirasModule.nomeDaCarteira(entrada?.carteira_id)].filter(Boolean).join(' → ');
    }

    function linhaDoDetalhe(t) {
        const data = t.data_competencia ? t.data_competencia.split('-').reverse().join('/') : '';
        const parcela = ParcelasModule.rotulo(t);
        const apoio = [data, carteirasDoLancamento(t), parcela && `💳 ${parcela}`].filter(Boolean).join(' · ');
        return `
            <li class="detalhe-linha">
                <span class="detalhe-linha__texto">
                    <span class="detalhe-linha__nome">${escaparHtml(t.descricao || nomeNaTela(t.categorias) || 'Sem descrição')}</span>
                    <span class="detalhe-linha__apoio">${escaparHtml(apoio)}</span>
                </span>
                <span class="detalhe-linha__valor">${UIModule.formatCurrency(t.valor)}</span>
            </li>`;
    }

    /** Abre os lançamentos que formam o valor de um cartão, por categoria, da maior para a menor. */
    function abrirDetalhe(cartao) {
        if (!cachedData) return; // o painel ainda está carregando
        const lista = cachedData.transactions.filter(t => cartaoDoLancamento(t) === cartao);
        const soma  = (itens) => itens.reduce((total, t) => total + parseFloat(t.valor || 0), 0);

        const porCategoria = new Map();
        lista.forEach(t => {
            const chave = t.categorias?.id ?? '';
            if (!porCategoria.has(chave)) porCategoria.set(chave, []);
            porCategoria.get(chave).push(t);
        });
        const categorias = [...porCategoria.values()]
            .map(itens => ({ nome: nomeNaTela(itens[0].categorias) || 'Sem categoria', icone: iconeParaCategoria(itens[0].categorias?.nome), itens, total: soma(itens) }))
            .sort((a, b) => b.total - a.total);
        const abertas = categorias.length === 1 || lista.length <= MAX_LANCAMENTOS_ABERTOS;

        const filtrado = Object.keys(getFiltroDashboardAtual()).length > 0;
        const periodo  = filtrado ? document.getElementById('dashPeriodoInfo').textContent : 'Tudo';

        UIModule.setText('detalheGrupoTitulo', TITULO_DO_CARTAO[cartao]);
        UIModule.setHTML('detalheGrupoConteudo', !lista.length
            ? `<p class="empty-state">Nenhum lançamento aqui neste período (${escaparHtml(periodo)}).</p>`
            : `
            <p class="detalhe-total">
                <strong>${UIModule.formatCurrency(soma(lista))}</strong>
                <span>${escaparHtml(periodo)} · ${lista.length} ${lista.length === 1 ? 'lançamento' : 'lançamentos'}</span>
            </p>
            ${categorias.map(c => `
            <details class="gami-abre detalhe-categoria"${abertas ? ' open' : ''}>
                <summary>
                    <span class="detalhe-categoria__nome">${c.icone} ${escaparHtml(c.nome)}</span>
                    <span class="detalhe-categoria__total">${UIModule.formatCurrency(c.total)}</span>
                </summary>
                <ul class="detalhe-lista">${c.itens.map(linhaDoDetalhe).join('')}</ul>
            </details>`).join('')}`);

        UIModule.openModal('detalheGrupoModal');
        document.querySelector('#detalheGrupoModal .modal__content').scrollTop = 0;
    }

    /**
     * CTA "🎯 Definir Meta de Gastos" — só aparece se o cliente ainda
     * não tem nenhuma meta cadastrada. Só age se o HTML tiver o bloco
     * (#dashMetaCta).
     */
    async function renderCtaMeta(metasPedidas) {
        const bloco = document.getElementById('dashMetaCta');
        if (!bloco) return;

        try {
            const metas = await metasPedidas;
            bloco.classList.toggle('hidden', !!(metas && metas.length));
        } catch (_) {
            bloco.classList.add('hidden');
        }
    }

    return {
        async load(clientId, filtro = {}, leitura = {}) {
            try {
                const todasTransacoes = await (leitura.transacoes || DatabaseModule.getTransactionsByClient(clientId));
                const transactions    = filterByPeriod(todasTransacoes, filtro);

                cachedData = {
                    metrics: calculateMetrics(transactions),
                    categories: getCategoryBreakdown(transactions),
                    transactions,
                    todasTransacoes // mantém a lista completa disponível (ex: outros módulos que não usam filtro)
                };
                return cachedData;
            } catch (error) {
                console.error('❌ Erro ao carregar dashboard:', error);
                throw error;
            }
        },

        /** `leitura`: consultas já em andamento ({ transacoes, metas }), para não repetir. Ver lerPainel (app.js). */
        async renderClientDashboard(clientId, filtro = {}, leitura = {}) {
            try {
                const data = await this.load(clientId, filtro, leitura);
                const m = data.metrics;

                UIModule.setText('totalReceitas', UIModule.formatCurrency(m.totalReceitas));
                UIModule.setText('totalDespesas', UIModule.formatCurrency(m.totalDespesas));
                UIModule.setText('saldo', UIModule.formatCurrency(m.saldoDisponivel));

                // Subtexto opcional sob o "Sobrou", mostrando quanto foi
                // guardado em metas/investimentos, sem descontar — só aparece se
                // o elemento existir no HTML (ver client.html/index.html,
                // classe .bi-detail reaproveitada dentro do resume-item
                // do saldo). Não quebra nada se o elemento não existir.
                UIModule.setText('saldoAlocadoDetalhe',
                    m.totalAlocado > 0 ? `você guardou ${UIModule.formatCurrency(m.totalAlocado)}` : '');

                UIModule.setText('biSurvivalCost', UIModule.formatCurrency(m.custoDeSobrevivencia));
                UIModule.setText('biLifestyleCost', UIModule.formatCurrency(m.custoDeVida));
                UIModule.setText('biInvestments', UIModule.formatCurrency(m.aportesInvestimento));
                UIModule.setText('biDebt', UIModule.formatCurrency(m.custoDivida));
                UIModule.setText('biPassiveIncome', UIModule.formatCurrency(m.rendaPassiva));
                UIModule.setText('biCoverage', `${m.cobertura.toFixed(1)}%`);

                // ── Blocos novos, cada um isolado do resto: uma falha aqui
                // nunca deve derrubar os KPIs que já renderizaram acima. ──
                try { renderMaioresGastos(data.categories, m.totalReceitas); }
                catch (e) { console.error('❌ renderMaioresGastos:', e); }

                try { await renderCtaMeta(leitura.metas || DatabaseModule.getMetasByClient(clientId)); }
                catch (e) { console.error('❌ renderCtaMeta:', e); }

                return data;
            } catch (error) {
                UIModule.showError('Erro ao carregar dashboard');
                throw error;
            }
        },

        abrirDetalhe,

        getData: () => cachedData
    };
})();

console.log('✅ dashboard.js carregado');
