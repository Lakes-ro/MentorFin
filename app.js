/**
 * APP.JS - ORQUESTRADOR DO PAINEL DO CLIENTE
 * ================================================
 * Este ficheiro (usado por index.html e client.html) cuida
 * SOMENTE do fluxo do cliente (login, cadastro, onboarding,
 * dashboard do cliente). O painel do administrador vive
 * exclusivamente em admin.html + admin.js.
 *
 * DEPENDÊNCIAS OBRIGATÓRIAS (devem ser carregadas ANTES deste
 * ficheiro no HTML): config.js, ui.js, auth.js, database.js,
 * dashboard.js, transactions.js, goals.js, planning.js, client.js
 *
 * ATENÇÃO: o módulo ClientModule (estado do cliente logado,
 * addTransaction, addGoal) NÃO está definido aqui — vive em
 * client.js.
 *
 * ATUALIZAÇÃO — SMART DATE + SMART INPUT (smart-input.js):
 * 1) switchClientView() chama initForm() sempre que a aba
 *    "Transações" é aberta.
 * 2) handleAddTransaction() garante que qualquer classificação
 *    automática em andamento termine antes de validar.
 *
 * ATUALIZAÇÃO — DASHBOARD FILTRÁVEL POR PERÍODO:
 * O "Resumo do Mês"/"Análise Financeira" agora tem uma barra de
 * filtro de período (igual à do Histórico: Todos/Hoje/7 dias/Este
 * mês/Personalizado — ver client.html/index.html, bloco
 * `#dashboardFilters`). getFiltroDashboardAtual() lê esses controles
 * e initDashboardFilters() liga os listeners; trocar o período
 * re-renderiza SÓ o dashboard (não recarrega metas/histórico/
 * planejamento inteiros, para ficar rápido).
 *
 * ATUALIZAÇÃO — HISTÓRICO RECOLHÍVEL:
 * O card "📋 Histórico" agora pode ser fechado/aberto via
 * toggleHistoricoCard() (botão-cabeçalho, reaproveitando as classes
 * genéricas .btn-collapse/.collapse-icon/.collapse-content que já
 * existiam em style.css sem uso).
 *
 * ATUALIZAÇÃO — AVISOS (out/2026): NotificacoesModule.inicializar()
 * (notifications.js) passou a ser chamado após o login/onboarding — o
 * arquivo existia mas não era carregado nem iniciado.
 *
 * ATUALIZAÇÃO — CICLO FINANCEIRO PERSONALIZADO (ciclo.js):
 * O cliente escolhe (Perfil → "Meu ciclo financeiro") em que dia o "mês"
 * dele começa — ex.: recebe dia 27 → ciclo 27/05 a 26/06. Dashboard e
 * Histórico ganham "Meu ciclo atual" e "Ciclo anterior" (só aparecem
 * quando o ciclo não é o mês normal). O dashboard abre já no ciclo
 * atual. Gravação via RPC definir_ciclo_financeiro (o cliente não tem
 * UPDATE direto em `clientes`).
 *
 * ATUALIZAÇÃO — CADASTRO E NOMES (phase1_identity_signup_and_names):
 * - Cadastro: o front só chama signUp com nome/apelido nos metadados.
 *   O trigger `on_auth_user_created` cria usuarios + perfil 'client' +
 *   clientes no banco. Antes eram 3 inserts + 1 RPC feitos pelo front,
 *   que falhavam em silêncio com a confirmação de e-mail ligada (sem
 *   sessão, a RLS barrava) e ainda gravavam perfil 'client' num CHECK
 *   que só aceitava 'cliente'.
 * - Onboarding: uma única RPC, `complete_signup(p_full_name,
 *   p_nickname)`.
 * - O e-mail NUNCA é usado como nome: sem nome, o usuário vai para o
 *   onboarding. validarNomesUsuario() (auth.js) + trigger
 *   `trg_validate_user_names` no banco garantem isso.
 */

// ================================================
// UTILITÁRIOS GLOBAIS
// ================================================

function toggleScreen(screenId) {
    UIModule.showScreen(screenId);
}

function closeModal(modalId) {
    UIModule.closeModal(modalId);
}

function toggleAddMetaForm() {
    document.getElementById('addMetaForm')?.classList.toggle('hidden');
}

/**
 * Abre/fecha o corpo do card "Histórico" (filtros + lista de
 * transações). O ícone (▾/▸) gira via CSS (.collapse-icon já suporta
 * rotação, ver style.css) — aqui só alternamos uma classe no ícone
 * para indicar estado recolhido, e a classe .hidden no conteúdo.
 */
function toggleHistoricoCard() {
    const conteudo = document.getElementById('historicoConteudo');
    const icone    = document.getElementById('historicoCollapseIcon');
    if (!conteudo) return;

    const estaEscondido = conteudo.classList.toggle('hidden');
    if (icone) icone.textContent = estaEscondido ? '▸' : '▾';
}

/** Abre/fecha o bloco indicado em aria-controls (importação e filtros do Histórico). */
function alternarBloco(botao) {
    const fechado = document.getElementById(botao.getAttribute('aria-controls')).classList.toggle('hidden');
    botao.setAttribute('aria-expanded', String(!fechado));
    botao.querySelector('.collapse-icon').textContent = fechado ? '▸' : '▾';
}

/**
 * Ativa uma secção do painel do cliente e executa os efeitos colaterais
 * associados a ela (ex: carregar categorias ao abrir Transações).
 * Compartilhada entre switchClientView() (clique real num item do
 * menu, com `event`) e navegarParaSecaoCliente() (navegação
 * programática, ex: botão "Definir Meta de Gastos" dentro do
 * Dashboard — não existe nenhum `event` de clique de menu nesse caso).
 */
function ativarSecaoCliente(sectionId) {
    document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
    document.getElementById(sectionId)?.classList.add('active');

    if (sectionId === 'cli-transactions') {
        garantirCategoriasCarregadas();

        if (typeof initForm === 'function') {
            initForm(false);
        }
        atualizarCampoDeData();
        GuiaLancamentoModule.aoAbrirTela();
    }

    if (sectionId === 'cli-mensagens' && typeof MensagensModule !== 'undefined') {
        MensagensModule.abrirConversa();
    }
}

function switchClientView(sectionId, event) {
    event.preventDefault();
    document.querySelectorAll('.sidebar__nav-item').forEach(b => b.classList.remove('active'));
    event.currentTarget.classList.add('active');
    ativarSecaoCliente(sectionId);
}

/**
 * Navega para uma secção do painel do cliente sem depender de um
 * clique real no menu lateral (ex: CTA "Definir Meta de Gastos" no
 * Dashboard). Sincroniza o item ativo do menu lateral pelo atributo
 * onclick, para o destaque visual continuar correto.
 */
function navegarParaSecaoCliente(sectionId) {
    document.querySelectorAll('.sidebar__nav-item').forEach(b => {
        const alvo = b.getAttribute('onclick') || '';
        b.classList.toggle('active', alvo.includes(`'${sectionId}'`));
    });
    ativarSecaoCliente(sectionId);
}

// ================================================
// PERFIL DO USUÁRIO LOGADO (nome completo + apelido)
// ================================================

// ── LEITURAS ADIANTADAS ─────────────────────────────────────────
// Cada ida ao banco custa uns 300 ms no celular. Em fila, elas somavam
// segundos na abertura. Assim que se sabe quem é a pessoa, tudo o que a
// primeira tela precisa é pedido junto; cada bloco só espera a sua parte.
let abertura = null; // { userId, perfil, cliente, categorias, painel }: promessas, usadas uma vez só

/** Quem falhar avisa no bloco que usar a leitura, não como erro solto. */
function pedirJunto(pedidos) {
    Object.values(pedidos).forEach(p => p.catch(() => {}));
    return pedidos;
}

const buscarPerfilUsuario = async (userId) => await supabaseClient
    .from(CONFIG.TABLES.USUARIOS)
    .select('nome_completo, apelido')
    .eq('id', userId)
    .maybeSingle();

const buscarLinhaDoCliente = async (userId) => await supabaseClient
    .from(CONFIG.TABLES.CLIENTES)
    .select('id, ciclo_tipo, ciclo_dia')
    .eq('id', userId)
    .maybeSingle();

/** Tudo o que loadClientDashboard mostra, em consultas simultâneas. */
function lerPainel(clientId) {
    return pedirJunto({
        transacoes:    DatabaseModule.getTransactionsByClient(clientId),
        metas:         GoalsModule.loadClientGoals(clientId),
        carteiras:     CarteirasModule.buscar(clientId),
        gamificacao:   GamificacaoModule.buscar(clientId),
        planejamentos: PlanningModule.loadClientPlannings(clientId),
        solicitacao:   buscarSolicitacaoPendente(clientId)
    });
}

/** Chamada por auth.js logo que a sessão existe, junto com a consulta do papel. */
function adiantarAbertura(userId) {
    abertura = {
        userId,
        ...pedirJunto({
            perfil:     buscarPerfilUsuario(userId),
            cliente:    buscarLinhaDoCliente(userId),
            categorias: DatabaseModule.getCategorias()
        }),
        painel: lerPainel(userId)
    };
}

/** Entrega a leitura adiantada e a esquece: a próxima vez consulta o banco de novo. */
function usarLeitura(nome, userId) {
    if (!abertura || abertura.userId !== userId) return null;
    const pedido = abertura[nome];
    abertura[nome] = null;
    return pedido;
}

let perfilUsuarioCache = null; // { nome_completo, apelido }
let perfilNaoLido = false;     // a consulta falhou: não é o mesmo que "sem nome"

async function carregarPerfilUsuario(userId) {
    try {
        const { data, error } = await (usarLeitura('perfil', userId) || buscarPerfilUsuario(userId));
        perfilUsuarioCache = data || null;
        perfilNaoLido = !!error;
    } catch (_) {
        perfilUsuarioCache = null;
        perfilNaoLido = true;
    }
    return perfilUsuarioCache;
}

/** Nome para saudação: apelido → primeiro nome → vazio. Nunca o e-mail. */
function nomeParaSaudacao(perfil) {
    if (perfil?.apelido) return perfil.apelido;
    if (perfil?.nome_completo) return perfil.nome_completo.split(' ')[0];
    return '';
}

// ================================================
// ROTEAMENTO PÓS-LOGIN (RBAC)
// ================================================

