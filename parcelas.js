/**
 * PARCELAS.JS — Compras parceladas e faturas do cartão de crédito
 * ================================================
 * Padrão: script global (IIFE `ParcelasModule`). Sem import/export.
 * Usado por: index.html e client.html. Depende de ui.js, seguranca.js e,
 * em tempo de uso, de CarteirasModule, DashboardModule e DatabaseModule.
 *
 * COMO UMA COMPRA PARCELADA É GUARDADA:
 * cada parcela é um lançamento próprio em `transacoes`, ligado aos outros por
 * `parcelamento_id` (com `parcela_num`, `parcela_total` e `data_compra`).
 * A data da parcela (`data_competencia`) é o VENCIMENTO da fatura em que ela cai.
 * R$ 400 em 4x = quatro lançamentos de R$ 100, um por mês. Todos entram juntos
 * num único INSERT: ou entram todos, ou nenhum.
 *
 * FATURA DE CADA LANÇAMENTO DO CARTÃO (identificada pelo mês em que vence):
 *   parcela        → mês da data dela;
 *   compra à vista → calculada pelo dia da compra e pelo fechamento do cartão.
 *
 * PAGAR A FATURA é uma transferência da conta para o cartão: o gasto já foi
 * contado na compra, então o pagamento não pode contar de novo. Os pagamentos
 * abatem as faturas da mais antiga para a mais nova.
 */

