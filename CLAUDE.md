# CLAUDE.md: guia do MentorFin

Leia antes de mexer no código e **atualize no mesmo commit** sempre que uma regra, um arquivo ou uma pendência mudar.

## 1. Regras de trabalho (definidas pelo Gama)

1. Manter este arquivo sempre atualizado.
2. Ao mesclar versões, **nenhuma funcionalidade pode ser perdida nem sobrescrita em silêncio**. Compare com o `main` antes de trocar um arquivo inteiro (`git diff main -- arquivo`) e registre cada conflito e como foi resolvido.
3. Manter a arquitetura atual, sem dependência nova sem necessidade.
4. Entregar arquivos completos, nunca blocos parciais.
5. Na dúvida, perguntar. Responder em português do Brasil.

## 2. Stack e arquitetura

- HTML, CSS e JavaScript puro, **sem build, sem import/export**. Cada arquivo é um script global; a maioria expõe um módulo (`const XModule = (() => { ... return {...}; })()`).
- Supabase (auth, Postgres com RLS, RPC, realtime, edge function). Chamadas diretas pelo cliente `supabase-js` v2.
- PapaParse (CSV), pdf.js 3.11.174 (PDF) e Chart.js (gráficos do mentor) são baixados só quando alguém usa (`carregarScript` e `BIBLIOTECAS`, em `config.js`).
- Como tudo é global, dois arquivos carregados na mesma página não podem declarar o mesmo nome. Antes de criar função ou `const` de topo, procure o nome no projeto.
- `node --check arquivo.js` só valida sintaxe. Chamada a função inexistente só aparece no navegador.

### Páginas

| Página | Uso | CSS |
|---|---|---|
| `index.html` e `client.html` | App do cliente. **Devem ser idênticos** (`cmp index.html client.html`) | `style.css`, `carteiras.css`, `calculadora.css` |
| `admin.html` | Painel do mentor | `admin.css`, `calculadora.css` |
| `demo.html` | Demonstração (dados fictícios, script próprio) | `style.css` |

### Ordem dos scripts (importa)

- **Cliente:** config, seguranca, ciclo, ui, campo-busca, calculadora, som, push, contas, ver-senha, auth, database, dashboard, transactions, goals, planning, client, app, smart-input, regras-aprendidas, importacao-extrato, categoria-personalizada, mensagens-cliente, gamificacao, notifications, tour, aportes, parcelas, guia-lancamento, carteiras, viver-de-renda.
- **Admin:** config, seguranca, admin, campo-busca, calculadora, aportes, som, push, contas, notificacoes-admin, contabilidade, categorias, privacidade, clientes, ciclo, gamificacao, dashboards, lancamentos-gestao, metas, planejamentos, razonete, smart-input, regras-aprendidas, importacao-extrato, lancamentos-admin, mensagens-admin, regras-admin, copia-seguranca.
- `importacao-pdf.js` **não** tem tag: `importacao-extrato.js` o carrega sob demanda.
- `lancamentos-admin.js` cria versões de `ClientModule`, `DatabaseModule` e `UIModule` para o painel do mentor. Não carregue os originais em `admin.html`.

## 3. Mapa dos módulos

| Arquivo | Papel |
|---|---|
| `app.js` | Inicialização do cliente, formulários, histórico e filtros, Perfil |
| `contas.js` | `ContasModule`: trocar entre a conta de cliente e a de administrador, sair das duas |
| `campo-busca.js` | `CampoBuscaModule`: campo de digitar para buscar, usado em conta e categoria |
| `calculadora.js` / `.css` | `CalculadoraModule`: calculadora flutuante, no cliente e no mentor |
| `carteiras.js` / `.css` | Carteiras: carrossel, criar, editar, arquivar, excluir, transferir, campos digitáveis |
| `aportes.js` | `AportesModule`: guardar dinheiro como transferência (campo "Para onde foi o dinheiro?"), no cliente e no mentor |
| `parcelas.js` | `ParcelasModule`: compras parceladas, faturas do cartão, campo de parcelas do formulário |
| `guia-lancamento.js` | `GuiaLancamentoModule`: tutorial de como preencher a transação e frase de conferência antes de registrar |
| `transactions.js`, `database.js` | Lista de lançamentos e acesso a dados |
| `categoria-personalizada.js` | Criar categoria (modal e direto do campo) |
| `smart-input.js`, `regras-aprendidas.js` | Sugestão automática de categoria pela descrição |
| `importacao-extrato.js`, `importacao-pdf.js` | Importar OFX, CSV e PDF, com revisão |
| `viver-de-renda.js` | Simulador "viver de renda" (tela Metas) |
| `ciclo.js` | Ciclo financeiro (mês que não começa no dia 1) |
| `som.js`, `push.js`, `notifications.js`, `service-worker.js` | Som, push, lembretes (`NotificacoesModule`) |
| `copia-seguranca.js` | `CopiaSegurancaModule`: baixar a cópia de segurança do banco (Perfil do painel) |
| `gamificacao.js`, `tour.js` | Níveis e conquistas, tour guiado |
| `categorias.js`, `clientes.js`, `dashboards.js`, `contabilidade.js`, `razonete.js`, `lancamentos-*.js`, `regras-admin.js`, `mensagens-admin.js`, `notificacoes-admin.js` | Painel do mentor |
| `app client.js` | Nenhuma página carrega. Versão antiga, mantida até o Gama decidir |

