/**
 * CONTAS.JS — Trocar entre a conta de cliente e a de administrador
 * ================================================
 * Padrão: script global (`ContasModule`). Sem import/export.
 * Usado por: index.html, client.html e admin.html.
 * Depende de: config.js (CHAVES_SESSAO, PAINEL_ADMIN, criarClienteSupabase)
 * e push.js.
 *
 * Quem é cliente e administrador tem DUAS contas, com logins diferentes.
 * Cada área guarda a sua sessão em uma chave própria do navegador, então as
 * duas ficam abertas no mesmo aparelho e trocar é só mudar de página.
 *
 * Nada aqui dá permissão a ninguém: a conta de cliente continua sem acesso
 * ao painel, e a de administrador exige o login dela uma vez por aparelho.
 *
 * O botão aparece no Perfil do cliente quando a conta tem a marca
 * `app_metadata.tambem_admin` (só o servidor grava) ou quando este aparelho
 * já tem a sessão de administrador aberta.
 */

const ContasModule = (() => {
    const temSessao = (area) => {
        try { return !!localStorage.getItem(CHAVES_SESSAO[area]); } catch (_) { return false; }
    };
    const apagarSessao = (area) => {
        try { localStorage.removeItem(CHAVES_SESSAO[area]); } catch (_) { /* sem storage */ }
    };

    const parametro = () => new URLSearchParams(window.location.search).get('conta');
    const limparParametro = () => {
        if (parametro()) history.replaceState(null, '', window.location.pathname + window.location.hash);
    };

    const irParaAdmin   = () => { window.location.href = 'admin.html'; };
    const irParaCliente = () => { window.location.href = 'index.html?conta=cliente'; };

    /**
     * O administrador entrou pela tela de login do cliente: a sessão vai para
     * a chave do painel. É movida, não copiada, porque duas cópias tentariam
     * renovar o mesmo acesso e uma derrubaria a outra.
     */
    async function levarSessaoParaAdmin() {
        await supabaseClient.auth.stopAutoRefresh();
        await OfflineModule.esquecer();
        const sessao = localStorage.getItem(CHAVES_SESSAO.cliente);
        if (sessao) {
            localStorage.setItem(CHAVES_SESSAO.admin, sessao);
            apagarSessao('cliente');
        }
        irParaAdmin();
    }

    /** Sem conta de cliente aberta, mas com a de administrador: abre o painel. */
    function abrirPainelSeForOCaso() {
        if (!temSessao('admin') || parametro() === 'cliente') return false;
        irParaAdmin();
        return true;
    }

    function podeSerAdmin(user) {
        return user?.app_metadata?.tambem_admin === true || temSessao('admin');
    }

    /** Mostra ou esconde os botões do app do cliente. */
    function atualizarBotoes(user) {
        document.getElementById('btnTrocarParaAdmin')?.classList.toggle('hidden', !podeSerAdmin(user));
        document.getElementById('voltarAoAdmin')?.classList.toggle('hidden', !temSessao('admin'));
    }

    /** Botão "Trocar para administrador". Pede o login só na primeira vez. */
    function trocarParaAdmin() {
        if (temSessao('admin')) { irParaAdmin(); return; }
        UIModule.closeModal('clientProfileModal');
        mostrarErro('');
        UIModule.openModal('contaAdminModal');
        document.getElementById('contaAdminEmail')?.focus();
    }

    function mostrarErro(texto) {
        const el = document.getElementById('contaAdminErro');
        if (!el) return;
        el.textContent = texto ? '⚠️ ' + texto : '';
        el.classList.toggle('hidden', !texto);
    }

    /** Entra na conta de administrador sem mexer na de cliente. */
    async function entrarComoAdmin(event) {
        event.preventDefault();
        const campoSenha = document.getElementById('contaAdminSenha');
        const btn = event.target.querySelector('button[type="submit"]');
        mostrarErro('');
        if (btn) { btn.disabled = true; btn.textContent = 'Entrando...'; }

        const outro = criarClienteSupabase('admin', { autoRefreshToken: false });
        try {
            const { data, error } = await outro.auth.signInWithPassword({
                email:    document.getElementById('contaAdminEmail').value.trim(),
                password: campoSenha.value
            });
            if (error) throw error;

            const { data: perfis, error: erroPerfil } = await outro
                .from(CONFIG.TABLES.USUARIOS_PERFIS)
                .select('perfil')
                .eq('usuario_id', data.user.id);
            if (erroPerfil) throw erroPerfil;
            if (!(perfis || []).some(p => p.perfil === 'admin')) {
                throw new Error('Esta conta não é de administrador.');
            }
            campoSenha.value = '';
            irParaAdmin();
        } catch (err) {
            await outro.auth.signOut().catch(() => {});
            apagarSessao('admin');
            const msg = err.message || '';
            mostrarErro(/invalid.*credentials/i.test(msg) ? 'E-mail ou senha incorretos.'
                : /fetch|network/i.test(msg) ? 'Sem conexão. Tente de novo.'
                : (msg || 'Não foi possível entrar.'));
            if (btn) { btn.disabled = false; btn.textContent = 'Entrar'; }
        }
    }

    /**
     * "Sair" vale para as duas contas deste aparelho: deixar a de administrador
     * aberta depois de sair seria um risco em computador emprestado. Também
     * tira o aparelho da lista de avisos do administrador.
     */
    async function sairDeTudo() {
        const encerrar = async () => {
            for (const area of ['admin', 'cliente']) {
                if (!temSessao(area)) continue;
                const propria = (area === 'admin') === PAINEL_ADMIN;
                const cliente = propria ? supabaseClient : criarClienteSupabase(area, { autoRefreshToken: false });
                try {
                    if (area === 'admin' && typeof PushModule !== 'undefined') await PushModule.desligarAdmin(cliente);
                    await cliente.auth.signOut();
                } catch (err) {
                    console.warn('⚠️ Sair:', err.message);
                }
            }
        };
        // Sem internet, não prende a pessoa: as sessões são apagadas do mesmo jeito.
        await Promise.race([encerrar(), new Promise(r => setTimeout(r, 5000))]);
        apagarSessao('admin');
        apagarSessao('cliente');
        apagarDadosDoAparelho();
    }

    /** Cópia dos dados do cliente (offline.js). Em computador emprestado, não pode ficar. */
    function apagarDadosDoAparelho() {
        try {
            indexedDB.deleteDatabase(OFFLINE_BANCO);
            localStorage.removeItem(OFFLINE_PENDENTES);
        } catch (_) { /* sem storage */ }
    }

    function perguntaDeSaida() {
        const pergunta = temSessao('admin') && temSessao('cliente')
            ? 'Sair das suas duas contas (cliente e administrador) neste aparelho?'
            : 'Tem certeza que deseja sair?';
        let naoEnviados = 0;
        try { naoEnviados = Number(localStorage.getItem(OFFLINE_PENDENTES)) || 0; } catch (_) { /* sem storage */ }
        if (!naoEnviados) return pergunta;
        return `⚠️ ${naoEnviados === 1 ? '1 item ainda não foi enviado' : `${naoEnviados} itens ainda não foram enviados`} e `
            + `só existe${naoEnviados === 1 ? '' : 'm'} neste aparelho. Se sair agora, você perde o que não foi enviado.\n\n${pergunta}`;
    }

    /** Veio de um aviso do painel sem a sessão de administrador: já pede o login. */
    function depoisDeEntrar(user) {
        const pediuAdmin = parametro() === 'admin';
        limparParametro();
        atualizarBotoes(user);
        if (pediuAdmin && podeSerAdmin(user)) trocarParaAdmin();
    }

    return {
        temSessao, irParaAdmin, irParaCliente, levarSessaoParaAdmin, abrirPainelSeForOCaso,
        atualizarBotoes, trocarParaAdmin, entrarComoAdmin, sairDeTudo, perguntaDeSaida, depoisDeEntrar
    };
})();

console.log('✅ contas.js carregado');
