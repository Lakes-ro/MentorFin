/**
 * VIVER-DE-RENDA.JS — Simulador "Os 5 passos para viver de renda"
 * ================================================
 * Padrão: script global (IIFE `ViverDeRendaModule`). Sem import/export.
 * Depende de: UIModule (ui.js). Chamado por loadClientDashboard() (app.js).
 *
 * O card é desenhado em #viverRendaCard (seção Metas do cliente).
 *
 * Passos:
 *   Alvo) renda desejada × 150               = patrimônio investido necessário
 *   1) Salário × 0,2                         = quanto investir por mês
 *   2) Salário × 6                           = reserva de emergência
 *   3) Salário ÷ 2                           = máximo em gastos fixos
 *   4) Salário × 0,1                         = máximo para gastar livremente
 *
 * A renda mensal vem preenchida pela média das receitas dos últimos
 * meses (sem transferências internas), mas o cliente pode editar.
 * Valores digitados ficam em localStorage (por cliente).
 */

const ViverDeRendaModule = (() => {
    const FATOR_PATRIMONIO = 150;
    const PCT_INVESTIR     = 0.2;
    const MESES_RESERVA    = 6;
    const PCT_FIXOS        = 0.5;
    const PCT_LIVRE        = 0.1;

    let clientId       = null;
    let salarioAuto    = 0;
    let editouSalario  = false;

    const chave = (id) => `mentorfin_viver_renda_${id}`;
    const el    = (id) => document.getElementById(id);
    const moeda = (v) => (typeof UIModule !== 'undefined' && UIModule.formatCurrency)
        ? UIModule.formatCurrency(v)
        : (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    function lerSalvo(id) {
        try { return JSON.parse(localStorage.getItem(chave(id)) || 'null') || {}; } catch (_) { return {}; }
    }
    function gravar(id, dados) {
        try { localStorage.setItem(chave(id), JSON.stringify(dados)); } catch (_) { /* sem storage: só não lembra */ }
    }

    /** Média mensal das receitas (sem transferências) dos últimos 3 meses com receita. */
    function mediaReceitaMensal(transacoes) {
        const porMes = {};
        (transacoes || []).forEach(t => {
            if (t.tipo !== 'receita' || !t.data_competencia) return;
            if (t.categorias?.grupo === 'transferencia') return;
            const k = String(t.data_competencia).slice(0, 7);
            porMes[k] = (porMes[k] || 0) + Math.abs(parseFloat(t.valor) || 0);
        });

        const agora = new Date();
        const mesAtual = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`;
        let chaves = Object.keys(porMes).filter(k => porMes[k] > 0).sort().reverse();
        // O mês corrente ainda está incompleto: só entra se não houver outro.
        if (chaves.length > 1) chaves = chaves.filter(k => k !== mesAtual);
        chaves = chaves.slice(0, 3);
        if (!chaves.length) return 0;
        return Math.round((chaves.reduce((s, k) => s + porMes[k], 0) / chaves.length) * 100) / 100;
    }

    function lerCampo(id) {
        const v = parseFloat(el(id)?.value);
        return Number.isFinite(v) && v > 0 ? v : 0;
    }

    function resultadosHtml(renda, salario) {
        const alvo = renda * FATOR_PATRIMONIO;
        const ok = salario > 0;
        const v = (valor) => ok ? moeda(valor) : '—';

        return `
            <div class="vr-alvo">
                <span class="vr-alvo__rotulo">🎯 Para receber ${renda > 0 ? moeda(renda) : '—'} por mês, você precisa ter investido</span>
                <strong class="vr-alvo__valor">${renda > 0 ? moeda(alvo) : '—'}</strong>
                <span class="vr-alvo__calculo">${renda > 0 ? `${moeda(renda)} × ${FATOR_PATRIMONIO}` : 'Informe quanto quer receber por mês'}</span>
            </div>

            <ol class="vr-passos">
                <li class="vr-passo">
                    <span class="vr-passo__num">1</span>
                    <div class="vr-passo__corpo">
                        <strong>Invista todo mês</strong>
                        <small>20% da sua renda (renda × 0,2)</small>
                    </div>
                    <span class="vr-passo__valor">${v(salario * PCT_INVESTIR)}</span>
                </li>
                <li class="vr-passo">
                    <span class="vr-passo__num">2</span>
                    <div class="vr-passo__corpo">
                        <strong>Reserva de emergência</strong>
                        <small>6 meses de renda (renda × 6)</small>
                    </div>
                    <span class="vr-passo__valor">${v(salario * MESES_RESERVA)}</span>
                </li>
                <li class="vr-passo">
                    <span class="vr-passo__num">3</span>
                    <div class="vr-passo__corpo">
                        <strong>Máximo em gastos fixos</strong>
                        <small>Metade da renda (renda ÷ 2)</small>
                    </div>
                    <span class="vr-passo__valor">${v(salario * PCT_FIXOS)}</span>
                </li>
                <li class="vr-passo">
                    <span class="vr-passo__num">4</span>
                    <div class="vr-passo__corpo">
                        <strong>Máximo para gastar do jeito que quiser</strong>
                        <small>10% da renda (renda × 0,1)</small>
                    </div>
                    <span class="vr-passo__valor">${v(salario * PCT_LIVRE)}</span>
                </li>
            </ol>
            ${ok ? '' : '<p class="vr-nota">Informe a sua renda mensal para calcular os passos 1 a 4.</p>'}
        `;
    }

    function atualizarResultados() {
        const area = el('vrResultados');
        if (!area) return;
        area.innerHTML = resultadosHtml(lerCampo('vrRenda'), lerCampo('vrSalario'));
    }

    function atualizarDica() {
        const dica = el('vrDicaSalario');
        if (!dica) return;
        dica.textContent = (!editouSalario && salarioAuto > 0)
            ? 'Preenchido com a média das suas receitas dos últimos meses. Pode editar.'
            : '';
    }

    function desenharBase(salvo) {
        const card = el('viverRendaCard');
        if (!card) return;

        const salario = salvo.salario != null && salvo.salario > 0 ? salvo.salario : salarioAuto;
        card.innerHTML = `
            <div class="card__header-row">
                <h3>🏖️ Simulador: viver de renda</h3>
            </div>
            <p class="vr-intro">Descubra quanto precisa ter investido para viver dos rendimentos — e o que fazer todo mês para chegar lá.</p>

            <div class="form-row">
                <div class="form-group">
                    <label for="vrRenda">Quanto quer ganhar por mês só com investimentos? (R$)</label>
                    <input type="number" id="vrRenda" min="0" step="0.01" inputmode="decimal" placeholder="Ex: 7000" value="${salvo.renda ? salvo.renda : ''}">
                </div>
                <div class="form-group">
                    <label for="vrSalario">Sua renda mensal hoje (R$)</label>
                    <input type="number" id="vrSalario" min="0" step="0.01" inputmode="decimal" placeholder="Ex: 5000" value="${salario ? salario : ''}">
                    <small class="vr-dica" id="vrDicaSalario"></small>
                </div>
            </div>

            <div id="vrResultados"></div>
            <p class="vr-nota">Simulação simples, só para planejamento. Não é recomendação de investimento.</p>
        `;

        const aoDigitar = () => {
            gravar(clientId, { renda: lerCampo('vrRenda'), salario: editouSalario ? lerCampo('vrSalario') : null });
            atualizarResultados();
            atualizarDica();
        };
        el('vrRenda').addEventListener('input', aoDigitar);
        el('vrSalario').addEventListener('input', () => { editouSalario = true; aoDigitar(); });

        atualizarDica();
        atualizarResultados();
    }

    /**
     * Chamada por loadClientDashboard() (app.js) a cada recarga.
     * Só redesenha os campos na primeira vez (ou ao trocar de cliente);
     * nas demais atualiza só a renda sugerida, sem atrapalhar a digitação.
     */
    function render(transacoes, idCliente) {
        const card = el('viverRendaCard');
        if (!card) return;

        const trocouCliente = (idCliente || 'anon') !== clientId;
        clientId    = idCliente || 'anon';
        salarioAuto = mediaReceitaMensal(transacoes);

        if (trocouCliente || !el('vrRenda')) {
            const salvo = lerSalvo(clientId);
            editouSalario = salvo.salario != null && salvo.salario > 0;
            desenharBase(salvo);
            return;
        }

        if (!editouSalario) {
            const campo = el('vrSalario');
            if (campo && document.activeElement !== campo) campo.value = salarioAuto > 0 ? salarioAuto : '';
            atualizarResultados();
            atualizarDica();
        }
    }

    return { render, _calc: { mediaReceitaMensal } };
})();

console.log('✅ viver-de-renda.js carregado');
