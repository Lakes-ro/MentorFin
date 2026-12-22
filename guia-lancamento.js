/**
 * GUIA-LANCAMENTO.JS — Ajuda para preencher "Registrar Transação"
 * ================================================
 * Padrão: script global (IIFE `GuiaLancamentoModule`). Sem import/export.
 * Usado por: index.html e client.html. Depende de ui.js, seguranca.js e,
 * em tempo de uso, de CampoBuscaModule, CarteirasModule e ParcelasModule.
 *
 * 1) PASSO A PASSO: uma caixa que aparece logo abaixo de cada campo do
 *    formulário de verdade. Não cobre a tela: a pessoa lê e já preenche.
 *    Abre sozinho na primeira vez que o cliente entra em Transações (por
 *    aparelho) e volta pelo botão "❓ Como preencher".
 * 2) CONFERÊNCIA: antes do botão Registrar, uma frase diz o que vai ser
 *    lançado, o que falta e avisa dos enganos mais comuns. Só orienta,
 *    não bloqueia: quem impede o salvamento é app.js.
 *
 * Para mudar os textos, edite PASSOS.
 */

const GuiaLancamentoModule = (() => {
    const PASSOS = [
        {
            campo: 'transDescription',
            titulo: 'O que foi?',
            texto: 'Este campo é obrigatório. Escreva o nome do lugar ou da coisa: “Supermercado Extra”, “Uber”, “Salário”. Com isso, o app já tenta escolher a categoria para você.'
        },
        {
            campo: 'transCategory',
            titulo: 'Que tipo de gasto ou ganho é?',
            texto: 'Digite um pedaço do nome e toque na opção da lista. É a categoria que diz se o dinheiro entrou ou saiu. Se o app já escolheu uma, confira se está certa.'
        },
        {
            campo: 'transCarteira',
            titulo: 'De onde saiu o dinheiro?',
            texto: 'Escolha a conta que pagou ou recebeu. Débito, PIX ou dinheiro: a conta ou a carteira física. Comprou no crédito: escolha o cartão, e não a conta do banco.'
        },
        {
            campo: 'transDestino',
            alternativo: 'transCarteira', // só aparece com categoria de guardar dinheiro
            titulo: 'Guardou ou investiu?',
            texto: 'Com uma categoria de guardar dinheiro, aparece “Para onde foi o dinheiro?”. Escolha a caixinha do banco ou a conta em outro banco. Se ainda não existe, crie ali mesmo.'
        },
        {
            campo: 'transValue',
            titulo: 'Quanto foi?',
            texto: 'Digite o valor sem sinal de menos. Parcelou? Digite o valor TOTAL da compra: em 4x de R$ 100, digite 400.'
        },
        {
            campo: 'transDate',
            titulo: 'Quando aconteceu?',
            texto: 'Já vem com a data de hoje. Se foi outro dia, troque pelo dia da compra. No cartão também é o dia da compra, e não o do vencimento.'
        },
        {
            campo: 'transParcelas',
            alternativo: 'transDate', // sem cartão escolhido, o campo de parcelas não aparece
            titulo: 'Comprou parcelado?',
            texto: 'Ao escolher um cartão, aparece “Em quantas vezes?”. Lance a compra UMA vez só: o app cria uma parcela por mês sozinho.'
        },
        {
            campo: 'transConferencia',
            titulo: 'Confira e registre',
            texto: 'Antes do botão, uma frase mostra o que vai ser lançado. Leu e está certo? Toque em Registrar. Errou depois? No Histórico, o ✏️ corrige e o 🗑️ apaga.',
            itens: [
                'Passou dinheiro entre as suas contas? Não lance aqui: use 🔄 Transferir, no Dashboard.',
                'Pagou a fatura do cartão? Use “Pagar fatura”, no cartão. As compras já contaram como gasto.',
                'Guardou dinheiro em uma meta? Lance aqui e escolha a meta que aparece abaixo da categoria.',
                'Resgatou um investimento? Não é renda: use 🔄 Transferir, da caixinha para a conta.'
            ]
        }
    ];

    const el  = (id) => document.getElementById(id);
    const esc = (t) => escaparHtml(t);
    const chave = () => `mentorfin_guia_lancamento_v1_${ClientModule.getClientId()}`;
    const jaViu = () => { try { return localStorage.getItem(chave()) === '1'; } catch (_) { return true; } };
    const marcarVisto = () => { try { localStorage.setItem(chave(), '1'); } catch (_) { /* sem storage: só não lembra */ } };

    let passo = -1; // -1 = fechado
    let caixa = null;

    // ── Passo a passo ───────────────────────────────────────────
    const visivel = (e) => !!e && e.getClientRects().length > 0;

    /** Bloco do campo na tela (os selects de busca ficam escondidos; o que vale é o bloco deles). */
    function blocoDoPasso(p) {
        const bloco = (id) => { const c = el(id); return c?.closest('.form-group') || c; };
        const principal = bloco(p.campo);
        return visivel(principal) || !p.alternativo ? principal : bloco(p.alternativo);
    }

    function limparDestaque() {
        document.querySelectorAll('.guia-campo--ativo').forEach(b => b.classList.remove('guia-campo--ativo'));
    }

    function desenhar({ rolar = true } = {}) {
        if (passo < 0) return;
        const p = PASSOS[passo];
        const bloco = blocoDoPasso(p);
        if (!bloco) return;
        const ultimo = passo === PASSOS.length - 1;

        if (!caixa) {
            caixa = document.createElement('div');
            caixa.className = 'guia-lanc';
            caixa.setAttribute('role', 'region');
            caixa.setAttribute('aria-label', 'Como preencher a transação');
            caixa.addEventListener('click', aoClicar);
        }
        caixa.innerHTML = `
            <div class="guia-lanc__topo">
                <strong>${passo + 1}. ${esc(p.titulo)}</strong>
                <button type="button" class="guia-lanc__fechar" data-guia-lanc="fechar" aria-label="Fechar a ajuda">✕</button>
            </div>
            <p aria-live="polite">${esc(p.texto)}</p>
            ${p.itens ? `<ul>${p.itens.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
            <div class="guia-lanc__acoes">
                <span>${passo + 1} de ${PASSOS.length}</span>
                ${passo > 0 ? '<button type="button" class="btn btn--secondary" data-guia-lanc="voltar">Voltar</button>' : ''}
                <button type="button" class="btn btn--primary" data-guia-lanc="avancar">${ultimo ? 'Entendi' : 'Próximo'}</button>
            </div>`;

        limparDestaque();
        bloco.classList.add('guia-campo--ativo');
        // Campos lado a lado (valor e data): a caixa vai abaixo da linha inteira
        (bloco.closest('.form-row') || bloco).after(caixa);
        if (rolar) bloco.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function aoClicar(e) {
        const acao = e.target.closest('[data-guia-lanc]')?.dataset.guiaLanc;
        if (!acao) return;
        if (acao === 'fechar' || (acao === 'avancar' && passo === PASSOS.length - 1)) { fechar(); return; }
        passo += acao === 'avancar' ? 1 : -1;
        desenhar();
        caixa.querySelector('[data-guia-lanc="avancar"]').focus({ preventScroll: true });
    }

    function abrir() {
        passo = 0;
        atualizarConferencia();
        desenhar();
    }

    function fechar() {
        passo = -1;
        caixa?.remove();
        limparDestaque();
        marcarVisto();
        atualizarConferencia();
    }

    /** Chamado ao entrar em Transações: abre sozinho só na primeira vez. */
    function aoAbrirTela() {
        atualizarConferencia();
        if (passo < 0 && ClientModule.getClientId() && !jaViu()) abrir();
    }

    // ── Conferência antes de registrar ──────────────────────────
    function lerCampos() {
        const carteiras = CarteirasModule.getCarteiras();
        return {
            descricao: el('transDescription').value.trim(),
            categoria: categoriasDoFormulario.find(c => c.id === el('transCategory').value) || null,
            carteira:  carteiras.find(c => c.id === el('transCarteira').value) || null,
            temCartao: carteiras.some(c => c.ativa && ParcelasModule.ehCartao(c)),
            destino:   destinoVisivel('transDestino') ? carteiras.find(c => c.id === el('transDestino').value) || null : undefined,
            valor:     parseFloat(el('transValue').value) || 0,
            data:      el('transDate').value,
            meta:      el('transMetaWrapper').classList.contains('hidden') ? '' : el('transMeta').value
        };
    }

    /** Enganos comuns. Devolve no máximo um aviso, o mais importante. */
    function avisoPara(c, hoje) {
        const cartao = ParcelasModule.ehCartao(c.carteira);
        if (c.categoria?.grupo === 'transferencia') return 'Passou dinheiro entre as suas contas ou pagou a fatura? Aqui só um lado seria anotado. Use 🔄 Transferir ou “Pagar fatura”, no Dashboard.';
        if (c.temCartao && !cartao && /fatura|^cart[aã]o\b/i.test(c.categoria?.nome || '')) return 'Pagou a fatura do cartão? Use “Pagar fatura”, no Dashboard. Aqui o gasto contaria duas vezes.';
        if (cartao && c.categoria?.tipo === 'receita') return 'Dinheiro entrando no cartão só faz sentido se for estorno. Se você recebeu na conta, troque a carteira.';
        if (c.data > hoje) return 'Esta data ainda não chegou. Confira se é isso mesmo.';
        return '';
    }

    function frase(c) {
        const forte = (t) => `<strong>${esc(t)}</strong>`;
        const entrada = c.categoria.tipo === 'receita';
        const cartao = ParcelasModule.ehCartao(c.carteira);
        if (c.destino) {
            return `📈 Guardando ${forte(UIModule.formatCurrency(c.valor))}${c.carteira ? `, de ${forte(c.carteira.nome)}` : ''} para ${forte(c.destino.nome)}, no dia ${forte(ParcelasModule.dataBR(c.data))}. Seu patrimônio continua igual.`;
        }
        const partes = [
            `${entrada ? '🟢 Entrada' : '🔴 Saída'} de ${forte(UIModule.formatCurrency(c.valor))} em ${forte(c.categoria.nome)}`,
            c.carteira ? `${cartao ? (entrada ? 'em' : 'pago com') : entrada ? 'na carteira' : 'da carteira'} ${forte(c.carteira.nome)}` : '',
            `no dia ${forte(ParcelasModule.dataBR(c.data))}`
        ].filter(Boolean);
        let texto = `${partes.join(', ')}.`;
        if (cartao && !entrada) {
            const p = ParcelasModule.lerFormulario();
            texto += p
                ? ` Em ${forte(`${p.parcelas} parcelas`)}, a partir da fatura de ${forte(ParcelasModule.nomeDaFatura(p.primeiraFatura))}.`
                : ` À vista, na fatura de ${forte(ParcelasModule.nomeDaFatura(ParcelasModule.faturaDaCompra(c.carteira, c.data)))}.`;
        }
        return texto;
    }

    function atualizarConferencia() {
        const alvo = el('transConferencia');
        if (!alvo) return;
        const c = lerCampos();
        const mostrar = passo >= 0 || !!c.descricao || c.valor > 0;
        alvo.classList.toggle('hidden', !mostrar);
        if (!mostrar) return;

        const pendentes = [];
        if (!c.descricao) pendentes.push('a descrição');
        const semEscolha = (id, oQue) => {
            const texto = CampoBuscaModule.textoPendente(id);
            if (texto) pendentes.push(`escolher ${oQue} da lista (“${texto}” não existe)`);
            return !!texto;
        };
        if (!semEscolha('transCategory', 'uma categoria') && !c.categoria) pendentes.push('a categoria');
        semEscolha('transCarteira', 'uma carteira');
        if (c.destino !== undefined && !semEscolha('transDestino', 'uma carteira') && !c.destino) pendentes.push('para onde foi o dinheiro');
        if (c.valor <= 0) pendentes.push('o valor');
        if (!c.data) pendentes.push('a data');

        const aviso = avisoPara(c, getDataDeHojeFormatoInput());
        const html = `
            <p>${pendentes.length ? `✍️ Falta: ${esc(pendentes.join(', '))}.` : frase(c)}</p>
            ${aviso ? `<p class="trans-conf__aviso">⚠️ ${esc(aviso)}</p>` : ''}`;
        if (alvo.dataset.html !== html) { // não repete a leitura em voz alta sem mudança
            alvo.dataset.html = html;
            alvo.innerHTML = html;
        }
        alvo.classList.toggle('trans-conf--ok', !pendentes.length && !aviso);
    }

    function init() {
        const form = el('transConferencia')?.closest('form');
        if (!form) return;
        ['input', 'change'].forEach(ev => form.addEventListener(ev, atualizarConferencia));
        // Sair de um campo de busca pode mudar a escolha logo depois do blur
        form.addEventListener('focusout', () => setTimeout(atualizarConferencia, 0));
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    /** Escolha feita por código (sugestão, carteira nova, limpeza): vem de ParcelasModule. */
    function aoMudarFormulario() {
        atualizarConferencia();
        // Escolheu o cartão com a ajuda aberta em "parcelado?": a caixa vai para o campo que apareceu
        if (passo >= 0 && PASSOS[passo].alternativo) desenhar({ rolar: false });
    }

    return { abrir, fechar, aoAbrirTela, aoMudarFormulario };
})();

console.log('✅ guia-lancamento.js carregado');