## 4. Regras de negócio

### Digitar conta e categoria
- Categoria e carteira são campos de texto: digitar filtra (sem diferença de acento ou maiúscula), ↑ ↓ e Enter escolhem, Esc fecha.
- O valor de verdade continua no campo original (`#transCategory`, `#editTransCategory`, selects de carteira). O texto visível é só a busca.
- Sem correspondência exata, a lista oferece "➕ Criar". Vale no registro, na edição e na revisão da importação. No painel do mentor, os campos de lançamento só buscam, não criam; a exceção é o destino do aporte.
- Texto digitado sem escolher **bloqueia o salvamento** (borda âmbar). Nunca salvar com a escolha anterior por baixo.
- A lista abre com clique, digitação ou setas, e não ao receber foco pelo Tab (senão cobre o botão Registrar).
- **Sugestão automática de categoria (função essencial, não pode se perder em mescla):** ao escrever a descrição, a categoria se preenche sozinha após 0,6 s de pausa ou ao sair do campo. Ordem: regra aprendida do cliente, regra global, sinônimo ou nome, regras fixas, semelhança.
- A semelhança (um erro de digitação, como "viajem", ou uma palavra do nome da categoria) só vale no formulário, aparece com "(confira)" e não escolhe quando há mais de uma candidata. Não usar na importação.
- Uma sugestão automática nunca troca uma categoria escolhida à mão.
- Carteira criada pelo campo nasce com saldo 0 e `saldo_inicial_definido = false`; o card pede o saldo real depois.

### Calculadora
- Botão pequeno (`.btn-calc`) com `data-calculadora="idDoCampo"` abre com o valor do campo e oferece "Usar este valor"; sem id, é solta, só para conferir. Funciona em tela criada depois, sem ligar evento.
- Cliente: dentro do campo Valor, no registro e na edição. Mentor: no topo do painel, na aba Planejamentos (ao lado de "Criar Planejamento"), no topo das janelas de Dashboard, Balancete, Lançamentos e Planejamento, e no campo Valor de registrar e editar.
- Não bloqueia a tela: a pessoa rola e lê os valores com ela aberta, e arrasta pela barra de cima. Fecha sozinha se o campo sair da tela.
- "Usar este valor" arredonda para centavos e dispara `input` e `change`, para parcelas e conferência se atualizarem. Zero ou negativo não pode ser usado.

### Carteiras
- Toda carteira pode ser excluída, pela RPC `excluir_carteira(p_id, p_destino)`:
  - sem lançamentos: confirma e exclui;
  - com lançamentos e outra carteira disponível: pede o destino e move;
  - última carteira com lançamentos: só apagando os lançamentos junto (marcar a caixa e confirmar), porque `transacoes.carteira_id` é obrigatório.
- A contagem de lançamentos é feita em `transacoes`. A `qtd_movimentos` da view pode ignorar os anteriores ao saldo inicial.
- Mover lançamentos muda o saldo do destino, e o saldo inicial da excluída deixa de contar.
- Arquivar exige saldo zerado.
- Nome de carteira ativa é único por cliente.
- Carrossel sem `scroll-snap`, com posição preservada ao redesenhar. Arrasto acima de 6px não vira clique.

