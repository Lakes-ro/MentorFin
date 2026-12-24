/**
 * SERVICE-WORKER.JS — Abrir sem internet e avisos push
 * ================================================
 * Roda em segundo plano, independente de o app estar aberto.
 * Registrado por offline.js (app do cliente) e por push.js (avisos).
 *
 * ABRIR SEM INTERNET (app do cliente)
 *   - Guarda uma cópia inteira do app: a página e tudo o que ela carrega. A
 *     lista sai do próprio index.html, então arquivo novo entra sozinho.
 *   - O app abre SEMPRE pela cópia, na hora. Alguns segundos depois confere se
 *     há versão nova; se houver, guarda e avisa a página. Vale na abertura
 *     seguinte, ou ao tocar no aviso.
 *   - A cópia só é trocada inteira: nunca há arquivo novo junto com antigo.
 *   - O painel do mentor e a demonstração não passam pela cópia.
 *   - Os dados do cliente não ficam aqui: ver offline.js.
 *
 * Sem clients.claim(), de propósito: assumir abas já abertas interromperia
 * conexões do Supabase em andamento. Vale a partir da próxima abertura.
 */

// Caminhos relativos ao próprio service worker: funcionam na raiz e em
// subpastas (ex.: GitHub Pages em /usuario.github.io/mentorfin/).
const APP_ICON  = new URL('logo-192.png', self.registration.scope).href;
const APP_BADGE = APP_ICON;
const APP_HOME  = self.registration.scope;

const PAGINA      = new URL('index.html', APP_HOME).href;
const SOB_DEMANDA = ['importacao-pdf.js']; // sem tag no HTML: outro script os carrega
const PREFIXO     = 'mentorfin-app-';
const CDN         = 'mentorfin-cdn'; // endereços com versão exata nunca mudam
const HOSTS_CDN   = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com'];
const COMPLETA    = new URL('__copia-completa', APP_HOME).href;

const copiaDaAba = new Map(); // a aba usa até o fim a cópia com que abriu
let conferidoEm = 0;

self.addEventListener('install', event => {
    self.skipWaiting();
    // Falhar aqui não pode impedir os avisos push: a próxima abertura tenta de novo
    event.waitUntil(atualizarCopia().catch(() => {}));
});

/** Nome da cópia completa mais recente. */
async function copiaAtual() {
    const nomes = (await caches.keys()).filter(n => n.startsWith(PREFIXO)).sort().reverse();
    for (const nome of nomes) {
        if (await (await caches.open(nome)).match(COMPLETA)) return nome;
    }
    return null;
}

