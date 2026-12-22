/**
 * APORTES.JS — Guardar dinheiro (aporte) e resgatar, como transferência
 * ================================================
 * Padrão: script global (IIFE `AportesModule`). Sem import/export.
 * Usado por: index.html, client.html e admin.html. Depende de config.js
 * (supabaseClient), seguranca.js e campo-busca.js.
 *
 * A REGRA: investir é mudar o dinheiro de lugar, para outro banco ou para uma
 * caixinha do mesmo banco. O patrimônio total não cai.
 *
 * COMO FICA NO BANCO: duas linhas em `transacoes` com o mesmo transferencia_id.
 *   1) SAÍDA (o aporte): tipo 'despesa', categoria do grupo 'investimento',
 *      carteira de origem. É ela que conta em "Investido" e que enche a meta.
 *   2) ENTRADA (o espelho): tipo 'receita', categoria "Transferência entre
 *      Contas", carteira de destino. Não conta como renda em nenhuma tela.
 * O gatilho trg_fn_transferencia_espelho repete valor, data e descrição de uma
 * linha na outra e apaga as duas juntas. Trocar categoria ou destino é com
 * planejarEdicao().
 *
 * RESGATE: transferência comum da carteira de investimento para a conta.
 * Não é renda e não diminui o que já foi investido no período.
 *
 * APORTE SEM DESTINO: os lançados antes desta regra têm só a saída. Continuam
 * assim até alguém informar o destino na edição.
 *
 * API pública:
 *   ehAporte(t) / espelhoDe(t, lista) / aporteDoEspelho(t, lista)
 *   descricaoDeInvestimento(texto)      → "Aplicação RDB", "Resgate de caixinha"...
 *   carregarCarteiras(clienteId)        → carteiras do cliente (app ou painel do mentor)
 *   contaPrincipal(carteiras) / garantirOrigem(clienteId, carteiras)
 *   ligarCampo(selectId, obterContexto) → campo "Para onde foi o dinheiro?"
 *   preencher(selectId, opcoes)         → lista de destinos e sugestão
 *   montarPar(linha, destinoId, categorias) → [linha, outra ponta]
 *   garantirInicio(carteira, data)      → carteira sem saldo informado conta desde o aporte
 *   planejarEdicao(dados)               → { campos, depois }
 */