### Cartão de crédito e parcelas
- Cartão é uma carteira `tipo = 'cartao_credito'`, com `dia_fechamento`, `dia_vencimento` e `limite` (opcional). O saldo é negativo: é quanto se deve, com as parcelas futuras. Nunca é a carteira principal e uma conta não vira cartão (nem o contrário).
- Compra parcelada = um lançamento por parcela em `transacoes`, com o mesmo `parcelamento_id`, mais `parcela_num`, `parcela_total` e `data_compra`. A data da parcela é o **vencimento** da fatura. Os centavos que sobram vão nas primeiras parcelas.
- A 1ª parcela é sugerida na fatura em que a compra cai (compra no dia do fechamento já vai para a próxima) e a pessoa pode trocar. Compra à vista no cartão conta como gasto no dia da compra.
- **O gasto conta na compra, nunca no pagamento.** Pagar a fatura é transferência da conta para o cartão. Registrar ou importar o pagamento como gasto, tendo cartão cadastrado, pede confirmação.
- A dívida do cartão fica fora de "Tudo o que você tem" e aparece à parte.
- **Parcela futura não entra em total de hoje.** "Todos" vai até `CicloModule.fimDoPeriodoAtual()`, no cliente, no mentor e no risco (`calcular_risco_cliente`). Consulta nova sem data final precisa do mesmo corte.
- Editar uma parcela: descrição, categoria e carteira mudam em todas; valor e data, só nela. Excluir pergunta: compra inteira, esta e as próximas, ou só esta. No painel do mentor, editar e excluir valem só para a parcela.
- `calcularFaturas` usa o mesmo recorte da view `v_carteiras_saldo`: a soma do que falta pagar tem de bater com o saldo do cartão.

### Tela de lançamento simples
- **A tela mostra só o básico, e o resto aparece quando precisa** (preocupação do Gama com poluição visual). À vista: descrição, valor, categoria e conta. A linha "💳 Cartão · Comprou parcelado?", abaixo da conta, fica sempre à vista em gastos (pedido do Gama), e some em renda, transferência e dinheiro guardado: escolhe o cartão e mostra as parcelas, ou abre o cadastro se não houver cartão (`abrirParcelamento`). Os campos de parcela só aparecem com cartão escolhido; destino e meta só ao guardar dinheiro. Campo ou texto novo segue a mesma regra.
- Ao guardar dinheiro, a lista de metas termina em "➕ Criar meta" (pedido do Gama): nome e valor ali mesmo, e a meta criada já fica escolhida. Aparece mesmo para quem não tem meta. Pedir e não terminar bloqueia o registro (`avisarMetaNaoCriada`). Na edição, a lista só escolhe.
- **Palavras do dia a dia** (Gama: quase ninguém sabe o que é "aporte"). O cliente vê o nome simples da categoria (`NOMES_SIMPLES`, em `app.js`) por `nomeNaTela(categoria)` (`config.js`): "Aporte em Investimentos" aparece como "Guardar dinheiro". O nome no banco não muda, e regras, comparações e gravação usam `categoria.nome`. Quem digita "aporte" continua achando. O mentor vê o nome do banco. Texto novo para o cliente não usa jargão.
- A data é uma linha "📅 Hoje · Trocar data". O campo aparece para outro dia ou data vazia (`atualizarCampoDeData`, em `app.js`) e se recolhe depois de registrar.
- "Criar categoria personalizada" e "Cadastrar cartão de crédito" (para quem não tem cartão) ficam no pé da lista de cada campo, não como links soltos.
- Importar extrato e os filtros do Histórico nascem fechados (`alternarBloco`). Com filtro ativo, o botão diz qual é.
- A sugestão de categoria aparece só na linha abaixo do campo, sem aviso flutuante repetido.

### Clientes, a tela gerencial do mentor
- Clientes e Dashboards viraram uma tela só: uma linha por cliente, com risco, último lançamento, "Ver Dashboard" e "Mensagens". Lançamentos, comentários, editar, deletar e o olhinho ficam no "⋯". Nada novo à vista sem necessidade: vale a mesma regra das telas do cliente.
- Ordem: esperando você (mensagem não lida ou pedido de planejamento), no vermelho, parado, atenção; empate por nome. Filtro sem ninguém não aparece.
- "Parado" = 15 dias ou mais sem lançar, ou nunca lançou (`clienteParado`, em `dashboards.js`, a mesma regra do engajamento). O que o mentor lança não conta como atividade do cliente.
- `situacaoClientes` (`clientes.js`) guarda o que foi carregado. Mudou mensagem ou lançamento? Use `definirMensagensNaoLidas`, `atualizarSituacaoDoCliente` ou `atualizarClientesEmBreve`, que redesenham a lista.