// ================================================
// CICLO FINANCEIRO DO CLIENTE (dia em que o "mês" dele começa)
// ================================================
// Quem recebe dia 27 tem um mês de 27/05 a 26/06. O ciclo vem de
// clientes.ciclo_tipo/ciclo_dia (ver ciclo.js). Padrão = mês-calendário
// (nesse caso as opções "Meu ciclo" nem aparecem — "Este mês" já serve).
const IDS_CICLO_PERFIL = { tipo: 'cicloTipo', dia: 'cicloDia', label: 'cicloDiaLabel', preview: 'cicloPreview' };
let cicloClienteAtual = { tipo: 'dia_mes', dia: 1 };

async function carregarCicloDoCliente(userId, linhaDoCliente) {
    try {
        const { data, error } = await (linhaDoCliente || buscarLinhaDoCliente(userId));
        if (error) throw error;
        cicloClienteAtual = CicloModule.deLinha(data);
    } catch (err) {
        console.warn('⚠️ carregarCicloDoCliente (usando mês normal):', err.message);
        cicloClienteAtual = CicloModule.normalizar(null);
    }
    return cicloClienteAtual;
}

function criarOpcaoDeCiclo(valor, texto) {
    const o = document.createElement('option');
    o.value = valor;
    o.textContent = texto;
    o.dataset.ciclo = '1';
    return o;
}

/**
 * (Re)monta as opções "Meu ciclo atual / Ciclo anterior" nos filtros de
 * período do Dashboard e do Histórico. Só aparecem quando o ciclo do
 * cliente não é o mês normal.
 */
function configurarOpcoesDeCiclo({ selecionarCicloAtual = false } = {}) {
    const personalizado = !CicloModule.ehMesCalendario(cicloClienteAtual);
    const hoje     = new Date();
    const atual    = CicloModule.cicloPorOffset(cicloClienteAtual, hoje, 0);
    const anterior = CicloModule.cicloPorOffset(cicloClienteAtual, hoje, -1);

    [
        { selectId: 'dashPeriodoRapido', linhaId: 'dashPeriodoPersonalizadoRow', padrao: 'mes' },
        { selectId: 'histPeriodoRapido', linhaId: 'histPeriodoPersonalizadoRow', padrao: 'todos' }
    ].forEach(({ selectId, linhaId, padrao }) => {
        const sel = document.getElementById(selectId);
        if (!sel) return;

        const valorAntes = sel.value;
        sel.querySelectorAll('option[data-ciclo]').forEach(o => o.remove());

        if (personalizado) {
            const a = criarOpcaoDeCiclo('ciclo', `Meu ciclo atual (${atual.rotuloCurto})`);
            const b = criarOpcaoDeCiclo('ciclo_anterior', `Ciclo anterior (${anterior.rotuloCurto})`);
            const ref = sel.querySelector('option[value="todos"]');
            if (ref) ref.after(a, b); else sel.prepend(a, b);
        }

        const aindaExiste = [...sel.options].some(o => o.value === valorAntes);
        sel.value = aindaExiste ? valorAntes : padrao;
        if (selecionarCicloAtual && personalizado && selectId === 'dashPeriodoRapido') sel.value = 'ciclo';

        document.getElementById(linhaId)?.classList.toggle('hidden', sel.value !== 'personalizado');
    });

    // Quem já configurou o ciclo não precisa da explicação.
    const link = document.getElementById('dashLinkCiclo');
    if (link) link.textContent = personalizado ? '📅 Mudar meu ciclo' : '📅 Meu dinheiro não entra dia 1? Configure seu ciclo';
}

async function prepararCicloDoCliente(userId, linhaDoCliente) {
    await carregarCicloDoCliente(userId, linhaDoCliente);
    configurarOpcoesDeCiclo({ selecionarCicloAtual: true });
}

/** Período do ciclo no mesmo formato dos outros filtros, ou null se não for um filtro de ciclo. */
function filtroDeCiclo(periodo) {
    if (periodo !== 'ciclo' && periodo !== 'ciclo_anterior') return null;
    const c = CicloModule.cicloPorOffset(cicloClienteAtual, new Date(), periodo === 'ciclo' ? 0 : -1);
    return { dataInicio: c.inicio, dataFim: c.fim };
}

// Períodos que o nome já explica. Os outros mostram as datas.
const NOME_DO_PERIODO = { todos: 'Tudo', hoje: 'Hoje', '7dias': 'Últimos 7 dias', mes: 'Este mês', mes_passado: 'Mês passado' };

/** Botão do período: o nome OU as datas, nunca os dois. */
function atualizarInfoPeriodoDashboard() {
    const el = document.getElementById('dashPeriodoInfo');
    if (!el) return;
    const periodo = document.getElementById('dashPeriodoRapido')?.value;
    const f = getFiltroDashboardAtual();
    // O ano só entra em datas escolhidas à mão fora do ano atual.
    const anoAtual = String(new Date().getFullYear());
    const comAno = periodo === 'personalizado' && [f.dataInicio, f.dataFim].some(d => d && !d.startsWith(anoAtual));
    const fmt = (iso) => iso.split('-').reverse().slice(0, comAno ? 3 : 2).join('/');

    if (NOME_DO_PERIODO[periodo])       el.textContent = NOME_DO_PERIODO[periodo];
    else if (f.dataInicio && f.dataFim) el.textContent = `${fmt(f.dataInicio)} a ${fmt(f.dataFim)}`;
    else if (f.dataInicio)              el.textContent = `desde ${fmt(f.dataInicio)}`;
    else if (f.dataFim)                 el.textContent = `até ${fmt(f.dataFim)}`;
    else                                el.textContent = 'Escolha as datas';
}

function preencherCamposDeCicloNoPerfil() {
    CicloModule.ligarCampos(IDS_CICLO_PERFIL);
    CicloModule.preencherCampos(IDS_CICLO_PERFIL, cicloClienteAtual);
}

async function handleSalvarCiclo() {
    let cfg;
    try {
        cfg = CicloModule.lerCampos(IDS_CICLO_PERFIL);
    } catch (e) {
        UIModule.showError(e.message);
        return;
    }

    const btn = document.getElementById('btnSalvarCiclo');
    if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }

    try {
        const { error } = await supabaseClient.rpc('definir_ciclo_financeiro', { p_tipo: cfg.tipo, p_dia: cfg.dia });
        if (error) throw error;

        cicloClienteAtual = cfg;
        configurarOpcoesDeCiclo({ selecionarCicloAtual: true });
        UIModule.closeModal('clientProfileModal');
        UIModule.showSuccess(`Ciclo salvo: seu mês ${CicloModule.descricao(cfg)}.`);
        await loadClientDashboard();
    } catch (error) {
        console.error('❌ handleSalvarCiclo:', error);
        UIModule.showError(/definir_ciclo_financeiro|schema cache|does not exist/i.test(error.message || '')
            ? 'Este recurso ainda não está disponível. Avise o seu consultor.'
            : (error.message || 'Não foi possível salvar o ciclo.'));
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Salvar meu ciclo'; }
    }
}

async function routeByRole(user, role) {
    if (role === 'admin') {
        await ContasModule.levarSessaoParaAdmin();
        return;
    }

    const needsOnboarding = await checkOnboarding(user, role);
    if (needsOnboarding) {
        abertura = null; // o cadastro ainda vai mudar: lê tudo de novo depois
        preencherOnboardingComMetadados(user);
        UIModule.showScreen('onboardingScreen');
        return;
    }

    UIModule.setText('clientNameDisplay', nomeParaSaudacao(perfilUsuarioCache));
    ClientModule.setClientId(user.id);

    // Juntas, porque nenhuma depende da outra: o painel abre mais rápido.
    const linhaDoCliente = usarLeitura('cliente', user.id) || buscarLinhaDoCliente(user.id);
    await Promise.all([
        garantirClienteProvisionado(user, linhaDoCliente),
        prepararCicloDoCliente(user.id, linhaDoCliente),
        populateCategorySelect()
    ]);
    UIModule.showScreen('clientScreen');
    await loadClientDashboard();
    ContasModule.depoisDeEntrar(user);
    OfflineModule.depoisDeAbrir();

    // Primeiro acesso: tour de 4 passos explicando o painel (tour.js)
    if (typeof TourModule !== 'undefined') TourModule.mostrarSeNecessario(user.id);

    if (typeof MensagensModule !== 'undefined') {
        MensagensModule.inicializar(user.id).catch(() => {});
    }
    if (typeof NotificacoesModule !== 'undefined') {
        NotificacoesModule.inicializar(user.id).catch(() => {});
    }
}

/**
 * Rede de segurança para contas antigas: se o usuário já tem nome em
 * `usuarios` mas falta a linha em `clientes` (ou o perfil 'client'),
 * a RPC complete_signup completa tudo de uma vez no banco.
 */
async function garantirClienteProvisionado(user, linhaDoCliente) {
    try {
        const { data: jaExiste, error } = await linhaDoCliente;

        if (error) throw error;
        if (jaExiste) return;

        const perfil = perfilUsuarioCache || await carregarPerfilUsuario(user.id);
        if (!perfil?.nome_completo) return;

        const { error: rpcError } = await supabaseClient.rpc('complete_signup', {
            p_full_name: perfil.nome_completo,
            p_nickname:  perfil.apelido || ''
        });
        if (rpcError) throw rpcError;
        abertura = null; // o cadastro acabou de ser criado: o que foi lido antes não vale

        console.log('✅ garantirClienteProvisionado: cadastro completado para', user.email);
    } catch (error) {
        console.error('❌ garantirClienteProvisionado:', error.message);
    }
}

// ================================================
// LOGIN UNIFICADO
// ================================================

