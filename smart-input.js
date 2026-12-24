
// ══════════════════════════════════════════════════════════════
// ESTADO DO FORMULÁRIO
// ══════════════════════════════════════════════════════════════
const TransactionFormState = {
    data:          null, // 'YYYY-MM-DD'
    descricao:     '',
    tipo:          null, // 'receita' | 'despesa'
    categoriaId:   null,
    categoriaNome: null
};

function resetTransactionFormState() {
    TransactionFormState.data          = null;
    TransactionFormState.descricao     = '';
    TransactionFormState.tipo          = null;
    TransactionFormState.categoriaId   = null;
    TransactionFormState.categoriaNome = null;
}

// ── Estado interno do módulo (cache/controle de chamadas) ──────
let smartInputCategoriasCache = null; // cache local das categorias (evita refetch a cada blur)
let smartInputUltimaDescricao = null; // evita reclassificar o mesmo texto repetidamente
let smartInputPromisePendente = null; // permite ao handleAddTransaction esperar uma classificação em andamento

const GRUPOS_VALIDOS = ['essencial', 'estilo_de_vida', 'investimento', 'renda'];

// Tamanho mínimo de palavra para entrar na regra de match por RADICAL
// (evita falso positivo tipo "carro" casando com "carta" só porque os
// 3 primeiros caracteres batem — com um piso de 5 caracteres, o
// radical comparado já carrega significado suficiente).
const RADICAL_MIN_LEN = 5;

