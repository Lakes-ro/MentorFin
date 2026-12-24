/**
 * CONFIG.JS - CONFIGURAÇÃO CENTRALIZADA
 * ================================================
 * persistSession: true — o sistema tem duas páginas de entrada
 * separadas (index.html/client.html para clientes, admin.html para o
 * administrador). Com a sessão gravada em localStorage ela sobrevive à
 * troca de página e a recarregamentos, permitindo que auth.js
 * (checkSession) restaure o usuário autenticado.
 *
 * ATUALIZAÇÃO — SEM E-MAIL DO ADMIN NO CÓDIGO:
 * O papel de administrador agora vem do banco (usuarios_perfis, perfil
 * 'admin' — ver auth.js e admin.js). O e-mail do admin foi retirado
 * daqui: este arquivo é público (qualquer visitante consegue lê-lo).
 *
 * CORREÇÃO — "PRECISO LOGAR TODA VEZ":
 * auth.signOut() do Supabase, sem parâmetro, usa scope 'global' —
 * encerra a sessão do usuário em TODOS os aparelhos e abas. Bastava
 * clicar "Sair" no computador (ou abrir o admin.html com conta de
 * cliente, que desloga quem não é admin) para o celular perder a
 * sessão: na próxima abertura o refresh token não existe mais
 * ("Refresh Token Not Found", 400) e a tela de login volta.
 * Agora todo signOut vale só para ESTE navegador (scope 'local'),
 * em qualquer arquivo que o chame.
 */

const CONFIG = {
    SUPABASE: {
        URL: 'https://aypthqwdugetcnglmopy.supabase.co',
        ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF5cHRocXdkdWdldGNuZ2xtb3B5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzIzMzM2OTQsImV4cCI6MjA4NzkwOTY5NH0.C3XJI7Ro4tcyEhhxnlZD5FznoN6EOyeheC1Zbp6ZBUM'
    },

    TABLES: {
        USUARIOS:        'usuarios',
        USUARIOS_PERFIS: 'usuarios_perfis',
        CLIENTES:        'clientes',
        TRANSACOES:      'transacoes',
        METAS:           'metas',
        PLANEJAMENTOS:   'planejamentos',
        PLANO_DE_CONTAS: 'plano_de_contas',
        CATEGORIAS:      'categorias'
    },

    UI: {
        MESSAGE_TIMEOUT:       3000,
        ANIMATION_DURATION:    300,
        CHART_UPDATE_INTERVAL: 5000,
        DEBOUNCE_DELAY:        300
    },

    FORMAT: {
        CURRENCY:    'BRL',
        LOCALE:      'pt-BR',
        DATE_FORMAT: 'dd/MM/yyyy'
    },

    VIEWS: {
        CLIENT_DASHBOARD:    'cli-dashboard',
        CLIENT_TRANSACTIONS: 'cli-transactions',
        CLIENT_GOALS:        'cli-goals',
        CLIENT_PLANNING:     'cli-planning',
        ADMIN_CLIENTS:       'admin-clients',
        ADMIN_DASHBOARDS:    'admin-dashboards',
        ADMIN_METAS:         'admin-metas',
        ADMIN_PLANNING:      'admin-planning',
        ADMIN_TRANSACTIONS:  'admin-transactions'
    }
};

let supabaseClient = null;

/** Cópia dos dados do cliente no aparelho (offline.js) e quantos itens dela ainda não foram enviados. */
const OFFLINE_BANCO     = 'mentorfin-offline';
const OFFLINE_PENDENTES = 'mentorfin-offline-pendentes';

/** admin.html é a única página com <body class="app-body">. */
const PAINEL_ADMIN = document.body.classList.contains('app-body');

/**
 * Cada área guarda a própria sessão, para a pessoa que é cliente e
 * administrador ficar com as duas contas abertas (ver contas.js).
 * A do cliente é a chave padrão do Supabase: mudá-la desloga todo mundo.
 */