### Outras abas do mentor
- **Categorias:** seções fechadas com a contagem; a busca olha nome e sinônimos e abre tudo. As criadas por clientes ficam no topo até o mentor conferir.
- **Plano de contas:** o código da categoria começa pelo número do grupo: 1 Receitas, 2 Essencial, 3 Investimentos, 4 Estilo de Vida, 5 Dívidas, 6 Transferências (6.1 entrada, 6.2 saída). `obterCodigoGrupo` (`contabilidade.js`) usa a mesma numeração. O balancete mostra o `codigo_contabil`; sem ele, um sequencial do grupo. Código não se repete.
- **Sinônimos (`palavras_chave`):** um termo fica em uma só categoria global do mesmo tipo, e o nome da categoria também entra como sinônimo (senão um termo parecido de outra vence o nome). Nada de sobrenome ou termo solto que apareça em nome de gente ("filho", "flores", "barba"): isso classifica Pix errado. Vence o termo mais longo; no empate, a categoria pessoal do cliente.
- **Mesclar ou excluir categoria em uso:** o destino é um campo de digitar (`CampoBuscaModule`) e nasce vazio. Nunca deixe um destino marcado sozinho: a origem é apagada e não há volta. Só aparecem categorias do mesmo tipo; se a digitada existe no outro tipo, a lista explica o motivo.
- **Metas** e **Planejamentos:** uma linha por item. "Solicitações Pendentes" some quando não há pedido.
- **Razonete:** abre em "Este mês", de 50 em 50, com "Mostrar mais" e a contagem total. Transferência tem filtro próprio e cor neutra: não entra em Receita nem em Despesa. Só a resposta do último filtro escolhido vai para a tela (`razonetePedido`).
- **Regras:** blocos com a contagem no título. Candidatas e suspeitas abrem sozinhas quando há alguma. Se uma das consultas falhar, a tela não é redesenhada: sem as categorias, toda regra boa apareceria como suspeita, ao lado de "Apagar todas".
- **Editar regra aprendida** (pedido do Gama): "✏️ Editar" abre o formulário abaixo da própria linha, em suspeitas e por cliente. O nome já vem limpo por `chaveRegra`, e é assim que é gravado, porque a regra aprendida só vale com a descrição **igual** à chave (quem procura palavra dentro do texto é a regra global). O tipo acompanha a categoria. Há uma regra por nome em cada cliente: nome repetido avisa e não grava.
- As listas de Regras não têm rolagem própria (o Gama não conseguia ler nada dentro das caixas): quem rola é a página, de 50 em 50, com "Mostrar mais".
- Termo longo só é suspeito se não estiver limpo (`chaveRegra(termo) !== termo`). Nome comprido e limpo é o formato que o app grava hoje e funciona.
- Nome de cliente em tela nova leva `dado-sensivel`: o modo privacidade embaça em qualquer lugar, não só em cards.
- Peças prontas: `.lista-linhas`, `.linha` e `<details>` (`admin.css`). Falha de consulta usa `mostrarErroAoCarregar`.

### Cópia de segurança
- Botão no Perfil do painel. Baixa um `.json` com todas as tabelas, os totais, a lista de logins (id e e-mail) e a estrutura do banco. **Só baixa**: não crie botão de restaurar.
- Quem decide é o banco: `pode_baixar_copia` (administrador mais antigo) e `copia_seguranca`, que também exige login com senha há menos de 5 minutos (`amr` do token). A tela confere a senha em uma sessão à parte, sem mexer na do painel.
- **Tabela nova entra na cópia sozinha. Se guardar senha, token ou chave, inclua-a na lista de exclusão de `copia_seguranca`.** Hoje fica de fora `push_inscricoes` (o app inscreve o aparelho de novo).
- Criou enum, sequência, tabela particionada ou arquivo no Storage? `_estrutura_banco` e a cópia não cobrem: acrescente. Edge functions, segredos e agendamentos (cron) também ficam de fora.
- SQL em `copia-seguranca/` (arquivos do projeto): aplicar, conferir, desfazer e recuperar. Sem ele, o botão não aparece. Recuperar é feito pelo Claude, com o "sim" do Gama.

