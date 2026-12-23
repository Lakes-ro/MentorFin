/**
 * CAMPO-BUSCA.JS — Campo "digite para buscar ou criar"
 * ================================================
 * Padrão: script global (IIFE `CampoBuscaModule`). Sem import/export.
 * Não depende de nenhum outro arquivo; carregar ANTES de app.js,
 * carteiras.js, lancamentos-admin.js e lancamentos-gestao.js.
 * Visual: reaproveita .cat-combo / .cat-panel (style.css e admin.css), as
 * mesmas classes da busca de categoria da importação de extrato.
 *
 * Usado em: Categoria (nova transação e edição), Carteira (nova transação,
 * edição e importação) e Categoria nos dois formulários do admin.
 *
 * COMO FUNCIONA
 *   - Digitar filtra a lista (sem diferenciar acento ou maiúscula).
 *   - ↑ ↓ navegam, Enter escolhe, Tab confirma a opção destacada, Esc desfaz.
 *   - Texto igual ao nome de uma opção é aceito ao sair do campo.
 *   - Texto que não existe fica no campo, sem escolher nada: quem salva o
 *     formulário consulta textoPendente() e avisa, em vez de gravar outra coisa.
 *   - `opcoesDeCriar` acrescenta "➕ Criar ..." no fim da lista. Tab nunca cria.
 *
 * API pública:
 *   registrar(chave, cfg)      → liga um <input>. cfg:
 *       input          elemento <input type="text">
 *       obterItens()   → [{ id, nome, grupo?, busca?, codigo?, rotulo? }] na ordem de exibição
 *       obterId()      → id escolhido ('' = nenhum)
 *       definirId(id)  → grava a escolha ('' limpa)
 *       aoEscolher(item)?         → depois de o usuário escolher
 *       opcoesDeCriar(texto)?     → [{ rotulo, criar: async () => id|null }]
 *       criarSemTexto? true = oferece "➕ Criar" já com o campo vazio (texto chega '')
 *       vazioMantem?   true = apagar o texto e sair devolve a escolha anterior
 *       avisoVazio(texto)?        → frase extra quando a busca não acha nada
 *   ligarSelect(selectId, cfg)  → esconde um <select> e põe o campo no lugar;
 *       o <select> continua guardando o valor (quem lê `.value` não muda).
 *       Cada <option> aceita data-busca (sinônimos), data-codigo e data-rotulo.
 *   sincronizar(chave)          → texto do campo = escolha atual
 *   textoPendente(chave)        → texto digitado que não virou escolha ('' se não há)
 *   focar(chave) / fechar()
 */