async function handleLogin(event) {
    event.preventDefault();
    const email    = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const errorEl  = document.getElementById('loginError');

    if (errorEl) { errorEl.textContent = ''; errorEl.classList.add('hidden'); }

    if (!email || !password) {
        showLoginError('Preencha o e-mail e a senha.');
        return;
    }

    const btn = event.target.querySelector('button[type="submit"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Entrando...'; }

    try {
        const { user, role } = await AuthModule.login(email, password);
        await routeByRole(user, role);
    } catch (error) {
        const msg = error.message || '';

        if (msg.includes('Invalid login credentials') || msg.includes('invalid_credentials')) {
            showLoginError(
                'E-mail não encontrado ou senha incorreta.',
                `Não tem conta? <a href="#" onclick="toggleScreen('registerScreen'); return false;" style="color:#6495ff; font-weight:700;">Criar conta grátis</a>`
            );
        } else if (msg.includes('Email not confirmed')) {
            showLoginError('E-mail ainda não confirmado. Verifique sua caixa de entrada.');
        } else if (/fetch|network/i.test(msg)) {
            showLoginError('Sem internet. Para entrar é preciso conexão; depois disso, o app funciona sem ela.');
        } else {
            showLoginError(msg || 'Erro ao entrar. Tente novamente.');
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Entrar'; }
    }
}

function showLoginError(msg, extra = '') {
    const errorEl = document.getElementById('loginError');
    if (errorEl) {
        errorEl.innerHTML = '⚠️ ' + msg + (extra ? '<br><span style="font-size:12px; margin-top:6px; display:block;">' + extra + '</span>' : '');
        errorEl.classList.remove('hidden');
    }
}

/** Traduz os erros do trigger de validação de nomes do banco. */
function traduzirErroNomes(msg) {
    if (!msg) return '';
    if (msg.includes('name_equals_email'))     return 'O nome não pode ser igual ao seu e-mail.';
    if (msg.includes('nickname_equals_email')) return 'O apelido não pode ser igual ao seu e-mail.';
    if (msg.includes('name_required'))         return 'Informe o seu nome completo.';
    return msg;
}

// ================================================
// CADASTRO — o banco cria usuarios + perfil + clientes
// (trigger on_auth_user_created)
// ================================================

async function handleRegister(event) {
    event.preventDefault();

    const nome     = document.getElementById('registerNome')?.value.trim() || '';
    const apelido  = document.getElementById('registerApelido')?.value.trim() || '';
    const email    = document.getElementById('registerEmail').value.trim();
    const password = document.getElementById('registerPassword').value;
    const confirm  = document.getElementById('registerPasswordConfirm')?.value || '';
    const errorEl  = document.getElementById('registerError');

    const showErr = (msg) => {
        if (errorEl) { errorEl.textContent = '⚠️ ' + msg; errorEl.classList.remove('hidden'); }
        else UIModule.showError(msg);
    };

    if (errorEl) errorEl.classList.add('hidden');

    if (!nome || !apelido || !email || !password) {
        showErr('Preencha todos os campos.'); return;
    }

    const erroNomes = validarNomesUsuario(nome, apelido, email);
    if (erroNomes) { showErr(erroNomes); return; }

    if (password.length < 6) { showErr('A senha precisa ter no mínimo 6 caracteres.'); return; }
    if (password !== confirm) { showErr('As senhas não coincidem.'); return; }

    const btn = event.target.querySelector('button[type="submit"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Criando conta...'; }

    try {
        const { session } = await AuthModule.register(email, password, { fullName: nome, nickname: apelido });

        if (session) {
            // Confirmação de e-mail desligada: já entra direto.
            UIModule.showSuccess(`Conta criada! Bem-vindo, ${apelido}!`);
            await routeByRole(session.user, 'client');
            return;
        }

        UIModule.showSuccess(`Conta criada, ${apelido}! Confirme seu e-mail e depois faça login.`);
        event.target.reset();
        setTimeout(() => UIModule.showScreen('loginScreen'), 2500);

    } catch (error) {
        const msg = error.message || '';
        if (msg.includes('already registered') || msg.includes('already been registered')) {
            showErr('Este e-mail já tem uma conta. Faça login.');
        } else {
            showErr(traduzirErroNomes(msg) || 'Erro ao criar conta.');
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Criar Conta'; }
    }
}

// ================================================
// ONBOARDING — completa o cadastro de quem entrou sem nome
// ================================================

async function checkOnboarding(user, role) {
    if (role === 'admin') return false;

    const perfil = await carregarPerfilUsuario(user.id);
    // Sem internet, não dá para saber: pedir o nome de novo confundiria quem já tem cadastro
    if (perfilNaoLido) throw new Error('Não foi possível abrir seus dados. Confira sua internet e tente de novo.');
    return !perfil?.nome_completo || !perfil?.apelido;
}

async function handleOnboarding(event) {
    event.preventDefault();
    const nome    = document.getElementById('onboardingNome').value.trim();
    const apelido = document.getElementById('onboardingApelido').value.trim();
    const user    = AuthModule.getUser();

    if (!nome || !apelido) { UIModule.showError('Preencha todos os campos.'); return; }

    const erroNomes = validarNomesUsuario(nome, apelido, user?.email);
    if (erroNomes) { UIModule.showError(erroNomes); return; }

    const btn = event.target.querySelector('button[type="submit"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }

    try {
        const { error } = await supabaseClient.rpc('complete_signup', {
            p_full_name: nome,
            p_nickname:  apelido
        });
        if (error) throw error;

        await carregarPerfilUsuario(user.id);
        UIModule.showSuccess(`Bem-vindo, ${apelido}! 🎉`);
        await prepararCicloDoCliente(user.id);

        ClientModule.setClientId(user.id);
        UIModule.setText('clientNameDisplay', apelido);
        await populateCategorySelect();
        UIModule.showScreen('clientScreen');
        await loadClientDashboard();
        OfflineModule.depoisDeAbrir();

        if (typeof TourModule !== 'undefined') TourModule.mostrarSeNecessario(user.id);

        if (typeof MensagensModule !== 'undefined') {
            MensagensModule.inicializar(user.id).catch(() => {});
        }
        if (typeof NotificacoesModule !== 'undefined') {
            NotificacoesModule.inicializar(user.id).catch(() => {});
        }
    } catch (error) {
        console.error('❌ Erro em handleOnboarding:', error);
        UIModule.showError(traduzirErroNomes(error.message) || 'Erro ao salvar perfil');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Continuar →'; }
    }
}

// ================================================
// LOGOUT
// ================================================

async function handleLogout() {
    if (!confirm(ContasModule.perguntaDeSaida())) return;

    try {
        await AuthModule.logout();
        window.location.reload();
    } catch (error) {
        UIModule.showError('Erro ao fazer logout');
    }
}

// ================================================
// PAINEL CLIENTE — DASHBOARD
// ================================================

/**
 * "🧭 Para onde foi o dinheiro" — complementa os valores que o
 * DashboardModule já preenche com o % de cada grupo sobre a renda do
 * período e a Taxa de Poupança (substitui os antigos blocos "Renda
 * Passiva"/"Índice de Cobertura", que ficavam sempre zerados porque
 * `categorias` não distingue renda ativa de passiva).
 */
function preencherAnaliseCliente() {
    const m = DashboardModule.getData()?.metrics;
    if (!m) return;
    const renda = m.totalReceitas || 0;
    const pct = (v) => renda > 0 ? `${((v / renda) * 100).toFixed(0)}% do que entrou` : (v > 0 ? 'nada entrou neste período' : '');
    UIModule.setText('biSurvivalPct',    pct(m.custoDeSobrevivencia));
    UIModule.setText('biLifestylePct',   pct(m.custoDeVida));
    UIModule.setText('biInvestmentsPct', pct(m.aportesInvestimento));
    UIModule.setText('biDebtPct',        pct(m.custoDivida));

    const el = document.getElementById('biSavingsRate');
    if (!el) return;
    el.classList.remove('bi-value--bom', 'bi-value--atencao', 'bi-value--ruim');
    if (renda <= 0) {
        el.textContent = '—';
        UIModule.setText('biSavingsRateDetail', 'lance o que você recebe para calcular');
        return;
    }
    // Poupança = o que sobrou + o que foi investido, sobre a renda.
    const taxa = ((m.saldoDisponivel + m.aportesInvestimento) / renda) * 100;
    el.textContent = `${taxa.toFixed(0)}%`;
    el.classList.add(taxa >= 20 ? 'bi-value--bom' : taxa >= 0 ? 'bi-value--atencao' : 'bi-value--ruim');
    const pctInvestido = (m.aportesInvestimento / renda) * 100;
    const composicao = m.aportesInvestimento > 0 && m.saldoDisponivel >= 0
        ? ` · ${pctInvestido.toFixed(0)}% investido + ${(taxa - pctInvestido).toFixed(0)}% que sobrou`
        : '';
    UIModule.setText('biSavingsRateDetail',
        taxa >= 20 ? `ótimo — você guardou 20% ou mais do que recebeu${composicao}`
        : taxa >= 0 ? `do que você recebeu · o recomendado é guardar 20%${composicao}`
        : 'você gastou mais do que recebeu');
}

async function loadClientDashboard() {
    const clientId = ClientModule.getClientId();
    const user     = AuthModule.getUser();
    const leitura  = usarLeitura('painel', clientId) || lerPainel(clientId);

    const perfil = perfilUsuarioCache || (user ? await carregarPerfilUsuario(user.id) : null);
    UIModule.setText('clientNameDisplay', nomeParaSaudacao(perfil));

    // ─────────────────────────────────────────────────────────────
    // Cada bloco abaixo tem o seu PRÓPRIO try/catch, isolado dos
    // outros — uma falha num bloco (ex: dashboard) nunca impede os
    // demais (metas/transações/planejamento) de carregar. As consultas
    // já saíram todas juntas (lerPainel): aqui só se espera e desenha.
    // ─────────────────────────────────────────────────────────────

    try {
        await DashboardModule.renderClientDashboard(clientId, getFiltroDashboardAtual(), leitura);
        preencherAnaliseCliente();
        atualizarInfoPeriodoDashboard();
    } catch (error) {
        console.error('❌ loadClientDashboard (resumo/KPIs):', error);
    }

    let metasCliente = [];
    try {
        metasCliente = await leitura.metas;
        GoalsModule.renderGoals('clientMetasList', metasCliente);
    } catch (error) {
        console.error('❌ loadClientDashboard (metas):', error);
    }

    // Simulador "viver de renda" (viver-de-renda.js) — isolado dos demais blocos.
    try {
        if (typeof ViverDeRendaModule !== 'undefined') {
            ViverDeRendaModule.render(DashboardModule.getData()?.todasTransacoes || [], clientId);
        }
    } catch (error) {
        console.error('❌ loadClientDashboard (viver de renda):', error);
    }

    // Carteiras + patrimônio consolidado (carteiras.js). Vem ANTES do
    // histórico porque ele mostra o nome da carteira de cada lançamento.
    // Isolado: se a migração de carteiras ainda não rodou, o módulo se
    // desativa sozinho e nada mais é afetado.
    try {
        if (typeof CarteirasModule !== 'undefined') await CarteirasModule.render(clientId, leitura.carteiras);
    } catch (error) {
        console.error('❌ loadClientDashboard (carteiras):', error);
    }

    // Gamificação (nível, semanas em dia, saúde, missões, cofrinhos,
    // evolução, conquistas) — usa TODO o histórico, não o filtro de
    // período do Resumo. Busca as semanas marcadas e o XP guardado no
    // banco antes de desenhar. Ver gamificacao.js (regras v2).
    try {
        if (typeof GamificacaoModule !== 'undefined') {
            const todas = DashboardModule.getData()?.todasTransacoes || [];
            await GamificacaoModule.render(todas, metasCliente, clientId, { doBanco: leitura.gamificacao });
        }
    } catch (error) {
        console.error('❌ loadClientDashboard (gamificação):', error);
    }

    try {
        await loadClientTransactions(leitura.transacoes);
    } catch (error) {
        console.error('❌ loadClientDashboard (transações):', error);
    }

    try {
        await loadClientPlanning(leitura);
    } catch (error) {
        console.error('❌ loadClientDashboard (planejamento):', error);
    }
}

// ── FILTRO DE PERÍODO DO DASHBOARD ──────────────────────────────
// Espelha getFiltroHistoricoAtual() (abaixo), mas lendo os controles
// #dashPeriodoRapido/#dashDataInicio/#dashDataFim. Trocar o período
// re-renderiza SÓ o dashboard (rápido), sem tocar em metas/histórico/
// planejamento.
function getFiltroDashboardAtual() {
    const filtro  = {};
    const periodo = document.getElementById('dashPeriodoRapido')?.value || 'todos';

    // Ciclo personalizado do cliente (ex.: 27/05 a 26/06)
    const filtroCiclo = filtroDeCiclo(periodo);
    if (filtroCiclo) return filtroCiclo;

    const hojeStr = typeof getDataDeHojeFormatoInput === 'function'
        ? getDataDeHojeFormatoInput()
        : formatarDataLocal(new Date());

    if (periodo === 'hoje') {
        filtro.dataInicio = hojeStr;
        filtro.dataFim    = hojeStr;
    } else if (periodo === '7dias') {
        const seteDiasAtras = new Date();
        seteDiasAtras.setDate(seteDiasAtras.getDate() - 6);
        filtro.dataInicio = formatarDataLocal(seteDiasAtras);
        filtro.dataFim    = hojeStr;
    } else if (periodo === 'mes') {
        const agora       = new Date();
        const primeiroDia = new Date(agora.getFullYear(), agora.getMonth(), 1);
        filtro.dataInicio = formatarDataLocal(primeiroDia);
        filtro.dataFim    = formatarDataLocal(new Date(agora.getFullYear(), agora.getMonth() + 1, 0)); // inclui a parcela que vence ainda neste mês
    } else if (periodo === 'mes_passado') {
        const agora                = new Date();
        const primeiroDiaMesPassado = new Date(agora.getFullYear(), agora.getMonth() - 1, 1);
        const ultimoDiaMesPassado   = new Date(agora.getFullYear(), agora.getMonth(), 0);
        filtro.dataInicio = formatarDataLocal(primeiroDiaMesPassado);
        filtro.dataFim    = formatarDataLocal(ultimoDiaMesPassado);
    } else if (periodo === 'personalizado') {
        const inicio = document.getElementById('dashDataInicio')?.value;
        const fim    = document.getElementById('dashDataFim')?.value;
        if (inicio) filtro.dataInicio = inicio;
        if (fim)    filtro.dataFim    = fim;
    }
    else {
        // 'todos' = tudo até o período atual. Parcelas de meses futuros ficam de fora.
        filtro.dataFim = CicloModule.fimDoPeriodoAtual(cicloClienteAtual);
    }

    return filtro;
}

async function atualizarDashboardComFiltro() {
    const clientId = ClientModule.getClientId();
    if (!clientId) return;
    await DashboardModule.renderClientDashboard(clientId, getFiltroDashboardAtual());
    preencherAnaliseCliente();
    atualizarInfoPeriodoDashboard();
}

function initDashboardFilters() {
    const selectPeriodo      = document.getElementById('dashPeriodoRapido');
    const linhaPersonalizada = document.getElementById('dashPeriodoPersonalizadoRow');
    const inputInicio        = document.getElementById('dashDataInicio');
    const inputFim           = document.getElementById('dashDataFim');

    if (!selectPeriodo) return; // elemento não existe nesta página — não faz nada

    selectPeriodo.addEventListener('change', () => {
        const personalizado = selectPeriodo.value === 'personalizado';
        linhaPersonalizada?.classList.toggle('hidden', !personalizado);
        atualizarDashboardComFiltro();
    });

    inputInicio?.addEventListener('change', atualizarDashboardComFiltro);
    inputFim?.addEventListener('change', atualizarDashboardComFiltro);
}

// ── HISTÓRICO DE TRANSAÇÕES: cache local + filtros por período ──
let clienteTransacoesCache = [];

async function loadClientTransactions(transacoesPedidas) {
    try {
        clienteTransacoesCache = await transacoesPedidas;
        renderClientTransactionHistory();
    } catch (error) {
        console.error('Erro transações cliente:', error);
    }
}

function getFiltroHistoricoAtual() {
    const filtro  = {};
    const tipo    = document.getElementById('histFiltroTipo')?.value || '';
    const periodo = document.getElementById('histPeriodoRapido')?.value || 'todos';

    if (tipo) filtro.type = tipo;

    const carteiraId = document.getElementById('histFiltroCarteira')?.value || '';
    if (carteiraId) filtro.carteiraId = carteiraId;

    const filtroCiclo = filtroDeCiclo(periodo);
    if (filtroCiclo) { Object.assign(filtro, filtroCiclo); return filtro; }

    const hojeStr = typeof getDataDeHojeFormatoInput === 'function'
        ? getDataDeHojeFormatoInput()
        : formatarDataLocal(new Date());

    if (periodo === 'hoje') {
        filtro.dataInicio = hojeStr;
        filtro.dataFim    = hojeStr;
    } else if (periodo === '7dias') {
        const seteDiasAtras = new Date();
        seteDiasAtras.setDate(seteDiasAtras.getDate() - 6);
        filtro.dataInicio = formatarDataLocal(seteDiasAtras);
        filtro.dataFim    = hojeStr;
    } else if (periodo === 'mes') {
        const agora       = new Date();
        const primeiroDia = new Date(agora.getFullYear(), agora.getMonth(), 1);
        filtro.dataInicio = formatarDataLocal(primeiroDia);
        filtro.dataFim    = formatarDataLocal(new Date(agora.getFullYear(), agora.getMonth() + 1, 0)); // inclui a parcela que vence ainda neste mês
    } else if (periodo === 'mes_passado') {
        const agora                = new Date();
        const primeiroDiaMesPassado = new Date(agora.getFullYear(), agora.getMonth() - 1, 1);
        const ultimoDiaMesPassado   = new Date(agora.getFullYear(), agora.getMonth(), 0);
        filtro.dataInicio = formatarDataLocal(primeiroDiaMesPassado);
        filtro.dataFim    = formatarDataLocal(ultimoDiaMesPassado);
    } else if (periodo === 'personalizado') {
        const inicio = document.getElementById('histDataInicio')?.value;
        const fim    = document.getElementById('histDataFim')?.value;
        if (inicio) filtro.dataInicio = inicio;
        if (fim)    filtro.dataFim    = fim;
    } else if (periodo === 'futuros') {
        filtro.dataDepoisDe = CicloModule.fimDoPeriodoAtual(cicloClienteAtual);
    } else {
        filtro.dataFim = CicloModule.fimDoPeriodoAtual(cicloClienteAtual);
        filtro.periodoCompleto = true;
    }

    return filtro;
}

function formatarDataLocal(d) {
    const ano = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const dia = String(d.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
}

/** Com os filtros fechados, o botão diz o que está filtrado. */
function atualizarResumoDoFiltro() {
    const ativos = [['histPeriodoRapido', 'todos'], ['histFiltroTipo', ''], ['histFiltroCarteira', '']]
        .map(([id, padrao]) => { const s = document.getElementById(id); return s && s.value !== padrao ? s.selectedOptions[0]?.textContent : ''; })
        .filter(Boolean);
    UIModule.setText('histFiltroResumo', ativos.length ? `🔍 Filtro: ${ativos.join(' · ')}` : '🔍 Filtrar');
}

function renderClientTransactionHistory() {
    const filtro = getFiltroHistoricoAtual();
    atualizarResumoDoFiltro();
    TransactionsModule.renderTransactions('transactionHistoryList', filtro, clienteTransacoesCache);
}

function initHistoryFilters() {
    const selectPeriodo      = document.getElementById('histPeriodoRapido');
    const linhaPersonalizada = document.getElementById('histPeriodoPersonalizadoRow');
    const inputInicio        = document.getElementById('histDataInicio');
    const inputFim           = document.getElementById('histDataFim');
    const selectTipo         = document.getElementById('histFiltroTipo');

    if (!selectPeriodo) return;

    selectPeriodo.addEventListener('change', () => {
        const personalizado = selectPeriodo.value === 'personalizado';
        linhaPersonalizada?.classList.toggle('hidden', !personalizado);
        renderClientTransactionHistory();
    });

    inputInicio?.addEventListener('change', renderClientTransactionHistory);
    inputFim?.addEventListener('change', renderClientTransactionHistory);
    selectTipo?.addEventListener('change', renderClientTransactionHistory);
    document.getElementById('histFiltroCarteira')?.addEventListener('change', renderClientTransactionHistory);
}

async function loadClientPlanning(leitura = {}) {
    try {
        const clientId  = ClientModule.getClientId();
        const plannings = await (leitura.planejamentos || PlanningModule.loadClientPlannings(clientId));

        const container = document.getElementById('clientPlanningList');
        if (container) {
            if (!plannings || plannings.length === 0) {
                container.innerHTML = '<p class="empty-state">Seu consultor ainda não publicou um planejamento. Toque em “Pedir planejamento” para solicitar.</p>';
            } else {
                container.innerHTML = plannings.map(p => `
                    <div class="card" style="margin-bottom: 15px;">
                        <h3>${escaparHtml(p.titulo)}</h3>
                        ${p.recomendacoes ? `<p style="color:#a0a0b0; margin-top:10px; white-space:pre-line;">${escaparHtml(p.recomendacoes)}</p>` : ''}
                        ${p.detalhes      ? `<p style="color:#6b7c8f; margin-top:8px; font-size:13px; white-space:pre-line;">${escaparHtml(p.detalhes)}</p>` : ''}
                    </div>
                `).join('');
            }
        }

        await atualizarAreaSolicitacaoPlanejamento(leitura.solicitacao || buscarSolicitacaoPendente(clientId));
    } catch (error) {
        console.error('Erro planning cliente:', error);
    }
}

// ================================================
// SOLICITAÇÃO DE PLANEJAMENTO (CLIENTE)
// ================================================

const buscarSolicitacaoPendente = async (clientId) => await supabaseClient
    .from('solicitacoes_planejamento')
    .select('id, created_at')
    .eq('client_id', clientId)
    .eq('status', 'pendente')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

async function atualizarAreaSolicitacaoPlanejamento(solicitacaoPedida) {
    const area = document.getElementById('clientPlanningRequestArea');
    if (!area) return;

    try {
        const { data, error } = await solicitacaoPedida;

        if (error) throw error;

        if (data) {
            const dataFormatada = new Date(data.created_at).toLocaleDateString('pt-BR');
            area.innerHTML = `
                <div class="empty-state" style="padding:16px; font-style:normal; text-align:left; background:rgba(100,150,255,0.06); border-radius:10px; border:1px solid rgba(100,150,255,0.15); margin-bottom:15px;">
                    📨 Você solicitou um planejamento em ${dataFormatada}. ${data._pendente ? 'O pedido vai para o seu consultor quando a internet voltar.' : 'Seu consultor foi avisado e vai montar em breve.'}
                </div>
            `;
        } else {
            area.innerHTML = `
                <button type="button" class="btn btn--secondary" onclick="abrirModalSolicitarPlanejamento()" style="margin-bottom:15px;">
                    📩 Pedir planejamento
                </button>
            `;
        }
    } catch (err) {
        console.error('❌ atualizarAreaSolicitacaoPlanejamento:', err.message);
        area.innerHTML = '';
    }
}

function abrirModalSolicitarPlanejamento() {
    const campoMensagem = document.getElementById('solicitarPlanejamentoMensagem');
    if (campoMensagem) campoMensagem.value = '';
    UIModule.openModal('modalSolicitarPlanejamento');
}

async function handleEnviarSolicitacaoPlanejamento() {
    const clientId = ClientModule.getClientId();
    const mensagem = document.getElementById('solicitarPlanejamentoMensagem')?.value.trim() || '';

    const btn = document.getElementById('btnEnviarSolicitacaoPlanejamento');
    if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }

    try {
        const { error } = await supabaseClient
            .from('solicitacoes_planejamento')
            .insert({ client_id: clientId, mensagem: mensagem || null });

        if (error) throw error;

        UIModule.closeModal('modalSolicitarPlanejamento');
        UIModule.showSuccess(OfflineModule.semRede()
            ? 'Pedido guardado! Ele vai para o seu consultor quando a internet voltar.'
            : 'Pedido enviado! Seu consultor foi avisado.');
        await loadClientPlanning();
    } catch (err) {
        console.error('❌ handleEnviarSolicitacaoPlanejamento:', err.message);
        UIModule.showError(err.message || 'Erro ao enviar a solicitação.');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Enviar pedido'; }
    }
}

// ================================================
// EDIÇÃO E EXCLUSÃO DE TRANSAÇÕES
// ================================================

let transacaoEmEdicaoId = null;

async function abrirModalEditarTransacao(transactionId) {
    const clicada = clienteTransacoesCache.find(t => t.id === transactionId);
    if (!clicada) {
        UIModule.showError('Transação não encontrada — tente recarregar a página.');
        return;
    }
    // Tocou na entrada de um aporte: quem tem categoria, meta e destino é a saída
    const transacao = AportesModule.aporteDoEspelho(clicada, clienteTransacoesCache) || clicada;
    transactionId = transacao.id;

    transacaoEmEdicaoId = transactionId;

    document.getElementById('editTransId').value          = transactionId;
    document.getElementById('editTransDescription').value = transacao.descricao || '';
    document.getElementById('editTransValue').value        = transacao.valor;
    document.getElementById('editTransDate').value          = transacao.data_competencia || '';

    await popularCategoriaEdicao(transacao.categoria_id);

    // A meta vai por parâmetro: as opções do seletor ainda não existem neste
    // ponto, e definir `.value` antes delas deixaria o campo vazio.
    await atualizarSeletorDeMeta('editTransCategory', 'editTransMetaWrapper', 'editTransMeta', transacao.meta_id || '');

    if (typeof CarteirasModule !== 'undefined') {
        CarteirasModule.preencherSelect('editTransCarteira', 'editTransCarteiraWrapper', transacao.carteira_id);
    }

    atualizarDestinoNaEdicao(AportesModule.espelhoDe(transacao, clienteTransacoesCache)?.carteira_id || '');
    ParcelasModule.avisoNaEdicao(transacao);
    UIModule.openModal('editTransactionModal');
}

async function popularCategoriaEdicao(categoriaSelecionadaId) {
    const campo = document.getElementById('editTransCategoryBusca');
    if (!campo) return;

    campo.disabled = true;
    campo.placeholder = 'Carregando categorias...';
    try {
        categoriasDoFormulario = await DatabaseModule.getCategorias();
        campo.placeholder = PLACEHOLDER_CATEGORIA;
    } catch (err) {
        console.error('❌ popularCategoriaEdicao:', err.message);
        UIModule.showError('Não foi possível carregar as categorias. Feche e abra a edição de novo.');
    } finally {
        campo.disabled = false;
    }
    definirCategoriaNoCampo('editTransCategory', categoriaSelecionadaId || '');
}

async function handleSalvarEdicaoTransacao() {
    const id          = document.getElementById('editTransId').value;
    const descricao   = document.getElementById('editTransDescription').value.trim();
    const categoriaId = document.getElementById('editTransCategory').value;
    const valor       = parseFloat(document.getElementById('editTransValue').value);
    const data        = document.getElementById('editTransDate').value;
    const metaId      = document.getElementById('editTransMeta')?.value || null;
    const carteiraId  = document.getElementById('editTransCarteira')?.value || null;

    if (avisarTextoSemEscolha('editTransCategory', 'categoria')) return;
    if (avisarTextoSemEscolha('editTransCarteira', 'carteira'))  return;
    if (destinoVisivel('editTransDestino') && avisarTextoSemEscolha('editTransDestino', 'carteira')) return;
    // Transferência entre carteiras nasce sem descrição obrigatória e continua assim
    const original    = clienteTransacoesCache.find(t => t.id === id);
    if (!descricao && !original?.transferencia_id && avisarSemDescricao('editTransDescription')) return;
    if (!categoriaId)          { UIModule.showError('Selecione uma categoria'); return; }
    if (!data)                 { UIModule.showError('A data é obrigatória'); return; }
    if (!valor || valor <= 0)  { UIModule.showError('Informe um valor válido'); return; }

    const aporte    = destinoVisivel('editTransDestino');
    const destinoId = aporte ? document.getElementById('editTransDestino').value : '';
    const espelho   = AportesModule.espelhoDe(original, clienteTransacoesCache);
    // Aporte antigo, de antes do destino existir, pode ser salvo sem ele
    if (aporte && !destinoId && (espelho || !AportesModule.ehAporte(original)) && avisarSemDestino('editTransDestino')) return;

    const btn = document.getElementById('btnSalvarEdicaoTransacao');
    if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }

    try {
        const categorias = await DatabaseModule.getCategorias();
        const cat        = categorias.find(c => c.id === categoriaId);
        if (!cat) throw new Error('Categoria inválida');

        const camposDaCompra = {
            categoria_id: categoriaId,
            descricao,
            tipo: cat.tipo,
            meta_id: cat.grupo === 'investimento' ? (metaId || null) : null,
            ...(carteiraId ? { carteira_id: carteiraId } : {})
        };
        if (ParcelasModule.ehParcela(original)) {
            if (cat.tipo !== 'despesa') throw new Error('Uma compra parcelada precisa de uma categoria de gasto.');
            await ParcelasModule.atualizarCompra(original.parcelamento_id, camposDaCompra);
        }
        const linha = { ...camposDaCompra, valor, data_competencia: data };
        const plano = AportesModule.planejarEdicao({
            original, espelho, aporte, destinoId, categorias,
            linha: { ...linha, client_id: original.client_id, origem: original.origem }
        });
        if (destinoId) await AportesModule.garantirInicio(CarteirasModule.getCarteiras().find(c => c.id === destinoId), data);
        await ClientModule.updateTransaction(id, { ...linha, ...plano.campos });
        await plano.depois();

        fecharModalEdicaoTransacao();
        UIModule.showSuccess('Transação atualizada!');
        await loadClientDashboard();
    } catch (error) {
        UIModule.showError(error.message || 'Erro ao atualizar transação');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Salvar Alterações'; }
    }
}

function fecharModalEdicaoTransacao() {
    CampoBuscaModule.fechar();
    UIModule.closeModal('editTransactionModal');
}

async function handleDeletarTransacao() {
    const id = document.getElementById('editTransId').value;
    if (!id) return;
    await excluirTransacaoComConfirmacao(id, fecharModalEdicaoTransacao);
}

async function handleDeletarTransacaoRapido(transactionId) {
    await excluirTransacaoComConfirmacao(transactionId);
}

async function excluirTransacaoComConfirmacao(transactionId, aoConcluir) {
    const alvo = clienteTransacoesCache.find(t => t.id === transactionId);
    if (ParcelasModule.ehParcela(alvo)) { ParcelasModule.abrirExclusao(alvo, aoConcluir); return; }
    const ehTransferencia = !!alvo?.transferencia_id;
    const ehAporte = AportesModule.ehAporte(alvo) || !!AportesModule.aporteDoEspelho(alvo, clienteTransacoesCache);
    const pergunta = ehTransferencia && ehAporte
        ? 'Este dinheiro foi guardado em uma carteira sua. Excluir desfaz as duas partes: ele volta para a conta de origem e sai do investimento. Continuar?'
        : ehTransferencia
        ? 'Esta transação é uma transferência entre carteiras. Excluir também remove a outra ponta (saída e entrada saem juntas). Continuar?'
        : 'Tem certeza que deseja excluir esta transação? Esta ação não pode ser desfeita.';
    if (!confirm(pergunta)) return;

    try {
        await ClientModule.deleteTransaction(transactionId);
        UIModule.showSuccess('Transação excluída!');
        if (typeof aoConcluir === 'function') aoConcluir();
        await loadClientDashboard();
    } catch (error) {
        UIModule.showError(error.message || 'Erro ao excluir transação');
    }
}

/** Descrição é obrigatória. Só espaços também não vale (o `required` do HTML deixaria passar). */
function avisarSemDescricao(campoId) {
    const campo = document.getElementById(campoId);
    if (campo.value.trim()) return false;
    UIModule.showError('Escreva a descrição: o que foi ou onde foi.');
    campo.focus();
    return true;
}

// ── DATA DO LANÇAMENTO ──
// Hoje: só uma linha "📅 Hoje". Outro dia, data vazia ou toque em "Trocar data": o campo aparece.
let campoDeDataAberto = false;

function atualizarCampoDeData() {
    const campo = document.getElementById('transDate');
    if (!campo) return;
    // Vazio também aparece: o navegador precisa poder apontar o erro
    const mostrar = campoDeDataAberto || campo.value !== getDataDeHojeFormatoInput();
    document.getElementById('transDateWrapper').classList.toggle('hidden', !mostrar);
    document.getElementById('transDataAtalho').classList.toggle('hidden', mostrar);
}

function abrirCampoDeData() {
    campoDeDataAberto = true;
    atualizarCampoDeData();
    document.getElementById('transDate').focus();
}

/** Lançamento registrado: a data volta para hoje, e o campo se recolhe. */
function recolherCampoDeData() {
    campoDeDataAberto = false;
    atualizarCampoDeData();
}

// ── ADICIONAR TRANSAÇÃO (CLIENTE) ──

async function handleAddTransaction(event) {
    event.preventDefault();

    if (typeof aguardarClassificacaoSmartInputPendente === 'function') {
        await aguardarClassificacaoSmartInputPendente();
    }

    if (avisarSemDescricao('transDescription')) return;

    // Texto digitado que não virou escolha: avisa, em vez de gravar outra coisa
    if (avisarTextoSemEscolha('transCategory', 'categoria')) return;
    if (avisarTextoSemEscolha('transCarteira', 'carteira'))  return;
    if (destinoVisivel('transDestino') && avisarTextoSemEscolha('transDestino', 'carteira')) return;

    if (!document.getElementById('transCategory').value &&
        typeof autoClassify === 'function') {
        await autoClassify(document.getElementById('transDescription').value.trim());
    }

    const clientId    = ClientModule.getClientId();
    const categoriaId = document.getElementById('transCategory').value;
    const valor       = parseFloat(document.getElementById('transValue').value);
    const data        = document.getElementById('transDate').value;
    const descricao   = document.getElementById('transDescription').value.trim();
    const metaId      = document.getElementById('transMeta')?.value || null;
    const carteiraId  = document.getElementById('transCarteira')?.value || null;

    if (!categoriaId) { UIModule.showError('Selecione uma categoria'); return; }
    if (!data)         { UIModule.showError('A data é obrigatória'); return; }

    // Lido antes de qualquer espera: o formulário pode ser redesenhado no meio
    const guardando = destinoVisivel('transDestino');
    const destinoId = guardando ? document.getElementById('transDestino').value : '';
    if (guardando && !destinoId && avisarSemDestino('transDestino')) return;
    if (avisarMetaNaoCriada()) return;

    try {
        const categorias = await DatabaseModule.getCategorias();
        const cat        = categorias.find(c => c.id === categoriaId);
        if (!cat) throw new Error('Categoria inválida');

        if (!ParcelasModule.confirmarGastoComFatura([cat.nome], carteiraId)) return;

        const base = {
            client_id:        clientId,
            categoria_id:     categoriaId,
            descricao,
            tipo: cat.tipo,
            meta_id: cat.grupo === 'investimento' ? (metaId || null) : null,
            // Sem carteira escolhida (ou migração pendente) o campo nem é enviado:
            // o banco usa a carteira principal.
            ...(carteiraId ? { carteira_id: carteiraId } : {})
        };
        const parcelado = cat.tipo === 'despesa' ? ParcelasModule.lerFormulario() : null;
        let aviso = 'Transação registrada!';
        if (parcelado) {
            const linhas = ParcelasModule.montarParcelas({ base, total: valor, dataCompra: data, ...parcelado });
            if (linhas.some(l => l.valor <= 0)) throw new Error('O valor é pequeno demais para essa quantidade de parcelas.');
            await DatabaseModule.addTransactionsBulk(linhas);
            aviso = `Compra parcelada em ${linhas.length}x! A 1ª parcela vence em ${ParcelasModule.dataBR(linhas[0].data_competencia)}.`;
        } else if (destinoId) {
            const carteiras = CarteirasModule.getCarteiras();
            const destino   = carteiras.find(c => c.id === destinoId);
            const linha     = {
                ...base, valor, data_competencia: data,
                carteira_id: carteiraId || await AportesModule.garantirOrigem(clientId, carteiras, data)
            };
            await AportesModule.garantirInicio(destino, data);
            await DatabaseModule.addTransactionsBulk(AportesModule.montarPar(linha, destinoId, categorias));
            aviso = `${UIModule.formatCurrency(valor)} guardado em “${destino.nome}”.`;
        } else {
            await ClientModule.addTransaction({ ...base, valor, data_competencia: data });
        }

        if (typeof RegrasAprendidasModule !== 'undefined') {
            try {
                await RegrasAprendidasModule.salvarOuAtualizarRegra({
                    clienteId:   clientId,
                    termoBusca:  descricao,
                    categoriaId: cat.id,
                    tipo:        cat.tipo
                });
            } catch (regraErr) {
                console.warn('⚠️ Falha ao salvar regra aprendida (transação já foi registrada normalmente):', regraErr.message);
            }
        }

        event.target.reset();
        definirCategoriaNoCampo('transCategory', categoriaId); // solta a "escolha do usuário" para o próximo

        // reset() volta o seletor de carteira ao primeiro item; restaura a última usada
        if (typeof CarteirasModule !== 'undefined') CarteirasModule.atualizarSelects();

        if (typeof initForm === 'function') {
            initForm(true);
        }
        recolherCampoDeData();

        atualizarSeletorDeMeta('transCategory', 'transMetaWrapper', 'transMeta');

        document.getElementById('transDescription')?.focus();

        UIModule.showSuccess(aviso);
        await loadClientDashboard();
    } catch (error) {
        UIModule.showError(error.message || 'Erro ao registrar transação');
    }
}

// ================================================
// VÍNCULO OPCIONAL: TRANSAÇÃO → META/CAIXINHA
// ================================================

/**
 * @param {string} [metaInicial] - meta já ligada ao lançamento (tela de edição).
 *        Sem ela, mantém a que estiver escolhida no seletor.
 */
async function atualizarSeletorDeMeta(idCategoriaHidden, idWrapper, idSelect, metaInicial) {
    const wrapper        = document.getElementById(idWrapper);
    const select          = document.getElementById(idSelect);
    const categoriaAtual  = document.getElementById(idCategoriaHidden)?.value;
    if (!wrapper || !select) return;
    const podeCriar = idSelect === 'transMeta';
    const esconder  = () => {
        wrapper.classList.add('hidden');
        select.value = '';
        if (podeCriar) mostrarNovaMeta();
    };

    if (!categoriaAtual) { esconder(); return; }

    try {
        const categorias = typeof getCategoriasParaClassificacao === 'function'
            ? await getCategoriasParaClassificacao()
            : await DatabaseModule.getCategorias();

        const categoria = categorias.find(c => c.id === categoriaAtual);

        if (!categoria || categoria.grupo !== 'investimento') { esconder(); return; }

        const clientId = ClientModule.getClientId();
        const metas    = await DatabaseModule.getMetasByClient(clientId);

        if (!metas.length && !podeCriar) { esconder(); return; }

        const valorSelecionadoAntes = metaInicial !== undefined ? metaInicial : select.value;

        select.innerHTML = '<option value="">Nenhuma meta</option>' +
            metas.map(m => `<option value="${m.id}">${escaparHtml(m.nome)}</option>`).join('') +
            (podeCriar ? `<option value="${CRIAR_META}">➕ Criar meta</option>` : '');

        if (valorSelecionadoAntes && [...select.options].some(o => o.value === valorSelecionadoAntes)) {
            select.value = valorSelecionadoAntes;
        }

        wrapper.classList.remove('hidden');
        if (podeCriar) mostrarNovaMeta();
    } catch (err) {
        console.error('❌ atualizarSeletorDeMeta:', err.message);
        wrapper.classList.add('hidden');
        // Falha de rede não pode desligar a meta ao salvar a edição.
        if (metaInicial !== undefined) {
            select.innerHTML = '<option value="">Nenhuma meta</option>';
            if (metaInicial) select.add(new Option('Meta atual', metaInicial, true, true));
        }
    }
}

// ── Criar meta sem sair do lançamento (última opção de #transMeta) ──
const CRIAR_META = 'criar';

function mostrarNovaMeta(focar = false) {
    const criando = document.getElementById('transMeta').value === CRIAR_META;
    document.getElementById('novaMetaCampos').classList.toggle('hidden', !criando);
    if (criando && focar) document.getElementById('novaMetaNome').focus();
}

/** true (e avisa) se a pessoa pediu "Criar meta" e ainda não criou: não registra sem a meta em silêncio. */
function avisarMetaNaoCriada() {
    if (document.getElementById('transMeta').value !== CRIAR_META) return false;
    UIModule.showError('Toque em “Criar meta” para terminar, ou escolha “Nenhuma meta”.');
    document.getElementById('novaMetaNome').focus();
    return true;
}

async function criarMetaNoLancamento() {
    const campoNome  = document.getElementById('novaMetaNome');
    const campoValor = document.getElementById('novaMetaValor');
    const nome  = campoNome.value.trim();
    const valor = parseFloat(campoValor.value);
    if (!nome)        { UIModule.showError('Dê um nome para a meta.'); campoNome.focus(); return; }
    if (!(valor > 0)) { UIModule.showError('Diga quanto quer juntar.'); campoValor.focus(); return; }

    const btn = document.getElementById('btnNovaMeta');
    if (btn.disabled) return; // Enter repetido não cria duas
    btn.disabled = true;
    try {
        const clientId = ClientModule.getClientId();
        const meta = await ClientModule.addGoal({ client_id: clientId, nome, valor_necessario: valor, valor_economizado: 0 });
        campoNome.value = campoValor.value = '';
        await atualizarSeletorDeMeta('transCategory', 'transMetaWrapper', 'transMeta', meta.id);
        UIModule.showSuccess(`Meta “${nome}” criada e escolhida!`);
        GoalsModule.renderGoals('clientMetasList', await GoalsModule.loadClientGoals(clientId));
    } catch (error) {
        console.error('❌ criarMetaNoLancamento:', error);
        UIModule.showError('Erro ao criar meta');
    } finally {
        btn.disabled = false;
    }
}

// ================================================
// PARA ONDE FOI O DINHEIRO (aporte = transferência; regras em aportes.js)
// ================================================

const destinoVisivel = (selectId) => !document.getElementById(`${selectId}Wrapper`)?.classList.contains('hidden');

function initCamposDeDestino() {
    [['transDestino', 'transCarteira', 'transDate'], ['editTransDestino', 'editTransCarteira', 'editTransDate']].forEach(([id, idOrigem, idData]) => {
        AportesModule.ligarCampo(id, () => ({
            clienteId: ClientModule.getClientId(),
            carteiras: CarteirasModule.getCarteiras(),
            origemId:  document.getElementById(idOrigem).value,
            data:      document.getElementById(idData).value || getDataDeHojeFormatoInput(),
            aoCriar:   CarteirasModule.aoCriarDestino
        }));
    });
    document.getElementById('editTransCarteira')?.addEventListener('change', () => atualizarDestinoNaEdicao());
}

/** Formulário de registro. Chamado por ParcelasModule a cada mudança. Compra parcelada fica de fora. */
function atualizarDestinoDoAporte() {
    const categoria = categoriasDoFormulario.find(c => c.id === document.getElementById('transCategory')?.value);
    const mostrar = categoria?.grupo === 'investimento' && CarteirasModule.estaDisponivel() && !ParcelasModule.lerFormulario();
    document.getElementById('transDestinoWrapper')?.classList.toggle('hidden', !mostrar);
    // Não refaz a lista com a pessoa digitando nela
    if (mostrar && !CampoBuscaModule.textoPendente('transDestino')) AportesModule.preencher('transDestino');
}

/** Edição. Sem `destinoId`, mantém o que está escolhido (mudou a categoria ou a carteira). */
function atualizarDestinoNaEdicao(destinoId = document.getElementById('editTransDestino').value) {
    const categoria = categoriasDoFormulario.find(c => c.id === document.getElementById('editTransCategory').value);
    const original  = clienteTransacoesCache.find(t => t.id === transacaoEmEdicaoId);
    const mostrar = categoria?.grupo === 'investimento' && CarteirasModule.estaDisponivel() && !ParcelasModule.ehParcela(original);
    document.getElementById('editTransDestinoWrapper').classList.toggle('hidden', !mostrar);
    AportesModule.preencher('editTransDestino', { selecionado: destinoId });
    document.getElementById('editTransDestinoAviso').classList
        .toggle('hidden', !AportesModule.ehAporte(original) || !!AportesModule.espelhoDe(original, clienteTransacoesCache));
}

function avisarSemDestino(selectId) {
    UIModule.showError('Diga para onde foi o dinheiro: uma caixinha do mesmo banco ou outra conta. Se ela ainda não existe, toque no campo e em “➕ Criar”.');
    CampoBuscaModule.focar(selectId);
    return true;
}

// ── ADICIONAR META (CLIENTE) ──

async function handleAddMeta(event) {
    event.preventDefault();
    const clientId = ClientModule.getClientId();
    const nome     = document.getElementById('metaName').value.trim();
    const valor    = parseFloat(document.getElementById('metaValue').value);

    try {
        await ClientModule.addGoal({ client_id: clientId, nome, valor_necessario: valor, valor_economizado: 0 });
        event.target.reset();
        UIModule.showSuccess('Meta criada!');
        await loadClientDashboard();
    } catch (_) { UIModule.showError('Erro ao criar meta'); }
}

// ── PERFIL CLIENTE ──
// Nome completo, apelido e e-mail em linhas separadas — o e-mail
// nunca aparece no lugar do nome.

async function showClientProfile() {
    const user   = AuthModule.getUser();
    const perfil = perfilUsuarioCache || (user ? await carregarPerfilUsuario(user.id) : null);

    UIModule.setText('profileClientName',     perfil?.nome_completo || 'Nome não informado');
    UIModule.setText('profileClientNickname', perfil?.apelido       || '—');
    UIModule.setText('profileClientEmail',    user?.email           || '');
    preencherCamposDeCicloNoPerfil();
    if (typeof NotificacoesModule !== 'undefined') NotificacoesModule.atualizarBotaoAvisos();
    if (typeof SomModule !== 'undefined') SomModule.atualizarBotoes();
    ContasModule.atualizarBotoes(user);
    UIModule.openModal('clientProfileModal');
}

// ================================================
// INICIALIZAÇÃO
// ================================================

async function waitForSupabase(maxAttempts = 20) {
    for (let i = 0; i < maxAttempts; i++) {
        if (typeof supabaseClient !== 'undefined' && supabaseClient !== null) return true;
        await new Promise(r => setTimeout(r, 100));
    }
    return false;
}

// ================================================
// CATEGORIAS (plano de contas)
// ================================================

let categoriasEstado = 'idle'; // 'idle' | 'carregando' | 'ok' | 'vazio' | 'erro'

const GRUPO_LABEL_SELECT = {
    essencial:      '🏠 Contas obrigatórias (casa, mercado, saúde, transporte)',
    estilo_de_vida: '🎯 Lazer, delivery e compras',
    investimento:   '💰 Guardar dinheiro (reserva e investimentos)',
    divida:         '💳 Parcelas e dívidas',
    transferencia:  '🔄 Entre suas contas (não é gasto)',
    renda:          '📈 Dinheiro que entrou'
};

/** Nome no banco → palavras que o cliente entende. O nome original continua valendo na busca. */
const NOMES_SIMPLES = {
    'Aporte em Investimentos':   'Guardar dinheiro',
    'Fundo para Troca de Carro': 'Guardar para trocar de carro',
    'Fundo para Viagens':        'Guardar para viagens',
    'Rendimentos de Renda Fixa': 'Rendimento (poupança, CDB)',
    'Dividendos':                'Dividendos (lucro de ações)'
};

/** Nome curto dos grupos nas listas do cliente (Histórico e importação). */
const GRUPO_LABEL_CLIENTE = {
    essencial:      '🏠 Contas obrigatórias',
    estilo_de_vida: '🎯 Lazer e compras',
    investimento:   '💰 Dinheiro guardado',
    divida:         '💳 Parcelas e dívidas',
    transferencia:  '🔄 Entre suas contas',
    renda:          '📈 Dinheiro que entrou'
};

const PLACEHOLDER_CATEGORIA = '🔎 Digite a categoria (ex.: mercado)';

// Grupos de despesa primeiro (fluxo do dia a dia), renda por último. A
// convenção "Receita antes de Despesa" vale para RESUMOS/LISTAS; aqui o
// agrupamento por finalidade é intencional: é assim que o cliente procura
// a categoria de um gasto.
const ORDEM_GRUPOS = ['essencial', 'estilo_de_vida', 'investimento', 'divida', 'transferencia', 'renda'];

let categoriasDoFormulario = []; // lista usada pelos campos de categoria (nova transação e edição)

function setCategorySelectState(state, categorias = []) {
    const campo = document.getElementById('transCategoryBusca');
    if (!campo) return;

    if (state === 'ok') categoriasDoFormulario = categorias;
    campo.disabled = state === 'carregando';
    campo.placeholder = {
        carregando: 'Carregando categorias...',
        ok:         PLACEHOLDER_CATEGORIA,
        vazio:      'Nenhuma categoria cadastrada — digite para criar',
        erro:       '⚠️ Falha ao carregar — toque aqui para tentar de novo'
    }[state];
    definirCategoriaNoCampo('transCategory', '');
}

/** Categorias no formato do CampoBuscaModule, na ordem dos grupos. */
function itensDeCategoria() {
    const pos = (g) => { const i = ORDEM_GRUPOS.indexOf(g); return i === -1 ? 99 : i; };
    return [...categoriasDoFormulario]
        .sort((a, b) => (pos(a.grupo) - pos(b.grupo)) || nomeNaTela(a).localeCompare(nomeNaTela(b), 'pt-BR'))
        .map(c => ({
            id:     c.id,
            nome:   nomeNaTela(c),
            grupo:  GRUPO_LABEL_SELECT[c.grupo] || c.grupo || 'Outras',
            rotulo: c.tipo === 'receita' ? 'entrada' : 'saída',
            // também encontra pelo nome original, sinônimo, código contábil e nome do grupo
            busca:  [c.nome, ...(c.palavras_chave || []), c.codigo_contabil, GRUPO_LABEL_SELECT[c.grupo]].filter(Boolean).join(' ')
        }));
}

/**
 * Preenche o campo de categoria por código (sugestão, edição, limpeza).
 * `dica` é a linha pequena abaixo do campo. A escolha feita PELA PESSOA
 * marca data-escolhida-pelo-usuario: a sugestão automática não a troca
 * (ver categoriaTravadaPeloUsuario em smart-input.js).
 */
function definirCategoriaNoCampo(idCategoria, categoriaId, dica = '') {
    const oculto = document.getElementById(idCategoria);
    if (!oculto) return;
    oculto.value = categoriaId || '';
    delete oculto.dataset.escolhidaPeloUsuario;
    UIModule.setText(`${idCategoria}Dica`, dica);
    CampoBuscaModule.sincronizar(idCategoria);
    if (idCategoria === 'transCategory') ParcelasModule.atualizarFormulario();
}

/** true (e avisa) se há texto digitado que não corresponde a nenhuma opção. */
function avisarTextoSemEscolha(chave, oQue) {
    const texto = CampoBuscaModule.textoPendente(chave);
    if (!texto) return false;
    UIModule.showError(`“${texto}” não está na sua lista. Escolha uma ${oQue} da lista ou toque em “➕ Criar”.`);
    CampoBuscaModule.focar(chave);
    return true;
}

function initCamposDeCategoria() {
    initCamposDeDestino();
    [
        ['transCategory',     'transMetaWrapper',     'transMeta'],
        ['editTransCategory', 'editTransMetaWrapper', 'editTransMeta']
    ].forEach(([idCategoria, idMetaWrapper, idMeta]) => {
        const oculto = document.getElementById(idCategoria);
        const input  = document.getElementById(`${idCategoria}Busca`);
        if (!oculto || !input) return;

        CampoBuscaModule.registrar(idCategoria, {
            input,
            obterItens: itensDeCategoria,
            obterId:    () => oculto.value,
            definirId:  (id) => { oculto.value = id; },
            aoEscolher: (item) => {
                if (item) oculto.dataset.escolhidaPeloUsuario = '1';
                else delete oculto.dataset.escolhidaPeloUsuario;
                UIModule.setText(`${idCategoria}Dica`, '');
                if (idCategoria === 'transCategory' && typeof TransactionFormState !== 'undefined') {
                    TransactionFormState.categoriaId   = item?.id || null;
                    TransactionFormState.categoriaNome = item?.nome || null;
                    TransactionFormState.tipo          = categoriasDoFormulario.find(c => c.id === item?.id)?.tipo || null;
                }
                atualizarSeletorDeMeta(idCategoria, idMetaWrapper, idMeta);
                if (idCategoria === 'transCategory') ParcelasModule.atualizarFormulario();
                else atualizarDestinoNaEdicao();
            },
            criarSemTexto: idCategoria === 'transCategory',
            opcoesDeCriar: (texto) => texto
                ? opcoesDeCriarCategoria(texto, categoriasDoFormulario)
                : [{ rotulo: 'Criar categoria personalizada', criar: () => { abrirModalNovaCategoria(); return null; } }]
        });
    });

    // Falhou ao carregar? Tocar no campo tenta de novo.
    document.getElementById('transCategoryBusca')?.addEventListener('focus', () => {
        if (categoriasEstado === 'erro') populateCategorySelect();
    });
}

async function populateCategorySelect() {
    categoriasEstado = 'carregando';
    setCategorySelectState('carregando');

    try {
        const categorias = await (usarLeitura('categorias', AuthModule.getUser()?.id) || DatabaseModule.getCategorias());

        if (!categorias || categorias.length === 0) {
            categoriasEstado = 'vazio';
            setCategorySelectState('vazio');
            console.warn('⚠️ categorias retornou vazio (0 categorias).');
            return;
        }

        categoriasEstado = 'ok';
        setCategorySelectState('ok', categorias);
    } catch (err) {
        categoriasEstado = 'erro';
        setCategorySelectState('erro');
        console.error('❌ Erro ao carregar categorias:', err.message);
        UIModule.showError('Não foi possível carregar as categorias. Toque no campo para tentar de novo.');
    }
}

async function garantirCategoriasCarregadas() {
    if (categoriasEstado === 'ok' || categoriasEstado === 'carregando') return;
    await populateCategorySelect();
}

/**
 * Campo de mensagem: cresce sozinho conforme o texto (até ~6 linhas).
 * Enter envia / Shift+Enter quebra linha já é tratado em
 * mensagens-cliente.js.
 */
function initAutoResizeMensagem() {
    const campo = document.getElementById('mensagemTexto');
    if (!campo) return;
    const ajustar = () => {
        campo.style.height = 'auto';
        campo.style.height = Math.min(campo.scrollHeight, 160) + 'px';
    };
    campo.addEventListener('input', ajustar);
}

// ================================================
// LOGIN COM GOOGLE (Supabase OAuth)
// ================================================
// Requer o provedor Google ATIVO em Supabase → Authentication →
// Sign In / Providers → Google (Client ID + Secret do Google Cloud) e
// a URL deste site em Authentication → URL Configuration → Redirect URLs.
// Na volta do Google, o supabase-js lê o token da URL e o
// initializeApp() → checkSession() segue o fluxo normal: conta nova cai
// no onboarding (nome/apelido), conta existente vai direto ao painel.
async function loginComGoogle() {
    const botoes = document.querySelectorAll('.btn-google');
    botoes.forEach(b => { b.disabled = true; });
    try {
        const { error } = await supabaseClient.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: window.location.origin + window.location.pathname,
                queryParams: { prompt: 'select_account' }
            }
        });
        if (error) throw error;
    } catch (error) {
        botoes.forEach(b => { b.disabled = false; });
        const msg = /provider is not enabled|Unsupported provider/i.test(error.message || '')
            ? 'Login com Google ainda não está ativado. Use e-mail e senha por enquanto.'
            : 'Não foi possível entrar com Google. Tente novamente.';
        mostrarErroLogin(msg);
        console.error('❌ loginComGoogle:', error);
    }
}