async function baixar(endereco) {
    if (HOSTS_CDN.includes(new URL(endereco).hostname)) return doCdn(endereco);
    const r = await fetch(endereco, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${endereco}: ${r.status}`);
    // Refeita: o navegador recusa uma página que veio de redirecionamento
    return new Response(await r.blob(), { headers: { 'Content-Type': r.headers.get('Content-Type') || '' } });
}

async function doCdn(endereco) {
    const guardados = await caches.open(CDN);
    const pronto = await guardados.match(endereco);
    if (pronto) return pronto;
    const r = await fetch(endereco, { mode: 'cors', credentials: 'omit' });
    if (r.ok) await guardados.put(endereco, r.clone());
    return r;
}

/** Baixa o app inteiro: { endereço: resposta }. */
async function baixarApp() {
    const pagina = await baixar(PAGINA);
    const html = await pagina.clone().text();
    const partes = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)]
        .map(m => new URL(m[1], APP_HOME).href)
        .filter(e => /\.(js|css|png|json)$/.test(new URL(e).pathname));
    const enderecos = [...new Set([...partes, APP_ICON, ...SOB_DEMANDA.map(a => new URL(a, APP_HOME).href)])];
    const respostas = await Promise.all(enderecos.map(baixar));
    return new Map([[PAGINA, pagina], ...enderecos.map((e, i) => [e, respostas[i]])]);
}

async function iguais(app, nome) {
    const guardada = await caches.open(nome);
    for (const [endereco, resposta] of app) {
        const antiga = await guardada.match(endereco);
        if (!antiga || await antiga.text() !== await resposta.clone().text()) return false;
    }
    return true;
}

/** true se havia versão nova e ela foi guardada. */
async function atualizarCopia() {
    const atual = await copiaAtual();
    const app = await baixarApp();
    if (atual && await iguais(app, atual)) return false;

    const nome = PREFIXO + Date.now();
    const nova = await caches.open(nome);
    for (const [endereco, resposta] of app) await nova.put(endereco, resposta);
    // Publicação no meio do download deixaria a cópia misturada: confere de novo
    if (!await iguais(await baixarApp(), nome)) { await caches.delete(nome); return false; }
    await nova.put(COMPLETA, new Response('ok'));

    // A anterior ainda pode estar em uso por uma aba aberta
    const antigas = (await caches.keys()).filter(n => n.startsWith(PREFIXO) && n !== nome && n !== atual);
    await Promise.all(antigas.map(n => caches.delete(n)));
    return !!atual;
}

/** Espera a abertura terminar, para não disputar a rede com os dados. */
async function conferirVersao() {
    if (Date.now() - conferidoEm < 60000) return;
    conferidoEm = Date.now();
    await new Promise(r => setTimeout(r, 4000));
    if (!await atualizarCopia()) return;
    const abas = await self.clients.matchAll({ type: 'window' });
    abas.filter(a => ehPaginaDoApp(a.url)).forEach(a => a.postMessage({ tipo: 'versao-nova' }));
}

function ehPaginaDoApp(endereco) {
    const caminho = new URL(endereco).pathname;
    const pasta = new URL(APP_HOME).pathname;
    return [pasta, pasta + 'index.html', pasta + 'client.html'].includes(caminho);
}

const SEM_INTERNET = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Sem internet</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0f0f1e;color:#e0e0e0;font-family:-apple-system,'Segoe UI',Roboto,sans-serif;text-align:center;padding:24px;box-sizing:border-box">
<main style="max-width:320px"><p style="font-size:44px;margin:0">📶</p><h1 style="font-size:20px">Sem internet</h1>
<p style="color:#a0a0b0;line-height:1.5">Esta página precisa de internet. Ela abre sozinha quando a conexão voltar.</p>
<button onclick="location.reload()" style="font-size:16px;padding:12px 24px;border:0;border-radius:10px;background:#6495ff;color:#fff">Tentar de novo</button></main>
<script>addEventListener('online', () => location.reload())</script></body></html>`;

async function abrirPagina(event) {
    if (ehPaginaDoApp(event.request.url)) {
        const nome = await copiaAtual();
        const pagina = nome && await (await caches.open(nome)).match(PAGINA);
        if (pagina) {
            copiaDaAba.set(event.resultingClientId, nome);
            return pagina;
        }
    }
    return fetch(event.request)
        .catch(() => new Response(SEM_INTERNET, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
}

async function abrirArquivo(event) {
    const aba = event.clientId && await self.clients.get(event.clientId);
    if (aba && ehPaginaDoApp(aba.url)) {
        const nome = copiaDaAba.get(event.clientId) || await copiaAtual();
        const guardado = nome && await (await caches.open(nome)).match(event.request, { ignoreSearch: true });
        if (guardado) return guardado;
    }
    return fetch(event.request);
}

self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);

    if (request.mode === 'navigate') {
        event.respondWith(abrirPagina(event));
        if (ehPaginaDoApp(request.url)) event.waitUntil(conferirVersao().catch(() => {}));
    } else if (HOSTS_CDN.includes(url.hostname)) {
        event.respondWith(doCdn(request.url).catch(() => fetch(request)));
    } else if (request.url.startsWith(APP_HOME) && /\.(js|css|png|json)$/.test(url.pathname)) {
        event.respondWith(abrirArquivo(event));
    }
});

self.addEventListener('message', event => {
    if (event.data?.tipo !== 'guardar') return;
    event.waitUntil(Promise.all(event.data.enderecos.map(e => doCdn(e).catch(() => {}))));
});

// ── Recebe push da Edge Function e exibe notificação ──────────
self.addEventListener('push', event => {
    let payload = {
        title: 'MentorFin',
        body:  'Você tem novidades no MentorFin!',
        url:   APP_HOME,
        tag:   'mentorfin-lembrete'
    };

    try {
        if (event.data) Object.assign(payload, event.data.json());
    } catch (_) {
        payload.body = event.data?.text() || payload.body;
    }

    const options = {
        body:               payload.body,
        icon:               APP_ICON,
        badge:              APP_BADGE,
        tag:                payload.tag,
        renotify:           true,
        requireInteraction: false,
        vibrate:            [200, 100, 200],
        // url pode vir relativa ('admin.html', './') — resolve pela pasta do app
        data:               { url: new URL(payload.url || './', APP_HOME).href }
    };

    event.waitUntil(
        self.registration.showNotification(payload.title, options)
    );
});

// ── Toque na notificação → abre ou foca o app ─────────────────
self.addEventListener('notificationclick', event => {
    event.notification.close();
    const url = event.notification.data?.url || APP_HOME;

    event.waitUntil(
        self.clients
            .matchAll({ type: 'window', includeUncontrolled: true })
            .then(clientList => {
                const alvo = new URL(url);
                const ehAdmin = alvo.pathname.endsWith('admin.html');
                // Foca uma aba do mesmo painel (admin ou cliente), se já houver
                for (const client of clientList) {
                    const mesmaArea = new URL(client.url).pathname.endsWith('admin.html') === ehAdmin;
                    if (mesmaArea && 'focus' in client) return client.focus();
                }
                if (self.clients.openWindow) return self.clients.openWindow(url);
            })
    );
});