const CHAVES_SESSAO = {
    cliente: `sb-${new URL(CONFIG.SUPABASE.URL).hostname.split('.')[0]}-auth-token`,
    admin:   'mentorfin-sessao-admin'
};

/**
 * Login e renovação da sessão com prazo. Sem ele, em rede fraca um pedido sem
 * resposta segurava a sessão, e todas as consultas junto, sem fim.
 */
function buscarComPrazo(endereco, opcoes = {}) {
    if (!String(endereco).includes('/auth/v1/')) return fetch(endereco, opcoes);
    const controle = new AbortController();
    const prazo = setTimeout(() => controle.abort(), 12000);
    return fetch(endereco, { ...opcoes, signal: controle.signal }).finally(() => clearTimeout(prazo));
}

function criarClienteSupabase(area, opcoesAuth = {}) {
    const cliente = window.supabase.createClient(CONFIG.SUPABASE.URL, CONFIG.SUPABASE.ANON_KEY, {
        global: { fetch: buscarComPrazo },
        auth: {
            persistSession:     true,
            autoRefreshToken:   true,
            detectSessionInUrl: false,
            storageKey:         CHAVES_SESSAO[area],
            ...opcoesAuth
        }
    });

    // "Sair" encerra só a sessão deste navegador (ver cabeçalho).
    const signOutOriginal = cliente.auth.signOut.bind(cliente.auth);
    cliente.auth.signOut = (opcoes = {}) => signOutOriginal({ scope: 'local', ...opcoes });
    return cliente;
}

function initSupabase() {
    if (supabaseClient) return true; // evita 2º cliente (2 refresh concorrentes)
    if (!window.supabase) {
        console.error('❌ SDK Supabase não carregado');
        return false;
    }

    try {
        supabaseClient = criarClienteSupabase(PAINEL_ADMIN ? 'admin' : 'cliente');
        if (!PAINEL_ADMIN && typeof OfflineModule !== 'undefined') OfflineModule.ligar(supabaseClient);
        console.log('✅ Supabase conectado (sessão persistida)');
        return true;
    } catch (error) {
        console.error('❌ Erro ao inicializar Supabase:', error);
        return false;
    }
}

/** Bibliotecas que só algumas telas usam: baixadas na hora, para não atrasar a abertura. */
const BIBLIOTECAS = {
    CSV:      'https://cdn.jsdelivr.net/npm/papaparse@5.7.2/papaparse.min.js',
    GRAFICOS: 'https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js',
    PDF:       'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    PDF_APOIO: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'
};
const scriptsPedidos = {};

/** Baixa um script uma vez só. Se falhar, a próxima chamada tenta de novo. */
function carregarScript(src) {
    scriptsPedidos[src] ??= new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = () => {
            delete scriptsPedidos[src];
            s.remove();
            reject(new Error('Não foi possível carregar ' + src));
        };
        document.head.appendChild(s);
    });
    return scriptsPedidos[src];
}

/**
 * Nome da categoria como aparece para quem está usando. O cliente vê palavras do
 * dia a dia (NOMES_SIMPLES, em app.js); o mentor vê o nome do banco. Só para mostrar:
 * regras, comparações e gravação continuam com `categoria.nome`.
 */
function nomeNaTela(categoria) {
    const nome = categoria?.nome || '';
    return (typeof NOMES_SIMPLES !== 'undefined' && NOMES_SIMPLES[nome]) || nome;
}

/**
 * Ordem única das listas de lançamentos: data mais recente primeiro e, no
 * mesmo dia, o último registrado primeiro. As duas partes de uma
 * transferência têm o mesmo created_at: transferencia_id as mantém juntas e
 * tipo põe a saída antes da entrada. O id só evita que empates troquem de lugar.
 */
function ordenarLancamentos(consulta) {
    return consulta
        .order('data_competencia', { ascending: false })
        .order('created_at',       { ascending: false })
        .order('transferencia_id')
        .order('tipo')
        .order('id');
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSupabase);
} else {
    initSupabase();
}

console.log('✅ config.js carregado');