function mostrarErroLogin(msg) {
    const el = document.getElementById('loginError');
    if (el) { el.textContent = msg; el.classList.remove('hidden'); }
    else UIModule.showError(msg);
}

/** Se o Google/Supabase devolveu erro na URL (?error=... ou #error=...), mostra no login. */
function tratarRetornoOAuth() {
    const params = new URLSearchParams(window.location.search + '&' + window.location.hash.replace(/^#/, ''));
    const erro = params.get('error_description') || params.get('error');
    if (!erro) return;
    console.error('❌ Retorno OAuth:', erro);
    const msg = /database error/i.test(erro)
        ? 'Sua conta Google foi reconhecida, mas o cadastro não pôde ser concluído. Avise o administrador.'
        : 'Não foi possível entrar com Google: ' + erro.replace(/\+/g, ' ');
    history.replaceState(null, '', window.location.pathname);
    setTimeout(() => mostrarErroLogin(msg), 0);
}

/** Onboarding de conta Google: já sugere o nome que veio do Google. */
function preencherOnboardingComMetadados(user) {
    const meta = user?.user_metadata || {};
    const nome = (meta.full_name || meta.name || '').trim();
    const campoNome = document.getElementById('onboardingNome');
    const campoApelido = document.getElementById('onboardingApelido');
    if (campoNome && !campoNome.value && nome && nome.toLowerCase() !== (user.email || '').toLowerCase()) {
        campoNome.value = nome;
    }
    if (campoApelido && !campoApelido.value && nome) {
        campoApelido.value = (meta.given_name || nome.split(' ')[0] || '').trim();
    }
}

// ── Volta da internet (offline.js) ──
/** Redesenhar no meio de um lançamento apagaria o que a pessoa está fazendo. */
function pessoaNoMeioDeAlgo() {
    return !!document.querySelector('.modal:not(.hidden)')
        || !!document.activeElement?.matches?.('input, select, textarea')
        || ['transDescription', 'transValue'].some(id => document.getElementById(id)?.value)
        || !document.getElementById('importReviewContainer')?.classList.contains('hidden');
}

let mudancasEsperando = null; // tabelas que mudaram e ainda não foram para a tela

/** Chegaram dados novos do servidor: atualiza a tela assim que a pessoa estiver livre. */
async function mostrarDadosNovos(tabelas) {
    if (mudancasEsperando) { tabelas.forEach(t => mudancasEsperando.add(t)); return; }
    mudancasEsperando = new Set(tabelas);
    while (pessoaNoMeioDeAlgo()) await new Promise(r => setTimeout(r, 1000));
    const mudaram = mudancasEsperando;
    mudancasEsperando = null;
    const user = AuthModule.getUser();
    if (!user) return;

    if (mudaram.has('usuarios'))   await carregarPerfilUsuario(user.id);
    if (mudaram.has('categorias')) await populateCategorySelect();
    if (mudaram.has('clientes')) {
        await carregarCicloDoCliente(user.id);
        configurarOpcoesDeCiclo();
    }
    await loadClientDashboard();
    if (mudaram.has('mensagens_cliente')) await MensagensModule.atualizar();
}

/** O acesso venceu ou foi encerrado: pede login. O que não foi enviado continua no aparelho. */
function pedirLoginDeNovo() {
    // Recarrega: o painel pode estar no meio da abertura e voltaria por cima do login
    try { sessionStorage.setItem('mentorfin_login_de_novo', '1'); } catch (_) { /* sem storage: só não explica */ }
    window.location.reload();
}

/** Depois de pedirLoginDeNovo, explica por que o login apareceu. */
function explicarLoginDeNovo() {
    try {
        if (!sessionStorage.getItem('mentorfin_login_de_novo')) return;
        sessionStorage.removeItem('mentorfin_login_de_novo');
        showLoginError('Entre de novo para continuar. O que você lançou está guardado neste aparelho.');
    } catch (_) { /* sem storage */ }
}

async function initializeApp() {
    OfflineModule.aoMudar(mostrarDadosNovos);
    OfflineModule.aoPerderSessao(pedirLoginDeNovo);
    initCamposDeCategoria();
    initHistoryFilters();
    initDashboardFilters();
    initAutoResizeMensagem();

    try {
        const ok = await waitForSupabase();
        if (!ok) throw new Error('Supabase não inicializou');

        tratarRetornoOAuth();

        const user = await AuthModule.checkSession();
        if (user) {
            // Limpa o token do Google que fica no endereço após o login.
            if (/access_token|[?&]code=/.test(window.location.href)) {
                history.replaceState(null, '', window.location.pathname);
            }
            await routeByRole(user, AuthModule.getUserRole());
        } else if (!ContasModule.abrirPainelSeForOCaso()) {
            ContasModule.atualizarBotoes(null);
            // "Criar minha conta" vindo da demonstração → abre o cadastro.
            UIModule.showScreen(window.location.hash === '#criar-conta' ? 'registerScreen' : 'loginScreen');
            explicarLoginDeNovo();
        }

        console.log('✅ App (cliente) inicializado');
    } catch (error) {
        console.error('❌ Erro ao inicializar:', error);
        UIModule.showScreen('carregandoScreen');
        mostrarRedeFraca({ parado: true }); // script da tela de carregamento, no HTML
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeApp);
} else {
    initializeApp();
}

console.log('✅ app.js (cliente) carregado');
