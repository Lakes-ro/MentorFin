/**
 * OFFLINE.JS — App do cliente sem internet e com internet fraca
 * ================================================
 * Padrão: script global (`OfflineModule`). Sem import/export.
 * Usado por: index.html e client.html. O painel do mentor não usa.
 * Depende de: config.js, ui.js (só para os avisos).
 *
 * COMO FUNCIONA
 * O resto do app continua chamando `supabaseClient.from(...)` normalmente.
 * Este módulo fica no meio, na função de rede do supabase-js:
 *   - CÓPIA: as tabelas do cliente ficam guardadas no aparelho (IndexedDB).
 *   - LEITURA: com a rede boa, vem do servidor e atualiza a cópia. Sem rede,
 *     ou se ela demorar, a resposta sai da cópia.
 *   - GRAVAÇÃO: com a rede boa, vai direto. Sem rede, entra na FILA (também
 *     no aparelho) e a tela já mostra o resultado: cópia + fila.
 *   - SINCRONIZAÇÃO: quando a rede volta, envia a fila na ordem e baixa tudo
 *     de novo. Tenta sozinha, com intervalos cada vez maiores.
 *
 * NADA SE PERDE NEM SE REPETE
 *   - O id de cada linha nova é criado no aparelho. Se a resposta se perder no
 *     caminho, reenviar não duplica: o banco ignora o id que já existe.
 *   - O que o banco recusar sai da fila de envio, mas continua guardado e
 *     aparece no aviso, para a pessoa tentar de novo ou descartar.
 *
 * `aplicar` repete aqui o que os gatilhos e funções do banco fazem com saldo de
 * carteira, meta e transferência. Mudou um gatilho? Mude aqui também.
 */