### Velocidade do painel do mentor
- Na abertura, só Clientes busca dados. As outras seções buscam ao serem abertas (`section:change`); não chame `render...` no `init...`.
- **O Supabase devolve no máximo 1.000 linhas por consulta e corta o resto sem avisar.** Consulta de `transacoes` que soma ou classifica no painel usa `buscarTodasAsLinhas` (`admin.js`), com `.order('id')` no fim.
- Chart.js só é baixado ao abrir o dashboard de um cliente. Se falhar, números, DRE e balancete abrem sem os gráficos.

### Início simples (antigo "Dashboard")
- Mesma regra da tela de lançamento. Ordem: quanto você tem (carteiras), seu mês, sua jornada. À vista: total, carteiras, entrou/saiu/sobrou, para onde foi, nota, semanas, nível, missões e cofrinhos.
- Nascem fechados: troca de período (`#dashFiltros`; o botão diz o período em uso uma vez só, pelo nome, como "Este mês", ou pelas datas, como "03/12 a 04/01", nunca os dois: pedido do Gama), maiores gastos (`#dashMaioresGastos`), últimos 6 meses, conquistas e "Entenda a nota". Os três últimos são `<details class="gami-abre">` em `gamificacao.js`, que guarda o que está aberto (`abertos`) porque o painel é redesenhado a cada lançamento. O gráfico só é desenhado aberto: fechado, não tem largura.
- Os quatro cartões de "Para onde foi o dinheiro" abrem os lançamentos que formam o valor (`DashboardModule.abrirDetalhe`), por categoria e no período escolhido. Até 8 lançamentos, tudo aparece aberto; acima disso, só as categorias. O valor do cartão e a lista usam a mesma regra, `cartaoDoLancamento`: não separe as duas. Na `demo.html` os cartões não abrem.
- Palavras: o cliente lê "Tudo o que você tem", "Entrou", "Saiu" e "Sobrou", não "patrimônio", "receitas", "despesas" e "saldo disponível". No menu, a tela se chama "Início"; o id continua `cli-dashboard`. O mentor não muda.

### Ajuda ao lançar
- **A descrição é obrigatória** para registrar e para salvar a edição no app do cliente (pedido do Gama); só espaços não vale. Exceção: editar uma transferência entre carteiras. No painel do mentor ela continua opcional.
- O tutorial abre sozinho na 1ª vez em Transações (por aparelho) e volta em "❓ Ajuda". Passo com `soSeVisivel` só entra se o campo estiver na tela. A caixa fica abaixo do campo, sem cobrir a tela. Mudou um campo do formulário? Atualize `PASSOS`.
- A conferência antes de Registrar mostra o que vai ser lançado e avisa de engano comum. O que falta só é listado depois de tocar em Registrar, com a ajuda aberta ou se o texto digitado não existe na lista. Ela só orienta; quem bloqueia é `handleAddTransaction`.
- Avisos na tela (`UIModule.showMessage`) precisam do `display: block` em `ui.js`: a classe `.message` do `style.css` nasce com `display: none`, e sem isso nenhum aviso aparece.

### Histórico
- Ordem das listas de lançamentos: data mais recente primeiro e, no mesmo dia, o último registrado primeiro. As duas partes de uma transferência ficam juntas (saída, depois entrada). Lista nova de `transacoes` usa `ordenarLancamentos` (`config.js`), no cliente e no mentor.
- Filtros Período, Tipo e Carteira se combinam. O de Carteira só aparece com 2 ou mais e inclui as arquivadas.
- Transferência aparece nas duas carteiras. Lançamento sem `carteira_id` só aparece em "Todas".

