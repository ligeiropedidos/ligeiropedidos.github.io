/*
 * Ligeiro - Central do Ligeiro (#/admin, so o Mateus): visao geral do negocio,
 * lojas, assinaturas, contatos e ferramentas. Cadastra estabelecimentos e
 * entrega os links pro dono.
 */
(function () {
  'use strict';

  var UI = window.LigeiroUI;
  var R = window.LigeiroRegras;
  var D = window.LigeiroDados;
  var store = D.store;
  var el = UI.el;
  var $ = UI.$;

  var TIPOS = R.TIPOS_DE_LOJA;
  var MODELOS = [['vazio', 'Vazio (monto na loja)'], ['lanchonete-do-ze', 'Modelo de lanchonete'], ['dom-conizza', 'Modelo de pizzaria'], ['marmitaria-da-cida', 'Modelo de marmitaria'], ['sorveteria-da-lu', 'Modelo de sorveteria / açaí'],
    ['modelo-roupas', 'Modelo de loja de roupas'], ['modelo-calcados', 'Modelo de calçados'], ['modelo-acessorios', 'Modelo de acessórios'], ['modelo-cosmeticos', 'Modelo de cosméticos'], ['modelo-presentes', 'Modelo de presentes'],
    ['modelo-eletronicos', 'Modelo de eletrônicos'], ['modelo-pet', 'Modelo de pet shop'], ['modelo-mercado', 'Modelo de mercado']];
  /* o emoji do tipo, procurado nas duas listas (comida e comercio) */
  function emojiDoTipo(tipo) { return (TIPOS.concat(R.TIPOS_DE_COMERCIO).filter(function (t) { return t[0] === tipo; })[0] || ['', R.catalogo({ tipo: tipo }).icone])[1]; }
  function ehOutroTipo(tipo) { return /^outr[oa] (comida|comércio|comercio)$/i.test(String(tipo || '')); }

  var CHAVE_ABA = 'ligeiro:admin:aba';
  var DIAS_ALERTA = 7; /* "vencendo" e "acabam em 7 dias" */
  var DIAS_VOLTAR = 45; /* teste que acabou: fica na lista "Precisa de voce" por 45 dias, com o botao Chamar */
  function precoDoMes() { var p = (R.planos()[0] || {}).mensal; return R.dinheiro(p > 0 ? p : 3990); }
  /* valor em dinheiro que nunca quebra entre o R$ e o numero */
  function din(v) { return R.dinheiro(v).replace(/ /g, '\u00A0'); }
  /* aba: chave, nome no PC, icone e nome curto do celular (no celular as cinco numa linha, como as abas do painel) */
  var ABAS = [['geral', 'Visão geral', 'vendas', 'Geral'], ['lojas', 'Lojas', 'loja', 'Lojas'], ['contas', 'Assinaturas', 'dinheiro', 'Contas'], ['contatos', 'Contatos', 'telefone', 'Contatos'], ['servicos', 'Loja do Ligeiro', 'retirada', 'Serviços'], ['ferramentas', 'Ferramentas', 'ferramenta', 'Mais']];
  var FILTROS_LOJAS = [['todas', 'Todas'], ['pagando', 'Pagando'], ['teste', 'Teste'], ['vencidas', 'Vencidas'], ['pausadas', 'Pausadas'], ['desativadas', 'Desativadas'], ['verificadas', 'Verificadas'], ['amostras', 'Amostras']];
  var FILTROS_CONTAS = [['todas', 'Todas'], ['avisos', 'Avisaram pagamento'], ['pagando', 'Pagando'], ['teste', 'Teste'], ['vencidas', 'Vencidas'], ['pausadas', 'Pausadas'], ['fundadores', 'Fundadores']];
  var FILTROS_CONTATOS = [['pendentes', 'Para chamar'], ['chamados', 'Já chamados'], ['todos', 'Todos']];

  /* ---------- pecinhas sem estado ---------- */

  function dataBR(d) {
    if (!d) return '';
    var x = new Date(d);
    return isNaN(x.getTime()) ? '' : x.toLocaleDateString('pt-BR');
  }
  function horaBR(d) {
    if (!d) return '';
    var x = new Date(d);
    return isNaN(x.getTime()) ? '' : x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  /* meia-noite de hoje (ou de N dias atras), no relogio deste aparelho */
  function inicioDoDia(diasAtras) {
    var x = new Date();
    x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() - (diasAtras || 0));
    return x;
  }
  function plural(n, um, varios) { return n + ' ' + (n === 1 ? um : varios); }
  /* "R$ 1.234": reais inteiros, pro numero grande caber no cartao do celular */
  function reaisInteiros(centavos) { return String(Math.round((Number(centavos) || 0) / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function normal(t) { return R.semAcento(String(t || '')).toLowerCase(); }
  function mesmoEmail(a, b) { return String(a || '').toLowerCase() === String(b || '').toLowerCase(); }
  /* a copia do plano na loja bate com a da conta? (o que decide se a loja recebe pedido e o preco) */
  function mesmoPlano(a, b) {
    var x = a || {}, y = b || {};
    return (x.status || 'teste') === (y.status || 'teste') && String(x.pagoAte || '') === String(y.pagoAte || '')
      && String(x.planoPago || '') === String(y.planoPago || '') && (x.tipo || 'mensal') === (y.tipo || 'mensal') && (x.fundador === true) === (y.fundador === true);
  }
  function cidadeUF(l) { return (l.cidade || 'Sem cidade') + (l.uf ? '/' + l.uf : ''); }
  function erroTexto(e, padrao) { return D.erroAmigavel(e, padrao); }
  function lerAba() {
    var a = '';
    try { a = sessionStorage.getItem(CHAVE_ABA) || ''; } catch (_) { /* ignora */ }
    return ABAS.some(function (x) { return x[0] === a; }) ? a : 'geral';
  }
  function guardarAba(a) { try { sessionStorage.setItem(CHAVE_ABA, a); } catch (_) { /* ignora */ } }

  /* busca: cada palavra digitada tem que aparecer em algum dos campos (sem acento, sem maiuscula) */
  function termos(q) { return normal(q).split(/\s+/).filter(Boolean); }
  function casa(lista, campos) {
    if (!lista.length) return true;
    var texto = normal(campos.join(' '));
    return lista.every(function (t) { return texto.indexOf(t) >= 0; });
  }

  function pagando(a) { return (a.estado === 'ativa' || a.estado === 'vencendo') && !a.cortesia && !a.gratis; }
  /* quanto a conta (ou a loja sem dono) paga por mes, em centavos: o anual conta 1/12 */
  function mensalidade(plano, conta) {
    var p = plano || {};
    var id = p.planoPago || p.planoId || 'uma';
    return p.tipo === 'anual' ? Math.round(R.precoDoPlano(id, 'anual', conta) / 12) : R.precoDoPlano(id, 'mensal', conta);
  }

  /* situacao da assinatura em palavra curta (selo), cor do selo e a data (linha de apoio) */
  function situacao(a, loja) {
    if (loja && loja.ativa === false) return { texto: 'Desativada', tom: 'cinza', data: 'fora do site' };
    if (loja && loja.amostra === true) return { texto: 'Amostra', tom: 'laranja', data: 'não recebe pedidos' };
    var ate = a.limite ? dataBR(a.limite) : '';
    if (a.estado === 'ativa') {
      if (a.ligeiro) return { texto: 'Do Ligeiro', tom: '', data: 'sem vencimento' };
      if (a.cortesia) return { texto: 'Cortesia', tom: '', data: 'sem vencimento' };
      if (a.encerrando) return { texto: 'Encerrando', tom: 'laranja', data: 'no ar até ' + ate };
      return { texto: 'Pagando', tom: '', data: 'paga até ' + ate };
    }
    if (a.estado === 'vencendo') return { texto: 'Vencendo', tom: 'laranja', data: 'vence ' + ate };
    if (a.estado === 'gratis') return { texto: 'Teste', tom: '', data: 'grátis até ' + ate };
    if (a.estado === 'vencida') return { texto: 'Vencida', tom: 'laranja', data: 'venceu ' + ate };
    if (a.estado === 'bloqueada') return { texto: 'Bloqueada', tom: 'fechado', data: (a.gratis ? 'grátis acabou ' : 'venceu ') + ate };
    if (a.estado === 'pausada') return { texto: 'Pausada', tom: 'cinza', data: 'pausada pelo Ligeiro' };
    if (a.estado === 'cancelada') return { texto: 'Cancelada', tom: 'cinza', data: 'encerrada pelo dono' };
    return { texto: String(a.estado || ''), tom: 'cinza', data: '' };
  }
  function seloSituacao(sit) { return el('span', { class: 'selo adm-selo' + (sit.tom ? ' ' + sit.tom : ''), text: sit.texto }); }

  /* soma dos pedidos que valem (sem cancelado e sem Pix esperando), a partir de 'desde' */
  function somarPedidos(lista, desde) {
    var t = new Date(desde).getTime();
    var qtd = 0, total = 0;
    (lista || []).forEach(function (p) {
      if (!p || p.status === R.STATUS.CANCELADO || p.status === R.STATUS.AGUARDANDO) return;
      if (!(new Date(p.criadoEm).getTime() >= t)) return;
      qtd += 1;
      total += Number(p.total) || 0;
    });
    return { qtd: qtd, total: total };
  }

  function mensagemLead(c) {
    return 'Oi' + (c.nome ? ', ' + c.nome.split(' ')[0] : '') + '! Aqui é do Ligeiro. Você deixou seu contato no nosso site' + (c.loja ? ' para ' + c.loja : '') + '. Posso te mostrar como funciona?';
  }

  /* ---------- planilha (CSV pro Excel: ";" e BOM pra acentuar certo) ---------- */
  function celulaCsv(v) {
    var t = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; /* o Excel nao roda como formula */
    return /[;"\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }
  function baixarCsv(nome, linhas) {
    try {
      var texto = '\uFEFF' + linhas.map(function (l) { return l.map(celulaCsv).join(';'); }).join('\r\n');
      var url = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }));
      var a = el('a', { href: url, download: nome, style: { display: 'none' } });
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 2000);
      UI.avisar('Planilha baixada: ' + nome);
    } catch (_) {
      UI.avisar('Não deu para gerar a planilha neste navegador.');
    }
  }

  /* ---------- pecas de tela ---------- */
  function cabeca(titulo, sub, acao) {
    return el('div', { class: 'adm-cabeca' }, [
      el('div', { class: 'adm-cabeca-texto' }, [el('h2', { text: titulo }), sub ? el('p', { text: sub }) : null]),
      acao || null,
    ]);
  }
  function tituloComNumero(texto, n) {
    return el('div', { class: 'adm-titulo' }, [el('h2', { text: texto }), n != null ? el('span', { class: 'chip-qtd', text: String(n) }) : null]);
  }
  function kpi(rotulo, valor, apoio, dica) {
    return el('div', { class: 'adm-kpi', title: dica || null }, [
      el('div', { class: 'adm-kpi-rotulo', text: rotulo }),
      el('div', { class: 'adm-kpi-valor' }, valor),
      el('div', { class: 'adm-kpi-apoio', text: apoio }),
    ]);
  }
  function chip(rotulo, n, ativo, onclick) {
    return el('button', { class: 'aba-painel' + (ativo ? ' ativa' : ''), type: 'button', 'aria-pressed': ativo ? 'true' : 'false', onclick: onclick }, [
      el('span', { text: rotulo }), el('span', { class: 'chip-qtd', text: String(n) }),
    ]);
  }
  function cabecaTabela(colunas) {
    return el('div', { class: 'adm-cab', 'aria-hidden': 'true' }, colunas.map(function (c) { return el('span', { text: c }); }).concat([el('span')]));
  }
  function dados(pares) {
    return el('dl', { class: 'adm-dados' }, pares.filter(Boolean).map(function (p) {
      return el('div', { class: 'adm-par' }, [el('dt', { text: p[0] }), el('dd', { text: p[1] })]);
    }));
  }
  /* botoes em colunas iguais: 3 no PC, 2 no celular (o ultimo sozinho ganha a linha) */
  function grade(botoes) {
    var lista = botoes.filter(Boolean);
    return el('div', { class: 'adm-acoes adm-acoes-' + Math.min(3, lista.length) }, lista);
  }
  function alerta(texto) { return el('div', { class: 'adm-alerta', role: 'status', text: texto }); }

  function abrir(raiz) {
    var chave = 'ligeiro:admin';
    function logado() { try { return sessionStorage.getItem(chave) === '1'; } catch (_) { return false; } }

    var parar = null;
    var vivo = true; /* saiu da tela antes do banco responder: nao desenha o admin por cima da outra pagina */
    /* tela do Ligeiro ate aparecer o login ou chegarem os dados da primeira carga */
    var tirarSplash = UI.splashLigeiro ? UI.splashLigeiro() : function () {};
    var cfgA = window.LIGEIRO_CONFIG || {};
    function ehAdmin(u) { return !!(u && cfgA.adminEmail && String(u.email || '').toLowerCase() === String(cfgA.adminEmail).toLowerCase()); }

    var estado = {
      lojas: null, contas: [], leads: [], contasOk: true, leadsOk: true, carregadoEm: null,
      aba: lerAba(),
      busca: { lojas: '', contas: '' },
      filtro: { lojas: 'todas', contas: 'todas', contatos: 'pendentes' },
      hoje: null, /* pedidos de hoje de todas as lojas: carrega uma vez por abertura (ou no Atualizar) */
      semConta: null, /* pagamentos que entraram com outro e-mail no Asaas (o mensageiro guarda): uma vez por abertura */
      pedidosLoja: {}, /* pedidos de 7 dias de cada ficha aberta, guardados por 5 min */
      atencaoToda: false,
      ficha: null, /* ficha aberta agora: { tipo: 'loja', slug } ou { tipo: 'conta', email } */
      vez: 0, aplicada: 0, vezHoje: 0,
      btnAtualizar: null,
    };

    /* demonstracao: vale a marca da sessao. Na nuvem a marca nao basta: sempre confere se o Google logado e o do Ligeiro. */
    if (D.modoDemo && logado()) { parar = montar(); return function () { vivo = false; tirarSplash(); if (parar) parar(); }; }
    if (!D.modoDemo && store.usuarioAtual) {
      raiz.appendChild(UI.carregandoMascote('Abrindo a Central…'));
      store.usuarioAtual().then(function (u) {
        if (!vivo) return;
        if (ehAdmin(u)) { try { sessionStorage.setItem(chave, '1'); } catch (_) { /* ignora */ } parar = montar(); }
        else telaLogin();
      }).catch(function () { if (vivo) telaLogin(); });
      return function () { vivo = false; tirarSplash(); if (parar) parar(); };
    }
    telaLogin();
    return function () { vivo = false; tirarSplash(); if (parar) parar(); };

    function telaLogin() {
      tirarSplash();
      UI.limpar(raiz);
      var erro = el('div', { class: 'msg-erro', hidden: true });
      var marca = el('div', { class: 'marca centro' }, [el('img', { class: 'mascote', src: 'img/mascote-192.webp', alt: '' }), el('span', { html: 'Ligei<span>ro</span>' })]);
      /* na nuvem nao existe senha: so entra o Google do Ligeiro (adminEmail), e as regras do banco conferem de novo */
      if (!D.modoDemo) {
        raiz.appendChild(el('div', { class: 'login' }, [
          marca,
          el('h2', { class: 'centro', text: 'Central do Ligeiro' }),
          el('p', { class: 'centro muted', text: 'Entre com a conta Google do Ligeiro.' }),
          erro,
          el('button', { class: 'btn btn-google btn-largo', type: 'button', text: 'Entrar com o Google', onclick: function (ev) {
            var soltar = UI.ocupar(ev.currentTarget, 'Abrindo o Google…');
            if (!soltar) return;
            store.entrarComGoogle().then(function (u) {
              if (!ehAdmin(u)) { soltar(); UI.soar('erro'); erro.hidden = false; erro.textContent = 'Essa conta Google não é a do Ligeiro. Saia dela em "Minha conta" e entre com a certa.'; return; }
              try { sessionStorage.setItem(chave, '1'); } catch (_) { /* ignora */ }
              parar = montar();
            }).catch(function (e) { soltar(); erro.hidden = false; erro.textContent = D.erroAmigavel(e, 'Não deu para entrar.'); });
          } }),
        ]));
        return;
      }
      var campo = el('input', { type: 'password', placeholder: '••••••', 'aria-label': 'Senha da demonstração' });
      function entrar() {
        store.entrarAdmin(campo.value).then(function (ok) {
          if (!ok) { UI.soar('erro'); erro.hidden = false; erro.textContent = 'Senha errada.'; campo.value = ''; return; }
          try { sessionStorage.setItem(chave, '1'); } catch (_) { /* ignora */ }
          parar = montar();
        });
      }
      campo.addEventListener('keydown', function (e) { if (e.key === 'Enter') entrar(); });
      raiz.appendChild(el('div', { class: 'login' }, [
        marca,
        el('h2', { class: 'centro', text: 'Central do Ligeiro' }),
        el('p', { class: 'centro muted', text: 'Senha da demonstração: ligeiro' }),
        el('div', { class: 'campo' }, campo),
        erro,
        el('button', { class: 'btn btn-principal btn-largo', text: 'Entrar', onclick: entrar }),
      ]));
      setTimeout(function () { campo.focus(); }, 50);
    }

    function sair() {
      try { sessionStorage.removeItem(chave); } catch (_) { /* ignora */ }
      if (parar) { parar(); parar = null; }
      UI.fecharModal();
      if (store.sair) store.sair();
      telaLogin();
    }

    /* ============================================================
     * Moldura: topo escuro, abas e a secao que cada aba desenha
     * ========================================================== */
    function montar() {
      UI.limpar(raiz);
      estado.lojas = null;
      estado.hoje = null;
      estado.pedidosLoja = {};
      /* mesmo topo do painel da loja: icones de traco (no lugar dos emojis de estilos diferentes) e botoes de vidro */
      function botaoTopo(icone, texto, onclick, dica) {
        return el('button', { class: 'btn btn-pequeno', type: 'button', title: dica || null, onclick: onclick }, [UI.iconeTraco(icone), el('span', { text: texto })]);
      }
      estado.btnAtualizar = botaoTopo('atualizar', 'Atualizar', atualizar, 'Buscar tudo de novo no banco');
      conferirBorda();
      raiz.appendChild(el('header', { class: 'painel-topo topo-app topo-ligeiro adm-topo' }, [
        el('img', { class: 'logo-mini', src: 'img/mascote-192.webp', alt: '', width: '40', height: '40' }),
        el('div', { class: 'nome', text: 'Central do Ligeiro' }),
        /* mesma fileira do topo do painel: no celular os tres lado a lado, tercos iguais */
        el('div', { class: 'painel-topo-acoes' }, [
          estado.btnAtualizar,
          botaoTopo('site', 'Ver site', function () { window.LigeiroApp.ir('cidades'); }, 'Abre a página das cidades'),
          botaoTopo('sair', 'Sair', sair),
        ]),
      ]));

      var abas = el('nav', { class: 'abas-painel abas-principais adm-abas', 'aria-label': 'Seções da central' });
      ABAS.forEach(function (d) {
        abas.appendChild(el('button', { class: 'aba-painel' + (estado.aba === d[0] ? ' ativa' : ''), type: 'button', dataset: { aba: d[0] }, onclick: function () { trocarAba(d[0]); } }, [
          UI.iconeLinha(d[2]), el('span', { class: 'rot-longo', text: d[1] }), el('span', { class: 'rot-curto', text: d[3] }), el('span', { class: 'adm-aba-extra', dataset: { extra: d[0] } }),
        ]));
      });
      raiz.appendChild(abas);
      raiz.appendChild(el('section', { class: 'secao adm-secao', id: 'secaoAdmin' }));

      /* as abas grudam logo abaixo do topo, seja qual for a altura dele (no celular sao duas linhas) */
      var topoEl = raiz.querySelector('.painel-topo');
      var medirTopo = function () { if (topoEl) raiz.style.setProperty('--altura-painel-topo', topoEl.offsetHeight + 'px'); };
      medirTopo();
      var observador = window.ResizeObserver && topoEl ? new ResizeObserver(medirTopo) : null;
      if (observador) observador.observe(topoEl);

      /* fechou a ficha (X ou Esc): acao que termina depois nao reabre ela por cima do que ele estiver fazendo */
      var modalEl = $('modal');
      var fechouNaMao = function (e) { if (e.type === 'keydown' ? e.key === 'Escape' : !!(e.target.closest && e.target.closest('.modal-topo .fechar'))) estado.ficha = null; };
      if (modalEl) modalEl.addEventListener('click', fechouNaMao);
      document.addEventListener('keydown', fechouNaMao);

      desenhar().then(tirarSplash, tirarSplash);
      var pararAssistir = store.assistir ? store.assistir(desenhar) : null;
      return function () {
        if (modalEl) modalEl.removeEventListener('click', fechouNaMao);
        document.removeEventListener('keydown', fechouNaMao);
        if (observador) observador.disconnect();
        if (pararAssistir) pararAssistir();
        raiz.style.removeProperty('--altura-painel-topo');
      };
    }

    function trocarAba(aba) {
      estado.aba = aba;
      guardarAba(aba);
      raiz.querySelectorAll('.adm-abas .aba-painel').forEach(function (b) {
        var ativa = b.dataset.aba === aba;
        b.classList.toggle('ativa', ativa);
        b.setAttribute('aria-pressed', ativa ? 'true' : 'false');
      });
      pintar();
      window.scrollTo(0, 0);
    }

    /* Busca tudo no banco (lojas, contas, contatos, vagas de fundador) e redesenha a aba aberta.
       E o que o store.assistir chama na demonstracao; na nuvem, o botao Atualizar e cada acao. */
    function desenhar() {
      var s = $('secaoAdmin');
      if (!s) return Promise.resolve(false);
      var vez = ++estado.vez;
      if (!estado.lojas) { UI.limpar(s); s.appendChild(el('p', { class: 'adm-carregando', text: 'Carregando a central…' })); }
      return Promise.all([
        store.listarTodasLojas(),
        store.listarContas ? store.listarContas().catch(function () { return null; }) : Promise.resolve([]),
        store.listarLeads ? store.listarLeads().catch(function () { return null; }) : Promise.resolve([]),
        /* vagas: sempre do servidor (a Central decide e grava em cima disso); se falhar, nao sincroniza nada */
        store.obterFundadores ? store.obterFundadores({ semCache: true }).then(function (f) { estado.capacidadeLida = !!f; if (f) window.LigeiroFundadores = { usados: f.usados || 0, capacidade: f.capacidade || null }; }).catch(function () { estado.capacidadeLida = false; }) : null,
        store.listarListaEspera ? store.listarListaEspera().catch(function () { return null; }) : Promise.resolve([]),
      ]).then(function (r) {
        if (!vivo || !$('secaoAdmin')) return false;
        if (vez < estado.aplicada) return true; /* chegou depois de uma resposta mais nova: fica a mais nova */
        estado.aplicada = vez;
        estado.lojas = r[0] || [];
        estado.contasOk = r[1] !== null;
        estado.contas = (r[1] || []).slice().sort(function (a, b) { return (b.plano && b.plano.avisoPagamentoEm ? 1 : 0) - (a.plano && a.plano.avisoPagamentoEm ? 1 : 0); });
        estado.leadsOk = r[2] !== null;
        estado.leads = r[2] || [];
        estado.espera = r[4] || null;
        estado.carregadoEm = new Date();
        sincronizarCapacidade();
        pintar();
        if (estado.hoje === null) carregarHoje();
        if (estado.semConta === null) carregarSemConta();
        return true;
      }).catch(function (e) {
        if (!vivo) return false;
        var s2 = $('secaoAdmin');
        if (!s2) return false;
        if (!estado.lojas) { UI.limpar(s2); s2.appendChild(UI.erroCarregar('Não deu para carregar as lojas.', function () { desenhar(); })); }
        else UI.avisar('Não deu para atualizar agora. ' + erroTexto(e, ''));
        return false;
      });
    }

    /* ---------- vagas de loja ---------- */
    /* lojas que ocupam vaga: no ar (em teste ou pagando) e as paradas que ja pagaram alguma vez (voltam quando pagar) */
    function lojasNoSistema() { return (estado.lojas || []).filter(function (l) { return R.ocupaVaga(l); }).length; }
    /* a Central e quem conta: grava o numero, fecha sozinha ao bater o limite e reabre se foi ela que fechou */
    function sincronizarCapacidade() {
      if (!store.salvarCapacidade || !estado.capacidadeLida) return; /* sem leitura nova do servidor, nao decide nada */
      var pub = (window.LigeiroFundadores && window.LigeiroFundadores.capacidade) || {};
      var mudancas = R.decidirCapacidade(pub, lojasNoSistema(), ((window.LIGEIRO_CONFIG || {}).capacidade || {}).maxLojas);
      estado.contadoEm = new Date();
      if (!Object.keys(mudancas).length) return;
      salvarCapacidade(mudancas, mudancas.fechado === true ? 'O limite de lojas chegou: vagas fechadas. Cliente novo agora entra na lista de espera.' : '');
    }
    /* devolve true se salvou (quem chamou decide se fecha a janela ou solta o botao) */
    function salvarCapacidade(mudancas, aviso) {
      return store.salvarCapacidade(mudancas).then(function () {
        var f = window.LigeiroFundadores || { usados: 0 };
        window.LigeiroFundadores = { usados: f.usados || 0, capacidade: Object.assign({}, f.capacidade || {}, mudancas) };
        if (aviso) UI.avisar(aviso);
        if (estado.aba === 'geral') pintar();
        return true;
      }).catch(function (e) { UI.avisar('Não deu para salvar as vagas. ' + erroTexto(e, '')); return false; });
    }
    function mudarLimite() {
      var cap = R.capacidadeLojas();
      var campo = el('input', { type: 'number', min: '0', step: '1', inputmode: 'numeric', value: String(cap.max || ''), placeholder: 'Ex: 60' });
      var ok = el('button', { class: 'btn btn-principal', type: 'button', text: 'Salvar limite', onclick: function () {
        var soltar = UI.ocupar(ok, 'Salvando…');
        if (!soltar) return;
        var v = Math.max(0, Math.floor(Number(campo.value) || 0));
        var m = R.novoLimite(window.LigeiroFundadores.capacidade, lojasNoSistema(), v);
        /* a janela fica aberta ate gravar: deu errado, da para tentar de novo sem digitar outra vez */
        salvarCapacidade(m, v ? 'Limite salvo: ' + v + ' lojas.' : 'Sem limite de lojas.').then(function (salvou) {
          if (!salvou) { soltar(); return; }
          if (ok.isConnected) UI.fecharModal();
        });
      } });
      campo.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } });
      UI.abrirModal({ titulo: 'Limite de lojas', corpo: el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [
        el('p', { class: 'muted pequeno', text: 'Quantas lojas o sistema aguenta hoje. Ao chegar nesse número, cliente novo entra na lista de espera; quem já tem loja continua normal. 0 = sem limite.' }),
        el('div', { class: 'campo' }, [el('label', { text: 'Limite de lojas' }), campo]),
      ]), rodape: [el('button', { class: 'btn btn-fantasma', type: 'button', text: 'Cancelar', onclick: UI.fecharModal }), ok] });
      setTimeout(function () { campo.focus(); campo.select(); }, 80);
    }
    /* Saude do sistema: quanto do banco gratis o dia ja usou (todos os pedidos de hoje contra os que cabem)
       e se o cardapio esta vindo pelo Cloudflare. Passou de 70%: sobe o plano do banco (combinado) */
    function quadroSistema() {
      /* quantos pedidos cabem hoje no banco gratis com as lojas que existem: as telas abertas de cada loja gastam um tanto
         por dia, e cada pedido outro tanto (numeros medidos no codigo, em js/config.js) */
      var capCfg = (window.LIGEIRO_CONFIG || {}).capacidade || {};
      var lojasAtivas = (estado.lojas || []).filter(function (l) { return l.ativa !== false && l.amostra !== true; }).length;
      var cabe = Number(capCfg.pedidosDia) || Math.max(100, Math.floor(((Number(capCfg.leiturasDia) || 50000) * 0.9
        - lojasAtivas * (Number(capCfg.leiturasPorLoja) || 80)) / (Number(capCfg.leiturasPorPedido) || 24)));
      var h = estado.hoje && estado.hoje.qtd != null && !estado.hoje.erro ? estado.hoje : null;
      var n = h ? (h.todos != null ? h.todos : h.qtd) : null;
      var pct = n == null ? 0 : Math.min(100, Math.round(n / cabe * 100));
      var classe = pct >= 90 ? ' cheio' : (pct >= 70 ? ' perto' : '');
      var situacao = n == null ? 'Somando os pedidos de hoje…' : (pct >= 70 ? 'Hora de subir o plano do banco' : pct + '% do que cabe no plano grátis');
      var b = estado.borda;
      var textoLuz = b === 'ok' ? 'funcionando' : (b === 'fora' ? 'fora do ar, o site está usando o Firebase' : (b === 'demo' ? 'não se aplica na demonstração' : 'conferindo…'));
      var linkIndice = estado.indiceHoje && /^https:\/\/console\.firebase\.google\.com\//.test(estado.indiceHoje) ? estado.indiceHoje : '';
      return el('div', { class: 'adm-capacidade adm-sistema' + classe + (linkIndice ? ' com-indice' : '') }, [
        el('div', { class: 'adm-capacidade-texto' }, ['Pedidos hoje no banco: ', el('b', { text: n == null ? '…' : n.toLocaleString('pt-BR') + ' de ~' + cabe.toLocaleString('pt-BR') })]),
        el('div', { class: 'adm-capacidade-barra', role: 'progressbar', 'aria-label': 'Uso do banco hoje', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, el('i', { style: { width: pct + '%' } })),
        el('div', { class: 'adm-capacidade-situacao', text: situacao }),
        el('div', { class: 'adm-capacidade-nota', text: 'Todos os pedidos de hoje, de todas as lojas. Passando de 70% em algum dia, é hora de subir o plano do banco.' }),
        /* falta o indice que deixa a soma do dia quase de graca: o link vem do proprio banco (console do Firebase). Linha
           propria no quadro (com.indice): na mesma faixa da nota, um texto caia em cima do outro */
        linkIndice ? el('div', { class: 'adm-capacidade-indice' }, [
          el('span', { text: 'Falta um passo, uma vez só: o índice que deixa a Central somar o dia sem ler pedido por pedido. Fica pronto em alguns minutos.' }),
          el('a', { class: 'btn btn-principal btn-pequeno', href: linkIndice, target: '_blank', rel: 'noopener', text: 'Criar o índice' }),
        ]) : null,
        el('div', { class: 'adm-capacidade-acoes' }, el('div', { class: 'adm-luz' + (b === 'ok' ? ' ok' : (b === 'fora' ? ' fora' : '')), role: 'status' }, [el('i', { 'aria-hidden': 'true' }), el('span', {}, ['Cardápio pelo Cloudflare: ', el('b', { text: textoLuz })])])),
      ]);
    }
    /* uma conferida por abertura (e no Atualizar): a vitrine responde pela borda? */
    function conferirBorda() {
      var base = String(((window.LIGEIRO_CONFIG || {}).proxyMercadoPago) || '').replace(/\/$/, '');
      if (D.modoDemo || !base || !window.fetch) { estado.borda = 'demo'; return; }
      estado.borda = null;
      fetch(base + '/vitrine', { cache: 'no-store' }).then(function (r) { return r.json(); })
        .then(function (j) { estado.borda = j && j.borda === 1 ? 'ok' : 'fora'; }, function () { estado.borda = 'fora'; })
        .then(function () { if (vivo && estado.aba === 'geral') pintar(); });
    }

    function quadroCapacidade() {
      var cap = R.capacidadeLojas();
      var n = lojasNoSistema();
      var espera = (estado.espera || (estado.leads || []).filter(function (c) { return c.origem === 'lista-espera'; })).filter(function (c) { return !c.atendidoEm; }).length;
      var pct = cap.max > 0 ? Math.min(100, Math.round(n / cap.max * 100)) : 0;
      var classe = cap.fechado ? ' cheio' : (cap.max > 0 && n >= Math.ceil(cap.max * 0.8) ? ' perto' : '');
      var situacao = cap.fechado ? 'Vagas fechadas: cliente novo vai para a lista de espera' : (cap.max > 0 ? plural(Math.max(0, cap.max - n), 'vaga livre', 'vagas livres') : 'Sem limite');
      var peloLimite = cap.max > 0 && n >= cap.max;
      var naMao = !peloLimite && (window.LigeiroFundadores.capacidade || {}).fechado === true;
      return el('div', { class: 'adm-capacidade' + classe }, [
        el('div', { class: 'adm-capacidade-texto' }, ['Lojas no sistema: ', el('b', { text: cap.max > 0 ? n + ' de ' + cap.max : String(n) })]),
        el('div', { class: 'adm-capacidade-barra', role: 'progressbar', 'aria-label': 'Lojas no sistema', 'aria-valuemin': '0', 'aria-valuemax': String(cap.max || n), 'aria-valuenow': String(n) }, el('i', { style: { width: (cap.max > 0 ? Math.max(2, pct) : 0) + '%' } })),
        el('div', { class: 'adm-capacidade-situacao', text: situacao + (espera ? ' · ' + plural(espera, 'na lista de espera', 'na lista de espera') : '') }),
        el('div', { class: 'adm-capacidade-nota', text: 'Contado às ' + horaBR(estado.contadoEm || estado.carregadoEm || new Date()) + ', ao abrir a Central. Teste grátis que acabou sem pagar não conta; loja parada que já pagou conta, porque volta quando pagar.' }),
        /* cheio pelo limite: so aumentando o limite abre vaga. Fechado na mao: abrir. Aberto: mudar limite ou fechar. */
        el('div', { class: 'adm-capacidade-acoes' }, peloLimite
          ? [el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: 'Aumentar limite', onclick: mudarLimite })]
          : [
            el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Mudar limite', onclick: mudarLimite }),
            naMao
              ? el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: 'Abrir vagas', onclick: function (ev) { salvarVagas(ev.currentTarget, { fechado: false, automatico: false }, 'Vagas abertas.'); } })
              : el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Fechar vagas', onclick: function (ev) { salvarVagas(ev.currentTarget, { fechado: true, automatico: false }, 'Vagas fechadas: cliente novo vai para a lista de espera.'); } }),
          ]),
      ]);
    }
    /* Abrir/Fechar vagas: o botao gira ate gravar (deu certo, o quadro e redesenhado) */
    function salvarVagas(botao, mudancas, aviso) {
      var soltar = UI.ocupar(botao, 'Salvando…');
      if (!soltar) return;
      salvarCapacidade(mudancas, aviso).then(function () { soltar(); });
    }

    function atualizar() {
      var b = estado.btnAtualizar;
      var soltar = b ? UI.ocupar(b, 'Atualizando…') : function () {};
      if (!soltar) return;
      estado.hoje = null;
      estado.semConta = null;
      estado.hojeFresco = true; /* o Atualizar sempre soma de novo no banco */
      estado.pedidosLoja = {};
      conferirBorda();
      desenhar().then(function (ok) {
        soltar();
        if (ok) { soltarTravasParadas(); UI.avisar('Dados atualizados às ' + horaBR(new Date()) + '.'); }
      });
    }

    /* Pedidos de hoje de todas as lojas ativas: uma leitura so do dia, nada ao vivo (economiza o banco).
       Cada pedido do dia e uma leitura. A contagem do banco (count) nao existe no Firebase "compat" que o site usa, entao
       a soma fica guardada 5 minutos neste aparelho: abrir a Central de novo nesse meio tempo nao le tudo outra vez
       (o Atualizar soma na hora) */
    var CHAVE_HOJE = 'ligeiro:admin:hoje';
    function carregarHoje() {
      var ativas = (estado.lojas || []).filter(function (l) { return l.ativa !== false; });
      var desde = inicioDoDia(0).toISOString();
      var fresco = estado.hojeFresco;
      estado.hojeFresco = false;
      if (!fresco && !D.modoDemo) {
        var guardado = null;
        try { guardado = JSON.parse(localStorage.getItem(CHAVE_HOJE) || 'null'); } catch (_) { guardado = null; }
        if (guardado && guardado.desde === desde && Date.now() - guardado.em < 5 * 60 * 1000 && guardado.qtd != null) {
          estado.hoje = { qtd: Number(guardado.qtd) || 0, total: Number(guardado.total) || 0, todos: Number(guardado.todos) || 0 };
          if (estado.aba === 'geral') pintar();
          return;
        }
      }
      var vez = ++estado.vezHoje;
      estado.hoje = 'carregando';
      var faltou = false; /* alguma loja nao respondeu: mostra o que veio, mas nao guarda */
      /* cada loja pela contagem do banco (2 leituras por loja, nao 1 por pedido). Sem o indice composto ainda, o banco
         manda o link para criar (aparece no quadro do sistema) e a loja e somada lendo os pedidos, como antes */
      Promise.all(ativas.map(function (l) {
        var contagem = store.contarPedidosHoje ? store.contarPedidosHoje(l.slug, desde).catch(function () { return null; }) : Promise.resolve(null);
        return contagem.then(function (c) {
          if (c && c.qtd != null) return c;
          if (c && c.indice) estado.indiceHoje = c.indice;
          return store.listarPedidos(l.slug, { desde: desde }).then(function (lista) {
            var s = somarPedidos(lista, desde);
            return { todos: lista.length, qtd: s.qtd, total: s.total };
          });
        }).catch(function () { faltou = true; return { todos: 0, qtd: 0, total: 0 }; });
      })).then(function (contas) {
        if (!vivo || vez !== estado.vezHoje) return;
        estado.hoje = contas.reduce(function (s, c) {
          return { qtd: s.qtd + (Number(c.qtd) || 0), total: s.total + (Number(c.total) || 0), todos: s.todos + (Number(c.todos) || 0) };
        }, { qtd: 0, total: 0, todos: 0 });
        if (!faltou && !D.modoDemo) { try { localStorage.setItem(CHAVE_HOJE, JSON.stringify({ desde: desde, em: Date.now(), qtd: estado.hoje.qtd, total: estado.hoje.total, todos: estado.hoje.todos })); } catch (_) { /* sem espaco: segue sem guardar */ } }
        if (estado.aba === 'geral') pintar();
      }).catch(function () {
        if (!vivo || vez !== estado.vezHoje) return;
        estado.hoje = { qtd: 0, total: 0, erro: true };
        if (estado.aba === 'geral') pintar();
      });
    }

    /* Pagamento que entrou com um e-mail sem conta no Ligeiro (a pessoa digitou outro no Asaas) ou sem e-mail: o
       mensageiro do Asaas guarda, e aqui a Central vincula a conta certa (o e-mail do cliente no Asaas e trocado, as
       proximas mensalidades ja caem certo, e os dias entram na hora). Nenhum pagamento fica perdido */
    function pedirCentral(rota, corpo) {
      var base = String(((cfgA.cobranca || {}).mensageiro) || '').replace(/\/+$/, '');
      var falha = function (texto, status) { var e = new Error(texto); e.publico = true; e.status = status || 0; return e; };
      if (!base || !store.obterIdToken || !window.fetch) return Promise.reject(falha('O mensageiro do Asaas não está configurado.'));
      return store.obterIdToken().then(function (t) {
        return fetch(base + '/admin/' + rota, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: JSON.stringify(corpo || {}) })
          .catch(function () { throw falha('Sem internet agora. Confira a conexão e toque de novo.'); });
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || !j.ok) throw falha(j.erro || 'Não deu agora. Tente de novo em instantes.', r.status);
          return j;
        });
      });
    }
    function carregarSemConta() {
      if (D.modoDemo) { estado.semConta = []; return; }
      estado.semConta = 'carregando';
      pedirCentral('sem-conta', {}).then(function (j) {
        estado.semConta = Array.isArray(j.lista) ? j.lista : [];
      }, function () {
        /* mensageiro antigo ou fora do ar: a lista fica vazia (o e-mail de aviso ao admin continua chegando) */
        estado.semConta = [];
      }).then(function () { if (vivo && estado.aba === 'geral') pintar(); });
    }
    function vincularPagamento(o) {
      var campo = el('input', { type: 'email', inputmode: 'email', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', list: 'admEmailsDasContas', placeholder: 'nome@gmail.com' });
      var sugestoes = el('datalist', { id: 'admEmailsDasContas' }, estado.contas.map(function (c) { return el('option', { value: String(c.email || '') }); }));
      var erro = el('div', { class: 'msg-erro', role: 'alert', hidden: true });
      var mostrarErro = function (texto) { erro.textContent = texto; erro.hidden = false; };
      var ok = el('button', { class: 'btn btn-principal', type: 'button', text: 'Vincular', onclick: function () {
        var email = String(campo.value || '').trim().toLowerCase();
        erro.hidden = true;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { mostrarErro('Digite o e-mail da conta.'); campo.focus(); return; }
        var soltar = UI.ocupar(ok, 'Vinculando…');
        if (!soltar) return;
        pedirCentral('vincular', { id: o.id, email: email }).then(function (j) {
          estado.semConta = (Array.isArray(estado.semConta) ? estado.semConta : []).filter(function (x) { return x.id !== o.id; });
          if (ok.isConnected) UI.fecharModal();
          UI.avisar(j.devolvido ? 'Vinculado. A conta ' + email + ' está encerrada, então o pagamento foi devolvido.' : 'Vinculado: os dias entraram na conta ' + email + '.');
          desenhar();
        }, function (e) {
          soltar();
          /* ja vinculado (outro aparelho, dois toques): sai da lista */
          if (e.status === 404 && /já foi vinculado/.test(e.message)) { estado.semConta = (Array.isArray(estado.semConta) ? estado.semConta : []).filter(function (x) { return x.id !== o.id; }); if (estado.aba === 'geral') pintar(); }
          mostrarErro(e.message || 'Não deu agora. Tente de novo em instantes.');
        });
      } });
      campo.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } });
      /* o que entrou, como na ficha da conta (rotulo e valor); depois o que o vincular faz e o campo */
      UI.abrirModal({ titulo: 'Vincular pagamento', corpo: el('div', { class: 'adm-ficha' }, [
        dados([['Quem pagou', o.nome || 'Sem nome']].concat(o.documento ? [['CPF ou CNPJ', String(o.documento)]] : [], [['Valor', din(o.valor || 0)], ['Quando', dataBR(o.em)], ['E‑mail no Asaas', o.email ? o.email.replace('@', '@​') : 'Nenhum']])), /* o e-mail longo quebra depois do @; o CPF vem escondido como no comprovante, para comparar */
        el('p', { class: 'muted pequeno', text: 'Ao vincular, o cliente no Asaas passa a ter o e‑mail da conta: os dias entram na hora e as próximas mensalidades já caem certo.' }),
        el('div', { class: 'campo' }, [el('label', { for: 'admVincularEmail', text: 'E‑mail da conta no Ligeiro' }), el('p', { class: 'ajuda', text: 'O e‑mail do Google que o dono usa para entrar no painel. Na dúvida, pergunte a ele no WhatsApp.' }), campo, sugestoes]),
        erro,
      ]), rodape: [el('button', { class: 'btn btn-fantasma', type: 'button', text: 'Cancelar', onclick: UI.fecharModal }), ok] });
      campo.id = 'admVincularEmail';
      setTimeout(function () { campo.focus(); }, 80);
    }

    function contarPendencias() {
      return {
        avisos: estado.contas.filter(function (c) { return c.plano && c.plano.avisoPagamentoEm; }).length,
        contatos: estado.leads.filter(function (c) { return !c.atendidoEm; }).length,
      };
    }
    function pintarAbas() {
      var n = contarPendencias();
      raiz.querySelectorAll('.adm-aba-extra').forEach(function (x) {
        UI.limpar(x);
        var k = x.getAttribute('data-extra');
        if (k === 'lojas') x.appendChild(el('span', { class: 'chip-qtd', text: String(estado.lojas.length) }));
        if (k === 'contas') {
          x.appendChild(el('span', { class: 'chip-qtd', text: String(estado.contas.length) }));
          if (n.avisos) x.appendChild(el('span', { class: 'adm-ponto', title: plural(n.avisos, 'conta avisou pagamento', 'contas avisaram pagamento'), 'aria-label': plural(n.avisos, 'conta avisou pagamento', 'contas avisaram pagamento') }));
        }
        if (k === 'contatos' && n.contatos) x.appendChild(el('span', { class: 'badge', title: plural(n.contatos, 'contato para chamar', 'contatos para chamar'), text: String(n.contatos) }));
      });
    }

    function pintar() {
      var s = $('secaoAdmin');
      if (!s || !estado.lojas) return;
      pintarAbas();
      /* redesenho com a busca em uso (dado novo chegou): o cursor continua no campo */
      var ativo = document.activeElement;
      var foco = ativo && ativo.getAttribute ? ativo.getAttribute('data-busca') : null;
      UI.limpar(s);
      try {
        if (estado.aba === 'lojas') abaLojas(s);
        else if (estado.aba === 'contas') abaContas(s);
        else if (estado.aba === 'contatos') abaContatos(s);
        else if (estado.aba === 'ferramentas') abaFerramentas(s);
        /* Loja do Ligeiro: os pedidos de servico moram no mensageiro do Asaas (KV), nao no banco */
        else if (estado.aba === 'servicos') { if (window.LigeiroServicos) window.LigeiroServicos.central(s, (estado.lojas || []).map(function (l) { return { slug: l.slug, nome: l.nome, cidade: l.cidade }; })); }
        else abaGeral(s);
      } catch (e) {
        /* erro ao montar: nunca deixar a tela em branco */
        UI.limpar(s);
        s.appendChild(UI.erroCarregar('Deu erro ao montar esta tela' + (e && e.message ? ': ' + e.message : '.'), function () { desenhar(); }));
      }
      if (foco) {
        var b = s.querySelector('[data-busca="' + foco + '"]');
        if (b) { b.focus(); try { b.setSelectionRange(b.value.length, b.value.length); } catch (_) { /* campo sem selecao */ } }
      }
    }

    /* ---------- consultas no que ja esta carregado ---------- */
    function acharLoja(slug) { return (estado.lojas || []).filter(function (l) { return l.slug === slug; })[0] || null; }
    function acharConta(email) { return estado.contas.filter(function (c) { return mesmoEmail(c.email, email); })[0] || null; }
    function lojasDaConta(email) { return (estado.lojas || []).filter(function (l) { return mesmoEmail(l.donoEmail, email); }); }

    /* Cada "cliente" do Ligeiro conta uma vez: as contas, e as lojas ativas sem conta
       (ou com dono cuja conta nao veio, ai vale o espelho do plano na loja). */
    function unidades() {
      var vistas = {};
      var lista = [];
      estado.contas.forEach(function (c) {
        var k = String(c.email || '').toLowerCase();
        if (!k || vistas[k]) return;
        vistas[k] = true;
        lista.push({ plano: c.plano, conta: c, a: R.assinatura(c) });
      });
      estado.lojas.forEach(function (l) {
        if (l.ativa === false) return;
        var k = String(l.donoEmail || ('loja:' + l.slug)).toLowerCase();
        if (vistas[k]) return;
        vistas[k] = true;
        lista.push({ plano: l.plano, conta: { plano: l.plano || {} }, a: R.assinatura(l) }); /* o espelho do plano na loja traz o "fundador" */
      });
      return lista;
    }

    /* ============================================================
     * Aba: Visao geral
     * ========================================================== */
    function abaGeral(s) {
      var ativas = estado.lojas.filter(function (l) { return l.ativa !== false; });
      var cidades = {};
      ativas.forEach(function (l) { cidades[l.cidadeSlug] = true; });
      var nCidades = Object.keys(cidades).length;
      var receita = 0, pagantes = 0, gratis = 0, acabando = 0;
      unidades().forEach(function (u) {
        if (pagando(u.a)) { pagantes += 1; receita += mensalidade(u.plano, u.conta); }
        else if (u.a.estado === 'gratis') { gratis += 1; if (u.a.dias <= DIAS_ALERTA) acabando += 1; }
      });

      s.appendChild(cabeca('Visão geral', 'Atualizado às ' + horaBR(estado.carregadoEm) + (D.modoDemo ? ' · modo demonstração' : ''),
        el('button', { class: 'btn btn-principal', type: 'button', text: '+ Cadastrar estabelecimento', onclick: novaLoja })));

      var hoje = estado.hoje && estado.hoje.qtd != null ? estado.hoje : null;
      s.appendChild(el('div', { class: 'adm-kpis' }, [
        kpi('Receita por mês', [el('small', { class: 'adm-pre', text: 'R$' }), reaisInteiros(receita)], plural(pagantes, 'conta pagando', 'contas pagando'), 'Exato: ' + R.dinheiro(receita) + ' por mês (o anual conta 1/12)'),
        kpi('Lojas ativas', String(ativas.length), 'em ' + plural(nCidades, 'cidade', 'cidades')),
        kpi('Período grátis', [String(gratis), el('small', { class: 'adm-pos', text: gratis === 1 ? 'conta' : 'contas' })], acabando ? acabando + (acabando === 1 ? ' acaba' : ' acabam') + ' em 7 dias' : 'nenhuma acaba em 7 dias'),
        kpi('Pedidos hoje', hoje ? (hoje.erro ? '?' : String(hoje.qtd)) : '…', hoje ? (hoje.erro ? 'não deu para carregar' : R.dinheiro(hoje.total) + ' vendidos') : 'carregando…', 'Sem cancelados e sem Pix esperando pagamento'),
      ]));

      var fcfg = (window.LIGEIRO_CONFIG || {}).fundador || {};
      var totalVagas = Number(fcfg.vagas) || 0;
      /* sem preco de fundador no plano (15/11/2026: um preco so), a linha dos fundadores nao aparece */
      if (totalVagas > 0 && R.planoPorId('uma').fundador) {
        var usadas = Math.max(0, Math.min(totalVagas, totalVagas - R.vagasFundador()));
        s.appendChild(el('div', { class: 'adm-fundadores' }, [
          el('div', { class: 'adm-fundadores-texto' }, [el('span', { class: 'adm-estrela', 'aria-hidden': 'true' }, [UI.iconeLinha('estrela')]), 'Fundadores: ', el('b', { text: usadas + ' de ' + totalVagas }), ' vagas usadas']),
          el('div', { class: 'adm-fundadores-barra', role: 'progressbar', 'aria-label': 'Vagas de fundador usadas', 'aria-valuemin': '0', 'aria-valuemax': String(totalVagas), 'aria-valuenow': String(usadas) }, el('i', { style: { width: Math.round(usadas / totalVagas * 100) + '%' } })),
          el('div', { class: 'adm-fundadores-livres', text: plural(totalVagas - usadas, 'vaga livre', 'vagas livres') }),
        ]));
      }

      s.appendChild(quadroCapacidade());
      s.appendChild(quadroSistema());

      var itens = itensAtencao();
      s.appendChild(tituloComNumero('Precisa de atenção', itens.length));
      var caixa = el('div', { class: 'adm-lista adm-atencao' });
      if (!itens.length) caixa.appendChild(el('div', { class: 'adm-tudo-ok' }, [el('span', { class: 'adm-ico', 'aria-hidden': 'true' }, UI.iconeTraco('check')), el('span', { text: 'Tudo em dia.' })]));
      var limite = estado.atencaoToda ? itens.length : 6;
      itens.slice(0, limite).forEach(function (it) { caixa.appendChild(linhaAtencao(it)); });
      if (itens.length > 6) {
        caixa.appendChild(el('button', { class: 'adm-mais', type: 'button', text: estado.atencaoToda ? 'Mostrar menos' : 'Mostrar mais ' + (itens.length - 6), onclick: function () { estado.atencaoToda = !estado.atencaoToda; pintar(); } }));
      }
      s.appendChild(caixa);
    }

    /* Lista do que precisa de uma acao, do mais urgente pro menos. */
    function itensAtencao() {
      var itens = [];
      /* dinheiro que entrou sem conta: o primeiro da lista (a pessoa pagou e a loja dela nao liberou) */
      (Array.isArray(estado.semConta) ? estado.semConta : []).forEach(function (o) {
        itens.push({ ordem: 0, peso: -(new Date(o.em).getTime() || 0), ico: 'dinheiro', tom: 'erro', titulo: 'Pagou ' + din(o.valor || 0) + (o.email ? ' com outro e‑mail' : ' sem e‑mail'), detalhe: [o.nome || 'Sem nome', dataBR(o.em)].join(' · '), /* o ponto vai junto da data (nunca sozinho no fim da linha) */
          email: o.email || '', /* o e-mail que a pessoa digitou, numa linha so (longo termina em reticencias; a janela mostra inteiro) */ botao: 'Vincular', principal: true, acao: function () { vincularPagamento(o); } });
      });
      var alvos = estado.contas.map(function (c) {
        var noAr = lojasDaConta(c.email).filter(function (l) { return l.ativa !== false; });
        return { nome: c.email, loja: noAr[0] || null, plano: c.plano || {}, a: R.assinatura(c), temLoja: noAr.length > 0, abrir: function () { abrirConta(c.email); } };
      }).concat(estado.lojas.filter(function (l) { return l.ativa !== false && !l.donoEmail; }).map(function (l) {
        return { nome: l.nome, loja: l, plano: l.plano || {}, a: R.assinatura(l), temLoja: true, abrir: function () { abrirLoja(l.slug); } };
      }));
      alvos.forEach(function (x) {
        var p = x.plano, a = x.a;
        if (p.avisoPagamentoEm) {
          itens.push({ ordem: 1, peso: new Date(p.avisoPagamentoEm).getTime() || 0, ico: 'dinheiro', tom: 'laranja', titulo: 'Avisou ' + din(p.avisoValor || 0), detalhe: x.nome + ' · ' + dataBR(p.avisoPagamentoEm), botao: 'Conferir', principal: true, acao: x.abrir });
          return;
        }
        if (!x.temLoja) return;
        if ((a.estado === 'vencida' || a.estado === 'bloqueada') && !a.gratis) {
          itens.push({ ordem: 2, peso: a.dias, ico: 'alerta', tom: 'erro', titulo: a.estado === 'bloqueada' ? 'Bloqueada, sem receber pedidos' : 'Vencida, ainda no ar', detalhe: x.nome + ' · venceu ' + dataBR(a.limite), botao: 'Ver', acao: x.abrir });
        } else if (a.estado === 'vencendo') {
          itens.push({ ordem: 3, peso: a.dias, ico: 'ampulheta', tom: 'laranja', titulo: a.dias <= 0 ? 'Vence hoje' : (a.dias === 1 ? 'Vence amanhã' : 'Vence em ' + a.dias + ' dias'), detalhe: x.nome + ' · ' + dataBR(a.limite), botao: 'Ver', acao: x.abrir });
        } else if (a.estado === 'gratis' && a.dias <= 2) {
          /* teste gratis acabando: 1 ou 2 dias antes e a hora de chamar (depois que acaba, a loja ja parou) */
          var quando = a.dias <= 0 ? 'hoje' : (a.dias === 1 ? 'amanhã' : 'em ' + a.dias + ' dias');
          var nomeLoja = x.loja ? x.loja.nome : x.nome;
          var zap = x.loja && x.loja.whatsapp ? R.linkWhatsapp(x.loja.whatsapp, 'Oi! Aqui é do Ligeiro. O teste grátis da ' + nomeLoja + ' acaba ' + quando + '. Para a loja não parar de receber pedidos, é só assinar pelo painel: ' + precoDoMes() + ' por mês, no Pix ou no cartão, em menos de um minuto. Quer que eu te ajude?') : '';
          itens.push({ ordem: 3, peso: a.dias, ico: 'ampulheta', tom: 'laranja', titulo: 'Teste grátis acaba ' + quando, detalhe: nomeLoja + ' · ' + dataBR(a.limite), botao: 'Chamar', link: zap });
        } else if (a.estado === 'bloqueada' && a.gratis && a.dias >= -DIAS_VOLTAR) {
          /* o teste acabou e a loja parou: e a hora de chamar de volta (15/11/2026: ate 45 dias depois, com a mensagem pronta
             e o preco de hoje; antes era so "Ver", por 7 dias). Loja sem WhatsApp continua com o "Ver" */
          var lojaParada = x.loja ? x.loja.nome : x.nome;
          var volta = x.loja && x.loja.whatsapp ? R.linkWhatsapp(x.loja.whatsapp, 'Oi! Aqui é do Ligeiro. O teste grátis da ' + lojaParada + ' acabou e a loja parou de receber pedidos, mas está tudo guardado: os itens e o link. O plano agora é ' + precoDoMes() + ' por mês, sem comissão e sem fidelidade, e dá para assinar no Pix pelo próprio painel, em menos de um minuto. Quer que eu te ajude a voltar?') : '';
          var parada = { ordem: 3, peso: 100 - a.dias, ico: 'ampulheta', tom: 'laranja', titulo: 'Período grátis acabou', detalhe: lojaParada + ' · ' + dataBR(a.limite) };
          if (volta) { parada.botao = 'Chamar'; parada.link = volta; } else { parada.botao = 'Ver'; parada.acao = x.abrir; }
          itens.push(parada);
        }
      });
      estado.leads.filter(function (c) { return !c.atendidoEm; }).forEach(function (c) {
        itens.push({ ordem: 4, peso: -(new Date(c.criadoEm).getTime() || 0), ico: 'telefone', tom: '', titulo: (c.nome || 'Sem nome') + (c.loja ? ', ' + c.loja : ''), detalhe: 'Deixou o contato em ' + dataBR(c.criadoEm) + (c.whatsapp ? ' · ' + R.formatarTelefone(c.whatsapp).replace(/ /g, '\u00A0').replace(/-/g, '\u2011') : ''), /* telefone nunca parte no meio */ botao: 'Chamar', link: R.linkWhatsapp(c.whatsapp, mensagemLead(c)) });
      });
      estado.lojas.forEach(function (l) {
        if (l.ativa === false || R.lojaBloqueada(l)) return;
        var semPix = !(l.aceitaPix !== false && l.mpAtivo); /* mesma conta do site: Pix so com o Mercado Pago ligado */
        var semItem = R.produtosAtivos(l).length === 0;
        if (!semPix && !semItem) return;
        var cat = R.catalogo(l).nome;
        itens.push({ ordem: 5, peso: 0, ico: 'ferramenta', tom: '', titulo: semPix && semItem ? 'Sem Mercado Pago e ' + cat + ' vazio' : (semPix ? 'Sem Mercado Pago' : R.catalogo(l).Nome + ' sem itens'), detalhe: l.nome + ' · ' + cidadeUF(l), botao: 'Ver loja', acao: function () { abrirLoja(l.slug); } });
      });
      itens.sort(function (x, y) { return x.ordem - y.ordem || x.peso - y.peso; });
      return itens;
    }

    function linhaAtencao(it) {
      var botao;
      if (it.link !== undefined) {
        botao = it.link
          ? el('a', { class: 'btn btn-whats btn-pequeno', href: it.link, target: '_blank', rel: 'noopener' }, [UI.icone('zap'), it.botao])
          : el('button', { class: 'btn btn-whats btn-pequeno', type: 'button', disabled: true, title: 'Contato sem WhatsApp' }, [UI.icone('zap'), it.botao]);
      } else {
        botao = el('button', { class: 'btn btn-pequeno ' + (it.principal ? 'btn-principal' : 'btn-fantasma'), type: 'button', text: it.botao, onclick: it.acao });
      }
      return el('div', { class: 'adm-atencao-linha' }, [
        el('span', { class: 'adm-ico' + (it.tom ? ' ' + it.tom : ''), 'aria-hidden': 'true' }, UI.iconeTraco(it.ico)),
        el('div', { class: 'adm-atencao-texto' }, [el('b', { text: it.titulo }), el('span', { text: it.detalhe }), it.email ? el('span', { class: 'adm-atencao-email', title: it.email, text: it.email }) : null]),
        botao,
      ]);
    }

    /* ============================================================
     * Aba: Lojas
     * ========================================================== */
    function filtroLoja(f, l) {
      if (f === 'todas') return true;
      if (f === 'desativadas') return l.ativa === false;
      if (f === 'verificadas') return l.verificada === true;
      if (f === 'amostras') return l.amostra === true && l.ativa !== false;
      if (l.ativa === false || l.amostra === true) return false; /* amostra nao paga nem esta em teste: so no filtro dela */
      var a = R.assinatura(l);
      if (f === 'pagando') return pagando(a);
      if (f === 'teste') return a.estado === 'gratis';
      if (f === 'vencidas') return a.estado === 'vencida' || a.estado === 'bloqueada';
      if (f === 'pausadas') return a.estado === 'pausada' || a.estado === 'cancelada';
      return true;
    }

    function abaLojas(s) {
      var lojas = estado.lojas;
      var nAtivas = lojas.filter(function (l) { return l.ativa !== false; }).length;
      s.appendChild(cabeca('Lojas', plural(lojas.length, 'loja cadastrada', 'lojas cadastradas') + ', ' + plural(nAtivas, 'ativa', 'ativas'),
        el('button', { class: 'btn btn-principal', type: 'button', text: '+ Cadastrar estabelecimento', onclick: novaLoja })));
      var chips = el('div', { class: 'adm-chips', role: 'group', 'aria-label': 'Filtrar lojas' });
      var lista = el('div', { class: 'adm-lista adm-tabela' });
      var busca = campoBusca('lojas', 'Buscar loja, cidade ou dono', desenharLista);
      s.appendChild(el('div', { class: 'adm-barra' }, [busca, chips]));
      s.appendChild(lista);
      desenharLista();

      function desenharLista() {
        var q = termos(estado.busca.lojas);
        var achadas = lojas.filter(function (l) { return casa(q, [l.nome, l.cidade, l.uf, l.donoEmail, l.slug, l.tipo]); });
        var rolagem = chips.scrollLeft;
        UI.limpar(chips);
        FILTROS_LOJAS.forEach(function (f) {
          var n = achadas.filter(function (l) { return filtroLoja(f[0], l); }).length;
          chips.appendChild(chip(f[1], n, estado.filtro.lojas === f[0], function () { estado.filtro.lojas = f[0]; desenharLista(); }));
        });
        chips.scrollLeft = rolagem;
        var visiveis = achadas.filter(function (l) { return filtroLoja(estado.filtro.lojas, l); });
        UI.limpar(lista);
        if (!visiveis.length) {
          lista.appendChild(el('p', { class: 'adm-lista-vazia', text: lojas.length ? 'Nenhuma loja com essa busca ou filtro.' : 'Nenhuma loja ainda. Cadastre a primeira.' }));
          return;
        }
        lista.appendChild(cabecaTabela(['Loja', 'Cidade', 'Dono', 'Assinatura']));
        visiveis.forEach(function (l) { lista.appendChild(linhaLoja(l)); });
      }
    }

    function campoBusca(chaveBusca, dica, aoMudar) {
      var input = el('input', { class: 'busca', type: 'search', placeholder: dica, 'aria-label': dica, autocomplete: 'off', spellcheck: 'false', dataset: { busca: chaveBusca } });
      input.value = estado.busca[chaveBusca] || '';
      input.addEventListener('input', function () { estado.busca[chaveBusca] = input.value; aoMudar(); });
      return input;
    }

    /* linha da loja: no celular logo, nome e cidade + selo; no PC (dentro de .adm-tabela) vira tabela */
    function linhaLoja(l) {
      var sit = situacao(R.assinatura(l), l);
      var logo = D.logoSrc(l);
      return el('button', { class: 'adm-linha adm-com-logo' + (l.ativa === false ? ' desligada' : ''), type: 'button', onclick: function () { abrirLoja(l.slug); } }, [
        el('span', { class: 'adm-c-principal' }, [
          el('span', { class: 'adm-logo', 'aria-hidden': 'true' }, logo ? el('img', { src: logo, alt: '', loading: 'lazy' }) : (l.emoji || R.catalogo(l).vazio)),
          el('span', { class: 'adm-textos' }, [
            el('span', { class: 'adm-nome' }, [l.nome || l.slug, UI.seloVerificada(l)]),
            el('span', { class: 'adm-sub adm-so-cel', text: cidadeUF(l) + (l.tipo ? ' · ' + l.tipo : '') }),
            el('span', { class: 'adm-sub adm-so-pc', text: (l.tipo || 'Loja') + ' · ' + l.slug }),
          ]),
        ]),
        el('span', { class: 'adm-c adm-so-pc', text: cidadeUF(l) }),
        el('span', { class: 'adm-c adm-so-pc' + (l.donoEmail ? '' : ' muted'), text: l.donoEmail || 'Sem conta' }),
        el('span', { class: 'adm-c-status' }, [seloSituacao(sit), sit.data ? el('span', { class: 'adm-data adm-so-pc', text: sit.data }) : null]),
        el('span', { class: 'adm-seta', 'aria-hidden': 'true', text: '›' }),
      ]);
    }

    /* ============================================================
     * Aba: Assinaturas (uma por conta, o e-mail do dono)
     * ========================================================== */
    function filtroConta(f, c) {
      if (f === 'todas') return true;
      var p = c.plano || {};
      var a = R.assinatura(c);
      if (f === 'avisos') return !!p.avisoPagamentoEm;
      if (f === 'pagando') return pagando(a);
      if (f === 'teste') return a.estado === 'gratis';
      if (f === 'vencidas') return a.estado === 'vencida' || a.estado === 'bloqueada';
      if (f === 'pausadas') return a.estado === 'pausada' || a.estado === 'cancelada';
      if (f === 'fundadores') return p.fundador === true;
      return true;
    }

    function abaContas(s) {
      var contas = estado.contas;
      var n = contarPendencias();
      s.appendChild(cabeca('Assinaturas', plural(contas.length, 'conta', 'contas') + (n.avisos ? ', ' + plural(n.avisos, 'avisou pagamento', 'avisaram pagamento') : '')));
      if (!estado.contasOk) { s.appendChild(UI.erroCarregar('Não deu para carregar as contas.', function () { desenhar(); })); return; }
      var chips = el('div', { class: 'adm-chips', role: 'group', 'aria-label': 'Filtrar assinaturas' });
      var lista = el('div', { class: 'adm-lista adm-tabela adm-tabela-contas' });
      var busca = campoBusca('contas', 'Buscar e-mail ou loja', desenharLista);
      s.appendChild(el('div', { class: 'adm-barra' }, [busca, chips]));
      s.appendChild(lista);
      desenharLista();

      function desenharLista() {
        var q = termos(estado.busca.contas);
        var achadas = contas.filter(function (c) { return casa(q, [c.email].concat(lojasDaConta(c.email).map(function (l) { return l.nome; }))); });
        var rolagem = chips.scrollLeft;
        UI.limpar(chips);
        FILTROS_CONTAS.forEach(function (f) {
          var qtd = achadas.filter(function (c) { return filtroConta(f[0], c); }).length;
          chips.appendChild(chip(f[1], qtd, estado.filtro.contas === f[0], function () { estado.filtro.contas = f[0]; desenharLista(); }));
        });
        chips.scrollLeft = rolagem;
        var visiveis = achadas.filter(function (c) { return filtroConta(estado.filtro.contas, c); });
        UI.limpar(lista);
        if (!visiveis.length) {
          lista.appendChild(el('p', { class: 'adm-lista-vazia', text: contas.length ? 'Nenhuma conta com essa busca ou filtro.' : 'Nenhuma conta ainda. Ela nasce quando o dono cria a loja com o e-mail dele.' }));
          return;
        }
        lista.appendChild(cabecaTabela(['Conta', 'Plano', 'Lojas', 'Assinatura']));
        visiveis.forEach(function (c) { lista.appendChild(linhaConta(c)); });
      }
    }

    function textoLojas(c, qtd) {
      var limite = R.limiteDeLojas(c);
      return limite >= 999 ? plural(qtd, 'loja', 'lojas') + ', sem limite' : qtd + ' de ' + plural(limite, 'loja', 'lojas');
    }

    function linhaConta(c) {
      var p = c.plano || {};
      var sit = situacao(R.assinatura(c), null);
      var plano = R.planoPorId(p.planoId || 'uma');
      var minhas = lojasDaConta(c.email);
      var tipo = p.tipo === 'anual' ? 'anual' : 'mensal';
      return el('button', { class: 'adm-linha', type: 'button', onclick: function () { abrirConta(c.email); } }, [
        el('span', { class: 'adm-c-principal' }, [
          el('span', { class: 'adm-textos' }, [
            /* fundador: estrela dourada logo depois do e-mail (igual o selo de verificada das lojas); a coluna da direita fica so com a situacao */
            el('span', { class: 'adm-nome' }, [c.email, p.fundador === true ? el('span', { class: 'adm-fund', title: 'Fundador', 'aria-label': 'Fundador' }, [UI.iconeLinha('estrela')]) : null]),
            el('span', { class: 'adm-sub adm-so-cel', text: plano.nome + ' · ' + tipo + ' · ' + textoLojas(c, minhas.length) }),
            el('span', { class: 'adm-sub adm-so-pc', text: minhas.length ? minhas.map(function (l) { return l.nome; }).join(', ') : 'Nenhuma loja ainda' }),
            p.avisoPagamentoEm ? el('span', { class: 'adm-sub adm-aviso-txt', text: 'Avisou pagamento de ' + din(p.avisoValor || 0) + ' em ' + dataBR(p.avisoPagamentoEm) }) : null,
          ]),
        ]),
        el('span', { class: 'adm-c adm-so-pc', text: plano.nome + ' · ' + tipo }),
        el('span', { class: 'adm-c adm-so-pc', text: textoLojas(c, minhas.length) }),
        el('span', { class: 'adm-c-status' }, [
          el('span', { class: 'adm-selos-linha' }, [seloSituacao(sit)]),
          sit.data ? el('span', { class: 'adm-data adm-so-pc', text: sit.data }) : null,
        ]),
        el('span', { class: 'adm-seta', 'aria-hidden': 'true', text: '›' }),
      ]);
    }

    /* ============================================================
     * Aba: Contatos (quem deixou o WhatsApp na pagina de vendas)
     * ========================================================== */
    function abaContatos(s) {
      var leads = estado.leads;
      var pendentes = leads.filter(function (c) { return !c.atendidoEm; }).length;
      s.appendChild(cabeca('Contatos', 'Quem deixou o WhatsApp na página de vendas. ' + (pendentes ? plural(pendentes, 'para chamar', 'para chamar') + '.' : 'Nenhum para chamar.')));
      if (!estado.leadsOk) { s.appendChild(UI.erroCarregar('Não deu para carregar os contatos.', function () { desenhar(); })); return; }
      var chips = el('div', { class: 'adm-chips', role: 'group', 'aria-label': 'Filtrar contatos' });
      FILTROS_CONTATOS.forEach(function (f) {
        var qtd = leads.filter(function (c) { return filtroContato(f[0], c); }).length;
        chips.appendChild(chip(f[1], qtd, estado.filtro.contatos === f[0], function () { estado.filtro.contatos = f[0]; pintar(); }));
      });
      s.appendChild(chips);
      var visiveis = leads.filter(function (c) { return filtroContato(estado.filtro.contatos, c); });
      var lista = el('div', { class: 'adm-lista' });
      if (!visiveis.length) lista.appendChild(el('p', { class: 'adm-lista-vazia', text: estado.filtro.contatos === 'pendentes' ? 'Ninguém esperando. Tudo em dia.' : 'Nenhum contato aqui.' }));
      visiveis.forEach(function (c) { lista.appendChild(linhaContato(c)); });
      s.appendChild(lista);
    }
    function filtroContato(f, c) {
      if (f === 'pendentes') return !c.atendidoEm;
      if (f === 'chamados') return !!c.atendidoEm;
      return true;
    }
    function linhaContato(c) {
      var pendente = !c.atendidoEm;
      var link = R.linkWhatsapp(c.whatsapp, mensagemLead(c));
      var detalhes = [c.loja, c.cidade ? c.cidade + (c.uf ? '/' + c.uf : '') : '', c.whatsapp ? R.formatarTelefone(c.whatsapp) : '', c.origem === 'lista-espera' ? 'lista de espera' : (c.origem ? 'veio de: ' + c.origem : '')].filter(Boolean);
      var trava = { ocupado: false };
      function marcar(atendido) {
        return function (ev) {
          if (trava.ocupado) return;
          var soltar = UI.ocupar(ev.currentTarget, 'Salvando…');
          if (!soltar) return;
          trava.ocupado = true;
          store.atualizarLead(c.id, { atendidoEm: atendido ? new Date().toISOString() : '' }).then(function () {
            UI.avisar(atendido ? 'Contato marcado como atendido' : 'Contato voltou para lista de chamar');
            /* a lista nova troca a linha; se nao vier, o botao volta (nao fica girando para sempre) */
            desenhar().then(function (ok) { if (!ok) { trava.ocupado = false; soltar(); } });
          }).catch(function (e) { trava.ocupado = false; soltar(); UI.avisar(erroTexto(e, 'Não deu agora.')); });
        };
      }
      return el('div', { class: 'adm-contato' + (pendente ? '' : ' feito') }, [
        el('div', { class: 'adm-textos' }, [
          el('div', { class: 'adm-contato-topo' }, [
            el('span', { class: 'adm-nome', text: c.nome || 'Sem nome' }),
            el('span', { class: 'adm-data', text: dataBR(c.criadoEm) + ' ' + horaBR(c.criadoEm) }),
          ]),
          detalhes.length ? el('span', { class: 'adm-sub', text: detalhes.join(' · ') }) : null,
          pendente ? null : el('span', { class: 'adm-sub adm-ok-txt' }, [UI.iconeLinha('check'), 'Chamado em ' + dataBR(c.atendidoEm)]),
        ]),
        el('div', { class: 'adm-contato-acoes' }, [
          link ? el('a', { class: 'btn btn-whats btn-pequeno', href: link, target: '_blank', rel: 'noopener' }, [UI.icone('zap'), 'Chamar'])
            : el('button', { class: 'btn btn-whats btn-pequeno', type: 'button', disabled: true, title: 'Contato sem WhatsApp' }, [UI.icone('zap'), 'Chamar']),
          pendente ? el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: marcar(true) }, [UI.iconeLinha('check'), 'Já chamei'])
            : el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', title: 'Volta para lista de quem falta chamar', text: 'Desmarcar', onclick: marcar(false) }),
        ]),
      ]);
    }

    /* ============================================================
     * Aba: Ferramentas
     * ========================================================== */
    function abaFerramentas(s) {
      s.appendChild(cabeca('Ferramentas', 'Manutenção, planilhas e informações do sistema.'));
      var cards = [];
      cards.push(ferramenta('texto', 'Exportar lojas', 'Planilha com ' + plural(estado.lojas.length, 'loja', 'lojas') + ': dono, WhatsApp, plano, vencimento e selo. Abre no Excel.',
        el('button', { class: 'btn btn-fantasma', type: 'button', text: 'Baixar planilha', onclick: exportarLojas })));
      cards.push(ferramenta('escudo', 'Dados de uma pessoa (LGPD)', 'Alguém pediu para ver ou apagar os próprios dados? Busque pelo WhatsApp em todos os pedidos, resumos e contatos. A lei dá até 15 dias para responder.',
        el('button', { class: 'btn btn-fantasma', type: 'button', onclick: abrirTitular }, [UI.iconeLinha('busca'), 'Buscar pelo WhatsApp'])));
      cards.push(ferramenta('texto', 'Exportar contas', 'Planilha com ' + plural(estado.contas.length, 'conta', 'contas') + ': plano, cobrança, vencimento, fundador e lojas de cada uma.',
        el('button', { class: 'btn btn-fantasma', type: 'button', text: 'Baixar planilha', disabled: !estado.contasOk, onclick: exportarContas })));
      if (!D.modoDemo && store.reconstruirVitrine) {
        var btnVitrine = el('button', { class: 'btn btn-fantasma', type: 'button', title: 'Refaz o resumo leve de todas as lojas (hub e cidades)', text: 'Reconstruir', onclick: function () {
          if (btnVitrine.disabled) return;
          btnVitrine.disabled = true; btnVitrine.textContent = 'Refazendo…';
          store.reconstruirVitrine().then(function (n) { UI.avisar('Vitrine refeita: ' + n + ' lojas.'); }).catch(function (e) { UI.avisar(D.erroAmigavel(e, 'Não deu.')); })
            .then(function () { btnVitrine.disabled = false; btnVitrine.textContent = 'Reconstruir'; });
        } });
        cards.push(ferramenta('atualizar', 'Reconstruir vitrine', 'Refaz o resumo leve de todas as lojas, que a página das cidades usa. Use se alguma loja aparecer errada lá.', btnVitrine));
      }
      if (D.modoDemo) {
        cards.push(ferramenta('lixeira', 'Zerar demonstração', 'Apaga tudo deste navegador e volta aos dados de exemplo.', el('button', { class: 'btn btn-erro', type: 'button', text: 'Zerar demonstração', onclick: function () {
          UI.perguntar('Apagar tudo e voltar aos dados de exemplo? Só vale neste navegador.', { sim: 'Zerar', perigo: true }).then(function (sim) { if (sim) store.zerarDemo().then(function () { UI.avisar('Demonstração zerada'); }); });
        } })));
      }
      var an = (window.LIGEIRO_CONFIG || {}).analytics || {};
      cards.push(ferramenta('vendas', 'Visitas do site', an.cloudflareToken || an.automatico
        ? 'Já estão sendo contadas, de graça e sem cookie: quantas pessoas entraram, de onde vieram e quais páginas abriram. Veja no Cloudflare, em Web Analytics.'
        : 'Cole o token do Cloudflare Web Analytics em config.js (analytics.cloudflareToken) e as visitas de cada página aparecem no painel do Cloudflare, de graça e sem cookie.',
      el('a', { class: 'btn btn-fantasma', href: 'https://dash.cloudflare.com/?to=/:account/web-analytics', target: '_blank', rel: 'noopener', text: 'Abrir o Cloudflare' })));
      cards.push(ferramenta('dinheiro', 'Preços em vigor', null, null, tabelaPrecos()));
      var src = (document.querySelector('script[src*="/admin.js"]') || {}).src || '';
      var tag = (src.match(/\?v=([0-9a-z]+)/i) || [])[1] || 'sem número';
      cards.push(ferramenta('site', 'Versão do site', 'Versão ' + tag + '. ' + (D.modoDemo ? 'Modo demonstração: os dados ficam só neste navegador.' : 'Modo nuvem: dados no Firebase, iguais em todo aparelho.'),
        el('button', { class: 'btn btn-fantasma', type: 'button', text: 'Recarregar o site', onclick: function () { location.reload(); } })));
      s.appendChild(el('div', { class: 'adm-ferramentas' }, cards));
    }

    /* ---------- LGPD: ver e apagar os dados de uma pessoa ---------- */
    /* quanto a busca custa no banco gratis: a lista das lojas e a busca pelo telefone em cada uma (2 por loja), ate 1 por
       dia de vida de cada loja (os relatorios do dia) e os contatos. Os pedidos da pessoa somam por cima */
    function custoTitular() {
      var agora = Date.now();
      var n = 0;
      (estado.lojas || []).forEach(function (l) {
        var criada = new Date(l.criadoEm || 0).getTime() || agora;
        n += 2 + Math.max(0, Math.ceil((agora - criada) / 864e5));
      });
      return n + (estado.leads || []).length;
    }
    function abrirTitular() {
      var campo = el('input', { id: 'titularTel', type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '(13) 99999-9999' });
      var situacao = el('p', { class: 'titular-situacao', 'aria-live': 'polite', text: '' });
      var resultado = el('div', { class: 'titular-resultado' });
      var btn = el('button', { class: 'btn btn-principal', type: 'button' }, [UI.iconeLinha('busca'), 'Buscar']);
      function buscar() {
        var tel = String(campo.value || '').replace(/\D/g, '');
        if (tel.length < 10) { situacao.textContent = 'Digite o WhatsApp com DDD.'; campo.focus(); return; }
        btn.disabled = true; UI.limpar(resultado);
        situacao.textContent = 'Procurando…';
        store.dadosDoTitular(tel, function (i, n, nome) { situacao.textContent = 'Lendo a loja ' + i + ' de ' + n + (nome ? ': ' + nome : '') + '…'; })
          .then(function (achados) { btn.disabled = false; situacao.textContent = ''; mostrarTitular(achados, resultado); })
          .catch(function (e) { btn.disabled = false; situacao.textContent = D.erroAmigavel(e, 'Não deu para buscar agora.'); });
      }
      btn.onclick = buscar;
      campo.addEventListener('keydown', function (e) { if (e.key === 'Enter') buscar(); });
      UI.abrirModal({ titulo: 'Dados de uma pessoa', corpo: el('div', { class: 'titular' }, [
        el('div', { class: 'titular-aviso' }, [
          el('span', { class: 'adm-ico', 'aria-hidden': 'true' }, [UI.iconeTraco('escudo')]),
          el('div', { class: 'adm-atencao-texto' }, [el('b', { text: 'Confira que é a própria pessoa' }), el('span', { text: 'Peça que ela mande a mensagem do mesmo WhatsApp que usou nos pedidos. A lei dá até 15 dias para responder.' })]),
        ]),
        el('label', { class: 'titular-rotulo', for: 'titularTel', text: 'WhatsApp da pessoa' }),
        el('div', { class: 'titular-busca' }, [campo, btn]),
        D.modoDemo ? null : el('p', { class: 'titular-nota', text: 'A busca lê só os pedidos com esse WhatsApp, os relatórios de cada dia e os contatos: custa perto de ' + custoTitular().toLocaleString('pt-BR') + ' leituras do banco (o plano grátis dá 50 mil por dia).' }),
        situacao,
        resultado,
      ]) });
      setTimeout(function () { try { campo.focus(); } catch (_) { /* ignora */ } }, 80);
    }
    function linhaTitular(ico, titulo, detalhe) {
      return el('div', { class: 'adm-atencao-linha' }, [
        el('span', { class: 'adm-ico', 'aria-hidden': 'true' }, [UI.iconeTraco(ico)]),
        el('div', { class: 'adm-atencao-texto' }, [el('b', { text: titulo }), el('span', { text: detalhe })]),
      ]);
    }
    function mostrarTitular(a, caixa) {
      UI.limpar(caixa);
      var nada = !a.pedidos.length && !a.resumos.length && !a.leads.length;
      if (nada) {
        caixa.appendChild(el('div', { class: 'adm-lista' }, [el('div', { class: 'adm-tudo-ok' }, [
          el('span', { class: 'adm-ico', 'aria-hidden': 'true' }, [UI.iconeTraco('check')]),
          el('div', { class: 'adm-atencao-texto' }, [el('b', { text: 'Nada com esse WhatsApp' }), el('span', { text: 'Responda à pessoa que não há dados dela no Ligeiro.' })]),
        ])]));
        caixa.appendChild(el('p', { class: 'titular-nota', text: 'Li ' + plural(a.lidos, 'registro', 'registros') + ' em todas as lojas.' }));
        return;
      }
      var kpi = function (rotulo, n) { return el('div', { class: 'adm-kpi' }, [el('span', { class: 'adm-kpi-rotulo', text: rotulo }), el('span', { class: 'adm-kpi-valor', text: String(n) })]); };
      caixa.appendChild(el('div', { class: 'adm-kpis titular-kpis' }, [kpi('Pedidos', a.pedidos.length), kpi('Relatórios', a.resumos.length), kpi('Contatos', a.leads.length)]));
      var lista = el('div', { class: 'adm-lista' });
      a.pedidos.slice(0, 30).forEach(function (p) {
        lista.appendChild(linhaTitular('recibo', p.lojaNome + ', senha ' + (p.senha || '?'), dataBR(p.criadoEm) + ', ' + (p.cliente.nome || 'sem nome') + ', ' + R.dinheiro(p.total || 0)));
      });
      if (a.pedidos.length > 30) lista.appendChild(linhaTitular('recibo', 'E mais ' + plural(a.pedidos.length - 30, 'pedido', 'pedidos'), 'Todos vão no arquivo.'));
      a.resumos.slice(0, 10).forEach(function (r) { lista.appendChild(linhaTitular('vendas', 'Relatório: ' + r.lojaNome, dataBR(r.dia + 'T12:00:00') + ', na lista de clientes do dia')); });
      a.leads.forEach(function (l) { lista.appendChild(linhaTitular('telefone', 'Fale com a gente', dataBR(l.criadoEm) + ', ' + (l.nome || 'sem nome'))); });
      caixa.appendChild(lista);
      caixa.appendChild(el('p', { class: 'titular-nota', text: 'Li ' + plural(a.lidos, 'registro', 'registros') + ' em todas as lojas.' }));
      caixa.appendChild(el('div', { class: 'adm-contato-acoes titular-acoes' }, [
        el('button', { class: 'btn btn-fantasma', type: 'button', onclick: function () { baixarTitular(a); } }, [UI.iconeLinha('texto'), 'Baixar os dados']),
        el('button', { class: 'btn btn-erro', type: 'button', onclick: function () { apagarTitular(a); } }, [UI.iconeLinha('lixeira'), 'Apagar os dados']),
      ]));
    }
    /* o arquivo que vai para a pessoa: so o que e dela (os outros clientes dos resumos ficam de fora) */
    function baixarTitular(a) {
      var copia = { sobre: 'Dados guardados no Ligeiro sobre o WhatsApp ' + R.formatarTelefone(a.telefone) + ', consultados em ' + dataBR(a.consultadoEm) + ' ' + horaBR(a.consultadoEm) + '.',
        pedidos: a.pedidos, relatorioDasLojas: a.resumos.map(function (r) { return { loja: r.lojaNome, dia: r.dia, registros: r.registros }; }), contatos: a.leads,
        guardadoNoAparelho: 'Nome, telefone e endereço do último pedido também ficam no próprio celular da pessoa, e ela pode apagar em Meus pedidos.' };
      try {
        var url = URL.createObjectURL(new Blob([JSON.stringify(copia, null, 2)], { type: 'application/json;charset=utf-8' }));
        var nome = 'dados-' + a.telefone + '-' + R.diaLocal() + '.json';
        var link = el('a', { href: url, download: nome, style: { display: 'none' } });
        document.body.appendChild(link); link.click();
        setTimeout(function () { URL.revokeObjectURL(url); if (link.parentNode) link.parentNode.removeChild(link); }, 2000);
        UI.avisar('Arquivo baixado: ' + nome + '. Mande para a pessoa pelo WhatsApp dela.');
      } catch (_) { UI.avisar('Não deu para gerar o arquivo neste navegador.'); }
    }
    function apagarTitular(a) {
      var texto = 'Apagar nome, telefone, endereço e observações (do pedido e dos itens) de ' + plural(a.pedidos.length, 'pedido', 'pedidos') + ', tirar a pessoa de ' + plural(a.resumos.length, 'dia', 'dias') +
        ' do relatório e apagar ' + plural(a.leads.length, 'contato', 'contatos') + '? Os valores das vendas das lojas continuam. Não dá para desfazer: se a pessoa pediu uma cópia, baixe o arquivo antes.';
      UI.perguntar(texto, { titulo: 'Apagar os dados desta pessoa?', sim: 'Apagar', perigo: true }).then(function (sim) {
        if (!sim) return;
        /* a pergunta fechou a janela: a espera fica no lugar dela ate o resultado chegar */
        UI.abrirModal({ titulo: 'Apagando…', corpo: UI.carregandoMascote('Apagando os dados…') });
        store.anonimizarTitular(a).then(function (r) {
          UI.abrirModal({ titulo: 'Dados apagados', corpo: el('div', { class: 'titular' }, [
            el('div', { class: 'adm-lista' }, [el('div', { class: 'adm-tudo-ok' }, [
              el('span', { class: 'adm-ico', 'aria-hidden': 'true' }, [UI.iconeTraco('check')]),
              el('div', { class: 'adm-atencao-texto' }, [el('b', { text: 'Pronto, tudo apagado' }), el('span', { text: plural(r.pedidos, 'pedido anonimizado', 'pedidos anonimizados') + ', ' +
                plural(r.resumos, 'relatório limpo', 'relatórios limpos') + ' e ' + plural(r.leads, 'contato apagado', 'contatos apagados') + '.' })]),
            ])]),
            el('p', { class: 'titular-nota', text: 'Avise a pessoa que foi feito e guarde a conversa como registro do pedido.' }),
          ]) });
        }).catch(function (e) { UI.fecharModal(); UI.avisar(D.erroAmigavel(e, 'Não deu para apagar agora. Tente de novo.')); });
      });
    }

    function ferramenta(icone, titulo, texto, botao, extra) {
      return el('div', { class: 'adm-ferramenta' }, [
        el('div', { class: 'adm-ferramenta-topo' }, [el('span', { class: 'adm-ico', 'aria-hidden': 'true' }, [UI.iconeTraco(icone)]), el('b', { text: titulo })]),
        texto ? el('p', { text: texto }) : null,
        extra || null,
        botao ? el('div', { class: 'adm-ferramenta-pe' }, botao) : null,
      ]);
    }

    function tabelaPrecos() {
      var celulas = [
        el('span', { class: 'adm-pc-cab', text: 'Plano' }),
        el('span', { class: 'adm-pc-cab adm-pc-num', text: 'Por mês' }),
        el('span', { class: 'adm-pc-cab adm-pc-num', text: 'Por ano' }),
      ];
      R.planos().forEach(function (p) {
        celulas.push(el('span', { class: 'adm-pc-nome', text: p.nome }));
        celulas.push(el('span', { class: 'adm-pc-num', text: R.dinheiro(p.mensal) }));
        celulas.push(el('span', { class: 'adm-pc-num', text: p.anual > 0 ? R.dinheiro(p.anual) : 'não tem' }));
        if (p.fundador) celulas.push(el('span', { class: 'adm-pc-fund' }, [UI.iconeLinha('estrela'), 'Fundador: ' + R.dinheiro(p.fundador.mensal) + ' por mês' + (p.fundador.anual > 0 && p.anual > 0 ? ', ' + R.dinheiro(p.fundador.anual) + ' por ano' : '')]));
      });
      var dias = ((window.LIGEIRO_CONFIG || {}).precos || {}).diasGratis || 7;
      return el('div', { class: 'adm-precos-caixa' }, [
        el('div', { class: 'adm-precos' }, celulas),
        el('p', { class: 'adm-precos-nota', text: 'Período grátis: ' + plural(dias, 'dia', 'dias') + '. Vagas de fundador livres: ' + R.vagasFundador() + '.' }),
      ]);
    }

    function exportarLojas() {
      var linhas = [['slug', 'nome', 'cidade', 'uf', 'tipo', 'dono', 'whatsapp', 'status', 'pagoAte', 'verificada', 'ativa', 'criadoEm']];
      estado.lojas.forEach(function (l) {
        var p = l.plano || {};
        linhas.push([l.slug, l.nome, l.cidade, l.uf, l.tipo, l.donoEmail || '', l.whatsapp ? R.formatarTelefone(l.whatsapp) : '', p.status || '', dataBR(p.pagoAte), l.verificada === true ? 'sim' : 'não', l.ativa === false ? 'não' : 'sim', dataBR(l.criadoEm)]);
      });
      baixarCsv('ligeiro-lojas-' + R.diaLocal() + '.csv', linhas);
    }
    function exportarContas() {
      var linhas = [['email', 'plano', 'tipo', 'status', 'pagoAte', 'fundador', 'ultimoPagamentoEm', 'lojas']];
      estado.contas.forEach(function (c) {
        var p = c.plano || {};
        linhas.push([c.email, R.planoPorId(p.planoId || 'uma').nome, p.tipo || 'mensal', p.status || 'teste', dataBR(p.pagoAte), p.fundador === true ? 'sim' : 'não', dataBR(p.ultimoPagamentoEm), lojasDaConta(c.email).map(function (l) { return l.nome; }).join(', ')]);
      });
      baixarCsv('ligeiro-contas-' + R.diaLocal() + '.csv', linhas);
    }

    /* ============================================================
     * Fichas (modal): loja e conta
     * ========================================================== */

    /* Trava por loja ou por conta (nao por ficha): fechar e abrir a ficha de novo no meio da gravacao continua travado.
       So solta depois que os dados frescos chegam, deu certo ou nao: tocar de novo com dados velhos na tela poderia
       somar dias ou contar a vaga de fundador duas vezes. */
    function travaDe(chave) {
      estado.travas = estado.travas || {};
      return estado.travas[chave] || (estado.travas[chave] = { ocupado: false, voando: false });
    }
    /* Atualizar deu certo: solta as travas que nao tem gravacao no ar */
    function soltarTravasParadas() {
      Object.keys(estado.travas || {}).forEach(function (k) { if (!estado.travas[k].voando) estado.travas[k].ocupado = false; });
    }
    /* depois de uma acao (deu certo ou nao): busca os dados de novo; so com eles solta a trava e reabre a ficha */
    function concluir(marca, trava) {
      desenhar().then(function (ok) {
        if (ok) { if (trava) trava.ocupado = false; reabrir(marca); }
        /* sem dados frescos (a trava fica ate o Atualizar dar certo) ou a ficha nao voltou (loja sumiu da lista): fecha a
           ficha velha ou a espera, que nao ficam paradas na tela */
        if (marca && marca === estado.ficha) { estado.ficha = null; UI.fecharModal(); }
      });
    }
    function reabrir(marca) {
      if (!vivo || !marca || marca !== estado.ficha) return;
      if (marca.tipo === 'loja') abrirLoja(marca.slug);
      else abrirConta(marca.email);
    }
    /* toque com a ficha ainda gravando (ou esperando os dados novos): avisa em vez de ignorar calado */
    function avisarOcupado(trava) { UI.avisar(trava.voando ? 'Salvando, espere um instante…' : 'Buscando os dados novos. Se demorar, toque em Atualizar.'); }
    /* acao simples de uma ficha: trava o toque duplo, avisa e reabre a ficha atualizada.
       textoOk pode ser uma funcao (o texto depende do que o banco devolveu, como a data nova do Pagou).
       botao: o que foi tocado na ficha; ele gira com o texto de espera e a ficha fica desligada ate ser redesenhada.
       Sem botao, a pergunta ja fechou a ficha: a espera aparece numa janela ate a ficha voltar (ou fechar) */
    function executar(trava, marca, fazer, textoOk, botao) {
      if (trava.ocupado) { avisarOcupado(trava); if (!botao) reabrir(marca); return; }
      if (botao) {
        if (botao.tagName === 'SELECT') UI.avisar('Salvando…'); /* select nao gira: o texto vai no aviso */
        else if (!UI.ocupar(botao, 'Salvando…')) return;
        var ficha = botao.closest ? botao.closest('.adm-ficha') : null;
        if (ficha) {
          ficha.setAttribute('aria-busy', 'true');
          [].forEach.call(ficha.querySelectorAll('button, select'), function (x) { x.disabled = true; });
        }
      } else UI.abrirModal({ titulo: 'Salvando…', corpo: UI.carregandoMascote('Salvando…') });
      trava.ocupado = true;
      trava.voando = true;
      /* internet caiu no meio: o banco guarda a mudanca e manda sozinho quando a conexao volta. Passou de 8 s, diz isso
         (antes a espera ficava girando sem explicar) */
      var lento = setTimeout(function () {
        if (!trava.voando) return;
        var texto = (navigator.onLine === false ? 'Este aparelho está sem internet.' : 'A internet está lenta.') + ' A mudança está guardada e vai sozinha quando a conexão voltar. Pode esperar aqui.';
        var corpo = !botao && document.querySelector('#modalCaixa .modal-corpo');
        if (corpo) { UI.limpar(corpo); corpo.appendChild(UI.carregandoMascote(texto)); } else UI.avisar(texto);
      }, 8000);
      Promise.resolve().then(fazer).then(function (r) {
        clearTimeout(lento);
        trava.voando = false;
        var texto = typeof textoOk === 'function' ? textoOk(r) : textoOk;
        if (texto) UI.avisar(texto);
        concluir(marca, trava);
      }, function (e) {
        clearTimeout(lento);
        trava.voando = false;
        UI.avisar(erroTexto(e, 'Não deu agora. Tente de novo.'));
        concluir(marca, trava);
      });
    }

    /* ============================================================
     * Amostra: loja montada pelo Ligeiro (na conta do Ligeiro) para apresentar a um dono que ainda nao fechou.
     * O site mostra a faixa AMOSTRA e nao deixa o pedido sair. Daqui: colar o cardapio pronto e, quando o dono
     * fechar, entregar a loja para o e-mail do Google dele (a faixa some e os dias gratis comecam no dia).
     * ========================================================== */
    /* loja que o Ligeiro montou na propria conta para o cliente, sem ser amostra (18/11/2026, a Cris Modas): ja recebe
       pedidos, e o mesmo botao passa para o e-mail do dono. A loja oficial do Ligeiro (Dom Conizza) fica de fora */
    function feitaPeloLigeiro(l) { return l.amostra !== true && R.ehDoLigeiro({ donoEmail: l.donoEmail || '' }) && !UI.ehOficial(l.slug); }
    function blocoAmostra(l, marca, trava) {
      var amostra = l.amostra === true;
      return el('div', { class: 'adm-caixa adm-amostra' }, [
        el('div', { class: 'adm-textos' }, [
          el('b', { text: amostra ? 'Esta loja é uma amostra' : 'Esta loja está na conta do Ligeiro' }),
          el('span', { class: 'muted', text: amostra ? 'Mande o link para o dono ver. O site mostra a faixa AMOSTRA e o pedido não sai. Quando ele fechar, entregue a loja para o e-mail do Google dele.'
            : 'Ela já recebe pedidos. Quando o dono mandar o e-mail do Google dele, entregue a loja: ela passa para a conta dele, com o mesmo link.' }),
        ]),
        el('div', { class: 'adm-amostra-botoes' }, [
          el('button', { class: 'btn btn-fantasma', type: 'button', onclick: function () { colarCardapio(l, marca, trava); } }, [UI.iconeLinha(R.catalogo(l).iconeCatalogo), 'Colar ' + R.catalogo(l).nome]),
          el('button', { class: 'btn btn-principal', type: 'button', onclick: function () { entregarAmostra(l, marca, trava); } }, [UI.iconeLinha('presente'), amostra ? 'Entregar ao cliente' : 'Entregar ao dono']),
        ]),
      ]);
    }

    /* cardapio colado (o texto que o Ligeiro prepara): confere tudo antes de gravar e devolve so os campos do cardapio */
    function lerCardapioColado(texto) {
      var lim = (window.LIGEIRO_CONFIG || {}).limites || { categorias: 20, itens: 300, grupos: 30, opcoes: 30 };
      var x;
      try { x = JSON.parse(String(texto || '').trim()); } catch (_) { throw new Error('O texto colado não é um cardápio nem um catálogo. Copie de novo o texto inteiro que o Ligeiro mandou.'); }
      var ID = /^[a-z0-9][a-z0-9-]{0,39}$/i;
      var txt = function (v, max) { return typeof v === 'string' && v.trim().length > 0 && v.length <= max; };
      var preco = function (v) { return typeof v === 'number' && Math.floor(v) === v && v >= 0 && v <= 1000000; };
      if (!x || !Array.isArray(x.categorias) || !Array.isArray(x.produtos)) throw new Error('Faltam as categorias ou os itens no texto colado.');
      if (!x.categorias.length || x.categorias.length > lim.categorias) throw new Error('O texto precisa ter de 1 a ' + lim.categorias + ' categorias.');
      if (!x.produtos.length || x.produtos.length > lim.itens) throw new Error('O texto precisa ter de 1 a ' + lim.itens + ' itens.');
      var cats = {}, ids = {};
      var categorias = x.categorias.map(function (c) {
        if (!c || !ID.test(c.id) || cats[c.id] || !txt(c.nome, 40)) throw new Error('Categoria com problema: ' + JSON.stringify(c).slice(0, 60));
        cats[c.id] = true;
        return { id: c.id, nome: c.nome.trim(), emoji: typeof c.emoji === 'string' ? c.emoji.slice(0, 8) : '' };
      });
      var produtos = x.produtos.map(function (p, i) {
        if (!p || !ID.test(p.id) || ids[p.id] || !cats[p.categoria] || !txt(p.nome, 80) || !preco(p.preco)) throw new Error('Item com problema: ' + JSON.stringify(p).slice(0, 60));
        ids[p.id] = true;
        var item = { id: p.id, categoria: p.categoria, nome: p.nome.trim(), descricao: typeof p.descricao === 'string' ? p.descricao.trim().slice(0, 300) : '', preco: p.preco,
          emoji: typeof p.emoji === 'string' ? p.emoji.slice(0, 8) : '', ingredientes: Array.isArray(p.ingredientes) ? p.ingredientes.filter(function (s) { return txt(s, 40); }).slice(0, 20) : [], ativo: true, ordem: i };
        /* comercio: o item ja pode vir com o estoque ligado (as quantidades o dono acerta no painel) e sem os tamanhos que
           ele nao tem (conferidos com o tamanho da categoria la embaixo) */
        if (p.controlaEstoque === true) item.controlaEstoque = true;
        if (Array.isArray(p.tamanhosFora)) item.tamanhosFora = p.tamanhosFora.filter(function (x) { return typeof x === 'string' && ID.test(x); }).slice(0, 30);
        return item;
      });
      var grupos = {}, gx = x.grupos && typeof x.grupos === 'object' ? x.grupos : {};
      if (Object.keys(gx).length > lim.grupos) throw new Error('Grupos de opções demais: o limite é ' + lim.grupos + '.');
      Object.keys(gx).forEach(function (k) {
        var g = gx[k];
        if (!ID.test(k) || !g || !txt(g.titulo, 60) || (g.tipo !== 'unico' && g.tipo !== 'varios') || !Array.isArray(g.opcoes) || !g.opcoes.length || g.opcoes.length > lim.opcoes) throw new Error('Grupo de opções com problema: ' + k);
        var vistos = {};
        grupos[k] = { titulo: g.titulo.trim(), tipo: g.tipo, opcoes: g.opcoes.map(function (o) {
          if (!o || !ID.test(o.id) || vistos[o.id] || !txt(o.nome, 60) || !preco(o.preco || 0)) throw new Error('Opção com problema no grupo ' + k + ': ' + JSON.stringify(o).slice(0, 50));
          vistos[o.id] = true;
          var op = { id: o.id, nome: o.nome.trim(), preco: o.preco || 0, ativo: true };
          if (o.padrao === true) op.padrao = true;
          if (typeof o.descricao === 'string' && o.descricao.trim()) op.descricao = o.descricao.trim().slice(0, 80);
          return op;
        }) };
        if (g.tipo === 'varios' && typeof g.max === 'number' && g.max >= 1) grupos[k].max = Math.min(Math.floor(g.max), grupos[k].opcoes.length);
      });
      var porCategoria = {};
      categorias.forEach(function (c) {
        var lista = x.gruposPorCategoria && Array.isArray(x.gruposPorCategoria[c.id]) ? x.gruposPorCategoria[c.id] : [];
        lista.forEach(function (g) { if (!grupos[g]) throw new Error('A categoria ' + c.nome + ' usa um grupo que não existe: ' + g); });
        /* a mesma regra do painel: o site guarda uma escolha "Escolhe so um" por item (com duas, a segunda apagava a
           primeira e o item nao fechava no pedido) */
        if (lista.filter(function (g) { return grupos[g].tipo === 'unico'; }).length > 1) throw new Error('A categoria ' + c.nome + ' tem mais de um grupo "Escolhe só um". Deixe um só e troque os outros para "Pode escolher vários" com máximo 1.');
        porCategoria[c.id] = lista.slice();
      });
      /* tamanho que o item "nao tem" tem que existir no tamanho da categoria dele; sobrou nada, sai o campo */
      produtos.forEach(function (it) {
        if (!it.tamanhosFora) return;
        var g = (porCategoria[it.categoria] || []).map(function (k) { return grupos[k]; }).filter(function (x) { return x && x.tipo === 'unico'; })[0];
        var ids = g ? g.opcoes.map(function (o) { return o.id; }) : [];
        it.tamanhosFora = it.tamanhosFora.filter(function (x) { return ids.indexOf(x) >= 0; });
        if (!it.tamanhosFora.length) delete it.tamanhosFora;
      });
      return { categorias: categorias, produtos: produtos, grupos: grupos, gruposPorCategoria: porCategoria };
    }

    function colarCardapio(l, marca, trava) {
      var nomeCat = R.catalogo(l).nome;
      var campo = el('textarea', { rows: 8, placeholder: 'Cole aqui o texto do ' + nomeCat + ' que o Ligeiro preparou', spellcheck: 'false', style: { width: '100%', fontFamily: 'monospace', fontSize: '13px' } });
      var erro = el('div', { class: 'msg-erro', role: 'alert', hidden: true });
      UI.abrirModal({ titulo: 'Colar ' + nomeCat, corpo: el('div', { class: 'pilha' }, [
        el('p', { class: 'muted', text: 'Troca as categorias, os itens e as opções de ' + l.nome + ' pelo ' + nomeCat + ' colado. Fotos, logo e cores continuam como estão (as fotos dos itens entram pelo painel).' }),
        campo, erro,
      ]), rodape: [el('button', { class: 'btn btn-principal btn-largo', type: 'button', text: 'Conferir e trocar', onclick: function () {
        var novo;
        try { novo = lerCardapioColado(campo.value); } catch (e) { erro.textContent = e.message; erro.hidden = false; return; }
        erro.hidden = true;
        var grupos = Object.keys(novo.grupos).length;
        UI.perguntar('Trocar o ' + nomeCat + ' de ' + l.nome + ' por ' + novo.categorias.length + (novo.categorias.length === 1 ? ' categoria, ' : ' categorias, ') + novo.produtos.length + (novo.produtos.length === 1 ? ' item' : ' itens') + (grupos ? ' e ' + grupos + (grupos === 1 ? ' grupo de opções' : ' grupos de opções') : '') + '? O cardápio de agora sai.', { titulo: 'Trocar o cardápio?', sim: 'Trocar' }).then(function (sim) {
          if (!sim) { reabrir(marca); return; }
          executar(trava, marca, function () { return store.salvarLoja(Object.assign({ slug: l.slug }, novo)); }, R.catalogo(l).Nome + ' de ' + l.nome + ' trocado');
        });
      } })] });
      setTimeout(function () { campo.focus(); }, 60);
    }

    function entregarAmostra(l, marca, trava) {
      if (trava.ocupado) { avisarOcupado(trava); return; }
      var email = el('input', { type: 'email', maxlength: 80, placeholder: 'email.do.dono@gmail.com', autocomplete: 'off', inputmode: 'email' });
      var erro = el('div', { class: 'msg-erro', role: 'alert', hidden: true });
      var passos = el('ul', { class: 'termos-resumo' }, [
        'A loja passa para a conta do Google deste e-mail, com ' + R.catalogo(l).nome + ', fotos e link iguais.',
        l.amostra === true ? 'A faixa AMOSTRA some na hora e os pedidos passam a sair.' : 'A loja continua no ar e recebendo pedidos.',
        'Os ' + ((((window.LIGEIRO_CONFIG || {}).precos || {}).diasGratis) || 7) + ' dias grátis começam hoje.',
        'Ele entra no painel com o Google e conecta o Mercado Pago dele.',
      ].map(function (t) { return el('li', { text: t }); }));
      UI.abrirModal({ titulo: 'Entregar ' + l.nome, corpo: el('div', { class: 'pilha' }, [
        D.modoDemo ? null : el('div', { class: 'campo' }, [el('label', { text: 'E-mail do Google do dono' }), email]),
        erro, passos,
      ]), rodape: [el('button', { class: 'btn btn-principal btn-largo', type: 'button', text: 'Entregar a loja', onclick: function () {
        var e = D.modoDemo ? 'dono@demonstracao.com' : email.value.trim().toLowerCase();
        if (!D.modoDemo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { erro.textContent = 'Confira o e-mail do dono.'; erro.hidden = false; return; }
        erro.hidden = true;
        executar(trava, marca, function () { return store.entregarAmostra(l.slug, e); }, function () { return l.nome + ' entregue' + (D.modoDemo ? '' : ' para ' + e) + '. Mande o link do painel para ele.'; });
      } })] });
      setTimeout(function () { if (!D.modoDemo) email.focus(); }, 60);
    }

    /* Excluir de vez: so loja desativada, e so depois de digitar o endereco dela (nao tem volta) */
    function excluirDeVez(l, marca, trava) {
      if (trava.ocupado) { avisarOcupado(trava); return; }
      var campo = el('input', { id: 'admExcluirSlug', type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: l.slug, maxlength: 60 });
      var erro = el('div', { class: 'msg-erro', role: 'alert', hidden: true });
      var cancelar = el('button', { class: 'btn btn-fantasma', type: 'button', style: { flex: '1' }, text: 'Voltar', onclick: function () { UI.fecharModal(); reabrir(marca); } });
      var botao = el('button', { class: 'btn btn-erro', type: 'button', style: { flex: '1' }, disabled: true, text: 'Excluir de vez' });
      campo.addEventListener('input', function () { botao.disabled = campo.value.trim().toLowerCase() !== l.slug; });
      botao.addEventListener('click', function () {
        if (botao.disabled) return;
        var soltar = UI.ocupar(botao, 'Excluindo…');
        if (!soltar) return;
        trava.ocupado = true;
        erro.hidden = true;
        Promise.resolve().then(function () { return store.apagarLojaDeVez(l.slug); }).then(function () {
          trava.ocupado = false;
          estado.ficha = null;
          UI.fecharModal();
          UI.avisar(l.nome + ' excluída de vez');
          /* sai da lista aqui mesmo, sem ler o banco de novo (recarregar a Central custa uma leitura de cada loja, conta, contato...) */
          estado.lojas = (estado.lojas || []).filter(function (x) { return x.slug !== l.slug; });
          sincronizarCapacidade();
          pintar();
        }, function (e) {
          trava.ocupado = false;
          soltar();
          erro.textContent = erroTexto(e, 'Não deu para excluir agora. Tente de novo.');
          erro.hidden = false;
        });
      });
      UI.abrirModal({ titulo: 'Excluir ' + l.nome + '?', corpo: el('div', { class: 'pilha' }, [
        el('p', { text: 'Isso apaga a loja do Ligeiro para sempre: o ' + R.catalogo(l).nome + ', as fotos, o histórico de pedidos e o endereço ' + l.slug + '. Não dá para desfazer.' }),
        el('p', { class: 'muted', text: 'Só para tirar do site? Deixe como está: ela já está desativada e dá para reativar.' }),
        el('div', { class: 'campo' }, [el('label', { for: 'admExcluirSlug', text: 'Para confirmar, digite o endereço da loja' }), el('p', { class: 'ajuda', text: 'É o nome que aparece no link: ' + l.slug + '.' }), campo]),
        erro,
      ]), rodape: [cancelar, botao] });
    }

    function abrirLoja(slug) {
      var l = acharLoja(slug);
      if (!l) { UI.avisar('Loja não encontrada. Toque em Atualizar.'); return; }
      var marca = estado.ficha = { tipo: 'loja', slug: slug };
      var trava = travaDe('loja:' + slug);
      var plano = l.plano || { status: 'teste' };
      var a = R.assinatura(l);
      var sit = situacao(a, l);
      var linkLoja = UI.linkDaLoja(l);
      var corpo = el('div', { class: 'adm-ficha' });

      corpo.appendChild(el('div', { class: 'adm-selos' }, [
        seloSituacao(sit), l.verificada === true ? el('span', { class: 'selo adm-selo' }, [UI.iconeLinha('check'), 'Verificada']) : null,
        sit.data ? el('span', { class: 'adm-data', text: sit.data }) : null,
      ]));
      corpo.appendChild(el('div', { class: 'adm-link' }, [
        el('div', { class: 'caixa-link' }, UI.pedacosDeLink(linkLoja)),
        el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: function () { UI.copiar(linkLoja).then(function () { UI.avisar('Link copiado'); }); } }, [UI.iconeLinha('copiar'), 'Copiar']),
      ]));
      if (!l.donoEmail && plano.avisoPagamentoEm) corpo.appendChild(alerta('Avisou pagamento de ' + din(plano.avisoValor || 0) + ' em ' + dataBR(plano.avisoPagamentoEm) + '. Confira no banco e confirme.'));

      if (l.amostra === true || feitaPeloLigeiro(l)) corpo.appendChild(blocoAmostra(l, marca, trava));

      corpo.appendChild(el('h3', { text: 'Dados' }));
      var cat = R.catalogo(l);
      corpo.appendChild(dados([
        ['WhatsApp', l.whatsapp ? R.formatarTelefone(l.whatsapp) : 'Não cadastrado'],
        ['Mercado Pago', l.mpAtivo ? 'Conectado' : 'Não conectado'],
        ['Dono (login)', l.donoEmail || 'Sem conta'],
        ['Cidade', cidadeUF(l)],
        ['Tipo', l.tipo || 'Não informado'],
        ['Criada em', dataBR(l.criadoEm) || 'Sem data'],
        ['CNPJ', l.cnpj ? R.formatarCnpj(l.cnpj) : 'Não informado'],
        ['Aberta agora', R.lojaAberta(l) ? 'Sim' : 'Não'],
        ['Verificada', l.verificada === true ? 'Sim' : 'Não'],
        [cat.Nome, plural(R.produtosAtivos(l).length, 'item ativo', 'itens ativos')],
        D.modoDemo ? ['Senha do painel', l.senhaPainel || 'Sem senha'] : ['Endereço', l.cidadeSlug + '/' + l.slug],
      ]));

      corpo.appendChild(el('h3', { text: 'Pedidos' }));
      var caixaPedidos = el('div', { class: 'adm-numeros' });
      corpo.appendChild(caixaPedidos);
      pedidosDaLoja(caixaPedidos, l.slug);

      corpo.appendChild(el('h3', { text: 'Ações' }));
      var zap = R.linkWhatsapp(l.whatsapp, 'Oi! Aqui é do Ligeiro.');
      corpo.appendChild(grade([
        el('a', { class: 'btn btn-fantasma', href: '#/' + l.cidadeSlug + '/' + l.slug, target: '_blank', rel: 'noopener' }, [UI.iconeLinha('olho'), 'Ver loja']),
        el('a', { class: 'btn btn-fantasma', href: '#/painel/' + l.slug, target: '_blank', rel: 'noopener' }, [UI.iconeLinha('lista'), 'Abrir painel']),
        zap ? el('a', { class: 'btn btn-whats', href: zap, target: '_blank', rel: 'noopener' }, [UI.icone('zap'), 'WhatsApp'])
          : el('button', { class: 'btn btn-whats', type: 'button', disabled: true, title: 'Loja sem WhatsApp cadastrado' }, [UI.icone('zap'), 'WhatsApp']),
        el('button', { class: 'btn btn-fantasma', type: 'button', title: 'Copia o link da loja e o do painel, para mandar para o dono', onclick: function () {
          var texto = l.nome + '\n' + R.catalogo(l).Nome + ': ' + UI.linkDaLoja(l) + '\nPainel: ' + UI.linkDoPainel(l) + (D.modoDemo ? ' (senha ' + (l.senhaPainel || '') + ')' : (l.donoEmail ? ' (login ' + l.donoEmail + ')' : ''));
          UI.copiar(texto).then(function () { UI.avisar('Links da loja e do painel copiados'); });
        } }, [UI.iconeLinha('copiar'), 'Copiar links']),
        el('button', { class: 'btn btn-fantasma', type: 'button', title: 'Selo verde ao lado do nome. Ligue depois de conferir que a loja existe (WhatsApp, endereço).', text: l.verificada === true ? 'Tirar selo' : 'Verificar', onclick: function (ev) {
          executar(trava, marca, function () { return store.salvarLoja({ slug: l.slug, verificada: l.verificada !== true }); }, l.verificada === true ? l.nome + ' sem o selo' : l.nome + ' verificada', ev.currentTarget);
        } }),
        l.ativa === false
          ? el('button', { class: 'btn btn-principal', type: 'button', text: 'Reativar loja', onclick: function (ev) {
            executar(trava, marca, function () { return store.salvarLoja({ slug: l.slug, ativa: true }); }, l.nome + ' voltou para o site', ev.currentTarget);
          } })
          : el('button', { class: 'btn btn-erro', type: 'button', text: 'Desativar', onclick: function () {
            if (trava.ocupado) { avisarOcupado(trava); return; }
            UI.perguntar('Desativar ' + l.nome + '? A loja sai do site e para de receber pedidos. Dá para reativar depois, aqui mesmo.', { titulo: 'Desativar loja?', sim: 'Desativar', perigo: true }).then(function (sim) {
              if (!sim) { reabrir(marca); return; }
              /* na nuvem excluirLoja so marca ativa: false; na demonstracao ela apagaria de vez, entao ali so desliga */
              executar(trava, marca, function () { return D.modoDemo ? store.salvarLoja({ slug: l.slug, ativa: false }) : store.excluirLoja(l.slug); }, l.nome + ' desativada');
            });
          } }),
      ]));

      if (!l.donoEmail) {
        /* loja sem conta: o plano mora nela mesma, e o admin libera direto aqui */
        corpo.appendChild(el('h3', { text: 'Plano desta loja' }));
        var rotulos = { teste: 'Teste grátis', ativo: 'Pagando', pausado: 'Pausado', cancelado: 'Cancelado' };
        var sel = el('select', { 'aria-label': 'Situação do plano' }, ['teste', 'ativo', 'pausado', 'cancelado'].map(function (v) { var o = el('option', { value: v, text: rotulos[v] }); if (plano.status === v) o.selected = true; return o; }));
        sel.addEventListener('change', function () {
          if (trava.ocupado) { sel.value = plano.status; avisarOcupado(trava); return; }
          var novo = sel.value;
          /* so os campos que mudam, sobre a loja lida agora (a ficha pode estar velha). Loja desativada continua
             desativada: so o "Reativar loja" poe de volta no site (antes qualquer troca de situacao reativava) */
          executar(trava, marca, function () {
            return store.mudarPlanoDaLoja(l.slug, function (atual) {
              var pa = atual.plano || { status: 'teste' };
              return { plano: Object.assign({}, pa, { status: novo, desde: novo === pa.status ? pa.desde : new Date().toISOString() }), ativa: novo === 'cancelado' ? false : atual.ativa !== false };
            });
          }, 'Plano de ' + l.nome + ': ' + rotulos[novo] + (l.ativa === false && novo !== 'cancelado' ? '. A loja continua desativada: toque em Reativar loja para voltar ao site.' : ''), sel);
        });
        var precos = (window.LIGEIRO_CONFIG || {}).precos || {};
        /* Confirmar pagamento: soma os dias a partir do fim atual (ou de hoje, se ja venceu), com a loja lida agora (a
           mesma conta do mensageiro do Asaas: dentro da tolerancia conta do vencimento). Se o plano mudou desde que a
           ficha abriu (outro Pagou, em outro aparelho), nao grava: somaria os dias duas vezes */
        var confirmarLoja = function (dias, botao) {
          var esperado = { pagoAte: plano.pagoAte || '', ultimoPagamentoEm: plano.ultimoPagamentoEm || '' };
          executar(trava, marca, function () {
            return store.mudarPlanoDaLoja(l.slug, function (atual) {
              var k = D.contas.pagou(atual, dias, null, { esperado: esperado, oQue: 'loja' });
              var m = k.plano;
              return { pagoAte: k.pagoAte, plano: Object.assign({}, atual.plano || {}, { status: m.status, tipo: m.tipo, pagoAte: m.pagoAte, avisoPagamentoEm: '', avisoValor: 0, ultimoPagamentoEm: m.ultimoPagamentoEm }), ativa: true };
            });
          }, function (r) { return l.nome + ' liberada até ' + dataBR(r && r.pagoAte); }, botao);
        };
        corpo.appendChild(el('div', { class: 'adm-caixa adm-plano' }, [
          el('div', { class: 'campo' }, [el('label', { text: 'Situação' }), sel]),
          el('button', { class: 'btn btn-principal', type: 'button', title: 'Loja sem conta: libera direto nela', onclick: function (ev) { confirmarLoja(30, ev.currentTarget); } }, [UI.iconeLinha('check'), 'Pagou ' + R.dinheiro(precos.mensal || 8900) + ' (+30 dias)']),
        ]));
      } else {
        /* loja com dono: o plano e da conta dele, aqui so aponta pra ficha da conta */
        corpo.appendChild(el('h3', { text: 'Assinatura' }));
        corpo.appendChild(el('div', { class: 'adm-caixa adm-conta-linha' }, [
          el('div', { class: 'adm-textos' }, [
            el('span', { class: 'adm-sub', text: plano.avisoPagamentoEm ? 'A conta avisou pagamento. Assinatura na conta' : 'Assinatura na conta' }),
            el('span', { class: 'adm-nome', text: l.donoEmail }),
          ]),
          el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Abrir conta', onclick: function () { abrirConta(l.donoEmail); } }),
        ]));
      }

      /* apagar de vez: sozinho no fim da ficha (acao sem volta nao fica no meio dos botoes do dia a dia), so para loja desativada;
         a mesma linha da Assinatura: texto de um lado, botao do outro */
      if (l.ativa === false) {
        corpo.appendChild(el('h3', { text: 'Excluir loja' }));
        corpo.appendChild(el('div', { class: 'adm-caixa adm-conta-linha' }, [
          el('div', { class: 'adm-textos' }, [
            el('span', { class: 'adm-sub', text: 'Só para loja desativada, e não tem volta' }),
            el('span', { class: 'adm-nome', text: 'Apaga o cardápio, as fotos e os pedidos' }),
          ]),
          el('button', { class: 'btn btn-erro btn-pequeno', type: 'button', onclick: function () { excluirDeVez(l, marca, trava); } }, [UI.iconeLinha('lixeira'), 'Excluir de vez']),
        ]));
      }

      UI.abrirModal({ titulo: l.nome || l.slug, sub: cidadeUF(l) + (l.tipo ? ' · ' + l.tipo : ''), corpo: corpo, classe: 'adm-modal' });
    }

    /* pedidos de hoje e dos ultimos 7 dias da loja (uma leitura, guardada 5 min) */
    function pedidosDaLoja(caixa, slug) {
      function mostrar(r) {
        UI.limpar(caixa);
        if (r && r.erro) { caixa.appendChild(el('p', { class: 'adm-lista-vazia', text: 'Não deu para carregar os pedidos agora.' })); return; }
        [['Hoje', r && r.hoje], ['Últimos 7 dias', r && r.semana]].forEach(function (x) {
          var v = x[1];
          caixa.appendChild(kpi(x[0], v ? [String(v.qtd), el('small', { class: 'adm-pos', text: v.qtd === 1 ? 'pedido' : 'pedidos' })] : '…', v ? R.dinheiro(v.total) + ' vendidos' : 'carregando…'));
        });
      }
      var guardado = estado.pedidosLoja[slug];
      if (guardado && Date.now() - guardado.em < 5 * 60 * 1000) { mostrar(guardado); return; }
      mostrar(null);
      store.vendasDoPeriodo(slug, 7).then(function (v) {
        var hoje = R.diaLocal(new Date());
        var r = { em: Date.now(), hoje: { qtd: v.porDiaQtd[hoje] || 0, total: v.porDia[hoje] || 0 }, semana: { qtd: v.pedidos, total: v.total } };
        estado.pedidosLoja[slug] = r;
        if (caixa.isConnected) mostrar(r);
      }).catch(function () { if (caixa.isConnected) mostrar({ erro: true }); });
    }

    /* Ficha da conta: a assinatura e da conta (e-mail do dono); confirmar aqui espelha nas lojas dela. */
    function abrirConta(email, pronta) {
      var c = pronta || acharConta(email);
      if (!c) {
        if (!store.obterConta) { UI.avisar('Essa conta não foi encontrada.'); return; }
        store.obterConta(email).then(function (x) { if (x) abrirConta(email, x); else UI.avisar('Essa conta ainda não existe.'); });
        return;
      }
      var marca = estado.ficha = { tipo: 'conta', email: c.email };
      var lojas = estado.lojas || [];
      /* ---- mesma logica do cartao de assinatura de antes (ja corrigida varias vezes: nao mexer sem motivo) ---- */
      var p = c.plano || {};
      var a = R.assinatura(c);
      var plano = R.planoPorId(p.planoId || 'uma');
      var minhas = lojas.filter(function (l) { return String(l.donoEmail || '').toLowerCase() === String(c.email || '').toLowerCase(); });
      var textoA = {
        gratis: 'Grátis até ' + (a.limite ? dataBR(a.limite) : ''), ativa: a.cortesia ? 'Cortesia' : 'Paga até ' + dataBR(a.limite),
        vencendo: 'Vence ' + dataBR(a.limite), vencida: 'Vencida em ' + dataBR(a.limite), bloqueada: 'Bloqueada desde ' + dataBR(a.limite),
        pausada: 'Pausada', cancelada: 'Cancelada',
      }[a.estado] || a.estado;
      var primeiroPagamento = !p.ultimoPagamentoEm; /* cortesia nao conta como pagamento */
      var viraFundador = p.fundador !== true && primeiroPagamento && R.vagasFundador() > 0;
      var trava = travaDe('conta:' + String(c.email || '').toLowerCase()); /* um clique por vez: clique duplo contaria a vaga de fundador duas vezes */
      /* o pagamento que a ficha mostra: se o banco tiver outro na hora de gravar (Asaas, outra aba), o Pagou e o Desfazer
         nao gravam e pedem para atualizar */
      var esperado = { pagoAte: p.pagoAte || '', ultimoPagamentoEm: p.ultimoPagamentoEm || '' };
      /* Toda mudanca da Central na conta passa pelo store.mudarConta: le a conta e o contador de fundadores na hora, numa
         transacao, e grava os dois juntos (as contas de cada acao ficam em D.contas). Depois copia o plano nas lojas; se
         so a copia falhar, avisa que a conta ja ficou salva (tocar no Pagou de novo somaria os dias duas vezes) */
      function mudar(fazer, textoSalvo) {
        return store.mudarConta(c.email, fazer).then(function (r) {
          window.LigeiroFundadores = Object.assign({}, window.LigeiroFundadores, { usados: r.usados });
          return Promise.resolve().then(function () { return store.espelharPlanoNasLojas(c.email); }).then(function (ok) {
            if (ok === false) throw new Error('copia'); /* na nuvem, false e a conta que nao deu para ler */
            return r;
          }).catch(function () {
            var e = new Error(textoSalvo + '; falta atualizar a loja. Toque em "Atualizar as lojas" na ficha da conta.');
            e.publico = true;
            throw e;
          });
        });
      }
      function confirmar(dias, botao) {
        executar(trava, marca, function () {
          return mudar(function (atual, vagas) { return D.contas.pagou(atual, dias, vagas, { esperado: esperado }); }, 'Pagamento salvo');
        }, function (r) {
          var k = (r && r.feito) || {};
          return c.email + ' liberada até ' + dataBR(k.pagoAte) + (k.viraFundador ? ', agora fundador' : '') + ' (' + plural(minhas.length, 'loja', 'lojas') + ')';
        }, botao);
      }
      function tornarFundador(ev) {
        /* so solta com os dados frescos: ai a ficha mostra se ja virou fundador */
        executar(trava, marca, function () { return mudar(function (atual, vagas) { return D.contas.virouFundador(atual, vagas); }, 'Fundador salvo'); }, c.email + ' agora é fundador', ev && ev.currentTarget);
      }
      /* Desfaz o ultimo "Pagou" da Central (teste ou toque sem querer): volta exatamente ao que estava antes dele (datas,
         situacao, plano pago e fundador), pela foto que o Pagou guardou. Pagamento do Asaas nao desfaz por aqui */
      var fotoDoPagamento = p.antesDoPagamento;
      var podeDesfazer = !!(fotoDoPagamento && fotoDoPagamento.de && fotoDoPagamento.de === p.ultimoPagamentoEm);
      function desfazerPagamento() {
        /* previa com a ficha aberta; a gravacao refaz tudo com a conta lida agora */
        var previa = null;
        try { previa = D.contas.desfez(c, window.LigeiroFundadores || { usados: 0 }, {}); } catch (_) { previa = null; }
        var volta = previa ? situacao(R.assinatura(Object.assign({}, c, { plano: Object.assign({}, p, previa.plano) })), null) : null;
        var texto = 'Desfazer o pagamento marcado em ' + dataBR(p.ultimoPagamentoEm) + '? Use só se foi teste ou toque sem querer. '
          + (volta ? 'A conta volta a ficar como estava antes dele: ' + volta.texto.toLowerCase() + (volta.data ? ', ' + volta.data : '') + '.' : '')
          + (previa && previa.liberouVaga ? ' O preço de fundador sai e a vaga volta para o contador.' : '');
        comPergunta(texto, { titulo: 'Desfazer pagamento?', sim: 'Desfazer', perigo: true }, function (atual, vagas) {
          return D.contas.desfez(atual, vagas, { esperado: esperado });
        }, 'Pagamento desfeito', 'Pagamento desfeito');
      }
      /* pergunta antes (a pergunta ocupa o modal); "Voltar" reabre a ficha. fazer(conta, vagas) e a conta da acao */
      function comPergunta(texto, opcoes, fazer, textoOk, textoSalvo) {
        if (trava.ocupado) { avisarOcupado(trava); return; }
        UI.perguntar(texto, opcoes).then(function (sim) {
          if (!sim) { reabrir(marca); return; }
          executar(trava, marca, function () { return mudar(fazer, textoSalvo || 'Conta salva'); }, textoOk);
        });
      }
      var valorMensal = R.precoDoPlano(plano.id, 'mensal', c);
      var valorAnual = R.precoDoPlano(plano.id, 'anual', c);
      var temAnual = plano.anual > 0 && valorAnual > 0; /* anual: 0 na config esconde o anual */
      var parada = p.status === 'pausado' || p.status === 'cancelado';
      var sit = situacao(a, null);
      var tipo = p.tipo === 'anual' ? 'anual' : 'mensal';

      var corpo = el('div', { class: 'adm-ficha' });
      corpo.appendChild(el('div', { class: 'adm-selos' }, [
        seloSituacao(sit),
        p.fundador === true ? el('span', { class: 'selo adm-selo selo-fundador' }, [UI.iconeLinha('estrela'), 'Fundador']) : (viraFundador ? el('span', { class: 'selo adm-selo laranja', text: 'Vira fundador ao confirmar' }) : null),
        sit.data ? el('span', { class: 'adm-data', text: sit.data }) : null,
      ]));
      if (p.avisoPagamentoEm) corpo.appendChild(alerta('Avisou pagamento de ' + din(p.avisoValor || 0) + ' em ' + dataBR(p.avisoPagamentoEm) + '. Confira no banco e confirme.'));
      /* a copia do plano nas lojas nao bate com a conta (a conta salvou e a copia falhou, ou loja da conta do Ligeiro de
         antes da cortesia): o botao "Atualizar as lojas" copia de novo */
      var planoCerto = D.planoDaLoja(c.email, p);
      var desencontradas = minhas.filter(function (l) { return !mesmoPlano(planoCerto, l.plano); });
      if (desencontradas.length) corpo.appendChild(alerta(plural(desencontradas.length, 'loja desta conta está', 'lojas desta conta estão') + ' com o plano diferente do da conta. Toque em "Atualizar as lojas".'));

      corpo.appendChild(el('h3', { text: 'Resumo' }));
      corpo.appendChild(dados([
        ['Plano', plano.nome],
        ['Cobrança', tipo === 'anual' ? 'Anual' : 'Mensal'],
        ['Valor', (tipo === 'anual' && temAnual ? R.dinheiro(valorAnual) + ' por ano' : R.dinheiro(valorMensal) + ' por mês') + (R.ehPrecoFundador(c) ? ', preço de fundador' : '')],
        ['Situação', textoA],
        [a.estado === 'gratis' ? 'Grátis até' : 'Pago até', a.cortesia ? 'Sem vencimento' : (a.limite ? dataBR(a.limite) : 'Sem data')],
        ['Fundador', p.fundador === true ? 'Sim' : (viraFundador ? 'Vira ao confirmar o pagamento' : 'Não')],
        ['Último pagamento', p.ultimoPagamentoEm ? dataBR(p.ultimoPagamentoEm) : 'Nenhum ainda'],
        ['Conta criada em', dataBR(c.criadoEm) || 'Sem data'],
      ]));

      corpo.appendChild(el('h3', { text: 'Lojas · ' + textoLojas(c, minhas.length) }));
      if (minhas.length) corpo.appendChild(el('div', { class: 'adm-lista' }, minhas.map(function (l) { return linhaLoja(l); })));
      else corpo.appendChild(el('p', { class: 'muted', text: 'Nenhuma loja criada ainda.' }));

      corpo.appendChild(el('h3', { text: 'Ações' }));
      corpo.appendChild(el('div', { class: 'adm-acoes-linha' }, [
        el('button', { class: 'btn btn-principal', type: 'button', onclick: function (ev) { confirmar(30, ev.currentTarget); } }, [UI.iconeLinha('check'), 'Pagou ' + R.dinheiro(valorMensal) + ' (+30 dias)']),
        temAnual ? el('button', { class: 'btn btn-escuro', type: 'button', onclick: function (ev) { confirmar(365, ev.currentTarget); } }, [UI.iconeLinha('check'), 'Pagou ' + R.dinheiro(valorAnual) + ' (+1 ano)']) : null,
        podeDesfazer ? el('button', { class: 'btn btn-fantasma', type: 'button', title: 'Foi teste ou toque sem querer: a conta volta a ficar como estava antes do último Pagou', onclick: desfazerPagamento }, [UI.iconeLinha('desfazer'), 'Desfazer o último pagamento']) : null,
      ]));
      corpo.appendChild(grade([
        desencontradas.length ? el('button', { class: 'btn btn-principal', type: 'button', title: 'Copia o plano da conta para as lojas dela', text: 'Atualizar as lojas', onclick: function (ev) {
          executar(trava, marca, function () {
            return store.espelharPlanoNasLojas(c.email).then(function (ok) {
              if (ok === false) { var e = new Error('Não deu para ler a conta agora. Tente de novo.'); e.publico = true; throw e; }
            });
          }, 'Plano copiado para ' + plural(minhas.length, 'loja', 'lojas'), ev.currentTarget);
        } }) : null,
        el('button', { class: 'btn btn-fantasma', type: 'button', title: 'Libera a conta sem data para vencer', text: 'Cortesia', onclick: function () {
          /* cortesia nao e pagamento: o Desfazer do ultimo Pagou deixa de valer (voltaria a data e tiraria a cortesia) */
          comPergunta('Dar cortesia para ' + c.email + '? A conta fica liberada sem data para vencer, até você mudar.', { titulo: 'Cortesia', sim: 'Dar cortesia' }, function () {
            return { plano: { status: 'ativo', pagoAte: '', planoPago: plano.id, antesDoPagamento: null } };
          }, c.email + ' em cortesia');
        } }),
        parada
          ? el('button', { class: 'btn btn-fantasma', type: 'button', title: 'Volta a assinatura, do jeito que o dono faz em Minha conta', text: 'Reativar', onclick: function (ev) {
            /* volta para o que era antes da pausa (cortesia continua cortesia), com a conta lida agora */
            executar(trava, marca, function () { return mudar(function (atual) { return D.contas.reativou(atual); }, 'Conta reativada'); }, c.email + ' reativada', ev.currentTarget);
          } })
          : el('button', { class: 'btn btn-erro', type: 'button', text: 'Pausar', onclick: function () {
            comPergunta('Pausar a assinatura de ' + c.email + '? ' + (minhas.length ? 'As lojas dela param de receber pedidos na hora.' : 'A conta fica parada até você reativar.'), { titulo: 'Pausar assinatura?', sim: 'Pausar', perigo: true }, function (atual) {
              return D.contas.pausou(atual);
            }, c.email + ' pausada', 'Conta pausada');
          } }),
        p.fundador === true
          ? el('button', { class: 'btn btn-fantasma', type: 'button', title: 'Use quando a conta cancelar: ela perde o preço travado', text: 'Tirar fundador', onclick: function () {
            comPergunta('Tirar o preço de fundador de ' + c.email + '? A vaga não volta para o contador sozinha.', { sim: 'Tirar', perigo: true }, function () {
              return { plano: { fundador: false } };
            }, c.email + ' sem preço de fundador');
          } })
          : (R.vagasFundador() > 0 ? el('button', { class: 'btn btn-fantasma', type: 'button', title: 'Trava o preço de fundador nesta conta e ocupa uma vaga', text: 'Tornar fundador', onclick: tornarFundador }) : null),
      ]));

      UI.abrirModal({ titulo: c.email, sub: plano.nome + ' · ' + tipo, corpo: corpo, classe: 'adm-modal' });
    }

    /* ============================================================
     * Cadastrar estabelecimento
     * ========================================================== */
    function campo(rotulo, valor, opcoes) {
      var o = opcoes || {};
      var input = el('input', { type: o.tipo || 'text', maxlength: o.max || 80, placeholder: o.placeholder || '', inputmode: o.inputmode || null });
      input.value = valor || '';
      var b = el('div', { class: 'campo' + (o.largo ? ' largo' : '') }, [el('label', { text: rotulo }), o.ajuda ? el('p', { class: 'ajuda', text: o.ajuda }) : null, input]);
      b.input = input;
      return b;
    }

    function novaLoja() {
      estado.ficha = null;
      var f = {};
      f.nome = campo('Nome do estabelecimento', '', { max: 60, placeholder: 'Ex: Lanchonete do Zé' });
      var opcaoTipo = function (t) { return el('option', { value: t[0], text: t[1] + ' ' + t[0] }); };
      var tipoSel = el('select', {}, [el('optgroup', { label: 'Comida' }, TIPOS.map(opcaoTipo)), el('optgroup', { label: 'Outros comércios' }, R.TIPOS_DE_COMERCIO.map(opcaoTipo))]);
      f.tipo = el('div', { class: 'campo' }, [el('label', { text: 'Tipo' }), el('p', { class: 'ajuda', text: 'Comércio (roupa, calçado...) fala em catálogo e separação; comida, em cardápio e cozinha.' }), tipoSel]);
      f.tipoNome = campo('Nome do tipo (opcional)', '', { max: 24, placeholder: 'Ex.: Papelaria', ajuda: 'Aparece na lista da cidade no lugar de "Outro".' });
      f.tipoNome.hidden = true;
      f.cidade = window.LigeiroCidades.campo('Juquiá', 'SP', { rotulo: 'Cidade', largo: true });
      f.whatsapp = campo('WhatsApp da loja', '', { max: 16, inputmode: 'numeric', placeholder: '(13) 99999-9999' });
      UI.mascaraTelefone(f.whatsapp.input);
      f.senha = D.modoDemo
        ? campo('Senha do painel', String(1000 + Math.floor(Math.random() * 9000)), { max: 20, ajuda: 'Anote e entregue para o dono.' })
        : campo('E-mail do dono (login do painel)', '', { max: 80, tipo: 'email', ajuda: 'O dono entra com o Google deste e-mail.' });
      var modeloSel = el('select', {}, MODELOS.map(function (m) { return el('option', { value: m[0], text: m[1] }); }));
      f.modelo = el('div', { class: 'campo largo' }, [el('label', { text: 'Começar com que modelo?' }), el('p', { class: 'ajuda', text: 'O modelo vem com categorias, itens e opções típicas (tamanho, numeração). Depois é só ajustar nome e preço no painel.' }), modeloSel]);
      /* trocou o tipo: o modelo que combina vem marcado, e o nome livre aparece no "Outro" */
      var acertarTipo = function () {
        f.tipoNome.hidden = !ehOutroTipo(tipoSel.value);
        f.tipoNome.input.placeholder = R.segmento({ tipo: tipoSel.value }) === 'comercio' ? 'Ex.: Papelaria' : 'Ex.: Tapiocaria';
        if (window.LigeiroSeed && window.LigeiroSeed.modeloDoTipo) modeloSel.value = window.LigeiroSeed.modeloDoTipo(tipoSel.value);
      };
      tipoSel.addEventListener('change', acertarTipo);
      acertarTipo();
      /* amostra: a loja nasce na conta do Ligeiro, sem o e-mail do dono (ele ainda nao fechou). Entrega depois, na ficha */
      var chaveAmostra = el('button', { class: 'chave', type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-label': 'É uma amostra' });
      chaveAmostra.ligado = false;
      chaveAmostra.addEventListener('click', function () {
        chaveAmostra.ligado = !chaveAmostra.ligado;
        chaveAmostra.classList.toggle('on', chaveAmostra.ligado);
        chaveAmostra.setAttribute('aria-checked', chaveAmostra.ligado ? 'true' : 'false');
        if (!D.modoDemo) f.senha.hidden = chaveAmostra.ligado;
        if (!D.modoDemo) f.whatsapp.classList.toggle('largo', chaveAmostra.ligado); /* sem o e-mail ao lado, o WhatsApp ocupa a linha (nao sobra meia linha vazia) */
      });
      f.amostra = el('div', { class: 'interruptor largo' }, [el('div', { class: 'texto' }, ['É uma amostra', el('small', { text: 'Para mostrar a um dono que ainda não fechou. Fica na conta do Ligeiro, com a faixa AMOSTRA, e não recebe pedidos.' })]), chaveAmostra]);
      var corpo = el('div', { class: 'grade-form', style: { paddingTop: '8px' } }, [f.nome, f.tipo, f.tipoNome, f.cidade, f.whatsapp, f.amostra, f.senha, f.modelo]);

      UI.abrirModal({ titulo: 'Cadastrar estabelecimento', corpo: corpo, rodape: [el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: 'Cadastrar', onclick: function () {
        var nome = f.nome.input.value.trim();
        if (nome.length < 2) return UI.avisar('Digite o nome.');
        var tipo = tipoSel.value;
        var emoji = emojiDoTipo(tipo);
        var dadosLoja = {
          nome: nome, tipo: tipo, tipoNome: ehOutroTipo(tipo) ? f.tipoNome.input.value.replace(/\s+/g, ' ').trim().slice(0, 24) : '', emoji: emoji,
          cidade: (f.cidade.valor() || { nome: 'Juquiá', uf: 'SP' }).nome, uf: (f.cidade.valor() || { nome: 'Juquiá', uf: 'SP' }).uf,
          whatsapp: f.whatsapp.input.value.replace(/\D/g, ''),
          senhaPainel: D.modoDemo ? (f.senha.input.value.trim() || '1234') : undefined,
          donoEmail: D.modoDemo ? undefined : (chaveAmostra.ligado ? String((window.LIGEIRO_CONFIG || {}).adminEmail || '').toLowerCase() : f.senha.input.value.trim().toLowerCase()),
          aceitaPix: false, mpAtivo: false,
          categorias: [], produtos: [], grupos: {}, gruposPorCategoria: {},
        };
        if (chaveAmostra.ligado) dadosLoja.amostra = true;
        var modelo = modeloSel.value;
        if (modelo !== 'vazio' && window.LigeiroSeed) {
          var base = window.LigeiroSeed.modelo ? window.LigeiroSeed.modelo(modelo) : window.LigeiroSeed().lojas[modelo];
          if (base) {
            dadosLoja.categorias = D.clonar(base.categorias);
            dadosLoja.produtos = D.clonar(base.produtos);
            dadosLoja.grupos = D.clonar(base.grupos);
            dadosLoja.gruposPorCategoria = D.clonar(base.gruposPorCategoria);
          }
        } else if (modelo === 'vazio') {
          dadosLoja.categorias = [{ id: 'cardapio', nome: R.catalogo({ tipo: tipo }).Nome, emoji: emoji }];
        }
        /* trava o botao ate o banco responder: toque duplo cadastrava a loja duas vezes */
        var botao = this;
        botao.disabled = true; botao.textContent = 'Salvando…';
        var dono = dadosLoja.donoEmail;
        var doLigeiro = !!dono && R.ehDoLigeiro({ email: dono });
        /* uma loja por conta (so a conta do Ligeiro tem varias): confere no banco agora, antes de criar a conta. Antes a
           Central dava uma segunda loja para quem ja tinha a sua */
        var livre = dono && !doLigeiro && store.listarMinhasLojas
          ? store.listarMinhasLojas(dono).then(function (minhas) {
            var dele = (minhas || []).filter(function (l) { return mesmoEmail(l.donoEmail, dono) && l.ativa !== false; });
            if (!dele.length) return;
            var e = new Error('O e-mail ' + dono + ' já tem uma loja (' + (dele[0].nome || dele[0].slug) + '). Cada conta tem uma loja só: para outra loja, use outro e-mail do Google.');
            e.publico = true;
            throw e;
          })
          : Promise.resolve();
        /* loja com e-mail do dono: garante a conta dele (a assinatura mora la) */
        var conta = livre.then(function () {
          return dono && store.obterConta
            ? store.obterConta(dono).then(function (c) { return c || store.salvarConta(dono, { plano: { planoId: 'uma', tipo: 'mensal', status: 'teste', desde: new Date().toISOString() } }); })
            : null;
        });
        conta.then(function (c) {
          if (c && c.plano) dadosLoja.plano = { status: c.plano.status || 'teste', tipo: c.plano.tipo || 'mensal', planoId: c.plano.planoId || 'uma', planoPago: c.plano.planoPago || '', desde: c.plano.desde || new Date().toISOString(), pagoAte: c.plano.pagoAte || '' };
          /* loja da conta do Ligeiro: cortesia de verdade na loja (a copia publica nao leva o e-mail do dono, e com o
             teste da conta ela aparecia bloqueada para o cliente depois dos dias gratis) */
          if (c && c.plano && doLigeiro) dadosLoja.plano = D.planoDaLoja(dono, c.plano);
          return store.criarLoja(dadosLoja);
        }).then(function (loja) {
          UI.fecharModal();
          UI.soar('sucesso');
          mostrarLinks(loja);
          if (!store.assistir) desenhar(); /* na nuvem a lista de tras ja aparece com a loja nova */
        }).catch(function (e) { botao.disabled = false; botao.textContent = 'Cadastrar'; UI.avisar(D.erroAmigavel(e, 'Não deu para cadastrar.')); });
      } })] });
      setTimeout(function () { f.nome.input.focus(); }, 60);
    }

    function mostrarLinks(loja) {
      estado.ficha = null;
      var cat = R.catalogo(loja);
      var corpo = el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [
        el('p', { text: loja.amostra === true ? 'Amostra pronta. Monte o ' + cat.nome + ' (Colar ' + cat.nome + ', na ficha) e mande o link do ' + cat.nome + ' para o dono ver. O painel é o seu, com o login do Ligeiro.' : 'Pronto! Entregue estes dois links para o dono:' }),
        el('div', {}, [el('b', { text: cat.Nome + ' (para o cliente)' }), el('div', { class: 'caixa-link' }, UI.pedacosDeLink(UI.linkDaLoja(loja)))]),
        el('div', {}, [el('b', { text: 'Painel (só o dono)' }), el('div', { class: 'caixa-link' }, UI.pedacosDeLink(UI.linkDoPainel(loja))), el('p', { class: 'muted pequeno', text: D.modoDemo ? 'Senha do painel: ' + loja.senhaPainel : 'Login: ' + (loja.donoEmail || '') + ', entrando com o Google deste e-mail' })]),
      ]);
      UI.abrirModal({ titulo: loja.nome + ' cadastrado', corpo: corpo, rodape: [
        el('button', { class: 'btn btn-fantasma', style: { flex: '1' }, text: 'Copiar tudo', onclick: function () {
          var texto = loja.nome + '\n' + cat.Nome + ': ' + UI.linkDaLoja(loja) + '\nPainel: ' + UI.linkDoPainel(loja) + (D.modoDemo ? ' (senha ' + loja.senhaPainel + ')' : ' (login ' + (loja.donoEmail || '') + ')');
          UI.copiar(texto).then(function () { UI.avisar('Copiado'); });
        } }),
        el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: 'Abrir o painel', onclick: function () { UI.fecharModal(); window.LigeiroApp.ir('painel/' + loja.slug); } }),
      ] });
    }
  }

  window.LigeiroAdmin = { abrir: abrir };
})();