// ── Utilitários de texto (comparação tolerante a acento/caixa) ─
function normalizarTexto(txt) {
    return (txt || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

/**
 * Compara dois textos já normalizados e devolve { match, confiancaAlta }:
 *   - match=true, confiancaAlta=true  → um é substring do outro
 *     (correspondência exata de texto — o nível de certeza mais alto).
 *   - match=true, confiancaAlta=false → só bateram os primeiros
 *     RADICAL_MIN_LEN caracteres (raiz comum) — ex: "cabelo" vs
 *     "cabeleireiro".
 *   - match=false → nenhuma correspondência.
 */
function avaliarCorrespondencia(a, b) {
    if (!a || !b) return { match: false, confiancaAlta: false };
    if (a.includes(b) || b.includes(a)) return { match: true, confiancaAlta: true };

    const menorTamanho = Math.min(a.length, b.length);
    if (menorTamanho < RADICAL_MIN_LEN) return { match: false, confiancaAlta: false };

    const radicalBate = a.slice(0, RADICAL_MIN_LEN) === b.slice(0, RADICAL_MIN_LEN);
    return { match: radicalBate, confiancaAlta: false };
}

// Wrapper booleano simples — usado onde só interessa saber SE bateu,
// sem precisar do nível de confiança (ex: encontrarCategoriaCorrespondente).
function textoContemOuEhContido(a, b) {
    return avaliarCorrespondencia(a, b).match;
}

// ══════════════════════════════════════════════════════════════
// MATCH SEGURO — palavra inteira, só o favorecido, sem radical
// ══════════════════════════════════════════════════════════════
/**
 * CAUSA RAIZ DO "TUDO VIRA TRANSPORTE": avaliarCorrespondencia() comparava
 * os 5 primeiros caracteres da DESCRIÇÃO INTEIRA com os do termo. Toda
 * linha do Nubank começa com "Transferência…" ("trans") e a categoria
 * "Transporte" também — então tudo era sugerido como Transporte. Também
 * casava "99" dentro de CPF/CNPJ, "bar" dentro de "Barbosa", "pai" dentro
 * de "Paiva" e "mercado" dentro de "MERCADO PAGO" (o banco).
 *
 * Agora: (1) o texto comparado é só o FAVORECIDO (sem "Transferência
 * enviada pelo Pix", sem CPF/CNPJ, sem banco/agência/conta); (2) o termo
 * precisa aparecer como PALAVRA INTEIRA (aceita plural s/es em termos de
 * 4+ letras); (3) não existe mais match por radical.
 */
const PREFIXO_BANCARIO_COMPLETO = /^(transferencia( enviada| recebida)?( pelo pix| via pix| pix)?|pix( enviado| recebido)?|compra (no|com) (debito|credito)|pagamento( de)?( fatura| boleto| conta)?|debito automatico|deposito|saque)$/;
const PREFIXO_BANCARIO_INICIO   = /^(transferencia( enviada| recebida)?( pelo pix| via pix| pix)?|pix( enviado| recebido)?|compra (no|com) (debito|credito))\s+/;

/** "Transferência enviada pelo Pix - NOME - •••.123.456-•• - BANCO (0001) Agência…" → "NOME" */
function extrairFavorecido(descricao) {
    const original = String(descricao || '').trim();
    if (!original) return '';

    const partes = original.split(/\s+-\s+/).map(p => p.trim()).filter(Boolean);
    const ehDocumento = (p) => /•{2,}|\*{3,}/.test(p) || /\d{3}\.\d{3}\.\d{3}-\d{2}/.test(p) || /\d{2}\.\d{3}\.\d{3}\/\d{4}/.test(p) || /^[\d.\-\/\s]+$/.test(p);
    const ehBanco     = (p) => /ag[eê]ncia|conta:|\(\d{4}\)/i.test(p);

    if (partes.length > 1) {
        const mantidas = [];
        for (const parte of partes) {
            if (ehDocumento(parte) || ehBanco(parte)) {
                if (mantidas.length) break;
                continue;
            }
            if (!mantidas.length && PREFIXO_BANCARIO_COMPLETO.test(normalizarTexto(parte))) continue;
            mantidas.push(parte);
        }
        if (mantidas.length) return mantidas.join(' ');
    }

    return normalizarTexto(original).replace(PREFIXO_BANCARIO_INICIO, '');
}

/** Texto limpo e normalizado usado em TODA comparação (sem números longos/documentos). */
function textoParaMatch(descricao) {
    return normalizarTexto(extrairFavorecido(descricao))
        .replace(/[•*]+/g, ' ')
        .replace(/\d[\d.,\-\/]{2,}\d/g, ' ')
        .replace(/\b\d{3,}\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Chave estável de uma regra aprendida: o favorecido, não a descrição inteira. */
function chaveRegra(descricao) {
    const t = textoParaMatch(descricao).slice(0, 60).trim();
    return t || normalizarTexto(descricao).slice(0, 60);
}

function escaparRegex(txt) {
    return String(txt).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** O termo aparece como palavra inteira no texto? (plural s/es aceito em termos de 4+ letras) */
function palavraInteira(texto, termo) {
    if (!texto || !termo) return false;
    const sufixo = termo.length >= 4 ? '(?:s|es)?' : '';
    return new RegExp('(?:^|[^a-z0-9])' + escaparRegex(termo) + sufixo + '(?![a-z0-9])').test(texto);
}

/**
 * Avalia um termo (sinônimo/nome) contra o texto já limpo.
 *  - confiancaAlta=true : termo é palavra inteira dentro do texto.
 *  - confiancaAlta=false: o texto digitado é parte inteira do termo
 *    (ex: digitou "aluguel", termo "aluguel ganho") — só sugestão.
 */
function avaliarTermoNoTexto(texto, termoBruto) {
    const termo = normalizarTexto(termoBruto).replace(/\s+/g, ' ');
    if (!termo) return { match: false, confiancaAlta: false };
    const numerico = /^\d+$/.test(termo);
    if (termo.length < (numerico ? 2 : 3)) return { match: false, confiancaAlta: false };

    if (palavraInteira(texto, termo)) return { match: true, confiancaAlta: true };
    if (texto.length >= 4 && palavraInteira(termo, texto)) return { match: true, confiancaAlta: false };
    return { match: false, confiancaAlta: false };
}

// Heurística local: acrescenta borda de palavra à esquerda em cada regra
// (impede "luz" dentro de "Luzia", "curso" dentro de "recurso" etc.).
const _cacheRegexBorda = new Map();
function regexComBordaEsquerda(regex) {
    let r = _cacheRegexBorda.get(regex);
    if (!r) {
        r = new RegExp('(?:^|[^a-z0-9])(?:' + regex.source + ')', 'i');
        _cacheRegexBorda.set(regex, r);
    }
    return r;
}

// ══════════════════════════════════════════════════════════════
// GRUPOS SEMÂNTICOS — VÁRIOS TERMOS DIFERENTES, UMA SÓ CATEGORIA
// ══════════════════════════════════════════════════════════════
/**
 * Resolve o caso de itens que são conceitualmente a mesma coisa mas
 * não compartilham NENHUM texto em comum (ex: "Celular" e
 * "Smartwatch"). Cada grupo tem um nome de categoria CANÔNICO/
 * "guarda-chuva" e uma lista de termos que pertencem a ele. Quando a
 * descrição bate com um desses termos, o sistema procura se já existe
 * uma categoria REAL cadastrada com esse nome canônico (ou algo bem
 * parecido, via substring) e usa ela — nunca inventa nada.
 *
 * Os nomes canônicos abaixo foram escolhidos pra baterem (por
 * substring) com os nomes reais já cadastrados no banco a partir do
 * plano de contas aplicado — ver nota completa no cabeçalho do
 * arquivo.
 */
const GRUPOS_SEMANTICOS_CATEGORIA = [
    {
        categoria: 'Eletrônicos',
        tipo: 'despesa',
        grupo: 'estilo_de_vida',
        termos: [
            'celular', 'smartphone', 'smartwatch', 'relogio inteligente',
            'fone de ouvido', 'fone bluetooth', 'fone sem fio', 'headset',
            'notebook', 'laptop', 'computador', 'tablet', 'ipad',
            'impressora', 'caixa de som', 'caixa de som portatil',
            'video game', 'videogame', 'console', 'carregador',
            'mouse', 'teclado', 'monitor', 'hd externo', 'pendrive'
        ]
    },
    {
        categoria: 'Beleza e Estética',
        tipo: 'despesa',
        grupo: 'estilo_de_vida',
        termos: [
            'manicure', 'pedicure', 'unha', 'maquiagem', 'sobrancelha',
            'depilacao', 'estetica', 'spa', 'massagem', 'salao de beleza',
            'cilios', 'design de sobrancelha', 'skincare', 'cosmetico'
        ]
    },
    {
        categoria: 'Roupas e Calçados',
        tipo: 'despesa',
        grupo: 'estilo_de_vida',
        termos: [
            'roupa', 'sapato', 'tenis', 'calcado', 'vestido', 'camisa',
            'camiseta', 'calca', 'jaqueta', 'casaco', 'bolsa', 'mochila',
            'mala de viagem', 'cinto', 'meia', 'sunga', 'biquini'
        ]
    },
    {
        categoria: 'Manutenção Preventiva do Veículo',
        tipo: 'despesa',
        grupo: 'essencial',
        termos: [
            'oficina', 'mecanico', 'revisao do carro', 'troca de oleo',
            'pneu', 'alinhamento', 'balanceamento', 'bateria do carro'
        ]
    }
];

/**
 * Procura, na lista curada acima, um grupo semântico cujo termo bata
 * com o texto digitado (substring bidirecional simples — aqui não
 * precisa de radical, porque os termos já são curados e específicos o
 * bastante pra não gerar falso positivo). Retorna o grupo inteiro
 * ({ categoria, tipo, grupo, termos }) ou null.
 */
function encontrarGrupoSemantico(texto) {
    const alvo = textoParaMatch(texto);
    if (!alvo) return null;

    for (const grupoSemantico of GRUPOS_SEMANTICOS_CATEGORIA) {
        const bateu = grupoSemantico.termos.some(termo => palavraInteira(alvo, normalizarTexto(termo)));
        if (bateu) return grupoSemantico;
    }

    return null;
}

// ══════════════════════════════════════════════════════════════
// PLANO DE CONTAS ROBUSTO — MATCH POR PALAVRA-CHAVE/SINÔNIMO
// ══════════════════════════════════════════════════════════════
/**
 * Procura, dentre as categorias REAIS já cadastradas, alguma que
 * reconheça a descrição digitada, em 3 passadas (da mais pra menos
 * confiável):
 *   1. Sinônimo cadastrado pelo admin em `palavras_chave`.
 *   2. Nome da própria categoria.
 *   3. Grupo semântico curado (GRUPOS_SEMANTICOS_CATEGORIA).
 *
 * Retorna a categoria encontrada com um campo extra `_confiancaAlta`.
 * Retorna null se nada bater em nenhuma das 3 passadas.
 */
/**
 * ⚠️ ATUALIZAÇÃO — TRANSPARÊNCIA DO MATCH: além da categoria, agora
 * também devolve `_termoCorrespondente` (o sinônimo/termo exato que
 * bateu com a descrição) e `_origemTermo` ('sinonimo'|'nome'|'grupo
 * semântico') — usado pela tabela de revisão de importação
 * (importacao-extrato.js) para mostrar ao usuário, ao tocar no selo
 * "🔑 Sinônimo", QUAL palavra-chave especificamente reconheceu aquela
 * descrição (antes o selo só dizia "Sinônimo", sem dizer qual).
 */
function encontrarCategoriaPorPalavraChave(categorias, descricao, tipo = null) {
    const texto = textoParaMatch(descricao);
    if (!texto || !categorias || !categorias.length) return null;

    // Tipo na frente: uma entrada nunca é comparada com categorias de saída (e vice-versa).
    const candidatas = tipo ? categorias.filter(c => c.tipo === tipo) : categorias;
    if (!candidatas.length) return null;

    // Entre vários matches de alta confiança vence o termo MAIS ESPECÍFICO (mais longo).
    // No empate, a categoria pessoal do cliente vence a global.
    const venceu = (cat, tam, atual) => !atual || tam > atual.tam || (tam === atual.tam && !!cat.cliente_id && !atual.cat.cliente_id);
    const melhorPorPassada = (fonteDeTermo) => {
        let melhorAlta = null;
        let melhorAprox = null;
        for (const cat of candidatas) {
            for (const termoBruto of fonteDeTermo(cat)) {
                const r = avaliarTermoNoTexto(texto, termoBruto);
                if (!r.match) continue;
                const tam = normalizarTexto(termoBruto).length;
                if (r.confiancaAlta) {
                    if (venceu(cat, tam, melhorAlta)) melhorAlta = { cat, termoBruto, tam, confiancaAlta: true };
                } else if (venceu(cat, tam, melhorAprox)) {
                    melhorAprox = { cat, termoBruto, tam, confiancaAlta: false };
                }
            }
        }
        return melhorAlta || melhorAprox;
    };

    // 1ª passada: sinônimos cadastrados pelo admin (palavras_chave)
    const porSinonimo = melhorPorPassada(cat => Array.isArray(cat.palavras_chave) ? cat.palavras_chave : []);
    if (porSinonimo) {
        return { ...porSinonimo.cat, _confiancaAlta: porSinonimo.confiancaAlta, _termoCorrespondente: porSinonimo.termoBruto, _origemTermo: 'sinonimo' };
    }

    // 2ª passada: nome da própria categoria
    const porNome = melhorPorPassada(cat => [cat.nome]);
    if (porNome) {
        return { ...porNome.cat, _confiancaAlta: porNome.confiancaAlta, _termoCorrespondente: porNome.termoBruto, _origemTermo: 'nome' };
    }

    // 3ª passada: grupo semântico — só usa categoria REAL já cadastrada.
    const grupoSemantico = encontrarGrupoSemantico(texto);
    if (grupoSemantico && (!tipo || grupoSemantico.tipo === tipo)) {
        const nomeCanonico = normalizarTexto(grupoSemantico.categoria);
        const categoriaCanonica = candidatas.find(c =>
            c.tipo === grupoSemantico.tipo && textoContemOuEhContido(normalizarTexto(c.nome), nomeCanonico)
        );
        if (categoriaCanonica) {
            return { ...categoriaCanonica, _confiancaAlta: false, _termoCorrespondente: grupoSemantico.categoria, _origemTermo: 'grupo semântico' };
        }
    }

    return null;
}

// ══════════════════════════════════════════════════════════════
// CLASSIFICADOR LOCAL POR PALAVRAS-CHAVE (heurística fixa no código)
// ══════════════════════════════════════════════════════════════
const REGRAS_CLASSIFICACAO_LOCAL = [
    // ── Receitas (renda) ──
    [/sal[aá]rio|holerite|pr[oó]-labore/i,                          'receita', 'Salário'],
    [/freelance|freela|bico|consultoria/i,                          'receita', 'Freelance'],
    [/dividendo|jcp|rendimento/i,                                   'receita', 'Dividendos'],
    [/renda extra|extra\b/i,                                        'receita', 'Renda Extra'],
    [/13[oº]|decimo terceiro/i,                                     'receita', '13º Salário'],
    [/restitui[çc][aã]o/i,                                          'receita', 'Restituição de Imposto de Renda'],

    // ── Investimento ──
    [/previd[eê]ncia/i,                                             'despesa', 'Previdência Privada'],
    [/reserva|poupan[çc]a|emerg[eê]ncia|tesouro selic|cdb/i,        'despesa', 'Reserva de Emergência'],
    [/investimento|aporte|guard(?:ar|ei|ando) (?:o |um |meu )?dinheiro|a[çc][oõ]es|fii\b/i,                 'despesa', 'Aporte em Investimentos'],

    // ── Essencial ──
    [/luz\b|energia el[eé]trica/i,                                    'despesa', 'Energia Elétrica'],
    [/[aá]gua|esgoto/i,                                              'despesa', 'Água e Esgoto'],
    [/g[aá]s\b|botijao/i,                                            'despesa', 'Gás'],
    [/internet|banda larga|wifi/i,                                   'despesa', 'Internet Banda Larga'],
    [/aluguel|financiamento imobiliario/i,                          'despesa', 'Aluguel ou Financiamento Imobiliário'],
    [/condominio/i,                                                  'despesa', 'Condomínio'],
    [/iptu/i,                                                        'despesa', 'IPTU'],
    [/mercado|supermercado/i,                                        'despesa', 'Supermercado'],
    [/feira|sacolao|hortifruti/i,                                    'despesa', 'Feira e Sacolão'],
    [/a[çc]ougue|peixaria/i,                                         'despesa', 'Açougue e Peixaria'],
    [/farm[aá]cia|rem[eé]dio|medicamento/i,                          'despesa', 'Medicamentos de Uso Contínuo'],
    [/plano de sa[uú]de|convenio medico|odontologico/i,              'despesa', 'Plano de Saúde / Odontológico'],
    [/consulta|exame|m[eé]dico|dentista/i,                           'despesa', 'Consultas e Exames'],
    [/faculdade|mensalidade|pos gradua[çc][aã]o/i,                   'despesa', 'Mensalidade Faculdade'],
    [/curso|livro tecnico/i,                                         'despesa', 'Cursos Livres e Livros Técnicos'],
    [/combust[ií]vel|gasolina|posto|alcool|etanol|gnv/i,             'despesa', 'Combustível'],
    [/seguro do carro|seguro auto/i,                                 'despesa', 'Seguro Auto'],
    [/ipva|licenciamento/i,                                          'despesa', 'IPVA e Licenciamento'],
    [/oficina|mec[aâ]nico|revis[aã]o do carro|troca de [oó]leo|pneu|alinhamento|balanceamento/i, 'despesa', 'Manutenção Preventiva do Veículo'],
    [/[oô]nibus|uber\b|99\b|metr[oô]|passagem de [oô]nibus/i,          'despesa', 'Transporte Público'],
    [/veterinario|racao|vacina do pet/i,                             'despesa', 'Pet: Ração, Veterinário e Vacinas'],

    // ── Estilo de vida ──
    [/restaurante|bar\b/i,                                           'despesa', 'Restaurantes e Bares'],
    [/ifood|delivery|rappi/i,                                        'despesa', 'Delivery'],
    [/cafe\b|cafeteria|padaria/i,                                    'despesa', 'Cafés'],
    [/cinema|show|teatro/i,                                          'despesa', 'Cinema e Shows'],
    [/balada|festa|boate/i,                                          'despesa', 'Baladas'],
    [/streaming|netflix|spotify|assinatura/i,                        'despesa', 'Streaming e Assinaturas'],
    [/viagem|hotel|passagem|airbnb/i,                                'despesa', 'Viagens'],
    [/academia|personal trainer|crossfit|pilates/i,                  'despesa', 'Academia'],
    [/presente|doacao|caridade/i,                                    'despesa', 'Presentes e Doações'],
    [/celular|smartphone|notebook|tablet|fone de ouvido|video ?game/i, 'despesa', 'Eletrônicos e Gadgets'],
    [/manicure|pedicure|unha|maquiagem|sobrancelha|estetica/i,      'despesa', 'Salão de Beleza e Estética'],
    [/roupa|sapato|tenis|cal[çc]ado|mala de viagem/i,                'despesa', 'Roupas e Calçados'],
];

// ══════════════════════════════════════════════════════════════
// SEMELHANÇA — último recurso do formulário (nunca da importação)
// ══════════════════════════════════════════════════════════════
// Palavras que aparecem em nomes de categoria mas não dizem o assunto.
const PALAVRAS_GENERICAS = new Set([
    'pagamento', 'pagar', 'compra', 'compras', 'conta', 'contas', 'gastos', 'despesa', 'despesas',
    'fundo', 'troca', 'para', 'algo', 'alguem', 'entre', 'ganho', 'ajuda', 'receita', 'produto',
    'transferencia', 'enviada', 'recebida', 'financiamento', 'manutencao', 'parente', 'outros', 'outras'
]);

/** Um único erro de digitação: letra trocada, a mais, a menos ou duas invertidas. */
function umErroDeDigitacao(a, b) {
    if (a === b || Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
    if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
    return a.slice(i + 1) === b.slice(i + 1)
        || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

/**
 * Nada bateu por palavra inteira: tenta, nesta ordem,
 *   1. erro de digitação em um termo de 6+ letras ("viajem" → "viagem");
 *   2. uma palavra própria do nome da categoria ("carona" → "Pagamento Carona").
 * Se mais de uma categoria servir, não escolhe nenhuma. Sempre baixa confiança.
 */
function encontrarCategoriaPorSemelhanca(categorias, descricao) {
    const palavras = textoParaMatch(descricao).split(/[^a-z0-9]+/).filter(p => p.length >= 5 && !PALAVRAS_GENERICAS.has(p));
    if (!palavras.length) return null;

    const unica = (serve) => {
        const achadas = (categorias || []).filter(c => c.grupo !== 'transferencia' && serve(c));
        return achadas.length === 1 ? achadas[0] : null;
    };
    const termosDe = (c) => [c.nome, ...(Array.isArray(c.palavras_chave) ? c.palavras_chave : [])].map(normalizarTexto);

    return unica(c => termosDe(c).some(t => t.length >= 6 && palavras.some(p => p.length >= 6 && umErroDeDigitacao(p, t))))
        || unica(c => normalizarTexto(c.nome).split(/[^a-z0-9]+/).some(t => palavras.includes(t)));
}

function classificarLocalmente(descricao) {
    const texto = textoParaMatch(descricao);
    if (!texto) return null;
    const regra = REGRAS_CLASSIFICACAO_LOCAL.find(([regex]) => regexComBordaEsquerda(regex).test(texto));

    if (!regra) return null;

    const [, tipo, nomeCategoria] = regra;
    return {
        tipo,
        categoriaNome: nomeCategoria,
        fallback: true,
        local:    true
    };
}

// ══════════════════════════════════════════════════════════════
// SMART DATE
// ══════════════════════════════════════════════════════════════
function getDataDeHojeFormatoInput() {
    const agora = new Date();
    const ano   = agora.getFullYear();
    const mes   = String(agora.getMonth() + 1).padStart(2, '0');
    const dia   = String(agora.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
}

function setSmartDate(forcar = false) {
    const campoData = document.getElementById('transDate');
    if (!campoData) return;

    if (forcar || !campoData.value) {
        campoData.value = getDataDeHojeFormatoInput();
    }

    TransactionFormState.data = campoData.value;
    if (typeof atualizarCampoDeData === 'function') atualizarCampoDeData();
}

// ══════════════════════════════════════════════════════════════
// CATEGORIAS: BUSCA COM CACHE + MATCHING SEGURO
// ══════════════════════════════════════════════════════════════

async function getCategoriasParaClassificacao(forcarRecarga = false) {
    if (!forcarRecarga && smartInputCategoriasCache && smartInputCategoriasCache.length) {
        return smartInputCategoriasCache;
    }
    try {
        smartInputCategoriasCache = await DatabaseModule.getCategorias();
    } catch (err) {
        console.error('❌ getCategoriasParaClassificacao:', err.message);
        smartInputCategoriasCache = smartInputCategoriasCache || [];
    }
    return smartInputCategoriasCache;
}

function encontrarCategoriaCorrespondente(categorias, nomeSugerido, tipoSugerido) {
    if (!categorias || !categorias.length) return null;
    const nomeAlvo = normalizarTexto(nomeSugerido);

    let match = categorias.find(c =>
        c.tipo === tipoSugerido && normalizarTexto(c.nome) === nomeAlvo
    );
    if (match) return match;

    match = categorias.find(c => {
        if (c.tipo !== tipoSugerido) return false;
        return textoContemOuEhContido(nomeAlvo, normalizarTexto(c.nome));
    });
    if (match) return match;

    return null;
}

// ══════════════════════════════════════════════════════════════
// FEEDBACK VISUAL NO DROPDOWN DE CATEGORIA
// ══════════════════════════════════════════════════════════════

/** Linha de dica abaixo do campo de categoria. O campo nunca é travado: a pessoa pode já estar digitando nele. */
function setSmartInputEstadoVisual(estado, texto) {
    const dica = document.getElementById('transCategoryDica');
    if (!dica) return;

    if (estado === 'carregando')     dica.textContent = '🤖 Analisando descrição...';
    else if (estado === 'sugestao')  dica.textContent = `🤖 Sugestão pela descrição: ${texto}`;
    else if (estado === 'sem-match') dica.textContent = texto || 'Não identifiquei a categoria — digite para buscar ou criar';
    else                             dica.textContent = '';
}

/** A pessoa escolheu (ou está digitando) a categoria: a sugestão automática não mexe nela. */
function categoriaTravadaPeloUsuario() {
    return !!document.getElementById('transCategory')?.dataset.escolhidaPeloUsuario
        || (typeof CampoBuscaModule !== 'undefined' && !!CampoBuscaModule.textoPendente('transCategory'));
}

async function preencherFormularioComClassificacao(resultado) {
    if (!document.getElementById('transCategory')) return;

    const categorias = await getCategoriasParaClassificacao();
    const match = encontrarCategoriaCorrespondente(categorias, resultado.categoriaNome, resultado.tipo);

    // Escolheu/digitou enquanto a classificação rodava
    if (categoriaTravadaPeloUsuario()) { setSmartInputEstadoVisual('limpar'); return; }

    if (match) {
        definirCategoriaNoCampo('transCategory', match.id);

        const nomeExibido = resultado.confiancaAlta === false ? `${nomeNaTela(match)} (confira)` : nomeNaTela(match);
        setSmartInputEstadoVisual('sugestao', nomeExibido);

        TransactionFormState.tipo          = match.tipo;
        TransactionFormState.categoriaId   = match.id;
        TransactionFormState.categoriaNome = match.nome;

        // A linha de dica já diz o que foi sugerido. O aviso flutuante fica só para o caso incerto.
        if (resultado.fallback) {
            UIModule.showMessage(
                'Não consegui identificar a categoria com certeza. Confira antes de salvar.',
                'info',
                4000
            );
        }

        if (typeof atualizarSeletorDeMeta === 'function') {
            atualizarSeletorDeMeta('transCategory', 'transMetaWrapper', 'transMeta');
        }
    } else {
        definirCategoriaNoCampo('transCategory', '');
        setSmartInputEstadoVisual('sem-match');

        TransactionFormState.tipo          = null;
        TransactionFormState.categoriaId   = null;
        TransactionFormState.categoriaNome = null;
    }
}

// ══════════════════════════════════════════════════════════════
// AUTOCLASSIFY — núcleo do Smart Input
// ══════════════════════════════════════════════════════════════
/** false quando o texto do campo já mudou desde que a classificação começou. */
function descricaoAindaVale(descricao) {
    const campo = document.getElementById('transDescription');
    return !campo || campo.value.trim() === descricao;
}

async function autoClassify(description) {
    const descricao = (description || '').trim();
    TransactionFormState.descricao = descricao;

    if (descricao.length < 3) {
        return null;
    }

    if (descricao === smartInputUltimaDescricao || categoriaTravadaPeloUsuario()) {
        setSmartInputEstadoVisual('limpar');
        return null;
    }

    const execucao = (async () => {
        setSmartInputEstadoVisual('carregando');

        let resultado = null;

        const categoriasDisponiveis = await getCategoriasParaClassificacao();

        // 0) Regras globais definidas pelo admin (valem para todos os clientes)
        if (typeof RegrasGlobaisModule !== 'undefined') {
            try {
                const g = await RegrasGlobaisModule.buscar(descricao, null, categoriasDisponiveis);
                if (g) {
                    resultado = {
                        tipo:          g.categoria.tipo,
                        categoriaNome: g.categoria.nome,
                        fallback:      false,
                        local:         false,
                        palavraChave:  true,
                        confiancaAlta: true
                    };
                }
            } catch (_) { /* regra global é opcional */ }
        }

        // 1) Palavras-chave/sinônimos/nome/grupo semântico
        const categoriaPorSinonimo  = resultado ? null : encontrarCategoriaPorPalavraChave(categoriasDisponiveis, descricao);
        if (categoriaPorSinonimo) {
            resultado = {
                tipo:          categoriaPorSinonimo.tipo,
                categoriaNome: categoriaPorSinonimo.nome,
                fallback:      false,
                local:         false,
                palavraChave:  true,
                confiancaAlta: categoriaPorSinonimo._confiancaAlta
            };
        }

        // 2) Tenta o endpoint de IA real (placeholder por enquanto). Sem internet, nem tenta.
        const semRede = typeof OfflineModule !== 'undefined' && OfflineModule.semRede();
        if (!resultado && !semRede) {
            const controle = new AbortController();
            const prazo = setTimeout(() => controle.abort(), 4000); // o Registrar espera esta resposta
            try {
                const response = await fetch('/api/classify', {
                    method:  'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body:    JSON.stringify({ description: descricao }),
                    signal:  controle.signal
                });

                if (!response.ok) {
                    throw new Error(`Endpoint /api/classify retornou HTTP ${response.status}`);
                }

                const data = await response.json();

                const tipoValido     = data?.type === 'receita' || data?.type === 'despesa';
                const grupoValido    = GRUPOS_VALIDOS.includes(data?.group);
                const categoriaOk    = typeof data?.category === 'string' && data.category.trim().length > 0;
                const confiancaBaixa = typeof data?.confidence === 'number' && data.confidence < 0.4;

                if (!tipoValido || !grupoValido || !categoriaOk || confiancaBaixa) {
                    throw new Error('Resposta da IA incompleta ou de baixa confiança.');
                }

                resultado = {
                    tipo:          data.type,
                    categoriaNome: data.category.trim(),
                    fallback:      false,
                    local:         false
                };
            } catch (err) {
                console.warn('⚠️ /api/classify indisponível, tentando classificador local:', err.message);
            } finally {
                clearTimeout(prazo);
            }
        }

        // 3) Endpoint falhou (ou ainda não existe) — tenta o classificador local
        if (!resultado) {
            resultado = classificarLocalmente(descricao);
        }

        // Reconheceu o assunto, mas o cliente não tem essa categoria: ainda vale tentar a semelhança
        if (!resultado || !encontrarCategoriaCorrespondente(categoriasDisponiveis, resultado.categoriaNome, resultado.tipo)) {
            const parecida = encontrarCategoriaPorSemelhanca(categoriasDisponiveis, descricao);
            if (parecida) {
                resultado = {
                    tipo:          parecida.tipo,
                    categoriaNome: parecida.nome,
                    fallback:      false,
                    local:         false,
                    palavraChave:  true,
                    confiancaAlta: false
                };
            }
        }

        // A pessoa continuou escrevendo: quem vale é a próxima rodada
        if (!descricaoAindaVale(descricao)) return null;

        // 4) Nada reconheceu a descrição — não inventa nada
        if (!resultado) {
            // Sem isto, a categoria do lançamento anterior continuava valendo por baixo
            if (!categoriaTravadaPeloUsuario()) {
                definirCategoriaNoCampo('transCategory', '');
                setSmartInputEstadoVisual('sem-match');
            }
            TransactionFormState.tipo          = null;
            TransactionFormState.categoriaId   = null;
            TransactionFormState.categoriaNome = null;
            smartInputUltimaDescricao = descricao;
            return null;
        }

        smartInputUltimaDescricao = descricao;
        await preencherFormularioComClassificacao(resultado);
        return resultado;
    })();

    smartInputPromisePendente = execucao;
    const resultadoFinal = await execucao;
    if (smartInputPromisePendente === execucao) smartInputPromisePendente = null;
    return resultadoFinal;
}

async function autoClassifyTransaction(description) {
    return autoClassify(description);
}

async function aguardarClassificacaoSmartInputPendente() {
    if (smartInputPromisePendente) {
        try { await smartInputPromisePendente; } catch (_) { /* já tratado internamente */ }
    }
}

// ══════════════════════════════════════════════════════════════
// SINCRONIZAÇÃO DO ESTADO COM O DOM (data, descrição; a categoria vem de app.js)
// ══════════════════════════════════════════════════════════════

let smartInputSincronizacaoLigada = false;

function ligarSincronizacaoDeEstado() {
    if (smartInputSincronizacaoLigada) return;
    smartInputSincronizacaoLigada = true;

    const campoData = document.getElementById('transDate');
    campoData?.addEventListener('change', () => {
        TransactionFormState.data = campoData.value;
    });

    const campoDescricao = document.getElementById('transDescription');
    campoDescricao?.addEventListener('input', () => {
        TransactionFormState.descricao = campoDescricao.value;
    });
}

// ══════════════════════════════════════════════════════════════
// INITFORM — ponto de entrada do módulo
// ══════════════════════════════════════════════════════════════

const PAUSA_PARA_SUGERIR_MS = 600;

function initForm(forcarData = false) {
    setSmartDate(forcarData);

    const campoDescricao = document.getElementById('transDescription');
    if (campoDescricao && !campoDescricao.dataset.smartInputListenerLigado) {
        let ultimoTratado = '';
        let espera = null;

        const sugerir = () => {
            clearTimeout(espera);
            const valor = campoDescricao.value.trim();
            // O mesmo texto já foi tratado: repetir só apagaria a dica e reabriria o aviso
            if (valor.length < 3 || valor === ultimoTratado) return;
            ultimoTratado = valor;

            if (typeof registerTransaction === 'function' && typeof ClientModule !== 'undefined') {
                registerTransaction({ clienteId: ClientModule.getClientId(), descricao: valor });
            } else {
                autoClassify(valor);
            }
        };

        // Sugere na pausa da digitação, sem precisar sair do campo; sair do campo antecipa
        campoDescricao.addEventListener('input', () => {
            clearTimeout(espera);
            espera = setTimeout(sugerir, PAUSA_PARA_SUGERIR_MS);
        });
        campoDescricao.addEventListener('blur', sugerir);
        // Lançamento registrado: a mesma descrição no próximo volta a ser analisada
        campoDescricao.form?.addEventListener('reset', () => {
            clearTimeout(espera);
            ultimoTratado = '';
            smartInputUltimaDescricao = null;
        });
        campoDescricao.dataset.smartInputListenerLigado = 'true';
    }

    ligarSincronizacaoDeEstado();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initForm(false));
} else {
    initForm(false);
}

console.log('✅ smart-input.js carregado (match por palavra inteira + favorecido + tipo na frente)');