### Investir é mudar o dinheiro de lugar
- Regra do Gama: investimento é troca de banco ou caixinha do próprio banco. **O patrimônio total não cai.**
- Aporte = duas linhas com o mesmo `transferencia_id`, gravadas no mesmo insert: a **saída** (`despesa`, categoria do grupo `investimento`, com a meta) e a **entrada** no destino (`receita`, categoria de transferência, sem meta). Só a saída conta como "Investido"; a entrada nunca é renda. Não foi preciso mudar o banco.
- Categoria de investimento pede o destino no registro, na edição, na importação e no painel do mentor. O app sugere a caixinha do mesmo banco ou o único investimento cadastrado; na dúvida deixa em branco e não salva sem resposta.
- "Transferir" de uma conta para carteira `tipo = 'investimento'` grava o mesmo par de um aporte. Do investimento para a conta é **resgate**: transferência comum, não é renda e não reduz a meta sozinho (a pessoa acerta em Metas).
- Editar pela entrada abre a saída. Trocar a categoria para uma que não é investimento apaga a entrada (`planejarEdicao`). Excluir uma parte exclui as duas (gatilho do banco).
- Aporte antigo, sem destino, pode ser salvo assim; a edição avisa e deixa informar. Não corrija em massa: o Gama decidiu que o acerto é pelo saldo de hoje da caixinha.
- Extrato: "Aplicação" e "Resgate" classificados como transferência, e linhas com categoria de investimento, ganham a outra ponta na carteira de `#importDestino`. O `import_hash` fica só na linha do extrato.
- Carteira sem saldo informado conta desde o aporte mais antigo (`garantirInicio`). Com saldo informado, o que veio antes já está nele.
- Compra parcelada no cartão com categoria de investimento não pede destino.
- **Pouco texto na tela** (pedido do Gama: não poluir nem complicar). O resgate é explicado em uma linha na própria janela, e a meta só é citada quando o dinheiro guardado ali encheu uma (`metaDoResgate`). Quem descreve um resgate com categoria de renda recebe um aviso na conferência. Não acrescente explicação fixa: mostre só quando fizer sentido.

### Investimento não é gasto
- No banco, o aporte continua com `tipo = 'despesa'` (o dinheiro sai da carteira). Nas telas e nos cálculos, o grupo `investimento` é dinheiro **guardado** e fica fora de "Despesas", "Maiores Gastos" e do risco.
- Fórmulas, iguais para cliente e mentor: despesas = gastos sem aporte e sem transferência; guardado = receitas − despesas; sobra em conta = guardado − aportes; taxa de poupança = guardado ÷ receitas.
- **No app do cliente, "Sobrou" = entrou − saiu, sem descontar o que foi guardado** (pedido do Gama: guardar dinheiro não pode deixar o valor negativo). Embaixo aparece "você guardou R$ X". Só fica negativo quando a pessoa gastou mais do que recebeu. O cartão "Quanto sobrou" é esse valor ÷ o que entrou, e o gráfico de 6 meses usa a mesma conta. A `demo.html` tem a conta própria: mude junto.
- Na DRE, investimento vem depois do resultado, como destino do que foi guardado.
- O risco existe em dois lugares: `classificarRisco` (`dashboards.js`) e `calcular_risco_cliente` (banco, dispara os avisos). Mude os dois juntos.

### Metas
- Ao editar um aporte, a meta atual vai para `atualizarSeletorDeMeta` por parâmetro. Não defina `.value` do seletor antes de as opções existirem: isso desligava a meta ao salvar.

### Importação
- `import_hash` evita importar o mesmo extrato duas vezes. Linhas iguais no mesmo arquivo recebem sufixo (`#2`, `#3`), para a segunda compra igual não sumir. **Não mude o hash da 1ª ocorrência**: ele precisa bater com o que já está no banco.
- "⚠️ Parece já lançada": mesma data e valor de um lançamento manual, ou mesma parcela (`2/4`) e valor de uma compra parcelada. A linha vem desmarcada.
- CSV com as colunas `date`, `title` e `amount` é fatura de cartão: o sinal é invertido (compra positiva vira despesa) e "Pagamento recebido" vira transferência, não renda. Se a maioria dos valores for negativa, o sinal fica como está.
- PDF: colunas reconhecidas pelo centro ou pela borda direita, com conferência de saldo quando o extrato permite. PDF escaneado (imagem) não é lido.

### Viver de renda
- Patrimônio = renda desejada × 150. Investir 20% da renda, reserva de 6 rendas, gastos fixos até 50%, gasto livre 10%.

