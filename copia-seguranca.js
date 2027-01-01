/**
 * COPIA-SEGURANCA.JS — Botão "Baixar cópia de segurança" (Perfil do painel)
 * =====================================================
 * Padrão: script global (`CopiaSegurancaModule`). Só em admin.html.
 * Depende de: config.js (criarClienteSupabase), admin.js (currentAdmin, modais).
 *
 * Só BAIXA: nunca apaga, altera nem recoloca dados. Não crie um "restaurar" aqui.
 *
 * Quem decide é o banco: `pode_baixar_copia` diz se o botão aparece e
 * `copia_seguranca` recusa quem não é o administrador principal ou não
 * digitou a senha nos últimos 5 minutos. Sem as funções no banco, o botão
 * não aparece.
 *
 * A cópia fica só na memória, enquanto a janela está aberta.
 */
const CopiaSegurancaModule = (() => {
  const MODAL = 'modal-copia';
  let arquivo = null; // File pronto para salvar
  let pedido  = 0;    // muda quando a janela abre ou fecha: resposta atrasada é descartada

  const el = (id) => document.getElementById(id);

  const noIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  /** copia-mentorfin-2027-01-31-0930.json, no horário do aparelho. */
  function nomeDoArquivo(agora = new Date()) {
    const n = (v) => String(v).padStart(2, '0');
    return `copia-mentorfin-${agora.getFullYear()}-${n(agora.getMonth() + 1)}-${n(agora.getDate())}`
      + `-${n(agora.getHours())}${n(agora.getMinutes())}.json`;
  }

  function mostrarErro(texto) {
    el('copia-erro').textContent = texto ? '⚠️ ' + texto : '';
    el('copia-erro').classList.toggle('hidden', !texto);
  }

  function mensagemDeErro(err) {
    const msg = err?.message || '';
    if (/invalid.*credentials/i.test(msg)) return 'Senha incorreta.';
    if (err?.status === 429) return 'Muitas tentativas seguidas. Espere alguns minutos.';
    if (!navigator.onLine || /fetch|network|load failed/i.test(msg)) return 'Sem conexão. Tente de novo.';
    if (err?.code === '42501') return 'Só o administrador principal pode baixar a cópia.';
    if (err?.code === '57014') return 'O banco demorou demais para responder. Tente de novo.';
    console.error('❌ Cópia de segurança:', msg);
    return 'Não foi possível gerar a cópia. Tente de novo.';
  }

  /**
   * Confere a senha em uma sessão à parte, que existe só para este pedido e é
   * encerrada em seguida: a do painel não muda. É o horário desse login que o
   * banco confere.
   */
  async function buscarCopia(senha) {
    const outro = criarClienteSupabase('admin', {
      persistSession: false, autoRefreshToken: false, storageKey: 'mentorfin-copia'
    });
    const { error: erroSenha } = await outro.auth.signInWithPassword({ email: currentAdmin.email, password: senha });
    if (erroSenha) throw erroSenha;
    try {
      const { data, error } = await outro.rpc('copia_seguranca');
      if (error) throw error;
      if (!data?.ok) throw new Error('Resposta do banco: ' + (data?.erro || 'vazia'));
      return data.copia;
    } finally {
      outro.auth.signOut().catch(() => {});
    }
  }

  function mostrarPronta(copia) {
    const totais = copia.totais || {};
    const numero = (v) => (v || 0).toLocaleString('pt-BR');
    const total  = Object.values(totais).reduce((soma, n) => soma + n, 0);
    const linhas = [['Clientes', totais.clientes], ['Lançamentos', totais.transacoes], ['Carteiras', totais.carteiras],
      ['Metas', totais.metas], ['Mensagens', totais.mensagens_cliente], ['Total de registros', total]];
    el('copia-totais').innerHTML = linhas
      .map(([nome, n]) => `<li><span>${nome}</span><strong>${numero(n)}</strong></li>`).join('');
    el('copia-nome').textContent = arquivo.name;
    el('copia-titulo-pronta').textContent = noIphone()
      ? '✅ Cópia pronta. Toque em "Salvar arquivo".'
      : '✅ Cópia pronta. O download já começou.';
    el('copia-form').classList.add('hidden');
    el('copia-pronta').classList.remove('hidden');
  }

  async function gerar(event) {
    event.preventDefault();
    const campo = el('copia-senha');
    const botao = el('btn-gerar-copia');
    if (botao.disabled) return;
    if (!campo.value) { mostrarErro('Digite a sua senha.'); return; }

    const meu = ++pedido;
    mostrarErro('');
    botao.disabled = true;
    botao.textContent = 'Preparando...';
    try {
      const copia = await buscarCopia(campo.value);
      if (meu !== pedido) return;
      arquivo = new File([JSON.stringify(copia)], nomeDoArquivo(), { type: 'application/json' });
      mostrarPronta(copia);
      // No iPhone o "Compartilhar" só abre com um toque; nos outros, baixa sozinho.
      if (!noIphone()) baixar();
    } catch (err) {
      if (meu === pedido) mostrarErro(mensagemDeErro(err));
    } finally {
      if (meu === pedido) {
        campo.value = '';
        botao.disabled = false;
        botao.textContent = 'Baixar cópia';
      }
    }
  }

  function baixar() {
    const url = URL.createObjectURL(arquivo);
    const a = Object.assign(document.createElement('a'), { href: url, download: arquivo.name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function salvar() {
    if (!arquivo) return;
    if (noIphone() && navigator.canShare?.({ files: [arquivo] })) {
      try { await navigator.share({ files: [arquivo] }); return; }
      catch (err) { if (err.name === 'AbortError') return; }
    }
    baixar();
  }

  function limpar() {
    pedido++;
    arquivo = null;
    mostrarErro('');
    el('copia-senha').value = '';
    el('btn-gerar-copia').disabled = false;
    el('btn-gerar-copia').textContent = 'Baixar cópia';
    el('copia-form').classList.remove('hidden');
    el('copia-pronta').classList.add('hidden');
  }

  function abrir() {
    limpar();
    openModal(MODAL);
    el('copia-senha').focus();
  }

  /** O botão nasce escondido e só aparece se o banco disser que pode. */
  async function atualizarBotao() {
    const { data, error } = await supabaseClient.rpc('pode_baixar_copia');
    if (!error) el('copia-area').classList.toggle('hidden', data !== true);
  }

  function init() {
    if (!el(MODAL)) return;
    el('btn-copia-seguranca').addEventListener('click', abrir);
    el('copia-form').addEventListener('submit', gerar);
    el('btn-salvar-copia').addEventListener('click', salvar);
    window.addEventListener('section:change', (e) => { if (e.detail.section === 'perfil') atualizarBotao(); });
    // Fechou a janela (✕, Cancelar ou toque fora): a cópia e a senha saem da memória.
    new MutationObserver(() => { if (el(MODAL).classList.contains('hidden')) limpar(); })
      .observe(el(MODAL), { attributes: true, attributeFilter: ['class'] });
  }

  return { init };
})();

CopiaSegurancaModule.init();

console.log('✅ copia-seguranca.js carregado');
