/**
 * AVISOS-CLIENTES.JS — Enviar aviso para os clientes (admin.html)
 * ================================================
 * Padrão: script global (`AvisosClientesModule`). Sem import/export.
 * Depende de: supabaseClient, allClientes, normalizarBusca, openModal,
 *             closeModal, showToast (admin.js), situacaoClientes
 *             (clientes.js), clienteParado (dashboards.js), escaparHtml.
 *
 * Aberto pelo botão "📣 Enviar aviso" (aba Clientes) ou por "📣 Avisar",
 * no "⋯" de um cliente, que já vem marcado.
 *
 * Quem envia é a função do Supabase "mentorfin-enviar-aviso": ela grava a
 * mensagem na conversa de cada cliente e manda o push para quem ativou os
 * avisos. O navegador não tem acesso aos aparelhos dos clientes.
 */

const AvisosClientesModule = (() => {
    const FUNCAO = 'mentorfin-enviar-aviso';
    const TEXTO_PRONTO = 'Oi! Passando para lembrar de lançar seus gastos da semana. Leva 1 minutinho. 😉';

    const marcados = new Set();
    let comPush  = null; // Set de ids com avisos ativados; null = ainda não se sabe
    let enviando = false;

    const el = (id) => document.getElementById(id);

    function init() {
        if (!el('btn-enviar-aviso') || init.feito) return;
        init.feito = true;

        el('btn-enviar-aviso').addEventListener('click', () => abrir());
        el('btn-confirmar-aviso').addEventListener('click', enviar);
        el('aviso-texto').addEventListener('input', atualizarResumo);
        el('aviso-busca').addEventListener('input', filtrar);
        el('aviso-grupos').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-grupo]');
            if (btn) alternarGrupo(btn.dataset.grupo);
        });
        el('aviso-lista').addEventListener('change', (e) => {
            if (e.target.checked) marcados.add(e.target.value);
            else marcados.delete(e.target.value);
            atualizarResumo();
        });
    }

    async function abrir(clienteId = null) {
        if (enviando) { openModal('modal-aviso'); return; }
        if (!allClientes.length) { showToast('Cadastre um cliente antes de enviar um aviso.', 'error'); return; }

        marcados.clear();
        if (clienteId) marcados.add(clienteId);
        comPush = null;

        el('aviso-texto').value = TEXTO_PRONTO;
        el('aviso-busca').value = '';
        desenharLista();
        atualizarResumo();
        openModal('modal-aviso');
        // Quem veio pelo "⋯" pode estar no fim da lista
        el('aviso-lista').querySelector('input:checked')?.closest('label').scrollIntoView({ block: 'nearest' });

        const { data, error } = await chamar({ acao: 'quem_recebe' });
        if (error) return; // sem a informação, a lista só não mostra quem está com os avisos desligados
        comPush = new Set(data.com_push || []);
        desenharLista();
        atualizarResumo();
    }

    /** Chama a função e devolve { data } ou { error: texto, incerto }. */
    async function chamar(body) {
        try {
            const { data, error } = await supabaseClient.functions.invoke(FUNCAO, { body });
            if (!error) return { data: data || {} };
            // Resposta de erro da função traz o motivo; sem resposta, não dá para saber se chegou lá.
            const resposta = typeof error.context?.json === 'function' ? error.context : null;
            const motivo = await resposta?.json().catch(() => null);
            console.error(`❌ ${FUNCAO}:`, error.message);
            return { error: motivo?.erro || 'Sem resposta do servidor.', incerto: !resposta || resposta.status >= 500 };
        } catch (err) {
            console.error(`❌ ${FUNCAO}:`, err.message);
            return { error: 'Sem resposta do servidor.', incerto: true };
        }
    }

    const idsDoGrupo = (grupo) => allClientes
        .filter(c => grupo === 'todos' || (situacaoClientes[c.id]?.risco && clienteParado(situacaoClientes[c.id].diasSem)))
        .map(c => c.id);

    const grupoEscolhido = (ids) => ids.length > 0 && ids.length === marcados.size && ids.every(id => marcados.has(id));

    /** Marca exatamente o grupo; tocar de novo desmarca. */
    function alternarGrupo(grupo) {
        const ids = idsDoGrupo(grupo);
        const jaEra = grupoEscolhido(ids);
        marcados.clear();
        if (!jaEra) ids.forEach(id => marcados.add(id));
        el('aviso-lista').querySelectorAll('input').forEach(i => { i.checked = marcados.has(i.value); });
        atualizarResumo();
    }

    function desenharLista() {
        el('aviso-lista').innerHTML = allClientes.map(c => `
            <label class="aviso-cliente" data-nome="${escaparHtml(normalizarBusca(c.nome))}">
                <input type="checkbox" value="${c.id}" ${marcados.has(c.id) ? 'checked' : ''}>
                <span class="aviso-cliente__nome dado-sensivel">${escaparHtml(c.nome)}</span>
                ${comPush && !comPush.has(c.id) ? '<span class="aviso-cliente__sem">🔕 Avisos desligados</span>' : ''}
            </label>`).join('');
        filtrar();
    }

    function filtrar() {
        const termo = normalizarBusca(el('aviso-busca').value);
        el('aviso-lista').querySelectorAll('.aviso-cliente').forEach(l =>
            l.classList.toggle('hidden', !l.dataset.nome.includes(termo)));
    }

    function atualizarResumo() {
        el('aviso-grupos').innerHTML = [['todos', 'Todos'], ['parados', '💤 Parados']].map(([grupo, rotulo]) => {
            const ids = idsDoGrupo(grupo);
            if (!ids.length) return '';
            const ativo = grupoEscolhido(ids);
            return `<button type="button" class="clientes-filtro ${ativo ? 'active' : ''}" data-grupo="${grupo}"
                aria-pressed="${ativo}">${rotulo} <strong>${ids.length}</strong></button>`;
        }).join('');

        const total = marcados.size;
        const sem   = comPush ? [...marcados].filter(id => !comPush.has(id)).length : 0;
        el('aviso-resumo').textContent = !sem ? ''
            : sem === total ? 'Sem avisos no celular: a mensagem aparece quando abrir o app.'
            : `${sem} sem avisos no celular: a mensagem aparece quando ${sem === 1 ? 'abrir' : 'abrirem'} o app.`;

        const btn = el('btn-confirmar-aviso');
        btn.disabled = enviando || !total || !el('aviso-texto').value.trim();
        btn.textContent = enviando ? 'Enviando...'
            : !total ? 'Escolha quem recebe'
            : `Enviar para ${total} ${total === 1 ? 'cliente' : 'clientes'}`;
    }

    async function enviar() {
        const texto = el('aviso-texto').value.trim();
        if (enviando || !texto || !marcados.size) return;

        enviando = true;
        atualizarResumo();
        const { data, error, incerto } = await chamar({ acao: 'enviar', texto, clientes: [...marcados] });
        enviando = false;
        atualizarResumo();

        if (error) {
            showToast(`Não foi possível enviar. ${error}${incerto ? ' Antes de tentar de novo, veja em Mensagens se o aviso já entrou.' : ''}`, 'error');
            return;
        }
        closeModal('modal-aviso');
        const soNoApp = data.clientes - data.no_celular;
        showToast(!soNoApp ? 'Aviso enviado para o celular!'
            : !data.no_celular ? 'Mensagem enviada! Aparece quando abrir o app.'
            : `Aviso enviado! No celular: ${data.no_celular}. Só ao abrir o app: ${soNoApp}.`);
    }

    return { init, abrir };
})();

console.log('✅ avisos-clientes.js carregado');