### Abertura do app
- `carregandoScreen` é a única tela que nasce com `active`. O login só aparece depois que `checkSession` confirma que não há sessão salva. Não volte a marcar `loginScreen` como `active` no HTML: era isso que mostrava o login a quem já estava logado.
- Falta de internet não é falta de sessão: o app fica no carregamento com "Tentar de novo", sem pedir login. Depois de 12 s o botão também aparece.
- No app do cliente, supabase-js carrega com `defer`: use-o só depois do `DOMContentLoaded`.
- **Consultas da abertura saem juntas, nunca em fila.** O banco fica nos EUA (us-west-2) e cada ida custa uns 300 ms. `adiantarAbertura` (`app.js`) pede tudo assim que a sessão existe, junto com o papel. Bloco novo na tela Início entra em `lerPainel` e recebe a promessa pronta; não ponha `await` de consulta dentro de `loadClientDashboard`.
- A leitura adiantada vale uma vez só (`usarLeitura`): depois de salvar algo, `loadClientDashboard` consulta o banco de novo. Se o cadastro mudar no meio da abertura, zere `abertura`.
- Biblioteca de fora sempre com a **versão exata** no endereço: com `@2`, o aparelho volta a perguntar ao CDN de tempos em tempos. A troca de versão é manual.
- Ícones: `logo-180.png`, `logo-192.png` e `logo-512.png`. `logo.png` tem 1 MB e não deve ser usado em página nenhuma.
- Aparelho só com a sessão de administrador vai direto ao painel por um script no `<head>` do `index.html`, que repete as chaves de `CHAVES_SESSAO`. Mudou a chave ou o projeto do Supabase? Mude ali também.

### Trocar entre cliente e administrador
- Quem é os dois tem **duas contas**, com logins diferentes. Cada área guarda a sessão em uma chave própria (`CHAVES_SESSAO`, em `config.js`), e trocar é só mudar de página. **Não mude a chave do cliente**: é a padrão do Supabase, e mudá-la desloga todo mundo.
- O botão fica no Perfil. No app do cliente só aparece com a marca `app_metadata.tambem_admin` (só o servidor grava) ou com a sessão de administrador já aberta no aparelho. A marca não dá permissão: o login de administrador é pedido uma vez por aparelho.
- Administrador que entra pelo login comum tem a sessão **movida** para a chave do painel, nunca copiada.
- "Sair" encerra as duas contas do aparelho e o tira dos avisos de administrador.
- `index.html?conta=cliente` mostra o login do cliente mesmo com o painel aberto; `?conta=admin` pede o login de administrador.

### Som e push
- O mesmo aparelho pode receber avisos de cliente e de administrador: `push_inscricoes` é única por `(endpoint, papel)` e `registrar_push` grava um por papel. Depende do SQL em `trocar-conta/` (arquivos do projeto); sem ele, vale o último papel registrado.
- Som sintetizado (Web Audio), volume 0.25 (`xp` 0.1). O navegador só libera áudio depois de uma interação; som bloqueado fica pendente por 60 s.
- `SomModule.tocar()` é assíncrona.
- iPhone só recebe push com o app na Tela de Início (iOS 16.4+), o que depende das meta tags e do `manifest.json` no `<head>`.

- **Convite "Ativar avisos" e lembretes não interrompem** (pedido do Gama): somem na tela Transações, com janela aberta ou com um campo em uso, e voltam depois (`pessoaOcupada`, `notifications.js`). O prazo só conta o tempo à vista. Aviso novo no rodapé usa `mostrarQuandoLivre`.

### iPhone
- As regras ficam no fim de `style.css`, `carteiras.css` e `admin.css`. Mantenha-as por último, porque dependem da ordem.
- Campo com letra menor que 16px faz o Safari dar zoom ao tocar. Em tela de toque, todos vão a 16px. Campo novo não precisa de nada.
- Com o app na Tela de Início, o conteúdo ocupa a área do relógio. Elemento novo com `position: fixed` no topo ou no rodapé precisa de `env(safe-area-inset-top/bottom)`.
- **No celular quem rola é a página, não uma caixa interna**, no app do cliente e no painel. No painel, a rolagem dentro de `.main-content` parava antes do fim no Chrome do Android e escondia o último item atrás do menu de baixo. O espaço do menu é o `padding-bottom` de `.main-content`.
- Use `100dvh`, não `100vh`. O teclado cobre a página sem encolhê-la: para posicionar algo junto de um campo, use `areaVisivel()` (`campo-busca.js`).
- Fonte: `-apple-system` vem primeiro, senão o iPhone usa Verdana, que é bem mais larga.
- Revisão da importação: a data precisa de 145px para caber inteira a 16px. Até 640px o selo de origem tem linha própria, e até 374px a data também. A regra existe em `style.css` e em `admin.css`: mude as duas.
- Valor em dinheiro usa `inputmode="decimal"`. No menu, o ícone fica em `.sidebar__nav-icone`. No painel do mentor, a barra de baixo rola de lado.