const CampoBuscaModule = (() => {
    const MAX_FILTRADOS = 60;
    const campos = new Map();   // chave → cfg
    let aberto = null;          // { campo, linhas: [{ item } | { criar }], indice, filtrando }
    let eventosLigados = false;

    const esc = (t) => String(t ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const normalizar = (t) => String(t ?? '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');

    // ── Busca ───────────────────────────────────────────────────
    /** 0 = não bate. Todas as palavras digitadas precisam bater. */
    function pontuar(item, palavras) {
        const nome  = normalizar(item.nome);
        const extra = normalizar(item.busca);
        let total = 0;
        for (const p of palavras) {
            let s = 0;
            if (nome.startsWith(p))                              s = 100;
            else if (nome.split(' ').some(w => w.startsWith(p))) s = 80;
            else if (nome.includes(p))                           s = 60;
            else if (extra.includes(p))                          s = 20;
            if (!s) return 0;
            total += s;
        }
        return total;
    }

    function filtrar(itens, texto) {
        const palavras = normalizar(texto).split(' ').filter(Boolean);
        if (!palavras.length) return itens;
        return itens
            .map(item => ({ item, s: pontuar(item, palavras) }))
            .filter(x => x.s > 0)
            .sort((a, b) => (b.s - a.s) || a.item.nome.localeCompare(b.item.nome, 'pt-BR'))
            .slice(0, MAX_FILTRADOS)
            .map(x => x.item);
    }

    const itemAtual = (campo) => {
        const id = campo.obterId();
        return id ? campo.obterItens().find(i => i.id === id) || null : null;
    };

    // ── Painel (um só, no <body>: não é cortado por modal nem card) ──
    function painelEl() {
        let painel = document.getElementById('campoBuscaPanel');
        if (painel) return painel;
        painel = document.createElement('div');
        painel.id = 'campoBuscaPanel';
        painel.className = 'cat-panel hidden';
        painel.setAttribute('role', 'listbox');
        // mousedown + preventDefault: o campo não perde o foco antes da escolha
        painel.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const linha = e.target.closest('[data-i]');
            if (linha) confirmarLinha(Number(linha.dataset.i));
        });
        document.body.appendChild(painel);
        return painel;
    }

    function desenhar() {
        const { campo, filtrando } = aberto;
        const texto = filtrando ? campo.input.value : '';
        const idAtual = campo.obterId();
        const itens = filtrar(campo.obterItens(), texto);
        const criar = (campo.opcoesDeCriar && (texto.trim() || campo.criarSemTexto)) ? campo.opcoesDeCriar(texto.trim().replace(/\s+/g, ' ')) : [];

        aberto.linhas = [...itens.map(item => ({ item })), ...criar.map(c => ({ criar: c }))];
        const selecionado = filtrando ? -1 : itens.findIndex(i => i.id === idAtual);
        aberto.indice = Math.max(0, selecionado);

        let html = '';
        let grupo = null;
        if (!itens.length) {
            const aviso = texto.trim() && campo.avisoVazio?.(texto.trim());
            html += `<p class="cat-panel__vazio">${texto.trim()
                ? `Nada encontrado para “${esc(texto.trim())}”.${aviso ? ` ${esc(aviso)}` : ''}`
                : 'Nenhuma opção cadastrada ainda.'}</p>`;
        }
        aberto.linhas.forEach((linha, i) => {
            const ativo = i === aberto.indice ? ' ativo' : '';
            const aria  = `role="option" id="campoBuscaOpcao${i}" data-i="${i}" aria-selected="${!!ativo}"`;
            if (linha.criar) {
                html += `<div class="cat-panel__item cat-panel__item--criar${ativo}" ${aria}><span class="cat-panel__nome">➕ ${esc(linha.criar.rotulo)}</span></div>`;
                return;
            }
            const it = linha.item;
            if (!texto.trim() && it.grupo && it.grupo !== grupo) {
                html += `<div class="cat-panel__grupo">${esc(it.grupo)}</div>`;
                grupo = it.grupo;
            }
            html += `<div class="cat-panel__item${ativo}${it.id === idAtual ? ' selecionada' : ''}" ${aria}>
                ${it.codigo ? `<span class="cat-panel__cod">${esc(it.codigo)}</span>` : ''}
                <span class="cat-panel__nome">${esc(it.nome)}</span>
                ${it.rotulo ? `<span class="cat-panel__tag">${esc(it.rotulo)}</span>` : ''}
            </div>`;
        });

        const painel = painelEl();
        painel.innerHTML = html;
        marcarAtivo();
    }

    function marcarAtivo() {
        const painel = painelEl();
        painel.querySelectorAll('[data-i]').forEach(e => {
            const ativo = Number(e.dataset.i) === aberto.indice;
            e.classList.toggle('ativo', ativo);
            e.setAttribute('aria-selected', String(ativo));
            if (ativo) e.scrollIntoView({ block: 'nearest' });
        });
        if (aberto.linhas.length) aberto.campo.input.setAttribute('aria-activedescendant', `campoBuscaOpcao${aberto.indice}`);
        else aberto.campo.input.removeAttribute('aria-activedescendant');
    }

    function posicionar() {
        const painel = painelEl();
        const r = aberto.campo.input.getBoundingClientRect();
        const { topo, base } = areaVisivel();
        const larguraJanela = window.innerWidth;
        const abaixo = base - r.bottom - 10;
        const acima  = r.top - topo - 10;
        const subir  = abaixo < 180 && acima > abaixo;
        const largura = Math.min(Math.max(r.width, 260), larguraJanela - 16);

        painel.style.width     = `${largura}px`;
        painel.style.left      = `${Math.max(8, Math.min(r.left, larguraJanela - largura - 8))}px`;
        painel.style.maxHeight = `${Math.max(120, Math.min(300, subir ? acima : abaixo))}px`;
        // Para cima: ancora no topo do campo. Não usar `bottom`, porque com o
        // teclado aberto no iPhone window.innerHeight não bate com a página.
        painel.style.top       = `${subir ? r.top - 4 : r.bottom + 4}px`;
        painel.style.transform = subir ? 'translateY(-100%)' : 'none';
    }

    /**
     * Faixa da tela que a pessoa realmente vê. No iPhone o teclado não encolhe
     * a página: ele cobre a parte de baixo e o Safari desloca a visão
     * (offsetTop). As medidas usam a mesma origem de getBoundingClientRect.
     */
    function areaVisivel() {
        const vv = window.visualViewport;
        if (!vv) return { topo: 0, base: window.innerHeight };
        return { topo: vv.offsetTop, base: vv.offsetTop + vv.height };
    }

    function abrir(campo, filtrando) {
        if (campo.input.disabled) return;
        aberto = { campo, linhas: [], indice: 0, filtrando };
        painelEl().classList.remove('hidden');
        posicionar();
        desenhar();
        campo.input.setAttribute('aria-expanded', 'true');
    }

    function fechar() {
        if (!aberto) return;
        const { input } = aberto.campo;
        aberto = null;
        painelEl().classList.add('hidden');
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
    }

    // ── Escolha ─────────────────────────────────────────────────
    function escreverTexto(campo) {
        campo.input.value = itemAtual(campo)?.nome || '';
        campo.input.classList.remove('cat-combo__input--pendente');
        campo.limpar?.classList.toggle('hidden', !campo.input.value);
    }

    function escolher(campo, item) {
        campo.definirId(item.id);
        escreverTexto(campo);
        campo.aoEscolher?.(item);
    }

    async function confirmarLinha(indice) {
        const linha = aberto?.linhas[indice];
        if (!linha) return;
        const { campo } = aberto;
        fechar();

        if (linha.item) { escolher(campo, linha.item); return; }

        campo.input.disabled = true;
        try {
            const id = await linha.criar.criar();
            const novo = id && campo.obterItens().find(i => i.id === id);
            if (novo) escolher(campo, novo);
        } finally {
            campo.input.disabled = false;
        }
    }

    /** Saiu do campo: aceita nome exato; senão deixa o texto como pendente. */
    function concluirDigitacao(campo) {
        const texto = normalizar(campo.input.value);
        const atual = itemAtual(campo);
        if (atual && normalizar(atual.nome) === texto) { escreverTexto(campo); return; }

        if (!texto) {
            if (!campo.vazioMantem && atual) { campo.definirId(''); campo.aoEscolher?.(null); }
            escreverTexto(campo);
            return;
        }
        const iguais = campo.obterItens().filter(i => normalizar(i.nome) === texto);
        if (iguais.length === 1) { escolher(campo, iguais[0]); return; }

        if (atual) { campo.definirId(''); campo.aoEscolher?.(null); }
        campo.input.classList.add('cat-combo__input--pendente');
    }

    function tratarTecla(e, campo) {
        const ativo = aberto?.campo === campo;
        switch (e.key) {
            case 'ArrowDown':
            case 'ArrowUp':
                e.preventDefault();
                if (!ativo) { abrir(campo, !!textoPendente(campo.chave)); return; }
                aberto.indice = Math.max(0, Math.min(aberto.linhas.length - 1, aberto.indice + (e.key === 'ArrowDown' ? 1 : -1)));
                marcarAtivo();
                break;
            case 'Enter':
                if (!ativo) return;
                e.preventDefault();       // não envia o formulário com a lista aberta
                e.stopPropagation();
                confirmarLinha(aberto.indice);
                break;
            case 'Tab':
                if (ativo && aberto.filtrando && campo.input.value.trim() && aberto.linhas[aberto.indice]?.item) confirmarLinha(aberto.indice);
                break;
            case 'Escape':
                if (!ativo) return;
                e.preventDefault();
                e.stopPropagation();      // fecha só a lista, não o modal
                fechar();
                escreverTexto(campo);
                break;
            default: break;
        }
    }

    function ligarEventosGlobais() {
        if (eventosLigados) return;
        eventosLigados = true;
        document.addEventListener('scroll', (e) => {
            if (!aberto || painelEl().contains(e.target)) return;
            const r = aberto.campo.input.getBoundingClientRect();
            const { topo, base } = areaVisivel();
            if (r.bottom < topo || r.top > base) fechar();
            else posicionar();
        }, true);
        const reposicionar = () => { if (aberto) posicionar(); };
        window.addEventListener('resize', reposicionar);
        window.visualViewport?.addEventListener('resize', reposicionar);
        window.visualViewport?.addEventListener('scroll', reposicionar);
    }

    // ── Registro ────────────────────────────────────────────────
    function registrar(chave, cfg) {
        const { input } = cfg;
        if (!input || campos.has(chave)) return;
        const campo = { ...cfg, chave };
        campos.set(chave, campo);
        ligarEventosGlobais();

        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-expanded', 'false');
        input.setAttribute('aria-controls', painelEl().id);

        campo.limpar = document.createElement('button');
        campo.limpar.type = 'button';
        campo.limpar.className = 'cat-combo__limpar hidden';
        campo.limpar.tabIndex = -1;
        campo.limpar.setAttribute('aria-label', 'Apagar e digitar outro');
        campo.limpar.textContent = '✕';
        input.after(campo.limpar);
        campo.limpar.addEventListener('mousedown', (e) => e.preventDefault());
        campo.limpar.addEventListener('click', () => {
            if (input.disabled) return;
            input.focus();
            input.value = '';
            input.dispatchEvent(new Event('input'));
        });

        // Chegar com Tab só seleciona o texto; a lista abre ao clicar, digitar ou com ↓
        // (senão ela cobriria o botão seguinte de quem só está passando pelo campo).
        input.addEventListener('focus', () => input.select());
        input.addEventListener('click', () => {
            if (aberto) return;
            const pendente = !!textoPendente(chave);
            if (!pendente) input.select();
            abrir(campo, pendente);
        });
        input.addEventListener('input', () => {
            campo.limpar.classList.toggle('hidden', !input.value);
            abrir(campo, true);
        });
        input.addEventListener('keydown', (e) => tratarTecla(e, campo));
        input.addEventListener('blur', () => {
            if (aberto?.campo === campo) fechar();
            if (!input.disabled) concluirDigitacao(campo);
        });
        // form.reset() apaga o texto, mas não a escolha: reescreve depois dele
        input.form?.addEventListener('reset', () => setTimeout(() => sincronizar(chave), 0));

        sincronizar(chave);
    }

    function ligarSelect(selectId, cfg = {}) {
        const select = document.getElementById(selectId);
        if (!select || campos.has(selectId)) return;

        const caixa = document.createElement('div');
        caixa.className = 'cat-combo';
        const input = document.createElement('input');
        input.type = 'text';
        input.id = `${selectId}Busca`;
        input.className = 'cat-combo__input';
        input.placeholder = cfg.placeholder || 'Digite para buscar...';
        caixa.appendChild(input);
        select.after(caixa);
        select.classList.add('hidden');
        const rotulo = document.querySelector(`label[for="${selectId}"]`)
            || select.closest('.form-group')?.querySelector('label:not([for])');
        if (rotulo) rotulo.htmlFor = input.id;

        registrar(selectId, {
            ...cfg,
            input,
            obterId: () => select.value,
            definirId: (id) => {
                select.value = id;
                select.dispatchEvent(new Event('change', { bubbles: true }));
            },
            obterItens: () => [...select.options].filter(o => o.value).map(o => ({
                id: o.value,
                nome: o.textContent.trim(),
                busca: o.dataset.busca || '',
                codigo: o.dataset.codigo || '',
                rotulo: o.dataset.rotulo || '',
                grupo: o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : ''
            }))
        });
        // Quem repopula o <select> (innerHTML) não precisa conhecer este módulo
        new MutationObserver(() => sincronizar(selectId)).observe(select, { childList: true });
    }

    function sincronizar(chave) {
        const campo = campos.get(chave);
        if (!campo) return;
        // Não apaga o que a pessoa está digitando neste momento
        if (aberto?.campo === campo && aberto.filtrando) return;
        escreverTexto(campo);
        if (aberto?.campo === campo) desenhar();
    }

    function textoPendente(chave) {
        const campo = campos.get(chave);
        if (!campo) return '';
        const texto = campo.input.value.trim();
        return texto && normalizar(texto) !== normalizar(itemAtual(campo)?.nome) ? texto : '';
    }

    function focar(chave) { campos.get(chave)?.input.focus(); }

    return { registrar, ligarSelect, sincronizar, textoPendente, focar, fechar, normalizar };
})();

console.log('✅ campo-busca.js carregado');