const ParcelasModule = (() => {
    const MAX_PARCELAS = 48;
    const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

    const el   = (id) => document.getElementById(id);
    const esc  = (t) => escaparHtml(t);
    const fmt  = (v) => UIModule.formatCurrency(v);
    const pad  = (n) => String(n).padStart(2, '0');
    const centavos = (v) => Math.round((parseFloat(v) || 0) * 100);
    const dataBR   = (iso) => String(iso || '').slice(0, 10).split('-').reverse().join('/');

    const ehCartao  = (c) => c?.tipo === 'cartao_credito';
    const ehParcela = (t) => !!t?.parcelamento_id;

    // ── Contas (sem tela e sem banco) ───────────────────────────
    /** 100 em 3x → [33.34, 33.33, 33.33]: a soma fecha sempre com o total. */
    function dividirValor(total, n) {
        const c = centavos(total);
        const base = Math.floor(c / n);
        const sobra = c - base * n;
        return Array.from({ length: n }, (_, i) => (base + (i < sobra ? 1 : 0)) / 100);
    }

    /** '2026-12' + 1 → '2027-01' */
    function somarMeses(chave, n) {
        const [ano, mes] = chave.split('-').map(Number);
        const d = new Date(ano, mes - 1 + n, 1);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    }

    /** Dia dentro do mês, sem estourar: dia 31 em fevereiro vira 28 ou 29. */
    function diaNoMes(chave, dia) {
        const [ano, mes] = chave.split('-').map(Number);
        return Math.min(dia, new Date(ano, mes, 0).getDate());
    }

    const vencimento = (cartao, chave) => `${chave}-${pad(diaNoMes(chave, cartao.dia_vencimento))}`;

    /** Fatura de uma compra à vista. Compra no dia do fechamento já vai para a próxima. */
    function faturaDaCompra(cartao, dataISO) {
        const mes = dataISO.slice(0, 7);
        const dia = Number(dataISO.slice(8, 10));
        const fecha = dia >= diaNoMes(mes, cartao.dia_fechamento) ? somarMeses(mes, 1) : mes;
        return cartao.dia_vencimento > cartao.dia_fechamento ? fecha : somarMeses(fecha, 1);
    }

    const faturaDe = (cartao, t) => ehParcela(t)
        ? t.data_competencia.slice(0, 7)
        : faturaDaCompra(cartao, t.data_competencia.slice(0, 10));

    /** Primeiro vencimento a partir da data (fatura que estava aberta ao cadastrar o cartão). */
    function proximoVencimento(cartao, dataISO) {
        const mes = dataISO.slice(0, 7);
        return vencimento(cartao, mes) >= dataISO.slice(0, 10) ? mes : somarMeses(mes, 1);
    }

    /**
     * Faturas do cartão, da mais antiga para a mais nova:
     * [{ chave, vencimento, total, pago, restante, itens }].
     * Usa o mesmo recorte de v_carteiras_saldo, para a soma do que falta bater
     * com o saldo do cartão.
     */
    function calcularFaturas(cartao, transacoes) {
        const mapa = new Map();
        const fatura = (chave) => {
            if (!mapa.has(chave)) mapa.set(chave, { chave, vencimento: vencimento(cartao, chave), total: 0, pago: 0, itens: [] });
            return mapa.get(chave);
        };
        const inicio = String(cartao.data_saldo_inicial).slice(0, 10);
        const saldoInicial = centavos(cartao.saldo_inicial);
        let creditos = Math.max(0, saldoInicial);

        if (saldoInicial < 0) {
            const f = fatura(proximoVencimento(cartao, inicio));
            f.total += -saldoInicial;
            f.itens.push({ inicial: true, valor: -saldoInicial / 100 });
        }
        (transacoes || []).forEach(t => {
            if (t.carteira_id !== cartao.id || !t.data_competencia) return;
            if ((t.status || 'efetivado') !== 'efetivado' || t.data_competencia < inicio) return;
            const valor = Math.abs(centavos(t.valor));
            if (t.tipo === 'receita') { creditos += valor; return; } // pagamento ou estorno
            const f = fatura(faturaDe(cartao, t));
            f.total += valor;
            f.itens.push({ transacao: t, valor: valor / 100 });
        });

        return [...mapa.values()].sort((a, b) => a.chave.localeCompare(b.chave)).map(f => {
            const pago = Math.min(creditos, f.total);
            creditos -= pago;
            return { ...f, total: f.total / 100, pago: pago / 100, restante: (f.total - pago) / 100 };
        });
    }

    /** O que o card do cartão mostra: a fatura mais antiga que ainda falta pagar. */
    function resumoDoCartao(cartao, transacoes, hoje = getDataDeHojeFormatoInput()) {
        const faturas = calcularFaturas(cartao, transacoes);
        const atual = faturas.find(f => f.restante > 0) || null;
        return { faturas, atual, vencida: !!atual && atual.vencimento < hoje };
    }

    function nomeDaFatura(chave) {
        const [ano, mes] = chave.split('-').map(Number);
        return `${MESES[mes - 1]} de ${ano}`;
    }

    /** Lançamentos prontos para gravar, um por parcela. `base` traz os campos comuns. */
    function montarParcelas({ base, cartao, total, parcelas, primeiraFatura, dataCompra }) {
        const parcelamentoId = crypto.randomUUID();
        return dividirValor(total, parcelas).map((valor, i) => ({
            ...base,
            valor,
            data_competencia: vencimento(cartao, somarMeses(primeiraFatura, i)),
            parcelamento_id:  parcelamentoId,
            parcela_num:      i + 1,
            parcela_total:    parcelas,
            data_compra:      dataCompra
        }));
    }

    // ── Formulário "Registrar Transação" ────────────────────────
    const cartaoEscolhido = () => {
        const id = el('transCarteira')?.value;
        const c = id && typeof CarteirasModule !== 'undefined' ? CarteirasModule.getCarteiras().find(x => x.id === id) : null;
        return ehCartao(c) ? c : null;
    };

    function atualizarFormulario() {
        atualizarCampoDeParcelas();
        atualizarCampoDeData();
        if (typeof atualizarDestinoDoAporte === 'function') atualizarDestinoDoAporte();
        if (typeof GuiaLancamentoModule !== 'undefined') GuiaLancamentoModule.aoMudarFormulario();
    }

    /** Mostra o campo de parcelas só para compra no cartão e refaz os textos. */
    function atualizarCampoDeParcelas() {
        const wrapper = el('transParcelasWrapper');
        if (!wrapper) return;

        const cartao = cartaoEscolhido();
        const categoria = typeof categoriasDoFormulario !== 'undefined'
            ? categoriasDoFormulario.find(c => c.id === el('transCategory')?.value) : null;
        const ehReceita = categoria?.tipo === 'receita';
        const semCompra = ehReceita || ['investimento', 'transferencia'].includes(categoria?.grupo);
        const mostrar = !!cartao && !ehReceita;
        wrapper.classList.toggle('hidden', !mostrar);
        el('transParcelarAtalho').classList.toggle('hidden', !!cartao || semCompra || !CarteirasModule.estaDisponivel());

        const selParcelas = el('transParcelas');
        if (!mostrar) selParcelas.value = '1';
        const n     = Number(selParcelas.value) || 1;
        const total = parseFloat(el('transValue').value) || 0;

        [...selParcelas.options].forEach(o => {
            const qtd = Number(o.value);
            o.textContent = qtd === 1 ? 'À vista (1x)' : `${qtd}x${total > 0 ? ` de ${fmt(dividirValor(total, qtd)[qtd - 1])}` : ''}`;
        });
        UIModule.setText('transValueLabel', n > 1 ? 'Valor total da compra (R$)' : 'Valor (R$)');

        const linhaFatura = el('transPrimeiraFaturaWrapper');
        linhaFatura.classList.toggle('hidden', n < 2);
        const data = el('transDate').value;
        if (n < 2 || !data) { UIModule.setText('transParcelasResumo', ''); return; }

        // Sugere a fatura em que a compra cai; a pessoa pode trocar
        const selFatura = el('transPrimeiraFatura');
        const sugerida = faturaDaCompra(cartao, data);
        const contexto = `${cartao.id}|${data}|${cartao.dia_fechamento}|${cartao.dia_vencimento}`;
        if (selFatura.dataset.contexto !== contexto) {
            selFatura.dataset.contexto = contexto;
            selFatura.innerHTML = [0, 1, 2].map(i => {
                const chave = somarMeses(sugerida, i);
                return `<option value="${chave}">${nomeDaFatura(chave)} (vence ${dataBR(vencimento(cartao, chave))})</option>`;
            }).join('');
        }

        if (total <= 0) { UIModule.setText('transParcelasResumo', 'Digite o valor total da compra.'); return; }
        const valores = dividirValor(total, n);
        const ultima  = somarMeses(selFatura.value, n - 1);
        const texto   = valores[0] === valores[n - 1]
            ? `${n} parcelas de ${fmt(valores[0])}`
            : `${n} parcelas: as primeiras de ${fmt(valores[0])} e as outras de ${fmt(valores[n - 1])}`;
        UIModule.setText('transParcelasResumo', `${texto}, de ${nomeDaFatura(selFatura.value)} a ${nomeDaFatura(ultima)}.`);
    }

    /**
     * Atalho "Comprou parcelado?": escolhe o cartão e mostra "Em quantas vezes?".
     * Sem cartão, abre o cadastro. Com vários, abre a lista para a pessoa conferir qual foi.
     */
    function abrirParcelamento() {
        const cartoes = CarteirasModule.getCarteiras().filter(c => ehCartao(c) && c.ativa);
        if (!cartoes.length) { CarteirasModule.abrirNovoCartao('', 'transCarteira'); return; }
        const select = el('transCarteira');
        select.value = cartoes[0].id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        CampoBuscaModule.sincronizar('transCarteira');
        if (cartoes.length > 1) {
            CampoBuscaModule.focar('transCarteira');
            el('transCarteiraBusca').click();
        } else el('transParcelas').focus();
    }

    /** Parcelamento escolhido no formulário, ou null se for à vista. */
    function lerFormulario() {
        const cartao   = cartaoEscolhido();
        const parcelas = Number(el('transParcelas')?.value) || 1;
        if (!cartao || parcelas < 2 || el('transParcelasWrapper').classList.contains('hidden')) return null;
        return { cartao, parcelas, primeiraFatura: el('transPrimeiraFatura').value };
    }

    /**
     * Pagar a fatura com uma categoria de gasto, tendo o cartão cadastrado, contaria
     * a mesma compra duas vezes. Devolve true se for para seguir mesmo assim.
     */
    function confirmarGastoComFatura(nomesDeCategoria, carteiraId) {
        if (typeof CarteirasModule === 'undefined') return true;
        const carteiras = CarteirasModule.getCarteiras();
        const cartoes = carteiras.filter(c => ehCartao(c) && c.ativa);
        if (!cartoes.length || ehCartao(carteiras.find(c => c.id === carteiraId))) return true;
        const qtd = nomesDeCategoria.filter(n => /fatura|^cart[aã]o\b/i.test(n || '')).length;
        if (!qtd) return true;
        return confirm(`${qtd === 1 ? 'Isto parece' : `${qtd} lançamentos parecem`} pagamento da fatura do cartão.\n\n`
            + `As compras lançadas em “${cartoes[0].nome}” já contam como gasto. Se você registrar o pagamento como gasto, o mesmo dinheiro conta duas vezes. `
            + `Prefira o botão “Pagar fatura”, no cartão.\n\nRegistrar como gasto mesmo assim?`);
    }

    // ── Editar e excluir ────────────────────────────────────────
    /** "Parcela 2 de 4 · compra de 22/12/2026" ('' se não for parcela). */
    function rotulo(t) {
        if (!ehParcela(t)) return '';
        return `Parcela ${t.parcela_num} de ${t.parcela_total}${t.data_compra ? ` · compra de ${dataBR(t.data_compra)}` : ''}`;
    }

    function avisoNaEdicao(t) {
        const aviso = el('editTransParcelaAviso');
        if (!aviso) return;
        aviso.classList.toggle('hidden', !ehParcela(t));
        aviso.textContent = ehParcela(t)
            ? `💳 ${rotulo(t)}. Descrição, categoria e carteira valem para todas as parcelas. Valor e data mudam só esta.`
            : '';
    }

    /** Campos que pertencem à compra: mudam em todas as parcelas de uma vez. */
    async function atualizarCompra(parcelamentoId, campos) {
        const { data, error } = await supabaseClient.from('transacoes')
            .update(campos).eq('parcelamento_id', parcelamentoId).select('id');
        if (error) throw error;
        if (!data?.length) throw new Error('Não foi possível atualizar as parcelas (sem permissão).');
    }

    /** alcance: 'esta' | 'proximas' (esta e as seguintes) | 'todas' */
    async function excluirParcelas(t, alcance) {
        let q = supabaseClient.from('transacoes').delete();
        if (alcance === 'esta') q = q.eq('id', t.id);
        else {
            q = q.eq('parcelamento_id', t.parcelamento_id);
            if (alcance === 'proximas') q = q.gte('parcela_num', t.parcela_num);
        }
        const { data, error } = await q.select('id');
        if (error) throw error;
        if (!data?.length) throw new Error('Nada foi excluído. Atualize a página e tente de novo.');
        return data.length;
    }

    function abrirExclusao(t, aoConcluir) {
        el('modalExcluirParcela')?.remove();
        const resto = t.parcela_total - t.parcela_num;
        const modal = document.createElement('div');
        modal.id = 'modalExcluirParcela';
        modal.className = 'modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'exclParcelaTitulo');
        modal.innerHTML = `
            <div class="modal__content" style="max-width:440px;">
                <header class="modal__header">
                    <h2 id="exclParcelaTitulo">🗑️ Excluir compra parcelada</h2>
                    <button type="button" class="modal__close-btn" data-alcance="" aria-label="Fechar">✕</button>
                </header>
                <div class="modal__body">
                    <p class="cart-dica">“${esc(t.descricao || nomeNaTela(t.categorias) || 'Compra')}”, parcela ${t.parcela_num} de ${t.parcela_total}. O que você quer excluir? Isso não pode ser desfeito.</p>
                    <div class="parc-opcoes">
                        <button type="button" class="btn btn--logout" data-alcance="todas">A compra inteira</button>
                        ${resto > 0 && t.parcela_num > 1 ? '<button type="button" class="btn btn--secondary" data-alcance="proximas">Esta parcela e as próximas</button>' : ''}
                        <button type="button" class="btn btn--secondary" data-alcance="esta">Só esta parcela</button>
                    </div>
                </div>
            </div>`;
        const fechar = () => { modal.remove(); document.removeEventListener('keydown', aoTeclar); };
        const aoTeclar = (e) => { if (e.key === 'Escape') fechar(); };
        document.addEventListener('keydown', aoTeclar);

        modal.addEventListener('click', async (e) => {
            if (e.target === modal) { fechar(); return; }
            const botao = e.target.closest('[data-alcance]');
            if (!botao) return;
            if (!botao.dataset.alcance) { fechar(); return; }
            modal.querySelectorAll('button').forEach(b => { b.disabled = true; });
            try {
                const qtd = await excluirParcelas(t, botao.dataset.alcance);
                fechar();
                UIModule.showSuccess(qtd === 1 ? 'Parcela excluída!' : `${qtd} parcelas excluídas!`);
                aoConcluir?.();
                await loadClientDashboard();
            } catch (error) {
                modal.querySelectorAll('button').forEach(b => { b.disabled = false; });
                UIModule.showError(error.message || 'Erro ao excluir a parcela');
            }
        });
        document.body.appendChild(modal);
        modal.querySelector('[data-alcance="esta"]').focus();
    }

    // ── Lista de faturas (menu ⋮ do cartão) ─────────────────────
    function faturasHtml(cartao, transacoes) {
        const { faturas, atual } = resumoDoCartao(cartao, transacoes);
        if (!faturas.length) return '<p class="empty-state">Nenhuma compra neste cartão ainda.</p>';
        const abertas = faturas.filter(f => f.restante > 0);
        const pagas   = faturas.filter(f => f.restante <= 0).reverse();

        const bloco = (f) => `
            <details class="parc-fatura" ${f === atual ? 'open' : ''}>
                <summary>
                    <span><strong>${esc(nomeDaFatura(f.chave))}</strong><small>vence ${dataBR(f.vencimento)}</small></span>
                    <span class="parc-fatura__valor">${f.restante > 0 ? fmt(f.restante) : '✓ Paga'}${f.pago > 0 && f.restante > 0 ? `<small>de ${fmt(f.total)}</small>` : ''}</span>
                </summary>
                <ul>${f.itens.map(i => `
                    <li><span>${i.inicial ? 'Fatura que já estava aberta' : esc(i.transacao.descricao || nomeNaTela(i.transacao.categorias) || 'Compra')}
                        ${ehParcela(i.transacao) ? `<em>${i.transacao.parcela_num}/${i.transacao.parcela_total}</em>` : ''}</span>
                        <span>${fmt(i.valor)}</span></li>`).join('')}</ul>
            </details>`;
        return `${abertas.map(bloco).join('') || '<p class="cart-dica">🎉 Nenhuma fatura em aberto.</p>'}
            ${pagas.length ? `<p class="parc-titulo">Já pagas</p>${pagas.map(bloco).join('')}` : ''}`;
    }

    // ── Ligações do formulário ──────────────────────────────────
    function init() {
        const sel = el('transParcelas');
        if (!sel) return;
        sel.innerHTML = Array.from({ length: MAX_PARCELAS }, (_, i) => `<option value="${i + 1}">${i + 1}x</option>`).join('');
        ['transParcelas', 'transCarteira', 'transDate', 'transPrimeiraFatura'].forEach(id => el(id)?.addEventListener('change', atualizarFormulario));
        el('transValue')?.addEventListener('input', atualizarFormulario);
        atualizarFormulario();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    return {
        dividirValor, somarMeses, vencimento, faturaDaCompra, calcularFaturas, resumoDoCartao, nomeDaFatura, montarParcelas,
        ehCartao, ehParcela, rotulo, dataBR,
        atualizarFormulario, abrirParcelamento, lerFormulario, confirmarGastoComFatura,
        avisoNaEdicao, atualizarCompra, abrirExclusao, faturasHtml
    };
})();

console.log('✅ parcelas.js carregado');