const AportesModule = (() => {
    const escolhidos = {}; // `selectId|origem` → destino que a pessoa escolheu
    const contextos  = {}; // selectId → () => { clienteId, carteiras, origemId, data, aoCriar }

    const el     = (id) => document.getElementById(id);
    const norm   = (t) => CampoBuscaModule.normalizar(t);
    const cartao = (c) => c?.tipo === 'cartao_credito';

    // ── Reconhecer ──────────────────────────────────────────────
    const ehAporte = (t) => t?.tipo === 'despesa' && t.categorias?.grupo === 'investimento';

    /** A outra linha da mesma transferência (null se não houver). */
    const espelhoDe = (t, lista) => (t?.transferencia_id
        && (lista || []).find(x => x.transferencia_id === t.transferencia_id && x.id !== t.id)) || null;

    /** `t` é a entrada de um aporte? Devolve o aporte, que é a linha a editar. */
    function aporteDoEspelho(t, lista) {
        const outra = ehAporte(t) ? null : espelhoDe(t, lista);
        return ehAporte(outra) ? outra : null;
    }

    /** Linha de extrato que é dinheiro indo para um investimento ou voltando dele. */
    const descricaoDeInvestimento = (texto) =>
        /^(aplicacao|resgate)\b|\b(aplicacao|resgate|dinheiro (guardado|resgatado|retirado))\b.*\b(rdb|cdb|caixinhas?|cofrinhos?|investimentos?|poupanca)\b/.test(norm(texto));

    // ── Carteiras ───────────────────────────────────────────────
    async function carregarCarteiras(clienteId) {
        if (typeof CarteirasModule !== 'undefined') return CarteirasModule.getCarteiras();
        const { data, error } = await supabaseClient.from('carteiras')
            .select('id, nome, instituicao, tipo, padrao, ativa, saldo_inicial_definido, data_saldo_inicial')
            .eq('client_id', clienteId)
            .order('padrao', { ascending: false })
            .order('created_at');
        if (error) throw error;
        return data || [];
    }

    /** Conta de onde o dinheiro sai quando ninguém escolheu (nunca cartão nem investimento). */
    function contaPrincipal(carteiras) {
        const contas = carteiras.filter(c => c.ativa && !cartao(c) && c.tipo !== 'investimento');
        return contas.find(c => c.padrao) || contas[0] || null;
    }

    /**
     * Cliente sem nenhuma conta: cria a principal, como o gatilho do banco faria.
     * Sem isso o banco usaria a própria carteira de investimento como origem.
     */
    async function garantirOrigem(clienteId, carteiras, data) {
        const conta = contaPrincipal(carteiras);
        if (conta) return conta.id;
        return (await inserirCarteira({
            client_id: clienteId, nome: 'Carteira Principal', instituicao: 'carteira', tipo: 'dinheiro',
            data_saldo_inicial: data, padrao: !carteiras.some(c => c.padrao)
        })).id;
    }

    async function inserirCarteira(campos) {
        const { data, error } = await supabaseClient.from('carteiras')
            .insert({ saldo_inicial: 0, saldo_inicial_definido: false, padrao: false, ...campos })
            .select('id, nome, instituicao, tipo, padrao, ativa, saldo_inicial_definido, data_saldo_inicial');
        if (error) throw error.code === '23505' ? new Error('Já existe uma carteira ativa com esse nome.') : error;
        if (!data?.length) throw new Error('Não foi possível criar a carteira (sem permissão).');
        return data[0];
    }

    /** Investimento do mesmo banco da conta de origem (caixinha, RDB...), se houver. */
    function irmaInvestimento(origem, carteiras) {
        if (!origem || origem.tipo === 'investimento' || ['carteira', 'outro'].includes(origem.instituicao)) return null;
        return carteiras.find(c => c.ativa && c.tipo === 'investimento' && c.instituicao === origem.instituicao) || null;
    }

    /**
     * Carteira criada na hora ainda não tem saldo informado: todo aporte nela conta,
     * mesmo o de uma data anterior. Com saldo informado, o que veio antes já está nele.
     */
    async function garantirInicio(carteira, data) {
        if (!carteira || carteira.saldo_inicial_definido || String(carteira.data_saldo_inicial).slice(0, 10) <= data) return;
        const { error } = await supabaseClient.from('carteiras').update({ data_saldo_inicial: data }).eq('id', carteira.id);
        if (error) throw error;
        carteira.data_saldo_inicial = data;
    }

    // ── Campo "Para onde foi o dinheiro?" ───────────────────────
    function ligarCampo(selectId, obterContexto) {
        if (!el(selectId) || contextos[selectId]) return;
        contextos[selectId] = obterContexto;
        el(selectId).addEventListener('change', () => { // só a escolha da pessoa dispara change
            escolhidos[`${selectId}|${obterContexto().origemId || ''}`] = el(selectId).value;
        });
        CampoBuscaModule.ligarSelect(selectId, {
            placeholder: '🔎 Caixinha ou banco (ex.: Caixinha Nubank)',
            vazioMantem: true,
            criarSemTexto: true,
            opcoesDeCriar: (texto) => opcoesDeCriar(selectId, texto)
        });
    }

    function opcoesDeCriar(selectId, texto) {
        const { carteiras, origemId } = contextos[selectId]();
        const origem = carteiras.find(c => c.id === origemId);
        const temBanco = origem && !cartao(origem) && origem.instituicao !== 'carteira';
        const nome = (texto || (temBanco ? `Caixinha ${origem.nome}` : 'Investimentos')).slice(0, 40).trim();
        if (carteiras.some(c => c.ativa && norm(c.nome) === norm(nome))) return [];
        return [{
            rotulo: `Criar “${nome}”${!texto && temBanco ? ', no mesmo banco' : ''}`,
            criar: () => criarDestino(selectId, nome)
        }];
    }

    async function criarDestino(selectId, nome) {
        const { clienteId, carteiras, origemId, data, aoCriar } = contextos[selectId]();
        const origem = carteiras.find(c => c.id === origemId);
        const reconhecida = typeof CarteirasModule !== 'undefined' ? CarteirasModule.instituicaoPeloNome(nome) : 'outro';
        const mesmoBanco = /^(caixinha|cofrinho)/.test(norm(nome)) && origem && origem.instituicao !== 'carteira';
        try {
            const nova = await inserirCarteira({
                client_id: clienteId, nome, tipo: 'investimento',
                instituicao: !['outro', 'carteira'].includes(reconhecida) ? reconhecida : mesmoBanco ? origem.instituicao : 'outro',
                data_saldo_inicial: data
            });
            await aoCriar(nova);
            preencher(selectId, { selecionado: nova.id });
            return nova.id;
        } catch (error) {
            console.error('❌ AportesModule.criarDestino:', error);
            UIModule.showError(error.message || 'Não foi possível criar a carteira.');
            return null;
        }
    }

    /**
     * Refaz a lista de destinos. Investimentos primeiro, depois as outras contas.
     * Sem `selecionado`: o que a pessoa já escolheu para esta origem, a caixinha do
     * mesmo banco ou o único investimento cadastrado. Na dúvida fica em branco.
     */
    function preencher(selectId, { selecionado } = {}) {
        const select = el(selectId);
        if (!select || !contextos[selectId]) return;
        const { carteiras, origemId } = contextos[selectId]();
        const peso = (c) => (c.tipo === 'investimento' ? 0 : c.tipo === 'poupanca' ? 1 : 2);
        const lista = carteiras
            .filter(c => c.id !== origemId && !cartao(c) && (c.ativa || c.id === selecionado))
            .sort((a, b) => peso(a) - peso(b));

        const html = '<option value=""></option>' + lista
            .map(c => `<option value="${c.id}">${escaparHtml(c.nome)}${c.ativa ? '' : ' (arquivada)'}</option>`).join('');
        if (select.dataset.html !== html) { select.dataset.html = html; select.innerHTML = html; }

        const investimentos = lista.filter(c => c.tipo === 'investimento');
        const candidatos = selecionado !== undefined ? [selecionado] : [
            escolhidos[`${selectId}|${origemId || ''}`],
            irmaInvestimento(carteiras.find(c => c.id === origemId), carteiras)?.id,
            investimentos.length === 1 ? investimentos[0].id : ''
        ];
        select.value = candidatos.find(id => id && lista.some(c => c.id === id)) || '';
        CampoBuscaModule.sincronizar(selectId);
    }

    // ── Gravar ──────────────────────────────────────────────────
    function categoriaDeTransferencia(categorias, tipo) {
        const cat = categorias.find(c => !c.cliente_id && c.grupo === 'transferencia' && c.tipo === tipo);
        if (!cat) throw new Error('Falta a categoria de Transferência. Avise o seu consultor.');
        return cat.id;
    }

    /** Campos da outra ponta de um lançamento: mesmo valor e data, sentido contrário. */
    function outraPonta(linha, carteiraId, categorias) {
        const tipo = linha.tipo === 'despesa' ? 'receita' : 'despesa';
        return {
            ...linha, tipo, carteira_id: carteiraId,
            categoria_id: categoriaDeTransferencia(categorias, tipo),
            meta_id: null, import_hash: null // são da linha principal
        };
    }

    /** As duas linhas, para gravar juntas em um só insert (ou entram as duas, ou nenhuma). */
    function montarPar(linha, carteiraId, categorias) {
        const completa = { ...linha, transferencia_id: crypto.randomUUID() };
        return [completa, outraPonta(completa, carteiraId, categorias)];
    }

    /**
     * Edição de um lançamento que é, era ou virou aporte.
     * campos: somar aos campos do update da linha editada.
     * depois(): chamar em seguida; acerta a entrada na carteira de destino.
     */
    function planejarEdicao({ original, espelho, aporte, destinoId, linha, categorias }) {
        const nada = { campos: {}, depois: async () => {} };
        const conferir = ({ data, error }) => {
            if (error) throw error;
            if (!data?.length) throw new Error('O lançamento mudou, mas a carteira de destino não. Atualize a página e tente de novo.');
        };

        if (aporte && destinoId && espelho) {
            if (espelho.carteira_id === destinoId) return nada;
            return { campos: {}, depois: async () => conferir(await supabaseClient.from('transacoes')
                .update({ carteira_id: destinoId }).eq('id', espelho.id).select('id')) };
        }
        if (aporte && destinoId) {
            const transferenciaId = crypto.randomUUID();
            return {
                campos: { transferencia_id: transferenciaId },
                depois: async () => conferir(await supabaseClient.from('transacoes')
                    .insert(outraPonta({ ...linha, transferencia_id: transferenciaId }, destinoId, categorias)).select('id'))
            };
        }
        if (!aporte && espelho && ehAporte(original)) {
            // Deixou de ser aporte: solta a ligação antes, senão apagar a entrada apagaria as duas
            return { campos: { transferencia_id: null }, depois: async () => conferir(await supabaseClient.from('transacoes')
                .delete().eq('id', espelho.id).select('id')) };
        }
        return nada;
    }

    return {
        ehAporte, espelhoDe, aporteDoEspelho, descricaoDeInvestimento,
        carregarCarteiras, contaPrincipal, garantirOrigem, garantirInicio,
        ligarCampo, preencher, montarPar, planejarEdicao
    };
})();

console.log('✅ aportes.js carregado');