const OfflineModule = (() => {
    const PRAZO_LEITURA  = 5000;  // havendo cópia, não vale esperar mais que isto
    const PRAZO_GRAVACAO = 10000;
    const PRAZO_LONGO    = 25000;
    const ESPERAS        = [5000, 10000, 20000, 40000, 60000];

    /**
     * Tabelas copiadas. `select` é o mesmo que as telas pedem: só uma leitura
     * igual a esta, e sem outros filtros, pode substituir a cópia.
     */
    const TABELAS = {
        usuarios_perfis:  { dono: 'usuario_id', select: 'perfil' },
        usuarios:         { dono: 'id',         select: 'nome_completo,apelido' },
        clientes:         { dono: 'id',         select: 'id,ciclo_tipo,ciclo_dia' },
        categorias:       { select: '*', ordem: 'tipo.desc,grupo.asc,nome.asc' },
        transacoes:       { dono: 'client_id',  select: '*,categorias(id,nome,tipo,grupo)',
                            ordem: 'data_competencia.desc,created_at.desc,transferencia_id.asc,tipo.asc,id.asc' },
        carteiras:        { dono: 'client_id',  select: '*', origem: 'v_carteiras_saldo', ordem: 'padrao.desc,created_at.asc' },
        metas:            { dono: 'client_id',  select: '*' },
        planejamentos:    { dono: 'client_id',  select: '*', ordem: 'created_at.desc' },
        solicitacoes_planejamento: { dono: 'client_id', select: 'id,status,created_at' },
        mensagens_cliente:   { dono: 'client_id',  select: 'id,remetente,texto,lida,created_at', ordem: 'created_at.asc' },
        gamificacao_semanas: { dono: 'client_id',  select: 'semana,tipo' },
        gamificacao_estado:  { dono: 'client_id',  select: 'xp_max' },
        regras_aprendidas:   { dono: 'cliente_id', select: 'id,categoria_id,tipo,termo_busca' },
        regras_globais:      { select: 'id,termo,tipo,categoria_id,prioridade', fixo: 'ativo' }
    };
    const NOME_DA_VISAO = { v_carteiras_saldo: 'carteiras' };
    /** Sem estas o app não abre só com o aparelho. */
    const ESSENCIAIS = ['usuarios_perfis', 'usuarios', 'clientes', 'categorias', 'transacoes', 'carteiras', 'metas'];
    const FUNCOES = ['transferir_entre_carteiras', 'definir_carteira_padrao', 'excluir_carteira', 'definir_ciclo_financeiro', 'gamificacao_registrar_xp'];
    /** Apoio: se o banco recusar, não vale incomodar a pessoa. */
    const APOIO = ['regras_aprendidas', 'gamificacao_semanas', 'rpc/gamificacao_registrar_xp'];
    /** created_at sem fuso nestas tabelas (coluna `timestamp`). */
    const SEM_FUSO = ['transacoes', 'metas'];

    let auth   = null;   // cliente principal: só para a sessão
    let bd     = null;
    let uid    = null;
    let base   = {};     // cópia do servidor: { tabela: linhas }
    let fila   = [];     // gravações ainda não enviadas, na ordem
    let calculado = null; // base + fila (refeito quando um dos dois muda)
    let rede   = 'ok';   // 'ok' | 'conferindo' (abriu pela cópia) | 'fora'
    let versao = 0;      // muda a cada gravação: leitura pedida antes dela não vale mais
    let frescoAte = 0;   // logo depois de sincronizar, a cópia já é a última versão
    let emCurso = null;
    let falhasSeguidas = 0;
    let demorando = false; // a primeira conferência passou de 6 s
    let relogio = null;
    let relogioDaDemora = null;
    let aoMudar = () => {};
    let aoPerderSessao = () => {};
    let versaoNova = false;

    const ALFABETO = new Intl.Collator('pt-BR');
    const num  = (v) => parseFloat(v) || 0;
    const cent = (v) => Math.round(v * 100) / 100;
    const foraDoAr  = () => rede !== 'ok';
    const aEnviar   = () => fila.filter(o => !o.erro);
    const recusadas = () => fila.filter(o => o.erro);
    const completa  = () => ESSENCIAIS.every(t => base[t]) && !!base.usuarios[0]?.nome_completo;

    // ══════════════════════════════════════════════════════════════
    // GUARDADO NO APARELHO (IndexedDB)
    // ══════════════════════════════════════════════════════════════
    function abrirBanco() {
        return new Promise((resolve) => {
            try {
                const pedido = indexedDB.open(OFFLINE_BANCO, 1);
                pedido.onupgradeneeded = () => {
                    pedido.result.createObjectStore('tabelas');
                    pedido.result.createObjectStore('fila', { keyPath: 'n', autoIncrement: true });
                };
                pedido.onsuccess = () => {
                    const banco = pedido.result;
                    // "Sair" em outra aba apaga o banco: não segura
                    banco.onversionchange = () => { banco.close(); if (bd === banco) bd = null; };
                    resolve(banco);
                };
                pedido.onerror = pedido.onblocked = () => resolve(null);
            } catch (_) { resolve(null); } // navegação privada: funciona só com internet
        });
    }

    /** Uma transação do IndexedDB. Resolve só quando está mesmo gravada. */
    function noBanco(modo, fazer) {
        return new Promise((resolve, reject) => {
            const t = bd.transaction(['tabelas', 'fila'], modo);
            const pedido = fazer(t.objectStore('tabelas'), t.objectStore('fila'));
            t.oncomplete = () => resolve(pedido?.result);
            t.onerror = t.onabort = () => reject(t.error || new Error('Não foi possível guardar no aparelho.'));
        });
    }

    const chaveDe = (tabela) => `${uid}|${tabela}`;
    const lerFila = async () => (await noBanco('readonly', (_, f) => f.getAll())).filter(o => o.uid === uid);

    async function guardarTabelas(nomes) {
        if (!bd || !nomes.length) return;
        await noBanco('readwrite', (t) => { nomes.forEach(n => t.put(base[n], chaveDe(n))); })
            .catch(err => console.warn('⚠️ OfflineModule.guardarTabelas:', err.message));
    }

    function mudou() {
        calculado = null;
        try { localStorage.setItem(OFFLINE_PENDENTES, String(fila.filter(o => o.rotulo).length)); } catch (_) { /* sem storage */ }
        pintar();
    }

    // ══════════════════════════════════════════════════════════════
    // PEDIDOS DO SUPABASE-JS (formato PostgREST)
    // ══════════════════════════════════════════════════════════════
    function interpretar(endereco, init) {
        const url = new URL(endereco);
        const caminho = url.pathname.split('/rest/v1/')[1];
        if (!caminho) return null;
        const cab = new Headers(init.headers);
        const p = {
            url, init, caminho,
            tabela: NOME_DA_VISAO[caminho] || caminho,
            metodo: (init.method || 'GET').toUpperCase(),
            params: url.searchParams,
            corpo:  init.body ? JSON.parse(init.body) : null,
            prefer: cab.get('Prefer') || '',
            objeto: (cab.get('Accept') || '').includes('vnd.pgrst.object')
        };
        const conhecida = caminho.startsWith('rpc/') ? FUNCOES.includes(caminho.slice(4)) : !!TABELAS[p.tabela];
        return conhecida ? p : null;
    }

    const NAO_SAO_FILTRO = ['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'];
    const filtrosDe = (params) => [...params].filter(([c]) => !NAO_SAO_FILTRO.includes(c));

    /** Separa "a,b,in.(c,d)" nas vírgulas de fora dos parênteses e das aspas. */
    function separar(texto) {
        const partes = [];
        let nivel = 0, aspas = false, atual = '';
        for (const ch of texto) {
            if (ch === '"') aspas = !aspas;
            else if (!aspas && ch === '(') nivel++;
            else if (!aspas && ch === ')') nivel--;
            if (ch === ',' && !nivel && !aspas) { partes.push(atual); atual = ''; } else atual += ch;
        }
        return atual ? [...partes, atual] : partes;
    }

    function passa(linha, coluna, condicao) {
        if (coluna === 'or') {
            return separar(condicao.slice(1, -1)).some(c => {
                const i = c.indexOf('.');
                return passa(linha, c.slice(0, i), c.slice(i + 1));
            });
        }
        const i = condicao.indexOf('.');
        const op = condicao.slice(0, i), alvo = condicao.slice(i + 1);
        const v = linha[coluna] ?? null;
        if (op === 'not') return !passa(linha, coluna, alvo);
        if (op === 'is')  return String(v) === alvo;
        if (v === null)   return false;
        if (op === 'in')  return separar(alvo.slice(1, -1)).map(x => x.replace(/^"|"$/g, '')).includes(String(v));
        const a = typeof v === 'number' ? v : String(v);
        const b = typeof v === 'number' ? Number(alvo) : alvo;
        switch (op) {
            case 'eq':  return a === b;
            case 'neq': return a !== b;
            case 'gt':  return a > b;
            case 'gte': return a >= b;
            case 'lt':  return a < b;
            case 'lte': return a <= b;
            default: throw new Error(`Filtro que o modo sem internet não conhece: ${op}`);
        }
    }

    /** A cópia já é só da pessoa: o filtro de dono não precisa ser conferido. */
    function filtrar(linhas, tabela, params) {
        const { dono, fixo } = TABELAS[tabela];
        const filtros = filtrosDe(params).filter(([c]) => c !== fixo && (c !== dono || dono === 'id'));
        return linhas.filter(l => filtros.every(([c, cond]) =>
            (c === dono && !('id' in l)) || passa(l, c, cond)));
    }

    function ordenar(linhas, ordem) {
        if (!ordem) return linhas;
        const regras = ordem.split(',').map(r => r.split('.'));
        return [...linhas].sort((a, b) => {
            for (const [coluna, sentido] of regras) {
                const x = a[coluna] ?? null, y = b[coluna] ?? null;
                if (x === y) continue;
                const desc = sentido === 'desc';
                if (x === null || y === null) return (x === null) === desc ? -1 : 1; // como no Postgres
                const c = typeof x === 'string' ? ALFABETO.compare(x, y) : x - y;
                if (c) return desc ? -c : c;
            }
            return 0;
        });
    }

    // ══════════════════════════════════════════════════════════════
    // RESPOSTAS DA CÓPIA
    // ══════════════════════════════════════════════════════════════
    const json = (dados, status = 200, cabecalhos = {}) =>
        new Response(JSON.stringify(dados), { status, headers: { 'Content-Type': 'application/json', ...cabecalhos } });

    function comCategoria(linhas, estado) {
        const porId = new Map((estado.categorias || []).map(c => [c.id, c]));
        return linhas.map(l => {
            const c = porId.get(l.categoria_id);
            return c ? { ...l, categorias: { id: c.id, nome: c.nome, tipo: c.tipo, grupo: c.grupo } } : l;
        });
    }

    function responderLinhas(p, linhas) {
        if (!p.objeto) return json(linhas, 200, { 'Content-Range': `${linhas.length ? `0-${linhas.length - 1}` : '*'}/${linhas.length}` });
        return linhas.length === 1 ? json(linhas[0])
            : json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${linhas.length} rows` }, 406);
    }

    function lerDaCopia(p) {
        const estado = vivo();
        let linhas = ordenar(filtrar(estado[p.tabela], p.tabela, p.params), p.params.get('order'));
        if (p.metodo === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Range': `*/${linhas.length}` } });
        if (p.params.get('limit')) linhas = linhas.slice(0, Number(p.params.get('limit')));
        if (p.tabela === 'transacoes') linhas = comCategoria(linhas, estado);
        return responderLinhas(p, linhas);
    }

    // ══════════════════════════════════════════════════════════════
    // O QUE O BANCO FARIA COM CADA GRAVAÇÃO
    // ══════════════════════════════════════════════════════════════
    function vivo() {
        if (calculado) return calculado;
        const estado = Object.fromEntries(Object.entries(base).map(([t, linhas]) => [t, linhas.slice()]));
        fila.forEach(op => aplicar(estado, op, true));
        return (calculado = estado);
    }

    function trocar(estado, tabela, id, campos) {
        estado[tabela] = (estado[tabela] || []).map(l => (l.id === id ? { ...l, ...campos } : l));
    }

    /** Saldo como em v_carteiras_saldo: por diferença, porque a cópia pode não ter todo o histórico. */
    function mexerNaCarteira(estado, t, sinal, inicio) {
        const c = (estado.carteiras || []).find(x => x.id === t.carteira_id);
        if (!c) return;
        const campos = { qtd_movimentos: num(c.qtd_movimentos) + sinal };
        if ((t.status || 'efetivado') === 'efetivado' && t.data_competencia >= String(inicio || c.data_saldo_inicial).slice(0, 10)) {
            const lado = t.tipo === 'receita' ? 'entradas' : 'saidas';
            campos[lado] = cent(num(c[lado]) + sinal * Math.abs(num(t.valor)));
        }
        trocar(estado, 'carteiras', c.id, campos);
        acertarSaldo(estado, c.id);
    }

    function acertarSaldo(estado, id) {
        const c = estado.carteiras.find(x => x.id === id);
        trocar(estado, 'carteiras', id, { saldo_atual: cent(num(c.saldo_inicial) + num(c.entradas) - num(c.saidas)) });
    }

    /** trg_sync_valor_economizado_meta */
    function mexerNaMeta(estado, t, sinal) {
        if (!t.meta_id || t.tipo !== 'despesa') return;
        const m = (estado.metas || []).find(x => x.id === t.meta_id);
        if (m) trocar(estado, 'metas', m.id, { valor_economizado: cent(num(m.valor_economizado) + sinal * num(t.valor)) });
    }

    function trocarTransacao(estado, antiga, nova) {
        if (antiga) { mexerNaCarteira(estado, antiga, -1); mexerNaMeta(estado, antiga, -1); }
        if (nova)   { mexerNaCarteira(estado, nova, 1);    mexerNaMeta(estado, nova, 1); }
        if (!antiga)    estado.transacoes = [nova, ...estado.transacoes];
        else if (!nova) estado.transacoes = estado.transacoes.filter(t => t.id !== antiga.id);
        else            estado.transacoes = estado.transacoes.map(t => (t.id === nova.id ? nova : t));
    }

    /** Aplica uma gravação ao estado e devolve as linhas atingidas. */
    function aplicar(estado, op, pendente = false) {
        if (op.caminho.startsWith('rpc/')) { aplicarFuncao(estado, op.caminho.slice(4), op.corpo); return []; }
        const tabela = op.caminho;
        const params = new URLSearchParams(op.params);
        if (!estado[tabela]) return [].concat(op.corpo || []); // ainda não copiada

        if (op.metodo === 'POST') return [].concat(op.corpo).map(l => inserir(estado, tabela, l, params.get('on_conflict'), op.quando, pendente));

        const alvos = filtrar(estado[tabela], tabela, params);
        if (op.metodo === 'DELETE') { alvos.forEach(l => remover(estado, tabela, l)); return alvos; }
        return alvos.map(l => {
            const nova = { ...l, ...op.corpo };
            if (tabela === 'transacoes') alterarTransacao(estado, l, nova);
            else if (tabela === 'carteiras') alterarCarteira(estado, l, nova);
            else trocar(estado, tabela, l.id, op.corpo);
            return nova;
        });
    }

    const PADROES = {
        transacoes: { status: 'efetivado', origem: 'manual', meta_id: null, transferencia_id: null, parcelamento_id: null, parcela_num: null, parcela_total: null, data_compra: null, import_hash: null },
        carteiras:  { instituicao: 'outro', tipo: 'conta_corrente', saldo_inicial: 0, saldo_inicial_definido: true, padrao: false, ativa: true,
                      entradas: 0, saidas: 0, qtd_movimentos: 0, dia_fechamento: null, dia_vencimento: null, limite: null },
        metas:      { valor_economizado: 0, status: 'em_andamento', data_prazo: null },
        categorias: { palavras_chave: [], codigo_contabil: null, revisado: true },
        mensagens_cliente: { lida: false },
        solicitacoes_planejamento: { status: 'pendente' }
    };

    function inserir(estado, tabela, linha, conflito, quando, pendente) {
        const chaves = conflito ? conflito.split(',').filter(c => c !== TABELAS[tabela].dono) : ['id'];
        const existente = estado[tabela].find(l => chaves.every(c => l[c] === linha[c]));
        if (existente) {
            if (!conflito) return existente; // já tinha chegado ao servidor
            estado[tabela] = estado[tabela].map(l => (l === existente ? { ...l, ...linha } : l));
            return linha;
        }
        const nova = { ...PADROES[tabela], created_at: carimbo(tabela, quando), ...linha, ...(pendente ? { _pendente: true } : {}) };
        if (tabela === 'transacoes') trocarTransacao(estado, null, nova);
        else {
            estado[tabela] = [...estado[tabela], nova];
            if (tabela === 'carteiras') acertarSaldo(estado, nova.id);
        }
        return nova;
    }

    /** trg_fn_transferencia_espelho: valor, data e descrição andam juntos nas duas pontas. */
    function alterarTransacao(estado, antiga, nova) {
        trocarTransacao(estado, antiga, nova);
        if (!nova.transferencia_id || !['valor', 'data_competencia', 'descricao'].some(c => nova[c] !== antiga[c])) return;
        estado.transacoes.filter(t => t.transferencia_id === nova.transferencia_id && t.id !== nova.id).forEach(t =>
            trocarTransacao(estado, t, { ...t, valor: nova.valor, data_competencia: nova.data_competencia, descricao: nova.descricao }));
    }

    function alterarCarteira(estado, antiga, nova) {
        const inicioAntes = String(antiga.data_saldo_inicial).slice(0, 10), inicioDepois = String(nova.data_saldo_inicial).slice(0, 10);
        trocar(estado, 'carteiras', antiga.id, nova);
        // Mudou o início: entram ou saem da conta os lançamentos entre as duas datas
        if (inicioAntes !== inicioDepois) {
            estado.transacoes.filter(t => t.carteira_id === antiga.id).forEach(t => {
                mexerNaCarteira(estado, t, -1, inicioAntes);
                mexerNaCarteira(estado, t, 1, inicioDepois);
            });
        }
        acertarSaldo(estado, antiga.id);
    }

    function remover(estado, tabela, linha) {
        if (tabela === 'transacoes') {
            if (!estado.transacoes.some(t => t.id === linha.id)) return; // saiu junto com a outra ponta
            trocarTransacao(estado, linha, null);
            if (linha.transferencia_id) {
                estado.transacoes.filter(t => t.transferencia_id === linha.transferencia_id).forEach(t => trocarTransacao(estado, t, null));
            }
            return;
        }
        estado[tabela] = estado[tabela].filter(l => l.id !== linha.id);
        if (tabela === 'metas') estado.transacoes = estado.transacoes.map(t => (t.meta_id === linha.id ? { ...t, meta_id: null } : t));
    }

    function aplicarFuncao(estado, nome, p) {
        if (nome === 'gamificacao_registrar_xp') {
            estado.gamificacao_estado = [{ xp_max: Math.max(num(estado.gamificacao_estado?.[0]?.xp_max), num(p.p_xp)) }];
        } else if (nome === 'definir_ciclo_financeiro') {
            estado.clientes = estado.clientes.map(c => ({ ...c, ciclo_tipo: p.p_tipo, ciclo_dia: p.p_dia }));
        } else if (nome === 'definir_carteira_padrao') {
            estado.carteiras = estado.carteiras.map(c => ({ ...c, padrao: c.id === p.p_id }));
        } else if (nome === 'excluir_carteira') {
            const c = estado.carteiras.find(x => x.id === p.p_id);
            if (!c) return;
            estado.transacoes.filter(t => t.carteira_id === c.id).forEach(t => trocarTransacao(estado, t, { ...t, carteira_id: p.p_destino }));
            estado.carteiras = estado.carteiras.filter(x => x.id !== c.id);
            if (!c.padrao) return;
            const contas = estado.carteiras.filter(x => x.ativa && !['investimento', 'cartao_credito'].includes(x.tipo));
            const nova = contas.find(x => x.id === p.p_destino) || ordenar(contas, 'created_at.asc')[0];
            if (nova) trocar(estado, 'carteiras', nova.id, { padrao: true });
        }
    }

    const carimbo = (tabela, quando) => {
        const iso = new Date(quando).toISOString();
        return SEM_FUSO.includes(tabela) ? iso.replace('Z', '') : iso.replace('Z', '+00:00');
    };

    // ══════════════════════════════════════════════════════════════
    // REDE
    // ══════════════════════════════════════════════════════════════
    const erroDeRede = (texto) => Object.assign(new TypeError(texto), { semRede: true });

    /** Vai ao servidor com prazo. Falta de rede, demora e servidor fora do ar dão erro `semRede`. */
    async function pedir(url, init = {}, prazo = PRAZO_LONGO) {
        const controle = new AbortController();
        let relogioDoPrazo;
        const estouro = new Promise((_, reject) => {
            relogioDoPrazo = setTimeout(() => {
                reject(erroDeRede('Failed to fetch: a internet demorou demais'));
                controle.abort();
            }, prazo);
        });
        const ida = (async () => {
            const headers = new Headers(init.headers);
            const { data: { session }, error } = await auth.getSession();
            // Sem a sessão certa o banco devolveria listas vazias, que apagariam a cópia
            if (uid && session?.user?.id !== uid) throw erroDeRede(error?.message || 'Sessão indisponível');
            if (session) headers.set('Authorization', `Bearer ${session.access_token}`);
            let r, corpo;
            try {
                r = await fetch(url, { ...init, headers, signal: controle.signal });
                corpo = await r.text(); // dentro do prazo: em rede fraca a resposta trava no meio
            } catch (err) { throw erroDeRede(err.message || 'Failed to fetch'); }
            if ([502, 503, 504].includes(r.status) || (r.status >= 520 && r.status <= 530)) throw erroDeRede(`Servidor indisponível (${r.status})`);
            return new Response(corpo || null, { status: r.status, headers: r.headers });
        })();
        ida.catch(() => {}); // depois do prazo, a falha não interessa a mais ninguém
        try { return await Promise.race([ida, estouro]); } finally { clearTimeout(relogioDoPrazo); }
    }

    /** Função de rede entregue ao supabase-js. */
    async function buscar(endereco, init = {}) {
        const p = uid && bd ? interpretar(String(endereco), init) : null;
        if (!p) return pedir(endereco, init);
        return ['GET', 'HEAD'].includes(p.metodo) ? ler(p) : gravar(p);
    }

    /** É a leitura inteira da tabela, do jeito que a cópia guarda? */
    function ehTabelaInteira(p) {
        const t = TABELAS[p.tabela];
        return p.metodo === 'GET' && p.caminho === (t.origem || p.tabela) && !p.params.has('limit')
            && p.params.get('select') === t.select
            && filtrosDe(p.params).every(([c]) => c === t.dono || c === t.fixo);
    }

    async function ler(p) {
        const temCopia = !!base[p.tabela];
        if (temCopia && (foraDoAr() || Date.now() < frescoAte)) return lerDaCopia(p);

        const antes = versao;
        let r;
        try {
            r = await pedir(p.url.href, p.init, temCopia ? PRAZO_LEITURA : PRAZO_LONGO);
        } catch (err) {
            if (!err.semRede || !temCopia) throw err;
            cair();
            return lerDaCopia(p);
        }
        if (r.ok && antes === versao && ehTabelaInteira(p)) {
            base[p.tabela] = [].concat(await r.clone().json());
            calculado = null;
            guardarTabelas([p.tabela]);
        }
        // Há algo não enviado, ou a pessoa gravou enquanto isto vinha: a cópia é mais atual
        return r.ok && base[p.tabela] && (fila.length || antes !== versao) ? lerDaCopia(p) : r;
    }

    // ── Gravar ──────────────────────────────────────────────────
    /** Transferência vira as duas linhas que a função do banco criaria: assim tem id e pode ser reenviada. */
    function linhasDaTransferencia({ p_origem, p_destino, p_valor, p_data, p_descricao }) {
        const { carteiras = [], categorias = [] } = vivo();
        const de = carteiras.find(c => c.id === p_origem), para = carteiras.find(c => c.id === p_destino);
        const categoria = (tipo) => ordenar(categorias.filter(c => !c.cliente_id && c.grupo === 'transferencia' && c.tipo === tipo), 'nome.asc')[0]?.id;
        const saida = categoria('despesa'), entrada = categoria('receita');
        if (!de || !para || !saida || !entrada) return null;
        const comum = {
            client_id: uid, valor: p_valor, data_competencia: p_data, origem: 'manual', transferencia_id: crypto.randomUUID(),
            descricao: p_descricao?.trim() || `Transferência: ${de.nome} → ${para.nome}`
        };
        return [
            { ...comum, categoria_id: saida,   tipo: 'despesa', carteira_id: de.id },
            { ...comum, categoria_id: entrada, tipo: 'receita', carteira_id: para.id }
        ];
    }

    function montarOperacao(p) {
        let { caminho, corpo } = p;
        const conflito = p.params.get('on_conflict');
        if (caminho === 'rpc/transferir_entre_carteiras') {
            const linhas = linhasDaTransferencia(corpo);
            if (!linhas) return null;
            caminho = 'transacoes'; corpo = linhas;
        }
        if (p.metodo === 'POST' && !caminho.startsWith('rpc/') && !conflito) {
            const comId = [].concat(corpo).map(l => ({ id: crypto.randomUUID(), ...l }));
            corpo = Array.isArray(corpo) ? comId : comId[0];
        }
        const params = new URLSearchParams(filtrosDe(p.params));
        if (conflito) params.set('on_conflict', conflito);
        const op = {
            uid, caminho, metodo: p.metodo, params: params.toString(), corpo, quando: Date.now(),
            ignorar: p.prefer.includes('ignore-duplicates')
        };
        op.rotulo = rotular(op);
        return op;
    }

    /** Endereço e corpo de uma gravação. As colunas vão à parte porque as linhas podem ter campos diferentes. */
    function pedidoDaOperacao(op, extra = {}) {
        const url = new URL(`${CONFIG.SUPABASE.URL}/rest/v1/${op.caminho}?${op.params}`);
        if (Array.isArray(op.corpo)) {
            url.searchParams.set('columns', [...new Set(op.corpo.flatMap(Object.keys))].map(c => `"${c}"`).join(','));
        }
        Object.entries(extra).forEach(([c, v]) => v && url.searchParams.set(c, v));
        return { url: url.href, body: op.corpo ? JSON.stringify(op.corpo) : undefined };
    }

    async function gravar(p) {
        const op = montarOperacao(p);
        if (!op) return pedir(p.url.href, p.init);
        const daFuncao = p.caminho === 'rpc/transferir_entre_carteiras';

        // Com algo na frente, espera a vez: a ordem importa (criar a carteira, depois lançar nela)
        if (!foraDoAr() && !aEnviar().length) {
            const { url, body } = pedidoDaOperacao(op, { select: p.params.get('select') });
            versao++;
            try {
                const r = await pedir(url, { ...p.init, body }, completa() ? PRAZO_GRAVACAO : PRAZO_LONGO);
                versao++;
                if (!r.ok) return r;
                if (completa()) {
                    const antes = { ...base };
                    aplicar(base, op);
                    guardarTabelas(Object.keys(base).filter(t => base[t] !== antes[t]));
                }
                calculado = null;
                return daFuncao ? json(op.corpo[0].transferencia_id) : r;
            } catch (err) {
                if (!err.semRede || !completa()) throw err;
                cair(); // pode ter chegado ou não: reenviar com o mesmo id não duplica
            }
        }
        if (!completa()) throw erroDeRede('Failed to fetch');
        return daFuncao ? (await enfileirar(op, p), json(op.corpo[0].transferencia_id)) : enfileirar(op, p);
    }

    /** Recusas que o banco daria e dá para saber aqui. */
    function recusaPrevisivel(op) {
        const estado = vivo();
        const nomeDe = (c) => c.nome.trim().toLowerCase();
        if (op.caminho === 'carteiras' && op.corpo?.nome) {
            const ids = op.metodo === 'PATCH' ? filtrar(estado.carteiras, 'carteiras', new URLSearchParams(op.params)).map(c => c.id) : [];
            if (estado.carteiras.some(c => c.ativa && !ids.includes(c.id) && nomeDe(c) === nomeDe(op.corpo))) return 'uq_carteiras_nome_por_cliente';
        }
        if (op.caminho === 'transacoes' && op.metodo === 'POST') {
            const hashes = new Set([].concat(op.corpo).map(l => l.import_hash).filter(Boolean));
            if (hashes.size && estado.transacoes.some(t => hashes.has(t.import_hash))) return 'unique_import_hash';
        }
        return '';
    }

    /** Lançamento sem carteira: o banco usaria a principal, ou criaria uma (trg_fn_definir_carteira). */
    async function definirCarteira(op) {
        if (op.caminho !== 'transacoes' || op.metodo !== 'POST') return;
        const linhas = [].concat(op.corpo);
        if (linhas.every(l => l.carteira_id)) return;
        let conta = ordenar(vivo().carteiras.filter(c => c.tipo !== 'cartao_credito'), 'padrao.desc,ativa.desc,created_at.asc')[0];
        if (!conta) {
            conta = { id: crypto.randomUUID(), client_id: uid, nome: 'Carteira Principal', instituicao: 'carteira', tipo: 'dinheiro',
                saldo_inicial: 0, data_saldo_inicial: linhas.map(l => l.data_competencia).sort()[0], saldo_inicial_definido: false, padrao: true };
            await entrarNaFila({ uid, caminho: 'carteiras', metodo: 'POST', params: '', corpo: conta, quando: op.quando, rotulo: '' });
        }
        linhas.forEach(l => { l.carteira_id ||= conta.id; });
    }

    async function entrarNaFila(op) {
        op.n = await noBanco('readwrite', (_, f) => f.add(op));
        if (!fila.some(o => o.n === op.n)) fila.push(op);
        versao++;
        mudou();
    }

    async function enfileirar(op, p) {
        const recusa = recusaPrevisivel(op);
        if (recusa) return json({ code: '23505', message: `duplicate key value violates unique constraint "${recusa}"` }, 409);
        await definirCarteira(op);
        if (op.metodo === 'POST' && SEM_FUSO.includes(op.caminho)) {
            [].concat(op.corpo).forEach(l => { l.created_at ||= carimbo(op.caminho, op.quando); });
        }
        const params = new URLSearchParams(op.params);
        const antes = op.metodo === 'POST' || op.caminho.startsWith('rpc/') ? [] : filtrar(vivo()[op.caminho] || [], op.caminho, params);

        await entrarNaFila(op); // só responde "salvo" depois de gravado no aparelho
        navigator.storage?.persist?.().catch(() => {});
        agendar();

        if (!p.prefer.includes('return=representation')) return new Response(null, { status: op.metodo === 'POST' ? 201 : 204 });
        const ids = new Set((op.metodo === 'POST' ? [].concat(op.corpo) : antes).map(l => l.id));
        const estado = vivo();
        const linhas = op.metodo === 'DELETE' ? antes
            : estado[op.caminho] && !params.has('on_conflict') ? estado[op.caminho].filter(l => ids.has(l.id)) : [].concat(op.corpo);
        return responderLinhas(p, op.caminho === 'transacoes' ? comCategoria(linhas, estado) : linhas);
    }

    // ══════════════════════════════════════════════════════════════
    // SINCRONIZAÇÃO
    // ══════════════════════════════════════════════════════════════
    function cair() {
        if (rede === 'fora') return;
        rede = 'fora';
        falhasSeguidas = Math.max(falhasSeguidas, 1);
        pintar();
        agendar();
    }

    /** Próxima tentativa. Cada falha seguida espera um pouco mais. */
    function agendar() {
        clearTimeout(relogio);
        if (!uid || (rede === 'ok' && !aEnviar().length)) return;
        const espera = falhasSeguidas ? ESPERAS[Math.min(falhasSeguidas, ESPERAS.length) - 1] : 300;
        relogio = setTimeout(sincronizar, espera);
    }

    function sincronizar() {
        clearTimeout(relogio);
        if (!uid || !bd) return Promise.resolve();
        emCurso ??= umaPorVez(rodada)
            .then((tabelas) => { falhasSeguidas = 0; return tabelas; })
            .catch((err) => {
                if (!err.semRede) console.error('❌ OfflineModule.sincronizar:', err);
                falhasSeguidas++;
                if (rede !== 'ok' || err.semRede) rede = 'fora';
                return null;
            })
            .then((tabelas) => {
                emCurso = null;
                demorando = false;
                pintar();
                agendar();
                if (tabelas?.size) aoMudar(tabelas);
            });
        clearTimeout(relogioDaDemora);
        relogioDaDemora = setTimeout(() => { demorando = !!emCurso; pintar(); }, 6000);
        pintar();
        return emCurso;
    }

    /** Duas abas abertas não enviam a mesma fila ao mesmo tempo. */
    const umaPorVez = (fazer) => (navigator.locks ? navigator.locks.request('mentorfin-sincronizar', fazer) : fazer());

    async function rodada() {
        const dono = uid;
        fila = await lerFila(); // outra aba pode ter mexido
        mudou();
        let enviou = 0;
        for (const op of aEnviar()) {
            await enviar(op);
            if (uid !== dono) return null;
            if (!op.erro && op.rotulo) enviou++;
        }
        const mudaram = await baixar();
        if (uid !== dono) return null;
        rede = 'ok';
        frescoAte = Date.now() + 4000;
        if (enviou) anunciar(enviou);
        guardarBibliotecas();
        return mudaram;
    }

    /** Envia uma gravação da fila. Sem rede, lança erro e a fila espera. */
    async function enviar(op) {
        const { url, body } = pedidoDaOperacao(op);
        const comId = op.metodo === 'POST' && !op.caminho.startsWith('rpc/') && !op.params;
        const r = await pedir(url, {
            method: op.metodo, body,
            headers: {
                apikey: CONFIG.SUPABASE.ANON_KEY, 'Content-Type': 'application/json',
                Prefer: ['return=minimal', op.ignorar || comId ? 'resolution=ignore-duplicates' : op.params.includes('on_conflict') ? 'resolution=merge-duplicates' : '']
                    .filter(Boolean).join(',')
            }
        }, PRAZO_LONGO);

        if (r.ok) return concluir(op);
        const erro = await r.json().catch(() => ({}));
        const texto = `${erro.code || ''} ${erro.message || ''}`;
        if ([401, 408, 429].includes(r.status)) throw erroDeRede(texto);
        if (r.status >= 500 && (op.tentativas = (op.tentativas || 0) + 1) < 5) {
            await noBanco('readwrite', (_, f) => f.put(op));
            throw erroDeRede(texto);
        }

        if (/carteira_nao_encontrada/.test(texto) && op.caminho === 'rpc/excluir_carteira') return concluir(op); // já tinha sido
        if (/23505/.test(texto)) {
            // Outra carteira com o mesmo nome, ou outra principal, criada em outro aparelho
            if (/uq_carteiras_nome/.test(texto) && op.metodo === 'POST' && (op.voltas = (op.voltas || 0) + 1) <= 5) {
                const nome = [].concat(op.corpo)[0].nome.replace(/ \(\d\)$/, '').slice(0, 36);
                return Array.isArray(op.corpo) ? recusar(op, texto) : enviar(Object.assign(op, { corpo: { ...op.corpo, nome: `${nome} (${op.voltas + 1})` } }));
            }
            if (/uq_carteiras_padrao/.test(texto)) {
                const semPadrao = (l) => ({ ...l, padrao: false });
                return enviar(Object.assign(op, { corpo: Array.isArray(op.corpo) ? op.corpo.map(semPadrao) : semPadrao(op.corpo) }));
            }
            if (/unique_import_hash/.test(texto)) return enviarImportacaoAosPoucos(op);
        }
        if (APOIO.includes(op.caminho)) return concluir(op);
        return recusar(op, texto);
    }

    /** Parte do extrato já foi importada em outro aparelho: envia só o que falta (pares ficam juntos). */
    async function enviarImportacaoAosPoucos(op) {
        const grupos = new Map();
        [].concat(op.corpo).forEach(l => {
            const chave = l.transferencia_id || l.id;
            grupos.set(chave, [...(grupos.get(chave) || []), l]);
        });
        if (grupos.size === 1) return concluir(op);
        for (const linhas of grupos.values()) {
            const { url, body } = pedidoDaOperacao({ ...op, corpo: linhas });
            const r = await pedir(url, { method: 'POST', body, headers: {
                apikey: CONFIG.SUPABASE.ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal,resolution=ignore-duplicates'
            } });
            if (r.ok) continue;
            const texto = await r.text();
            if (!/unique_import_hash/.test(texto)) return recusar(op, texto);
        }
        return concluir(op);
    }

    /** Chegou ao servidor: sai da fila e entra na cópia, na mesma gravação do aparelho. */
    async function concluir(op) {
        const antes = { ...base };
        aplicar(base, op);
        const tocadas = Object.keys(base).filter(t => base[t] !== antes[t]);
        await noBanco('readwrite', (t, f) => {
            tocadas.forEach(n => t.put(base[n], chaveDe(n)));
            f.delete(op.n);
        });
        fila = fila.filter(o => o.n !== op.n);
        versao++;
        mudou();
    }

    async function recusar(op, texto) {
        console.error('❌ OfflineModule: o banco recusou', op.caminho, texto);
        op.erro = texto.trim() || 'recusado';
        op.rotulo ||= 'Alteração';
        await noBanco('readwrite', (_, f) => f.put(op));
        mudou();
    }

    /** Baixa as tabelas (todas, ou só as que faltam) e devolve quais mudaram. */
    async function baixar(nomes = Object.keys(TABELAS)) {
        const lidas = await Promise.all(nomes.map(async (nome) => {
            const t = TABELAS[nome];
            const url = new URL(`${CONFIG.SUPABASE.URL}/rest/v1/${t.origem || nome}`);
            url.searchParams.set('select', t.select);
            if (t.dono)  url.searchParams.set(t.dono, `eq.${uid}`);
            if (t.fixo)  url.searchParams.set(t.fixo, 'eq.true');
            if (t.ordem) url.searchParams.set('order', t.ordem);
            const r = await pedir(url.href, { headers: { apikey: CONFIG.SUPABASE.ANON_KEY } });
            if (r.ok) return [nome, await r.json()];
            if (r.status === 401) throw erroDeRede('Sessão recusada');
            console.warn(`⚠️ OfflineModule.baixar(${nome}):`, r.status);
            return null;
        }));
        const mudaram = new Set();
        lidas.filter(Boolean).forEach(([nome, linhas]) => {
            if (JSON.stringify(linhas) === JSON.stringify(base[nome])) return;
            base[nome] = linhas;
            mudaram.add(nome);
        });
        calculado = null;
        await guardarTabelas([...mudaram]);
        return mudaram;
    }

    // ══════════════════════════════════════════════════════════════
    // AVISOS NA TELA
    // ══════════════════════════════════════════════════════════════
    const dinheiro = (v) => UIModule.formatCurrency(v);

    /** O que aparece na lista "esperando internet". Vazio = detalhe interno, não aparece. */
    function rotular(op) {
        const linha = [].concat(op.corpo || [])[0] || {};
        const nome  = linha.nome ? `: ${linha.nome}` : '';
        const verbo = { POST: 'Novo', PATCH: 'Mudança em', DELETE: 'Exclusão de' }[op.metodo];
        switch (op.caminho) {
            case 'transacoes':
                if (op.metodo === 'POST') {
                    const total = linha.transferencia_id ? num(linha.valor) : [].concat(op.corpo).reduce((s, l) => s + num(l.valor), 0);
                    return linha.import_hash ? `Extrato com ${op.corpo.length} lançamentos` : `${linha.descricao || 'Lançamento'}: ${dinheiro(total)}`;
                }
                return `${verbo} lançamento${linha.descricao ? `: ${linha.descricao}` : ''}`;
            case 'carteiras':
                return op.metodo === 'PATCH' && Object.keys(linha).join() === 'data_saldo_inicial' ? ''
                    : op.metodo === 'POST' ? `Nova carteira${nome}` : `${verbo} carteira${nome}`;
            case 'metas':      return op.metodo === 'POST' ? `Nova meta${nome}` : `${verbo} meta${nome}`;
            case 'categorias': return `Nova categoria${nome}`;
            case 'mensagens_cliente':         return op.metodo === 'POST' ? 'Mensagem para o consultor' : '';
            case 'solicitacoes_planejamento': return 'Pedido de planejamento';
            case 'gamificacao_semanas':       return 'Semana marcada como em dia';
            case 'rpc/definir_ciclo_financeiro': return 'Mudança no seu ciclo';
            case 'rpc/definir_carteira_padrao':  return 'Mudança da carteira principal';
            case 'rpc/excluir_carteira':         return 'Exclusão de carteira';
            default: return '';
        }
    }

    let anuncio = '';
    function anunciar(qtd) {
        anuncio = qtd === 1 ? '✅ Enviado' : `✅ ${qtd} itens enviados`;
        setTimeout(() => { anuncio = ''; pintar(); }, 4000);
    }

    /** Faixa no topo do app. Só aparece quando há algo a dizer. */
    function pintar() {
        const faixa = document.getElementById('faixaRede');
        if (!faixa) return;
        const pendentes = aEnviar().filter(o => o.rotulo).length;
        const espera = pendentes ? ` · ${pendentes} para enviar` : ', pode usar normalmente';
        const semSinal = navigator.onLine === false;

        let texto = '', tipo = '';
        if (recusadas().length)               { texto = `⚠️ ${recusadas().length === 1 ? '1 item não foi salvo' : `${recusadas().length} itens não foram salvos`}. Toque para ver.`; tipo = 'alerta'; }
        else if (uid && semSinal)             texto = `📴 Sem internet${espera}`;
        else if (uid && (rede === 'fora' || (demorando && foraDoAr())))     texto = `📶 Internet fraca${espera}`;
        else if (uid && pendentes)            texto = `🔄 Enviando ${pendentes === 1 ? '1 item' : `${pendentes} itens`}...`;
        else if (anuncio)                     { texto = anuncio; tipo = 'ok'; }
        else if (versaoNova)                  texto = '✨ Há uma versão nova. Toque para atualizar.';

        faixa.textContent = texto;
        faixa.classList.toggle('hidden', !texto);
        faixa.classList.toggle('faixa-rede--alerta', tipo === 'alerta');
        faixa.classList.toggle('faixa-rede--ok', tipo === 'ok');
        if (document.getElementById('modalPendentes')) desenharPendentes();
    }

    function tocarNaFaixa() {
        if (!fila.length && !foraDoAr() && versaoNova) { window.location.reload(); return; }
        abrirPendentes();
    }

    function abrirPendentes() {
        document.getElementById('modalPendentes')?.remove();
        const modal = document.createElement('div');
        modal.id = 'modalPendentes';
        modal.className = 'modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'pendentesTitulo');
        document.body.appendChild(modal);
        modal.addEventListener('click', async (e) => {
            const acao = e.target === modal ? 'fechar' : e.target.closest('[data-acao]')?.dataset.acao;
            if (!acao) return;
            const op = fila.find(o => String(o.n) === e.target.closest('[data-n]')?.dataset.n);
            if (acao === 'fechar') modal.remove();
            if (acao === 'agora') sincronizar();
            if (acao === 'repetir' && op) {
                delete op.erro;
                op.voltas = op.tentativas = 0;
                await noBanco('readwrite', (_, f) => f.put(op));
                mudou();
                sincronizar();
            }
            if (acao === 'descartar' && op && confirm(`Descartar “${op.rotulo}”? Isso apaga o item deste aparelho.`)) {
                await noBanco('readwrite', (_, f) => f.delete(op.n));
                fila = fila.filter(o => o !== op);
                versao++;
                mudou();
                aoMudar(new Set(['transacoes']));
            }
        });
        desenharPendentes();
    }

    function desenharPendentes() {
        const modal = document.getElementById('modalPendentes');
        const itens = fila.filter(o => o.rotulo);
        const hora = (q) => new Date(q).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const linha = (o) => `
            <li data-n="${o.n}">
                <span>${escaparHtml(o.rotulo)}<small>${o.erro ? 'O servidor não aceitou.' : hora(o.quando)}</small></span>
                ${o.erro ? `<span class="pendentes__acoes">
                    <button type="button" class="gami-link" data-acao="repetir">Tentar de novo</button>
                    <button type="button" class="gami-link" data-acao="descartar">Descartar</button></span>` : ''}
            </li>`;
        modal.innerHTML = `
            <div class="modal__content" style="max-width:440px;">
                <header class="modal__header">
                    <h2 id="pendentesTitulo">${itens.length ? '🕓 Guardado neste aparelho' : foraDoAr() ? '📶 Usando sem internet' : '✅ Tudo enviado'}</h2>
                    <button type="button" class="modal__close-btn" data-acao="fechar" aria-label="Fechar">✕</button>
                </header>
                <div class="modal__body">
                    <p class="cart-dica">${aEnviar().some(o => o.rotulo) ? 'Vai ser enviado sozinho quando a internet voltar, com o app aberto.'
                        : itens.length ? 'Estes itens só existem neste aparelho.'
                        : foraDoAr() ? 'Você vê os dados da última vez que houve internet. Pode lançar normalmente: tudo fica guardado e é enviado depois.'
                        : 'Seus dados estão atualizados.'}</p>
                    ${itens.length ? `<ul class="pendentes">${itens.map(linha).join('')}</ul>` : ''}
                    ${foraDoAr() || aEnviar().length ? `<button type="button" class="btn btn--secondary" data-acao="agora" style="width:100%;" ${emCurso ? 'disabled' : ''}>${emCurso ? 'Tentando...' : 'Tentar agora'}</button>` : ''}
                </div>
            </div>`;
    }

    // ══════════════════════════════════════════════════════════════
    // LIGAÇÃO COM O APP
    // ══════════════════════════════════════════════════════════════
    /**
     * Chamada por initSupabase. `from` e `rpc` passam a usar um segundo cliente, sem
     * login próprio: o principal faz cada consulta esperar a renovação da sessão, que
     * sem internet leva até 30 segundos. Aqui a sessão entra em `pedir`, com prazo.
     */
    function ligar(cliente) {
        auth = cliente.auth;
        const dados = window.supabase.createClient(CONFIG.SUPABASE.URL, CONFIG.SUPABASE.ANON_KEY, {
            accessToken: async () => null,
            global: { fetch: buscar }
        });
        cliente.from = (...a) => dados.from(...a);
        cliente.rpc  = (...a) => dados.rpc(...a);
        // Fora do callback do supabase-js, que segura a sessão enquanto roda
        auth.onAuthStateChange((evento) => {
            if (evento === 'SIGNED_OUT' && uid) setTimeout(() => { if (uid) { fechar(); aoPerderSessao(); } }, 0);
        });
    }

    /** Sessão gravada no aparelho, sem ir à internet conferir. */
    function sessaoSalva() {
        try { return JSON.parse(localStorage.getItem(CHAVES_SESSAO.cliente)); } catch (_) { return null; }
    }

    /** Carrega a cópia desta pessoa. true = dá para abrir o app já, sem esperar a internet. */
    async function abrir(userId) {
        if (uid === userId) return completa();
        bd ??= await abrirBanco();
        uid = userId;
        base = {}; fila = []; calculado = null; rede = 'ok';
        if (!bd) return false;
        try {
            const nomes = Object.keys(TABELAS);
            const pedidos = [];
            await noBanco('readonly', (t) => { nomes.forEach(n => pedidos.push(t.get(chaveDe(n)))); });
            nomes.forEach((n, i) => { if (pedidos[i].result) base[n] = pedidos[i].result; });
            fila = await lerFila();
        } catch (err) {
            console.warn('⚠️ OfflineModule.abrir:', err.message);
        }
        mudou();
        if (!completa()) return false;
        rede = 'conferindo';
        falhasSeguidas = 0;
        return true;
    }

    /** O app já está na tela: confere o servidor, ou baixa o que falta para funcionar sem internet. */
    async function depoisDeAbrir() {
        if (!uid || !bd) return;
        if (foraDoAr() || aEnviar().length) { sincronizar(); return; }
        try {
            const antes = versao;
            const faltam = Object.keys(TABELAS).filter(t => !base[t]);
            if (faltam.length && antes === versao) await baixar(faltam);
            guardarBibliotecas();
        } catch (err) { console.warn('⚠️ OfflineModule.depoisDeAbrir:', err.message); }
    }

    function fechar() {
        clearTimeout(relogio);
        uid = null; base = {}; fila = []; calculado = null; rede = 'ok';
        pintar();
    }

    /** A conta não é de cliente: não deixa cópia dela no aparelho. */
    async function esquecer() {
        if (uid && bd) await noBanco('readwrite', (t) => { Object.keys(TABELAS).forEach(n => t.delete(chaveDe(n))); }).catch(() => {});
        fechar();
    }

    /** Leitores de CSV e PDF, para importar extrato sem internet. Não gasta o pacote de quem economiza dados. */
    function guardarBibliotecas() {
        const c = navigator.connection;
        if (c?.saveData || /2g|3g/.test(c?.effectiveType || '')) return;
        navigator.serviceWorker?.controller?.postMessage({ tipo: 'guardar', enderecos: [BIBLIOTECAS.CSV, BIBLIOTECAS.PDF, BIBLIOTECAS.PDF_APOIO] });
    }

    function iniciar() {
        document.getElementById('faixaRede')?.addEventListener('click', tocarNaFaixa);
        const jaTentar = () => { if (uid && (foraDoAr() || aEnviar().length)) { falhasSeguidas = 0; sincronizar(); } };
        window.addEventListener('online', jaTentar);
        window.addEventListener('offline', () => { if (uid && completa()) { rede = 'fora'; pintar(); agendar(); } });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) jaTentar(); });

        if (!('serviceWorker' in navigator)) return;
        navigator.serviceWorker.register('service-worker.js').catch(err => console.warn('⚠️ Service worker:', err.message));
        navigator.serviceWorker.addEventListener('message', (e) => {
            if (e.data?.tipo === 'versao-nova') { versaoNova = true; pintar(); }
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();

    return {
        ligar, sessaoSalva, abrir, depoisDeAbrir, fechar, esquecer, sincronizar,
        semRede: foraDoAr,
        aoMudar: (fn) => { aoMudar = fn; },
        aoPerderSessao: (fn) => { aoPerderSessao = fn; }
    };
})();

console.log('✅ offline.js carregado');
