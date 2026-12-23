/**
 * CALCULADORA.JS — Calculadora flutuante
 * ================================================
 * Padrão: script global (IIFE `CalculadoraModule`). Sem import/export.
 * Não depende de nenhum outro arquivo. Visual em calculadora.css.
 * Usada no app do cliente e no painel do mentor.
 *
 * COMO USAR (só HTML, também em telas criadas depois por JavaScript):
 *   <button type="button" class="btn-calc" data-calculadora="idDoCampo">
 *       → abre com o valor do campo e oferece "Usar este valor".
 *   <button type="button" class="btn-calc" data-calculadora>
 *       → calculadora solta, para conferir valores da tela.
 *
 * COMO FUNCIONA
 *   - Não bloqueia a tela: dá para rolar, clicar e arrastar a janela.
 *   - A conta inteira fica à vista, para conferir o que já foi somado.
 *   - Teclado: números, + - * / %, Enter (=), Backspace, Delete (limpa), Esc
 *     (fecha) e Ctrl+V (cola "R$ 1.234,56" como número).
 *   - × e ÷ vêm antes de + e −. "200 + 10%" soma 10% de 200.
 */

const CalculadoraModule = (() => {
    const OPERADORES = ['+', '−', '×', '÷'];
    const TECLAS = ['C', '⌫', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', ',', '='];
    const NOMES = { 'C': 'Limpar', '⌫': 'Apagar o último', '%': 'Por cento', '÷': 'Dividir', '×': 'Vezes', '−': 'Menos', '+': 'Mais', ',': 'Vírgula', '=': 'Igual' };
    const DO_TECLADO = { '*': '×', 'x': '×', 'X': '×', '/': '÷', '-': '−', '.': ',', 'Enter': '=', 'Backspace': '⌫', 'Delete': 'C' };
    const MAX_DIGITOS = 12;
    const MAX_DECIMAIS = 6;
    const MARGEM = 8;

    let painel = null;
    let botao = null;        // botão que abriu
    let alvo = null;         // <input> que recebe o valor (null = calculadora solta)
    let vigia = null;        // fecha a calculadora quando o campo sai da tela

    let conta = [];          // ['120.5', '+', '10%'] — números com ponto, como o JavaScript lê
    let contaFeita = '';     // a conta que gerou o resultado à vista, depois do "="
    let concluida = false;   // conta[0] é um resultado: digitar um número começa outra

    // ── Conta ───────────────────────────────────────────────────
    const ehOperador = (t) => OPERADORES.includes(t);
    const limpo = (n) => Number(n.toPrecision(13));                       // 0,1 + 0,2 = 0,3
    const emCentavos = (n) => Math.round(limpo(n * 100)) / 100;

    /** Resultado da conta até aqui. null = vazia; NaN = divisão por zero. */
    function calcular() {
        const itens = ehOperador(conta[conta.length - 1]) ? conta.slice(0, -1) : conta;
        if (!itens.length) return null;
        let soma = 0, sinal = 1, termo = 0;
        for (let i = 0; i < itens.length; i += 2) {
            const operador = itens[i - 1];
            const porcento = itens[i].endsWith('%');
            const n = parseFloat(itens[i]);
            const fator = porcento ? n / 100 : n;
            if (operador === '×') termo *= fator;
            else if (operador === '÷') {
                if (!fator) return NaN;
                termo /= fator;
            } else {
                soma += sinal * termo;
                sinal = operador === '−' ? -1 : 1;
                termo = porcento && operador ? soma * fator : fator;
            }
        }
        return limpo(soma + sinal * termo);
    }

    const formatarValor = (n) => {
        const v = Math.abs(n) >= 1 || n === 0 ? emCentavos(n) : n;
        return v.toLocaleString('pt-BR', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: Math.abs(v) >= 1 ? 2 : 4 }).replace('-', '−');
    };

    /** Número da conta como a pessoa digitou ("1234." → "1.234,"). */
    function formatarNumero(texto) {
        const [, sinal, inteiro, decimal = '', porcento] = texto.match(/^(-?)(\d+)(\.\d*)?(%?)$/) || [];
        if (inteiro === undefined || decimal.length > MAX_DECIMAIS + 1) return formatarValor(parseFloat(texto)) + (texto.endsWith('%') ? '%' : '');
        return `${sinal && '−'}${inteiro.replace(/\B(?=(\d{3})+$)/g, '.')}${decimal.replace('.', ',')}${porcento}`;
    }

    const contaEmTexto = () => conta.map(t => ehOperador(t) ? t : formatarNumero(t)).join(' ');

    function limpar() {
        conta = [];
        contaFeita = '';
        concluida = false;
    }

    function comecarCom(numero) {
        limpar();
        if (!numero) return;
        conta = [String(numero)];
        concluida = true;
    }

    function digitar(tecla) {
        const ultimo = conta[conta.length - 1];
        const temNumero = ultimo !== undefined && !ehOperador(ultimo);

        if (/^[\d,]$/.test(tecla)) {
            if (concluida) { limpar(); digitar(tecla); return; }
            if (!temNumero) { conta.push(tecla === ',' ? '0.' : tecla); return; }
            if (ultimo.endsWith('%')) return;
            if (tecla === ',') { if (!ultimo.includes('.')) conta[conta.length - 1] += '.'; return; }
            const decimais = ultimo.split('.')[1] || '';
            if (ultimo.replace('.', '').length >= MAX_DIGITOS || decimais.length >= MAX_DECIMAIS) return;
            conta[conta.length - 1] = ultimo === '0' ? tecla : ultimo + tecla;
            return;
        }

        if (tecla === 'C') { limpar(); return; }
        if (tecla === '⌫') {
            if (concluida) { limpar(); return; }
            if (!conta.length) return;
            const resto = ehOperador(ultimo) ? '' : ultimo.slice(0, -1);
            // Um resultado que virou parcela da conta ("-5", "0.3333333333") sai inteiro
            const inteiro = !/^\d+\.?\d*$/.test(resto) || ultimo.length > MAX_DIGITOS + 1;
            if (!resto || inteiro) conta.pop();
            else conta[conta.length - 1] = resto;
            return;
        }

        if (tecla === '=') {
            const resultado = calcular();
            if (resultado === null || Number.isNaN(resultado) || conta.length < 2 && !ultimo.endsWith('%')) return;
            if (ehOperador(ultimo)) conta.pop();
            const feita = `${contaEmTexto()} =`;
            comecarCom(resultado);
            if (!conta.length) { conta = ['0']; concluida = true; }
            contaFeita = feita;
            return;
        }

        if (!conta.length) return;                       // operador e % precisam de um número antes
        if (tecla === '%') {
            if (!temNumero || ultimo.endsWith('%')) return;
            conta[conta.length - 1] += '%';
        } else if (temNumero) conta.push(tecla);
        else conta[conta.length - 1] = tecla;            // trocou de ideia: vale o último operador
        contaFeita = '';
        concluida = false;
    }

    /** "R$ 1.234,56", "1234.56" e "-35,00" viram número; o sinal quem escolhe é a pessoa. */
    function lerNumeroColado(texto) {
        let t = String(texto).replace(/[^\d.,]/g, '');
        if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
        else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
        return /^\d+(\.\d+)?$/.test(t) && t.length <= MAX_DIGITOS + 1 ? String(Number(t)) : '';
    }

    function colar(texto) {
        const numero = lerNumeroColado(texto);
        if (!numero) return;
        if (concluida) limpar();
        if (conta.length && !ehOperador(conta[conta.length - 1])) conta.pop();
        conta.push(numero);
    }

    // ── Tela ────────────────────────────────────────────────────
    function criarPainel() {
        painel = document.createElement('div');
        painel.id = 'calculadora';
        painel.className = 'calc hidden';
        painel.tabIndex = -1;
        painel.setAttribute('role', 'dialog');
        painel.setAttribute('aria-label', 'Calculadora');
        painel.innerHTML = `
            <div class="calc__topo">
                <strong>Calculadora</strong>
                <button type="button" class="calc__fechar" data-calc-acao="fechar" aria-label="Fechar a calculadora">✕</button>
            </div>
            <div class="calc__conta"></div>
            <div class="calc__resultado" aria-live="polite"></div>
            <div class="calc__teclas">
                ${TECLAS.map(t => `<button type="button" data-calc-tecla="${t}" class="${t === '=' ? 'calc__igual' : /[\d,]/.test(t) ? '' : 'calc__op'}"${NOMES[t] ? ` aria-label="${NOMES[t]}"` : ''}>${t}</button>`).join('')}
            </div>
            <button type="button" class="calc__usar" data-calc-acao="usar">Usar este valor</button>`;
        document.body.appendChild(painel);

        painel.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            if (b.dataset.calcAcao === 'fechar') fechar();
            else if (b.dataset.calcAcao === 'usar') usarValor();
            else { digitar(b.dataset.calcTecla); desenhar(); }
        });
        painel.addEventListener('keydown', aoTeclar);
        painel.addEventListener('paste', (e) => {
            e.preventDefault();
            colar(e.clipboardData?.getData('text') || '');
            desenhar();
        });
        ligarArrasto(painel.querySelector('.calc__topo'));
        window.addEventListener('resize', () => { if (aberta()) mover(painel.offsetLeft, painel.offsetTop); });
    }

    const aberta = () => !!painel && !painel.classList.contains('hidden');

    function valorParaUsar() {
        const r = calcular();
        const v = r === null || Number.isNaN(r) ? 0 : emCentavos(r);
        return v > 0 ? v : 0;
    }

    function desenhar() {
        const resultado = calcular();
        const linhaConta = painel.querySelector('.calc__conta');
        linhaConta.textContent = concluida ? contaFeita : conta.length > 1 || conta[0]?.endsWith('%') ? contaEmTexto() : '';
        linhaConta.scrollTop = linhaConta.scrollHeight;

        const visor = painel.querySelector('.calc__resultado');
        const semDivisao = Number.isNaN(resultado);
        visor.classList.toggle('calc__resultado--erro', semDivisao);
        visor.textContent = semDivisao ? 'Não dá para dividir por zero'
            : resultado === null ? '0'
            : conta.length === 1 && !concluida && !conta[0].endsWith('%') ? formatarNumero(conta[0])
            : formatarValor(resultado);

        const usar = painel.querySelector('.calc__usar');
        usar.classList.toggle('hidden', !alvo);
        usar.disabled = !valorParaUsar();
    }

    /** Mantém a janela dentro da tela e acima do menu de baixo do celular. */
    function mover(x, y) {
        const menu = document.querySelector('.sidebar')?.getBoundingClientRect();
        const cabeAcima = menu && menu.height && menu.top > window.innerHeight / 2 && painel.offsetHeight + 2 * MARGEM <= menu.top;
        const base = cabeAcima ? menu.top : window.innerHeight;   // deitado, sem altura, cobre o menu
        const maxX = window.innerWidth - painel.offsetWidth - MARGEM;
        const maxY = base - painel.offsetHeight - MARGEM;
        painel.style.left = `${Math.max(MARGEM, Math.min(x, maxX))}px`;
        painel.style.top  = `${Math.max(MARGEM, Math.min(y, maxY))}px`;
    }

    /** Embaixo do campo; sem espaço, em cima dele. Solta: canto de baixo, à direita. */
    function posicionar() {
        if (!alvo) { mover(window.innerWidth, window.innerHeight); return; }
        const r = alvo.getBoundingClientRect();
        const x = r.right - painel.offsetWidth;
        mover(x, r.bottom + MARGEM);
        if (painel.offsetTop < r.bottom && r.top - painel.offsetHeight - MARGEM >= MARGEM) mover(x, r.top - painel.offsetHeight - MARGEM);
    }

    function ligarArrasto(topo) {
        let inicio = null;
        topo.addEventListener('pointerdown', (e) => {
            if (e.target.closest('button')) return;
            inicio = { x: e.clientX - painel.offsetLeft, y: e.clientY - painel.offsetTop };
            topo.setPointerCapture(e.pointerId);
        });
        topo.addEventListener('pointermove', (e) => { if (inicio) mover(e.clientX - inicio.x, e.clientY - inicio.y); });
        const soltar = () => { inicio = null; };
        topo.addEventListener('pointerup', soltar);
        topo.addEventListener('pointercancel', soltar);
    }

    function aoTeclar(e) {
        if (e.key === 'Escape') {
            e.stopPropagation();          // fecha só a calculadora, não a janela de trás
            fechar();
            return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'Enter' && e.target.closest('[data-calc-acao]')) return;
        const tecla = DO_TECLADO[e.key] || e.key;
        if (!TECLAS.includes(tecla)) return;
        e.preventDefault();
        digitar(tecla);
        desenhar();
    }

    // ── Abrir, fechar e usar ────────────────────────────────────
    function abrir(origem) {
        if (!painel) criarPainel();
        const jaAberta = aberta();
        botao = origem;
        alvo = document.getElementById(origem.dataset.calculadora) || null;

        // Aberta com uma conta em andamento: só muda o campo que vai receber o valor
        if (alvo && !(jaAberta && conta.length)) comecarCom(parseFloat(alvo.value) || 0);

        vigia?.disconnect();
        if (alvo) {
            vigia = new ResizeObserver(() => { if (!alvo?.getClientRects().length) fechar(false); });
            vigia.observe(alvo);
        }

        painel.classList.remove('hidden');
        desenhar();
        if (!jaAberta) posicionar();
        painel.focus({ preventScroll: true });   // recolhe o teclado do celular
    }

    function fechar(devolverFoco = true) {
        if (!aberta()) return;
        vigia?.disconnect();
        painel.classList.add('hidden');
        if (devolverFoco) botao?.focus({ preventScroll: true });
        botao = alvo = null;
    }

    function usarValor() {
        const valor = valorParaUsar();
        if (!alvo || !valor) return;
        alvo.value = valor.toFixed(2);
        alvo.dispatchEvent(new Event('input', { bubbles: true }));
        alvo.dispatchEvent(new Event('change', { bubbles: true }));
        fechar();
    }

    document.addEventListener('click', (e) => {
        const origem = e.target.closest('[data-calculadora]');
        if (!origem) return;
        if (aberta() && origem === botao) fechar();
        else abrir(origem);
    });

    return { abrir, fechar };
})();

console.log('✅ calculadora.js carregado');