## 5. Supabase (projeto "Gestão-financeira")

- Migração `cartao_de_credito_e_parcelas` aplicada em 22/12/2026 (arquivos de aplicar, conferir e desfazer em `cartao-de-credito/`, nos arquivos do projeto).
- RPCs usadas: `excluir_carteira`, `definir_carteira_padrao`, `transferir_entre_carteiras`, `registrar_push`, `definir_ciclo_financeiro`, `pode_baixar_copia`, `copia_seguranca`. Edge function: `mentorfin-avisos`.
- Realtime: `planejamentos`, `mensagens_cliente`, `notificacoes_admin`.
- RLS: o cliente só escreve nas próprias `categorias`, `carteiras` e `transacoes`.
- Mudança em produção só com aprovação do Gama.
- `on_nova_categoria` e `zz_mf_nova_categoria` não avisam em dobro: `mf_notificar_admins` ignora aviso do mesmo tipo e cliente criado nos últimos 15 segundos. Não remova nenhum dos dois por duplicidade.
- Texto vindo do banco ou digitado por alguém (nome, categoria, meta, descrição, planejamento) passa por `escaparHtml` (`seguranca.js`) antes de ir para `innerHTML`.

## 6. Pendências

- **`compras_parceladas`:** `categorias.js` ainda consulta essa tabela, que não existe no banco (o erro é ignorado). As parcelas ficam em `transacoes`; remover a consulta quando o Gama confirmar que não há outra versão.
- **Pagamento de fatura vindo do extrato:** entra como transferência só na conta; não abate a fatura do cartão. Usar "Pagar fatura".
- **Limite de 1.000 linhas no app do cliente:** as consultas de `transacoes` do cliente ainda não buscam em páginas. Resolver antes que alguém chegue a 1.000 lançamentos.
- **`carteiras-admin.js`:** citado em resumo antigo, nunca chegou ao repositório.
- **Aportes e aplicações antigos sem destino:** decisão do Gama (22/12/2026): não alterar os lançamentos. Cada cliente cadastra a caixinha como carteira "Investimentos" com o saldo de hoje, e o patrimônio fica certo.
- **Banco, a conferir:** `trg_fn_definir_carteira` e `trg_fn_transferencia_espelho` são executáveis por `anon`; proteção contra senha vazada desligada; um grupo de categorias duplicadas.
- **Ainda não testado:** banco real, extratos PDF reais, som e push em aparelhos. As telas foram testadas em Chromium (iPhone, Android, tablet, PC e Mac, por tamanho de tela) e o lançamento também em WebKitGTK, motor da família do Safari, não em aparelho nem no Safari de verdade.

## 7. Histórico de mesclas

### Dezembro de 2026: investimento como transferência
- `irmaInvestimento` e `carteiraDeDestino` saíram de `carteiras.js` (ninguém chamava) e viraram `irmaInvestimento` e `contaPrincipal` em `aportes.js`, agora em uso.
- Corrigido junto: no painel do mentor, a janela de editar lançamento abria atrás do dashboard.

### Dezembro de 2026: arquivos enviados + repositório
- **Entrou dos envios:** simulador viver de renda, carrossel livre, filtro por carteira, som pendente, leitura de PDF melhorada.
- **Recriado, porque só havia a descrição:** exclusão completa de carteiras.
- **Recuperado do histórico** (perdido no commit `dad63f0`): `notifications.js` correto (o arquivo no lugar era de um sistema de marketplace), tag do `push.js`, manifest e meta tags, botão de aviso de teste, tratamento de linhas iguais e aviso "parece já lançada".
- **Corrigido:** o Perfil do cliente não abria (`app.js` chamava funções que não existiam em `ciclo.js`); a importação de PDF nunca tinha sido ligada.
- **Não restaurado, de propósito:** o pop-up "Quando você recebe?" do primeiro acesso. O formulário de ciclo no Perfil e o link no painel cumprem esse papel.
