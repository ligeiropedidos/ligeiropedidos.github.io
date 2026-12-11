/*
 * Ligeiro - painel do dono: fila de pedidos, cardapio, vendas, ajustes e links.
 */
(function () {
  'use strict';

  var UI = window.LigeiroUI;
  var R = window.LigeiroRegras;
  var Pix = window.LigeiroPix;
  var D = window.LigeiroDados;
  var store = D.store;
  var el = UI.el;
  var $ = UI.$;
  var dinheiro = R.dinheiro;

  function abrir(raiz, slug) {
    var estado = { loja: null, pedidos: [], conhecidos: null, aba: 'pedidos', parar: [], somLigado: UI.somLigado(), fotos: {}, fotosVersao: null, impressaoAuto: UI.lerLocal('ligeiro:impressao:' + slug) === true, impressos: {}, abertoEm: new Date().toISOString() };
    var chaveSessao = 'ligeiro:painel:' + slug;
    var vivo = true; /* vira false quando a pessoa sai da tela antes de tudo carregar */

    function logado() { try { return sessionStorage.getItem(chaveSessao) === '1'; } catch (_) { return false; } }
    function marcarLogado(v) { try { if (v) sessionStorage.setItem(chaveSessao, '1'); else sessionStorage.removeItem(chaveSessao); } catch (_) { /* ignora */ } }
    /* Recarga depois que o banco recusa a fila: no maximo uma vez por sessao (a mesma marca da cozinha).
       Sem isso, uma conta sem acesso recarrega sem fim. Sair zera a marca, e a fila de pe por 60 s tambem. */
    var chaveRecarga = 'ligeiro:recarga:' + slug;
    function podeRecarregar() {
      try {
        if (sessionStorage.getItem(chaveRecarga) === '1') return false;
        sessionStorage.setItem(chaveRecarga, '1');
        return true;
      } catch (_) { return false; }
    }
    function esquecerRecarga() { try { sessionStorage.removeItem(chaveRecarga); } catch (_) { /* ignora */ } }

    UI.abrirOficialCedo(raiz, slug);
    /* a loja chega uma vez so: a primeira foto abre o painel e as mudancas seguem pela mesma escuta */
    var lojaViva = store.lojaAoVivo ? store.lojaAoVivo(slug) : { primeira: store.obterLoja(slug), assistir: function (cb) { return store.assistirLoja(slug, cb); }, parar: function () {} };
    lojaViva.primeira.catch(function () { return { _erro: true }; }).then(function (loja) {
      if (!vivo) return;
      if (loja && loja._erro) { raiz.appendChild(UI.erroCarregar('Não deu para abrir o painel.')); return; }
      if (!loja) {
        raiz.appendChild(el('div', { class: 'vazio', style: { paddingTop: '80px' } }, [el('div', { class: 'icone' }, [UI.iconeLinha('busca')]), el('p', { class: 'forte', text: 'Não achamos esse estabelecimento.' })]));
        return;
      }
      estado.loja = loja;
      UI.aplicarTemaOficial(raiz, slug);
      carregarFotos(loja);
      /* demonstracao: vale a marca da sessao. Na nuvem a marca nao basta (a pessoa pode ter saido da conta em outra tela). */
      if (D.modoDemo && logado()) { montarPainel(); return; }
      var jaEntrou = logado();
      var checa = store.donoLogado ? store.donoLogado(loja) : Promise.resolve(false);
      if (jaEntrou && store.usuarioAtual) checa = store.usuarioAtual().then(function (u) { return !!u; });
      checa.then(function (ok) {
        if (!vivo) return;
        if (ok) { marcarLogado(true); entrarComPapel(); publicarSeDono(); } else telaLogin();
      }).catch(function () { if (vivo) telaLogin(); });
    });

    /* Senha da equipe: o painel vira so a fila (o banco so deixa a equipe andar com os pedidos; assinatura, cardapio,
       ajustes e Minha conta dariam erro). O dono entra com a conta dele e ve tudo. */
    function entrarComPapel() {
      var qual = D.modoDemo || !store.usuarioAtual ? Promise.resolve(null) : store.usuarioAtual().catch(function () { return null; });
      qual.then(function (u) {
        if (!vivo) return;
        estado.equipe = !!(u && D.lojaDaEquipe(u.email));
        estado.usuarioEmail = u && u.email ? String(u.email).toLowerCase() : '';
        if (estado.equipe) estado.aba = 'pedidos';
        montarPainel();
      });
    }

    /* o dono abriu o painel: a copia da loja na borda (o que o cliente ve) fica igual ao banco, mesmo que algo
       tenha mudado por fora (pagamento confirmado, Pix conectado). Uma leitura por abertura, so para o dono */
    function publicarSeDono() {
      if (!store.publicarLoja || !store.usuarioAtual || !estado.loja) return;
      store.usuarioAtual().then(function (u) {
        if (!(u && u.email && u.email === String(estado.loja.donoEmail || '').toLowerCase())) return;
        /* no maximo a cada 6 h por aparelho: cada publicar grava na borda (1.000 gravacoes por dia no gratis). Salvar nos
           Ajustes publica na hora, como sempre */
        var k = 'ligeiro:publicou-ao-abrir:' + slug, ultima = Number(UI.lerLocal(k)) || 0;
        if (Date.now() - ultima >= 6 * 3600e3) { UI.guardarLocal(k, Date.now()); store.publicarLoja(slug); }
        /* marca de dono no login (uma vez por loja): a fila passa a custar 1 leitura por pedido que anda, nao 2 */
        if (store.marcarDono) store.marcarDono(slug);
      }).catch(function () { /* segue */ });
    }

    /* Fotos (produtos e capa): baixa uma vez e so de novo quando alguma mudar. */
    function carregarFotos(loja) {
      var versao = loja.fotosVersao || '';
      if (estado.fotosVersao === versao) return Promise.resolve(false);
      return store.listarFotos(slug, versao, loja).then(function (mapa) {
        estado.fotos = mapa || {};
        estado.fotosVersao = versao;
        /* produto apontando pra foto que nao existe mais (a troca parou no meio): volta pro emoji. Sem isso o site acharia
           o pacote incompleto e leria foto por foto a cada visita. Sempre sobre a loja de AGORA (a que chegou pela escuta
           pode ser uma versao de antes da ultima edicao) e nunca com uma troca de foto no meio: regravar a lista velha
           desfazia a edicao (preco antigo de volta, item excluido de volta) */
        var atual = estado.loja || loja;
        var mesmaVersao = (atual.fotosVersao || '') === versao;
        var leuTudo = !store.leuTodasAsFotos || store.leuTodasAsFotos(slug);
        var soltas = leuTudo && mesmaVersao && !estado.fotoEmTroca ? (atual.produtos || []).filter(function (p) { return p && p.foto && !estado.fotos[p.foto]; }) : [];
        if (soltas.length) {
          var limpos = (atual.produtos || []).map(function (p) { return p && p.foto && !estado.fotos[p.foto] ? Object.assign({}, p, { foto: '' }) : p; });
          salvarLoja({ produtos: limpos }).catch(function () { /* tenta de novo na proxima vez */ });
          loja = Object.assign({}, atual, { produtos: limpos });
        }
        /* 5 fotos ou mais: junta as miniaturas em pacotes (cliente novo le 4 documentos em vez de 1 por foto) */
        if (store.precisaEmpacotar && store.precisaEmpacotar(slug, loja, estado.fotos)) store.empacotarFotos(slug, estado.fotos).catch(function () { /* fica foto por foto */ });
        return true;
      }).catch(function () { estado.fotosVersao = versao; return false; });
    }

    /* ---------------------------------------------------------- login */
    function telaLogin() {
      UI.limpar(raiz);
      var cfgL = window.LIGEIRO_CONFIG || {};
      if (!D.modoDemo && !estado.loja.donoEmail) {
        /* loja cadastrada sem e-mail do dono: nao tem como entrar; nada de "senha errada" */
        raiz.appendChild(el('div', { class: 'login' }, [
          el('div', { class: 'marca centro' }, [el('img', { class: 'mascote', src: 'img/mascote-192.webp', alt: '' }), el('span', { html: 'Ligei<span>ro</span>' })]),
          el('h2', { class: 'centro', text: 'Painel · ' + estado.loja.nome }),
          el('p', { class: 'centro muted', text: 'Esta loja ainda não tem login. O Ligeiro liga o painel para você em minutos.' }),
          cfgL.whatsappLigeiro ? el('a', { class: 'btn btn-whats btn-largo', href: R.linkWhatsapp(cfgL.whatsappLigeiro, 'Oi! Quero ligar o painel da ' + estado.loja.nome + '.'), target: '_blank', rel: 'noopener' }, [UI.icone('zap'), 'Chamar o Ligeiro']) : null,
          el('button', { class: 'btn btn-fantasma btn-largo', text: 'Ver a loja como cliente', onclick: function () { window.LigeiroApp.ir(estado.loja.cidadeSlug + '/' + slug); } }),
        ]));
        return;
      }
      var campo = el('input', { type: 'password', inputmode: 'numeric', placeholder: '••••••', autocomplete: 'current-password', 'aria-label': D.modoDemo ? 'Senha do painel' : 'Senha da equipe' });
      var erro = el('div', { class: 'msg-erro', hidden: true });
      /* o dono entra com o Google (a conta dele); a senha de numeros e a da equipe (cozinha, entregador, balcao) */
      var dono = D.modoDemo || !store.entrarComGoogle ? null : el('button', { class: 'btn btn-google btn-largo', type: 'button', text: 'Dono: entrar com o Google', onclick: function (ev) {
        var b = ev.currentTarget;
        b.disabled = true;
        store.entrarComGoogle().then(function (u) {
          if (!u || !vivo) return null;
          return store.donoLogado(estado.loja).then(function (ehDono) {
            if (!vivo) return;
            if (!ehDono) { if (store.sair) store.sair(); UI.soar('erro'); erro.hidden = false; erro.textContent = 'Essa conta do Google não é a dona desta loja. Entre com a conta que criou a loja.'; return; }
            marcarLogado(true);
            entrarComPapel();
            publicarSeDono();
          });
        }).catch(function (e) { if (vivo) { erro.hidden = false; erro.textContent = D.erroAmigavel(e, 'Não deu para entrar com o Google agora.'); } }).then(function () { b.disabled = false; });
      } });
      var letras = D.modoDemo ? null : el('button', { class: 'login-letras', type: 'button', text: 'Minha senha tem letras', onclick: function (ev) { campo.setAttribute('inputmode', 'text'); ev.currentTarget.hidden = true; campo.focus(); } });
      var btnEntrar = el('button', { class: 'btn btn-principal btn-largo', text: 'Entrar', onclick: entrar });
      var caixa = el('div', { class: 'login' }, [
        el('div', { class: 'marca centro' }, [el('img', { class: 'mascote', src: 'img/mascote-192.webp', alt: '' }), el('span', { html: 'Ligei<span>ro</span>' })]),
        el('h2', { class: 'centro', text: 'Painel · ' + estado.loja.nome }),
        dono,
        el('p', { class: 'centro muted', text: D.modoDemo ? (estado.loja.senhaPainel === '1234' ? 'Digite a senha do painel. Na demonstração é 1234.' : 'Digite a senha do painel.') : 'Equipe (' + (catLoja().comida ? 'cozinha' : 'separação') + ', entregador): digite a senha da equipe.' }),
        el('div', { class: 'campo' }, campo),
        erro,
        btnEntrar,
        letras,
        el('button', { class: 'btn btn-fantasma btn-largo', text: 'Ver a loja como cliente', onclick: function () { window.LigeiroApp.ir(estado.loja.cidadeSlug + '/' + slug); } }),
      ]);
      var entrando = false; /* Enter + toque no botao: uma entrada so, senao o painel monta duas vezes */
      function entrar() {
        if (entrando) return;
        entrando = true;
        var soltar = UI.ocupar(btnEntrar, 'Entrando…');
        function deNovo() { entrando = false; if (soltar) soltar(); }
        store.entrarPainel(slug, campo.value).then(function (ok) {
          if (!vivo) return; /* saiu da tela enquanto o login respondia */
          if (!ok) { deNovo(); UI.soar('erro'); erro.hidden = false; erro.textContent = 'Senha errada. Tente de novo.'; campo.value = ''; campo.focus(); return; }
          marcarLogado(true);
          entrarComPapel();
        }, function (e) {
          /* ex.: dono com e-mail ainda nao conferido (o aviso diz o que fazer) */
          if (!vivo) return;
          deNovo();
          UI.soar('erro'); erro.hidden = false; erro.textContent = D.erroAmigavel(e, 'Não deu para entrar agora. Tente de novo.');
        });
      }
      campo.addEventListener('keydown', function (e) { if (e.key === 'Enter') entrar(); });
      raiz.appendChild(caixa);
      setTimeout(function () { campo.focus(); }, 50);
    }

    function sairDoPainel() { pararTudo(); marcarLogado(false); esquecerRecarga(); if (store.sair) store.sair(); telaLogin(); }

    /* O banco recusou a fila de novo logo depois da recarga: esta conta nao tem acesso (sem laco de recarga). */
    function telaSemAcesso() {
      pararTudo();
      marcarLogado(false);
      UI.limpar(raiz);
      raiz.appendChild(el('div', { class: 'login' }, [
        el('div', { class: 'marca centro' }, [el('img', { class: 'mascote', src: 'img/mascote-192.webp', alt: '' }), el('span', { html: 'Ligei<span>ro</span>' })]),
        el('h2', { class: 'centro', text: 'Painel · ' + estado.loja.nome }),
        el('p', { class: 'centro muted', text: 'Esta conta não tem acesso a esta loja. Se entrou com a senha da equipe, peça para o dono salvar essa senha de novo em Minha loja.' }),
        el('button', { class: 'btn btn-principal btn-largo', text: 'Sair', onclick: sairDoPainel }),
      ]));
    }

    /* ---------------------------------------------------------- painel */
    function montarPainel() {
      UI.limpar(raiz);
      /* pergunta ja ao abrir: o tutorial (em 0,9 s) cita o Pix combinado so quando ele existe */
      pixCombinadoPossivel().then(function (sim) { estado.pixCombinadoOk = sim; });
      estoquePossivel().then(function (sim) { estado.estoqueOk = sim; });
      ofertasPossiveis().then(function (sim) { estado.ofertasOk = sim; });
      precoTamanhoPossivel().then(function (sim) { estado.precoTamanhoOk = sim; });
      recursoNoAr('correios').then(function (sim) { estado.correiosOk = sim; });
      recursoNoAr('frete-auto').then(function (sim) { estado.freteAutoOk = sim; });
      /* a Loja do Ligeiro (outra tela) le o tipo da loja daqui: comercio fala em catalogo */
      try { sessionStorage.setItem('ligeiro:segmento:' + slug, R.segmento(estado.loja || {})); } catch (_) { /* segue com os textos de comida */ }
      /* voltou do "Conectar com Mercado Pago": o codigo chega aqui e este celular termina (concluir) */
      var rotaMp = ('#/' + window.LigeiroApp.rota()).match(/\/mp-(ok|erro|concluir)(?:\?(.*))?$/) || [];
      var mpVolta = rotaMp[1];
      if (mpVolta) {
        window.LigeiroApp.substituir('painel/' + slug);
        estado.aba = 'ajustes';
        var querCartao = !!UI.lerLocal('ligeiro:ligar-cartao:' + slug);
        UI.guardarLocal('ligeiro:ligar-cartao:' + slug, null);
        var parametro = function (nome) { var m = new RegExp('(?:^|&)' + nome + '=([^&]*)').exec(rotaMp[2] || ''); try { return m ? decodeURIComponent(m[1]) : ''; } catch (_) { return ''; } };
        var terminou = mpVolta === 'concluir'
          ? (UI.avisar('Conectando o Mercado Pago...'), window.LigeiroMP.concluir(slug, parametro('code'), parametro('state')))
          : new Promise(function (ok) { setTimeout(function () { ok({ ok: mpVolta === 'ok', cartao: !!(estado.loja && estado.loja.mpChavePublica) }); }, 400); });
        terminou.then(function (fim) {
          mpVolta = fim.ok ? 'ok' : 'erro';
          if (mpVolta === 'ok' && querCartao && fim.cartao) {
            salvarLoja({ aceitaCartaoOnline: true, mpAtivo: true }, 'Cartão de crédito ligado! O cliente já vê a opção no seu site.').then(function () { if (estado.aba === 'ajustes') desenharAjustes(); }).catch(function () { UI.avisar('Mercado Pago conectado. Ligue o cartão em Ajustes, Pagamento.'); });
            UI.soar('sucesso');
            return;
          }
          if (mpVolta === 'ok') { UI.soar('sucesso'); UI.avisar('Mercado Pago conectado! Pix ligado. O cartão liga com um toque em Pagamento.'); }
          else UI.avisar('O Mercado Pago não conectou. Toque em Conectar de novo, neste mesmo celular, em Ajustes, Pagamento.');
          if (estado.aba === 'ajustes' && typeof desenharAjustes === 'function') desenharAjustes();
        });
      }
      /* loja oficial com tema (Dom Conizza): o topo usa as cores do tema; as outras, as do Ligeiro */
      var topoComTema = !!(UI.lojaOficial(slug) && UI.lojaOficial(slug).tema);
      /* rotulo do botao do topo: icone e nome; no celular vale o nome curto (os quatro botoes ficam identicos numa linha) */
      /* icones de traco do mesmo desenho (os emojis variavam de estilo e o bonequinho cinza destoava) */
      var ICONES_TOPO = {
        loja: '<path d="M4 10v10h16V10"/><path d="M2.5 10 5 4h14l2.5 6z"/><path d="M10 20v-5h4v5"/>',
        /* desenhos com o meio no 12,12 (o sino e o boneco ficavam baixos no quadrinho) */
        conta: '<g transform="translate(0 -0.5)"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></g>',
        /* balao de conversa (o "Tirar duvidas" do painel de demonstracao), com o meio no 12,12 */
        conversa: '<path d="M20.5 11.5c0 4.1-3.8 7.4-8.5 7.4-1.2 0-2.3-.2-3.3-.6L4 19.8l1.3-3.8c-1.1-1.3-1.8-2.8-1.8-4.5 0-4.1 3.8-7.4 8.5-7.4s8.5 3.3 8.5 7.4z"/>',
        sino: '<g transform="translate(0 -1.8)"><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></g>',
        semsino: '<g transform="translate(0 -1.8)"><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></g><path d="M3.5 3.5l17 17"/>',
        impressora: '<path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6.5H7z"/>',
        sair: '<path d="M10 4H5.5v16H10"/><path d="M14.5 8 18.5 12l-4 4"/><path d="M18.5 12H9"/>',
        site: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8"/><path d="M3.6 15h16.8"/><path d="M11.5 3a17 17 0 0 0 0 18"/><path d="M12.5 3a17 17 0 0 1 0 18"/>',
        /* "Ver loja": o olho (o site da loja do jeito que o cliente ve), com o meio no 12,12 */
        olho: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
      };
      function rotuloTopo(botao, icone, longo, curto) {
        UI.limpar(botao);
        botao.appendChild(el('span', { class: 'topo-ico', 'aria-hidden': 'true', html: '<svg viewBox="0 0 24 24">' + ICONES_TOPO[icone] + '</svg>' }));
        botao.appendChild(el('span', { class: 'rot-longo', text: longo }));
        botao.appendChild(el('span', { class: 'rot-curto', text: curto }));
        return botao;
      }
      /* um botao so para o apito: "Ligar" (com o pontinho) ate o navegador liberar o som no primeiro toque; depois liga e desliga */
      function pintarSom() {
        var travado = UI.somTravado();
        var longo = travado ? 'Toque para ligar o som' : estado.somLigado ? 'Som ligado' : 'Som desligado';
        rotuloTopo(btnSom, estado.somLigado ? 'sino' : 'semsino', longo, travado ? 'Ligar som' : estado.somLigado ? 'Som ligado' : 'Sem som');
        btnSom.setAttribute('aria-label', longo);
        btnSom.classList.toggle('pedindo', travado);
        if (travado) UI.quandoLiberarSom(pintarSom);
      }
      var btnSom = el('button', { class: 'btn btn-pequeno' + (estado.somLigado ? ' on' : ''), onclick: function () {
        if (UI.somAcabouDeLiberar()) { pintarSom(); UI.soar('apito'); return; } /* esse toque so liberou o som */
        estado.somLigado = UI.somLigado(!estado.somLigado);
        pintarSom();
        btnSom.classList.toggle('on', estado.somLigado);
        if (estado.somLigado) UI.soar('apito');
      } });
      pintarSom();
      /* Impressao automatica: cada pedido novo (pago ou pra cobrar na entrega) sai na impressora sozinho.
         No computador do caixa, abra o Chrome com --kiosk-printing pra nao aparecer a janela de imprimir. */
      function pintarImp() {
        rotuloTopo(btnImp, 'impressora', estado.impressaoAuto ? 'Imprime sozinho: sim' : 'Imprime sozinho: não', estado.impressaoAuto ? 'Auto' : 'Manual'); /* nome curto que cabe no quadrinho de 320 ("Imprime: nao" cortava no celular) */ /* nome curto que cabe no quadrinho de 320 */
      }
      var btnImp = el('button', { class: 'btn btn-pequeno' + (estado.impressaoAuto ? ' on' : ''), title: 'Imprimir cada pedido novo sozinho', onclick: function () {
        estado.impressaoAuto = !estado.impressaoAuto;
        if (estado.impressaoAuto) (estado.pedidos || []).forEach(function (p) { estado.impressos[p.id] = true; });
        UI.guardarLocal('ligeiro:impressao:' + slug, estado.impressaoAuto);
        pintarImp();
        btnImp.classList.toggle('on', estado.impressaoAuto);
        UI.avisar(estado.impressaoAuto ? 'Cada pedido novo vai sair na impressora deste aparelho.' : 'Impressão só pelo botão de imprimir de cada pedido.');
      } });
      pintarImp();
      /* No celular nao existe impressao silenciosa: o botao so aparece em tela grande (computador do caixa). */
      if (navigator.maxTouchPoints > 0 && window.innerWidth < 900) btnImp.hidden = true;
      raiz.appendChild(el('header', { class: 'painel-topo topo-app' + (topoComTema ? '' : ' topo-ligeiro') }, [
        /* o mesmo da cozinha e do entregador: a logo da loja oficial ou o mascote do Ligeiro (sem nada, o topo ficava torto) */
        el('img', { class: 'logo-mini', src: (UI.lojaOficial(slug) && UI.lojaOficial(slug).logo) || 'img/mascote-192.webp', alt: '', width: '40', height: '40' }),
        el('div', { class: 'nome', text: estado.loja.nome }),
        el('div', { class: 'painel-topo-acoes' }, [
          rotuloTopo(el('a', { class: 'btn btn-pequeno', href: '#/' + estado.loja.cidadeSlug + '/' + slug, target: '_blank', rel: 'noopener', title: 'Abre a sua loja em outra aba, do jeito que o cliente vê' }), 'olho', 'Ver loja', 'Ver loja'),
          estado.equipe ? null : estado.loja.demoPainel && (window.LIGEIRO_CONFIG || {}).whatsappLigeiro
            /* demonstracao: a duvida vai para o WhatsApp do Ligeiro (a conta e os planos ficam para depois da conversa) */
            ? rotuloTopo(el('a', { class: 'btn btn-pequeno', href: R.linkWhatsapp(window.LIGEIRO_CONFIG.whatsappLigeiro, 'Oi! Vi o painel de demonstração da ' + estado.loja.nome + ' no Ligeiro e queria tirar umas dúvidas.'), target: '_blank', rel: 'noopener', title: 'Tirar dúvidas no WhatsApp' }), 'conversa', 'Tirar dúvidas', 'Dúvidas')
            : rotuloTopo(el('a', { class: 'btn btn-pequeno', href: '#/conta', title: 'Sua loja e sua assinatura' }), 'conta', 'Minha conta', 'Conta'),
          btnImp, btnSom,
          /* "Sair" so para a equipe (que nao tem Minha conta). O dono sai em Minha conta: no topo, um toque sem querer
             deslogava o celular e o apito dos pedidos parava */
          estado.equipe ? rotuloTopo(el('button', { class: 'btn btn-pequeno', onclick: sairDoPainel }), 'sair', 'Sair', 'Sair') : null,
        ]),
      ]));

      /* as abas grudam logo abaixo do topo, seja qual for a altura dele (tema, celular com duas linhas) */
      var topoEl = raiz.querySelector('.painel-topo');
      var medirTopo = function () { if (topoEl) raiz.style.setProperty('--altura-painel-topo', topoEl.offsetHeight + 'px'); };
      medirTopo();
      if (window.ResizeObserver && topoEl) new ResizeObserver(medirTopo).observe(topoEl);
      setTimeout(medirTopo, 600);

      /* a Loja do Ligeiro aparece para este dono? (o tutorial ganha um passo mostrando o banner) */
      if (!estado.equipe && window.LigeiroServicos && store.usuarioAtual) store.usuarioAtual().then(function (u) { estado.servicosVisivel = window.LigeiroServicos.visivel(u && u.email); }).catch(function () { /* sem o passo */ });
      var abas = el('nav', { class: 'abas-painel abas-principais' });
      /* abas com icone de traco (o desenho do topo), no lugar dos emojis */
      /* no celular as cinco cabem numa linha (icone em cima, nome curto embaixo), como o topo: antes Ajustes e Minha loja ficavam fora da tela */
      /* "Menu" (comida) ou "Itens" (outras lojas), igual no celular e no PC */
      var defs = [['pedidos', 'Pedidos', 'lista'], ['cardapio', R.catalogo(estado.loja).comida ? 'Menu' : 'Itens', 'cardapio'], ['vendas', 'Vendas', 'vendas'], ['ajustes', 'Ajustes', 'ajustes'], ['links', 'Minha loja', 'loja', 'Loja']];
      /* equipe: so a fila (sem as abas) */
      if (estado.equipe) { defs = defs.slice(0, 1); abas.hidden = true; }
      defs.forEach(function (d) {
        var b = el('button', { class: 'aba-painel' + (estado.aba === d[0] ? ' ativa' : ''), dataset: { aba: d[0] }, onclick: function () { trocarAba(d[0]); } }, [UI.iconeLinha(d[2]), el('span', { class: 'rot-longo', text: d[1] }), el('span', { class: 'rot-curto', text: d[3] || d[1] })]);
        if (d[0] === 'pedidos') b.appendChild(el('span', { class: 'badge', id: 'badgePedidos', hidden: true }));
        /* Vendas: o dedo encostou e a soma ja comeca (a aba abre esperando menos) */
        if (d[0] === 'vendas') b.addEventListener('pointerdown', function () { buscarVendas(estado.diasVendas || 7).catch(function () { /* a aba avisa */ }); });
        abas.appendChild(b);
      });
      raiz.appendChild(abas);
      raiz.appendChild(el('section', { class: 'secao', id: 'secaoPainel' }));

      pararTudo();
      estado.parar.push(lojaViva.assistir(function (loja) {
        if (!loja) return;
        var mpMudou = !!estado.loja && !!loja.mpAtivo !== !!estado.loja.mpAtivo;
        estado.loja = loja;
        if (mpMudou) ligarMP();
        if (estado.aba === 'pedidos') desenharCabecaPedidos();
        if (estado.aba === 'cardapio') desenharCardapio(true);
        carregarFotos(loja).then(function (mudou) { if (mudou && estado.aba === 'cardapio') desenharCardapio(true); });
      }));
      /* fila de pe 60 s sem o banco recusar: zera a marca da recarga (o primeiro retorno pode vir do cache, antes da recusa) */
      var zerarRecarga = setTimeout(esquecerRecarga, 60000);
      var pararZerar = function () { clearTimeout(zerarRecarga); };
      estado.parar.push(pararZerar);
      /* fila do dia de operacao (desde as 5h; de madrugada, desde as 5h de ontem): o inicio nao muda a cada abertura,
         entao reabrir em menos de 30 min so paga o que mudou */
      var inicio = new Date(); if (inicio.getHours() < 5) inicio.setDate(inicio.getDate() - 1);
      inicio.setHours(5, 0, 0, 0);
      var desde = inicio.toISOString();
      /* A fila escuta SO o que esta andando (aguardando, pago, preparando, pronto). O celular que volta do bloqueio
         depois de 30 min rele so esses (antes relia todos os pedidos do dia, ate 150 leituras por volta). Concluidos
         e cancelados do dia vem quando o dono abre a lista; o que ficou andando de outros dias vem na mesma escuta */
      estado.deOutrosDias = [];
      estado.encerrados = null;
      estado.filaChegou = false;
      var ATIVOS = [R.STATUS.AGUARDANDO, R.STATUS.PAGO, R.STATUS.PRODUCAO, R.STATUS.PRONTO];
      /* a escuta da fila se refaz: dia novo (sem recarregar) e volta do limite do banco */
      var pararFila = function () {};
      var filaNoLimite = false;
      function assinarFila() {
        pararFila();
        pararFila = store.assistirPedidos(slug, function (listaToda) {
        if (filaNoLimite || raiz.querySelector('.faixa-limite')) { filaNoLimite = false; var fx = raiz.querySelector('.faixa-limite'); if (fx) fx.remove(); }
        /* do dia de trabalho, na fila; de outros dias, o aviso de concluir todos (Pix velho so passa pelo vencimento) */
        var lista = [], velhos = [], pixVelhos = [];
        listaToda.forEach(function (x) {
          if (String(x.criadoEm || '') >= desde) lista.push(x);
          /* Pix do site (Mercado Pago) de outro dia: so o vencimento cuida dele */
          else if (x.status === R.STATUS.AGUARDANDO && R.pagaPeloSite(x)) pixVelhos.push(x);
          /* Pix combinado no WhatsApp de outro dia (feito de madrugada, pago depois das 5 h): fica na fila, com o
             Recebi o Pix e o Cancelar. Antes ia para o vencimento, que nao vale para ele, e sumia do painel */
          else if (x.status === R.STATUS.AGUARDANDO) lista.push(x);
          else velhos.push(x);
        });
        estado.deOutrosDias = velhos;
        if (pixVelhos.length) conferirPixVencidos(pixVelhos);
        /* saiu da fila (concluido ou cancelado): a versao nova ja veio junto com a escuta e esta no aparelho */
        if (estado.statusAntes) {
          var naFila = {};
          lista.forEach(function (x) { naFila[x.id] = true; });
          Object.keys(estado.statusAntes).forEach(function (id) {
            if (naFila[id] || ATIVOS.indexOf(estado.statusAntes[id]) < 0) return;
            estado.statusAntes[id] = 'fora';
            if (!store.pedidoDoCache) return;
            store.pedidoDoCache(slug, id).then(function (x) {
              if (!x || !vivo || ATIVOS.indexOf(x.status) >= 0) return;
              estado.statusAntes[id] = x.status;
              if (estado.encerrados) estado.encerrados[id] = x;
              if (x.status === R.STATUS.CANCELADO && x.canceladoPor === 'cliente') {
                UI.soar('cancelado');
                UI.avisar('O cliente cancelou ' + oPedido(x) + '.');
              }
              /* cancelado com estoque reservado que ainda nao voltou (o celular do cliente fechou antes): volta agora */
              if (x.status === R.STATUS.CANCELADO) devolverReserva(x);
              if (estado.aba === 'pedidos') desenharPedidos();
            });
          });
        }
        var novos = [];
        if (estado.conhecidos) {
          lista.forEach(function (p) { if (!estado.conhecidos[p.id] && R.EM_ANDAMENTO.indexOf(p.status) >= 0 && p.status !== R.STATUS.PRODUCAO && p.status !== R.STATUS.PRONTO) novos.push(p.id); });
        }
        /* o que mudou desde a ultima vez: Pix que caiu e pedido que o cliente cancelou ganham som proprio */
        if (estado.statusAntes) {
          lista.forEach(function (p) {
            var antes = estado.statusAntes[p.id];
            if (!antes || antes === p.status) return;
            if (p.status === R.STATUS.PAGO && (antes === R.STATUS.AGUARDANDO || antes === R.STATUS.CANCELADO || (antes === 'fora' && p.pagoAposCancelar)) && R.pagaPeloSite(p)) {
              UI.soar('pago'); UI.vibrar([80, 40, 160]);
              var comoPagou = p.formaPagamento === 'cartao_online' ? 'Cartão ' + daSenha(p) + ' aprovado' : 'Pix ' + daSenha(p) + ' caiu';
              UI.avisar(p.pagoAposCancelar ? comoPagou + ' depois do cancelamento. Confira com o cliente.' : comoPagou + '! Pode começar.');
            } else if (p.status === R.STATUS.CANCELADO && p.canceladoPor === 'cliente') {
              UI.soar('cancelado');
              UI.avisar('O cliente cancelou ' + oPedido(p) + '.');
            }
          });
        }
        /* guarda tambem quem saiu da fila: um cancelado que foi pago depois volta e apita como Pix que caiu */
        estado.statusAntes = estado.statusAntes || {};
        lista.forEach(function (p) { estado.statusAntes[p.id] = p.status; });
        estado.conhecidos = estado.conhecidos || {};
        lista.forEach(function (p) { estado.conhecidos[p.id] = true; });
        estado.pedidos = lista;
        estado.filaChegou = true; /* antes disso a lista vazia e "carregando", nao "nenhum pedido" */
        conferirPixVencidos(lista);
        estado.novos = novos;
        if (novos.length) {
          UI.soar('apito'); UI.vibrar([200, 100, 200]);
          /* Pix combinado: a loja precisa chamar o cliente (ou esperar ele chamar) e confirmar quando cair */
          var soUm = novos.length === 1 && lista.filter(function (p) { return p.id === novos[0]; })[0];
          UI.avisar(novos.length > 1 ? novos.length + ' pedidos novos!' : soUm && R.pixCombinado(soUm) && soUm.status === R.STATUS.AGUARDANDO ? 'Pedido novo! Combine o Pix com o cliente no WhatsApp.' : 'Pedido novo!');
        }
        imprimirNovosSozinho(lista);
        if (estado.mp) estado.mp.processar(lista);
        atualizarBadge();
        if (estado.aba === 'pedidos') desenharPedidos();
      }, { status: ATIVOS, aoErro: function (e) {
        /* banco gratis no limite de hoje: nao e o login. Os clientes vao para o WhatsApp da loja ate zerar; o relogio
           tenta de novo a cada 10 min (a escuta que deu erro morre) */
        if (D.ehLimite && D.ehLimite(e)) {
          filaNoLimite = true; estado.filaTentouEm = Date.now(); UI.faixaLimite(raiz);
          /* a faixa explica: a lista nao fica no "carregando" para sempre */
          if (!estado.filaChegou) { estado.filaChegou = true; if (estado.aba === 'pedidos') desenharPedidos(); }
          return;
        }
        /* o banco recusou a fila: a conta saiu (ou caiu). Volta pro login em vez de ficar mostrando "nenhum pedido".
           Recarrega uma vez so; se recusar de novo, mostra que a conta nao tem acesso */
        pararZerar();
        marcarLogado(false);
        if (!podeRecarregar()) { telaSemAcesso(); return; }
        UI.avisar('Sua sessão caiu. Entre de novo.');
        /* token novo antes de recarregar: pega e-mail recem conferido ou permissao nova */
        var token = store.obterIdToken ? store.obterIdToken(true) : Promise.resolve();
        token.catch(function () { /* sem conta: a recarga pede a senha */ }).then(function () { setTimeout(function () { location.reload(); }, 1200); });
      } });
      }
      assinarFila();
      estado.parar.push(function () { pararFila(); });
      /* cancelado com o dinheiro pago pelo site (a loja cancelou, ou pagou depois de cancelado): lista pequena propria,
         de qualquer dia, ate devolver. So o dono devolve */
      estado.aDevolver = [];
      estado.corrigidos = {};
      if (!estado.equipe) estado.parar.push(store.assistirPedidos(slug, function (l) {
        /* o devolvido sai daqui e volta para "Cancelados hoje" ja na versao nova (sem o botao) */
        if (estado.encerrados) l.forEach(function (p) { if (estado.encerrados[p.id]) estado.encerrados[p.id] = p; });
        /* devolvido de antes (so com devolvidoEm, ainda "pago"): vira "devolvido" e sai da consulta. Sem isso os devolvidos
           ocupavam as 50 vagas dela para sempre e o proximo cancelado pago nao aparecia aqui. Uma vez por pedido */
        l.forEach(function (p) {
          if (!p.devolvidoEm || p.pagamentoStatus !== 'pago' || estado.corrigidos[p.id]) return;
          estado.corrigidos[p.id] = true;
          store.atualizarPedido(slug, p.id, { pagamentoStatus: 'devolvido' }).catch(function () { /* fica para a proxima abertura */ });
        });
        estado.aDevolver = l.filter(pagoPeloSite);
        if (estado.aba === 'pedidos') desenharPedidos();
      }, { devolver: true }));

      /* avisos com a tela apagada: o mensageiro ja tem? (o cartao aparece so depois) e o aparelho continua inscrito? */
      if (window.LigeiroAvisos) {
        var semAvisos = window.LigeiroAvisos.situacao() === 'sem';
        window.LigeiroAvisos.preparar().then(function (sit) {
          if (semAvisos && sit !== 'sem' && vivo && estado.aba === 'pedidos') desenharCabecaPedidos();
          window.LigeiroAvisos.conferirAparelho(slug, 'painel');
          window.LigeiroAvisos.vigiar(slug, 'painel');
        });
      }
      /* Pix automatico (Mercado Pago), se a loja ligou */
      ligarMP();
      /* assinatura da conta do dono (o cartao redesenha quando chegar) */
      carregarConta().then(function () { if (estado.aba === 'pedidos') desenharCabecaPedidos(); });

      /* "ha 3 min" precisa andar mesmo sem pedido novo */
      var relogio = setInterval(function () {
        /* painel aberto de um dia para o outro (o PC do caixa): virou o dia de trabalho e nao ha pedido andando, a fila
           passa a contar do dia novo (sem recarregar: o som liberado pelo toque continua valendo). Com pedido andando,
           espera o proximo minuto */
        var hoje = new Date(); if (hoje.getHours() < 5) hoje.setDate(hoje.getDate() - 1);
        hoje.setHours(5, 0, 0, 0);
        /* so pedido recente segura a virada: o esquecido de ontem nao (ele vai para "De outros dias") */
        var recente = new Date(Date.now() - 3 * 3600e3).toISOString();
        var andando = (estado.pedidos || []).some(function (x) { return R.EM_ANDAMENTO.indexOf(x.status) >= 0 && String(x.criadoEm || '') >= recente; });
        if (hoje.toISOString() !== desde && !andando) { desde = hoje.toISOString(); estado.encerrados = null; assinarFila(); }
        /* banco no limite: tenta de novo a cada 10 min; quando a cota zerar, a fila volta sozinha e a faixa sai */
        else if (filaNoLimite && Date.now() - (estado.filaTentouEm || 0) > 10 * 60 * 1000) { estado.filaTentouEm = Date.now(); assinarFila(); }
        if (estado.aba === 'pedidos') desenharPedidos();
        /* horario automatico: o cartao da loja passa de aberta para fechada (e volta) sozinho, sem ninguem mexer */
        raiz.querySelectorAll('.status-loja').forEach(function (n) {
          var novo = interruptorLoja();
          if (n.dataset.situacao !== novo.dataset.situacao) n.replaceWith(novo);
        });
        conferirPixVencidos(estado.pedidos || []); /* Pix vence mesmo sem mudar nada na fila */
        /* pedido pago parado em "Novos" ha mais de 5 minutos: lembrete suave, no maximo a cada 2 minutos */
        var parados = (estado.pedidos || []).filter(function (p) { return p.status === R.STATUS.PAGO && Date.now() - new Date(p.pagoEm || p.criadoEm).getTime() > 5 * 60 * 1000; });
        if (parados.length && Date.now() - (estado.ultimoLembrete || 0) > 2 * 60 * 1000) {
          estado.ultimoLembrete = Date.now();
          UI.soar('lembrete');
          UI.avisar(parados.length === 1 ? maiuscula(aSenhaN(parados[0])) + ' está esperando para começar.' : parados.length + ' pedidos esperando para começar.');
        }
      }, 60000);
      estado.parar.push(function () { clearInterval(relogio); });

      trocarAba(estado.aba);
      /* primeiro o aceite dos termos (se faltar); depois, na primeira vez de uma loja nova, o tutorial */
      setTimeout(function () {
        if (!raiz.isConnected) return;
        pedirAceiteDosTermos(function () {
          if (!estado.equipe && !mpVolta && estado.loja && estado.loja.configurada === false && !UI.lerLocal(CHAVE_TOUR)) abrirTour();
        });
      }, 900);
    }

    /* Pix vencido que ficou pra tras (cliente fechou a aba): sai da fila sozinho.
       O relogio deste aparelho so diz quando perguntar; quem decide e o mensageiro, pelo relogio dele. */
    function conferirPixVencidos(lista) {
      estado.vencendo = estado.vencendo || {};
      lista.forEach(function (p) {
        var marca = estado.vencendo[p.id];
        if (!R.pixVencido(p) || marca === true || (marca && Date.now() < marca)) return;
        estado.vencendo[p.id] = true;
        pixVenceuMesmo(p).then(function (venceu) {
          if (!vivo) return;
          /* ainda nao venceu (ou sem resposta): pergunta de novo daqui a 2 minutos */
          if (!venceu) { estado.vencendo[p.id] = Date.now() + 2 * 60 * 1000; return; }
          /* transacao: so cancela se o pedido ainda espera o Pix (o pagamento pode ter caido agora) */
          return store.cancelarPixVencido(slug, p.id);
        }).catch(function () { /* tenta na proxima */ estado.vencendo[p.id] = false; });
      });
    }
    /* Pergunta ao mensageiro (/status). O novo responde "vencido"; o antigo nao, e ai vale o relogio daqui, como antes. */
    function pixVenceuMesmo(p) {
      var cfg = window.LIGEIRO_CONFIG || {};
      if (D.modoDemo || !cfg.proxyMercadoPago) return Promise.resolve(true);
      return fetch(cfg.proxyMercadoPago.replace(/\/$/, '') + '/status?loja=' + encodeURIComponent(slug) + '&pedido=' + encodeURIComponent(p.id))
        .then(function (r) { return r.json().then(function (j) { return r.ok && j && typeof j === 'object' ? j : null; }); })
        .catch(function () { return null; })
        .then(function (resp) {
          if (!resp || resp.status === 'pago') return false; /* sem resposta nao cancela as cegas; pago: o pedido muda sozinho */
          if ('vencido' in resp) return resp.vencido === true;
          return true;
        });
    }

    function pararTudo() {
      if (estado.mp) { estado.mp.parar(); estado.mp = null; }
      estado.parar.forEach(function (f) { try { f(); } catch (_) { /* ignora */ } });
      estado.parar = [];
    }

    /* Ajustes mudados e nao salvos: sair da aba (ou ir ao Mercado Pago) perdia tudo sem aviso */
    function ajustesPendentes() { var s = $('secaoPainel'); return estado.aba === 'ajustes' && !!(s && s.querySelector('.salvar-estado.pendente')); }
    function trocarAba(aba) {
      if (ajustesPendentes()) { /* inclusive tocar em Ajustes de novo, que redesenha a aba */
        UI.perguntar('Você mudou os ajustes e ainda não salvou. Sair sem salvar?', { sim: 'Sair sem salvar', nao: 'Voltar para salvar' }).then(function (sim) {
          if (sim) { var s = $('secaoPainel'); var p = s && s.querySelector('.salvar-estado.pendente'); if (p) p.classList.remove('pendente'); trocarAba(aba); }
        });
        return;
      }
      estado.aba = aba;
      raiz.querySelectorAll('.aba-painel').forEach(function (b) { b.classList.toggle('ativa', b.dataset.aba === aba); });
      var s = $('secaoPainel');
      UI.limpar(s);
      if (aba === 'pedidos') { desenharCabecaPedidos(); desenharPedidos(); }
      else if (aba === 'cardapio') desenharCardapio();
      else if (aba === 'vendas') desenharVendas();
      else if (aba === 'ajustes') { estado.cupons = null; desenharAjustes(); } /* cupons de novo do banco: outro aparelho pode ter mexido */
      else if (aba === 'links') desenharLinks();
      window.scrollTo(0, 0);
    }

    function atualizarBadge() {
      var b = $('badgePedidos');
      if (!b) return;
      var n = estado.pedidos.filter(function (p) { return p.status === R.STATUS.AGUARDANDO || p.status === R.STATUS.PAGO; }).length;
      b.hidden = n === 0;
      b.textContent = n;
    }

    /* ---------------------------------------------------------- pedidos */
    /* O que o cliente ve agora: aberta (recebendo pedidos, inclusive aberta antes do horario pelo "Abrir agora"), fechada
       na chave, ou fechada pelo horario cadastrado (abre sozinha na proxima faixa). */
    /* frases curtas de proposito: uma linha so ate no celular de 320 px (a coluna do texto tem 160 px), em qualquer fonte */
    function situacaoDaLoja(l) {
      if (l.aberta === false) return { classe: 'fechada', titulo: 'Loja fechada', sub: 'Não recebe pedidos' };
      if (l.usarHorarios && l.horarios && !R.dentroDoHorario(l.horarios) && !R.abertaForaDoHorario(l)) {
        var abre = R.proximaAbertura(l);
        return { classe: 'horario', titulo: 'Fora do horário', sub: abre ? 'Abre sozinha às ' + abre : 'Hoje não abre mais' };
      }
      var fecha = R.fechamentoDeHoje(l);
      /* amostra: aparece aberta no site, mas o pedido nao sai */
      return { classe: 'aberta', titulo: 'Loja aberta', sub: l.amostra === true ? 'Aparece aberta no site da amostra' : fecha ? 'Fecha sozinha às ' + fecha : 'Recebendo pedidos' };
    }

    /* "Abrir agora" fora do horario: precisa do mensageiro que aceita o pedido nessa hora (o antigo recusaria no pagamento) */
    function abrirAgoraPossivel() { return recursoNoAr('abrir-agora'); }

    /* A chave e o que o cliente ve: ligada = recebendo pedidos agora. Fora do horario ela fica desligada, e ligar abre a loja
       na hora (antes so mudava para "Fora do horario" e o site continuava fechado). Desligar o que foi aberto antes do
       horario volta para o horario de sempre; desligar dentro do horario fecha ate o dono ligar de novo, como sempre foi */
    function abrirLoja() {
      var l = estado.loja;
      var fim = R.fimDeAbrirAgora(l);
      var falhou = function () { /* ja avisou */ };
      if (!fim) { salvarLoja(l.abertaAte ? { aberta: true, abertaAte: '' } : { aberta: true }, 'Loja aberta para pedidos').catch(falhou); return; }
      abrirAgoraPossivel().then(function (pode) {
        if (!pode) {
          /* mensageiro antigo: liga a chave (a loja abre sozinha no horario) e explica o que da para fazer */
          var abre = R.proximaAbertura(Object.assign({}, l, { aberta: true }));
          var texto = abre ? 'A loja abre sozinha às ' + abre + ', no horário cadastrado. Para abrir antes, mude o horário em Ajustes.' : 'Hoje a loja não abre mais pelo horário cadastrado. Para abrir agora, mude o horário em Ajustes.';
          if (l.aberta === false) salvarLoja({ aberta: true }).then(function () { UI.avisar(texto); }, falhou);
          else UI.avisar(texto);
          return;
        }
        var mudancas = { aberta: true, abertaAte: fim.toISOString() };
        var fecha = R.fechamentoDeHoje(Object.assign({}, l, mudancas));
        salvarLoja(mudancas, fecha ? 'Loja aberta agora. Fecha sozinha às ' + fecha + '.' : 'Loja aberta agora.').catch(falhou);
      });
    }

    function interruptorLoja() {
      var l = estado.loja;
      var s = situacaoDaLoja(l);
      var aberta = s.classe === 'aberta';
      /* fora do horario, a pergunta ao mensageiro ja sai agora: o toque na chave abre sem esperar */
      if (s.classe === 'horario') abrirAgoraPossivel();
      var chave = el('button', { class: 'chave' + (aberta ? ' on' : ''), type: 'button', role: 'switch', 'aria-checked': aberta ? 'true' : 'false', 'aria-label': 'Receber pedidos' });
      chave.addEventListener('click', function () {
        var atual = estado.loja;
        if (!R.lojaAberta(atual)) { abrirLoja(); return; }
        /* aberta antes do horario: desligar so tira o "Abrir agora" (e a loja abre sozinha no horario, como antes) */
        var soAgora = !!(atual.usarHorarios && atual.horarios && !R.dentroDoHorario(atual.horarios));
        var fechar = soAgora ? { abertaAte: '' } : (atual.abertaAte ? { aberta: false, abertaAte: '' } : { aberta: false });
        var trocar = function () { salvarLoja(fechar, 'Loja fechada: pedidos novos pararam de entrar').catch(function () { /* ja avisou */ }); };
        /* fechar = parar de receber pedido NOVO. O que ja entrou continua aqui ate concluir (Pix vencido nao conta:
           ele sai da fila sozinho) */
        var andando = estado.pedidos.filter(function (p) {
          return [R.STATUS.PAGO, R.STATUS.PRODUCAO, R.STATUS.PRONTO].indexOf(p.status) >= 0 || (p.status === R.STATUS.AGUARDANDO && !R.pixVencido(p));
        });
        if (!andando.length) { trocar(); return; }
        var pix = andando.filter(function (p) { return p.status === R.STATUS.AGUARDANDO; }).length;
        var texto = 'Pedidos novos param de entrar. ' +
          (andando.length === 1 ? 'O pedido que já entrou continua aqui até você concluir.' : 'Os ' + andando.length + ' pedidos que já entraram continuam aqui até você concluir.') +
          (pix === 1 ? ' Um deles ainda espera o Pix: se o cliente pagar, ele entra normalmente.' : pix > 1 ? ' ' + pix + ' deles ainda esperam o Pix: se o cliente pagar, eles entram normalmente.' : '');
        UI.perguntar(texto, { titulo: 'Fechar a loja?', sim: 'Fechar', nao: 'Voltar' }).then(function (sim) { if (sim) trocar(); });
      });
      /* cartao na cor do estado, bolinha "ao vivo" quando esta recebendo pedidos */
      var cartao = el('div', { class: 'interruptor status-loja ' + s.classe, role: 'status' }, [
        el('span', { class: 'status-ponto', 'aria-hidden': 'true' }),
        el('b', { class: 'status-titulo', text: s.titulo }),
        el('small', { class: 'status-sub', text: s.sub }),
        chave,
      ]);
      cartao.dataset.situacao = s.classe + '|' + s.sub; /* o relogio de 60 s so redesenha se isto mudar */
      return cartao;
    }

    /* amostra: loja montada pelo Ligeiro para apresentar a um dono. Nao recebe pedidos, e o Mercado Pago e os avisos do
       celular ficam desligados (o dinheiro e os apitos seriam de quem montou, nao do dono) */
    function avisoAmostra() {
      return el('div', { class: 'aviso-plano aviso-espera', role: 'note' }, [
        el('span', { class: 'aviso-plano-ico', 'aria-hidden': 'true' }, [UI.iconeLinha('loja')]),
        el('span', { class: 'aviso-plano-texto' }, [
          el('b', { text: 'Esta loja é uma amostra' }),
          el('span', { text: 'O site mostra a faixa AMOSTRA e não recebe pedidos. Quando o dono fechar, entregue pela Central.' }),
        ]),
      ]);
    }

    function desenharCabecaPedidos() {
      var s = $('secaoPainel');
      if (!s) return;
      var antigo = $('cabecaPedidos');
      var avisoMP = estado.loja.mpAtivo && estado.mpStatus ? el('p', { class: 'aviso', style: { fontSize: '14px' } }, [UI.iconeLinha('raio'), el('span', { text: estado.mpStatus })]) : null;
      /* equipe: sem assinatura, primeiros passos e interruptor da loja (so o dono mexe na loja) */
      var cabeca = el('div', { id: 'cabecaPedidos', class: 'pilha' }, estado.equipe ? [cartaoAvisos()] : (estado.loja.amostra === true ? [avisoAmostra(), interruptorLoja(), cartaoAvisosAmostra()] : [estado.loja.demoPainel ? null : cartaoAssinatura(false), primeirosPassos(), interruptorLoja(), estado.loja.demoPainel ? cartaoAvisosAmostra() : cartaoAvisos(), estado.loja.demoPainel ? null : avisoMP]));
      if (antigo) antigo.replaceWith(cabeca); else s.insertBefore(cabeca, s.firstChild);
    }

    /* amostra: o cartao dos avisos em demonstracao. Ligar de verdade poria os apitos no celular de quem montou; aqui o dono
       toca em Ver como chega e ve a notificacao descendo do topo, com a logo da loja e o som (nada e gravado) */
    function cartaoAvisosAmostra() {
      var A = window.LigeiroAvisos;
      var l = estado.loja;
      var of = UI.lojaOficial(slug);
      var icone = (of && of.logo) || D.logoSrc(l) || 'img/mascote-192.webp';
      return el('div', { class: 'cartao cartao-avisos' }, [
        el('div', { class: 'avisos-linha' }, [
          el('span', { class: 'avisos-ico', 'aria-hidden': 'true', html: A ? A.icone() : '' }),
          el('div', { class: 'avisos-texto' }, [el('b', { text: 'Receba os pedidos com a tela apagada' }), el('span', { text: 'Com a loja ativada, o celular do dono apita quando entra pedido, mesmo com a tela apagada e o painel fechado.' })]),
        ]),
        el('div', { class: 'linha-botoes avisos-botoes' }, [
          el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: 'Ver como chega', onclick: function () {
            UI.avisoDeMentira({ icone: icone, titulo: 'Pedido novo! ' + catLoja().senha + ' 42', texto: l.nome + ': 1 item, R$ 23,00. Toque para ver.' });
          } }),
        ]),
      ]);
    }

    /* ---------------------------------------------------------- avisos com a tela apagada */
    /* Cartao na aba Pedidos ate ligar (ou "Agora nao", que esconde por 7 dias). Depois some: Testar e Desligar ficam em Minha loja. */
    function cartaoAvisos() {
      var A = window.LigeiroAvisos;
      if (!A || A.aparelhoLigado(slug, 'painel') || estado.loja.amostra === true) return null;
      var sit = A.situacao();
      if (sit === 'sem' || (Number(UI.lerLocal('ligeiro:avisos-depois:' + slug)) || 0) > Date.now()) return null;
      var texto = sit === 'instalar' ? 'No iPhone, coloque o painel na tela de início e ligue os avisos por lá. Leva 20 segundos.'
        : sit === 'bloqueado' ? A.motivo('bloqueado')
        : 'Este celular apita quando entra pedido, mesmo com a tela apagada e o painel fechado.';
      var botoes = [];
      if (sit === 'pronto') botoes.push(el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: 'Ligar avisos', onclick: function (e) { ligarAvisos(e.currentTarget); } }));
      if (sit === 'instalar') botoes.push(el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: 'Ver como', onclick: function () { A.explicarIphone(); } }));
      botoes.push(el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Agora não', onclick: function () { UI.guardarLocal('ligeiro:avisos-depois:' + slug, Date.now() + 7 * 864e5); desenharCabecaPedidos(); } }));
      return el('div', { class: 'cartao cartao-avisos' }, [
        el('div', { class: 'avisos-linha' }, [
          el('span', { class: 'avisos-ico', 'aria-hidden': 'true', html: A.icone() }),
          el('div', { class: 'avisos-texto' }, [el('b', { text: 'Receba os pedidos com a tela apagada' }), el('span', { text: texto })]),
        ]),
        el('div', { class: 'linha-botoes avisos-botoes' }, botoes),
      ]);
    }
    function ligarAvisos(botao) {
      var A = window.LigeiroAvisos;
      var texto = botao.textContent;
      botao.disabled = true; botao.textContent = 'Ligando…';
      A.ligarAparelho(slug, 'painel').then(function (j) {
        UI.soar('sucesso');
        UI.avisar(j && j.simulado ? 'Avisos ligados (na demonstração é simulado).' : 'Avisos ligados! Chegou um aviso de teste neste celular.');
      }, function (e) {
        botao.disabled = false; botao.textContent = texto;
        if (e && e.motivo === 'instalar') { A.explicarIphone(); return; }
        UI.avisar(D.erroAmigavel(e, 'Não deu para ligar os avisos agora.'));
      }).then(function () {
        if (estado.aba === 'pedidos') desenharCabecaPedidos();
        if (estado.aba === 'links') desenharLinks();
      });
    }
    /* o pedido andou: o celular do cliente (se ele quis), o entregador e a cozinha ficam sabendo. Nada no banco */
    function avisarQueAndou(p, status) {
      if (!window.LigeiroAvisos) return;
      window.LigeiroAvisos.pedidoAndou(slug, p, status).then(function (r) {
        if (r === 'sim') UI.avisar('Cliente avisado no celular.');
        /* o cliente tinha pedido aviso, mas nao chegou (desligou, trocou de celular): a loja avisa pelo WhatsApp */
        else if (r === 'nao') UI.avisar('O aviso não chegou no celular do cliente. Se precisar, avise pelo WhatsApp.');
      });
    }
    /* o WhatsApp do pedido ja mandado neste aparelho (por status), para o botao mostrar "Avisado" */
    function zapMandados() { return UI.lerLocal('ligeiro:zap-mandados') || {}; }
    function marcarZap(id, status) {
      var m = zapMandados();
      m[id] = status;
      var ids = Object.keys(m);
      if (ids.length > 300) ids.slice(0, ids.length - 300).forEach(function (k) { delete m[k]; });
      UI.guardarLocal('ligeiro:zap-mandados', m);
    }

    /* ---------------------------------------------------------- assinatura */
    function dataBR(d) { return new Date(d).toLocaleDateString('pt-BR'); }
    /* A assinatura e da conta do dono (estado.conta); sem conta, vale o espelho na loja. */
    function fonteAssinatura() { return estado.conta && estado.conta.plano ? estado.conta : estado.loja; }
    function precoAssinatura(tipo) {
      var p = (fonteAssinatura().plano || {});
      return R.precoDoPlano(p.planoId || 'uma', tipo, fonteAssinatura());
    }
    function carregarConta() {
      if (!estado.loja.donoEmail || !store.obterConta) return Promise.resolve(null);
      return store.obterConta(estado.loja.donoEmail).then(function (c) { estado.conta = c; return c; }).catch(function () { return null; });
    }

    /*
     * Cartao "Assinatura" na aba Pedidos: so aparece quando precisa de atencao (vencendo, vencida, bloqueada ou
     * periodo gratis). Em dia, some. Mensal/anual, encerrar e pagar em dia ficam em Minha conta.
     */
    function cartaoAssinatura(sempre) {
      var fonte = fonteAssinatura();
      var a = R.assinatura(fonte);
      var plano = fonte.plano || {};
      var valor = precoAssinatura(a.tipo);
      var periodo = a.tipo === 'anual' ? 'ano' : 'mês';
      var nomePlano = R.planoPorId(plano.planoId || 'uma').nome;
      /* periodo gratis (7 dias): o cartao so aparece nos 3 ultimos; antes ficava a semana toda em cima do interruptor e dos pedidos */
      var tranquila = a.estado === 'ativa' || (a.estado === 'gratis' && (a.cortesia || a.dias > 3));
      /* a fatura do mes (Pix ou boleto) perto de vencer, ou vencida: o aviso e daqui (sem os avisos pagos do Asaas) */
      var C = window.LigeiroCobranca;
      var fatura = estado.conta && C && C.faturaAberta ? C.faturaAberta(estado.conta) : null;
      /* assinatura viva no Asaas: renova sozinha. Perto de vencer sem fatura aberta nao pede nada (o link abriria outra) */
      var comAssinatura = !D.modoDemo && !!(estado.conta && C && C.assinaturaAtiva && C.assinaturaAtiva(estado.conta));
      if (comAssinatura && a.estado === 'vencendo') tranquila = true;
      if (fatura) tranquila = false;
      if (!sempre && tranquila) return null;
      var textos = {
        gratis: 'Seu período grátis vai até ' + dataBR(a.limite) + (a.dias > 0 ? ' (' + a.dias + (a.dias === 1 ? ' dia' : ' dias') + ')' : ' (acaba hoje)') + '. Depois é ' + dinheiro(valor) + ' por ' + periodo + ', no Pix ou no cartão, aqui mesmo.',
        ativa: a.cortesia ? 'Assinatura liberada pelo Ligeiro.' : 'Assinatura paga até ' + dataBR(a.limite) + '.',
        vencendo: (a.gratis ? 'Seu período grátis termina' : 'Sua assinatura vence') + ' em ' + a.dias + (a.dias === 1 ? ' dia' : ' dias') + ' (' + dataBR(a.limite) + '). Assine para a loja não parar.',
        vencida: 'Assinatura vencida desde ' + dataBR(a.limite) + '. A loja segue no ar por mais ' + Math.max(0, a.tolerancia + a.dias) + (Math.max(0, a.tolerancia + a.dias) === 1 ? ' dia.' : ' dias.'),
        bloqueada: a.gratis ? 'Os dias grátis acabaram em ' + dataBR(a.limite) + ': o site parou de aceitar pedidos. Assine e ele volta na hora.' : 'Assinatura vencida há mais de ' + a.tolerancia + ' dias: o site parou de aceitar pedidos. Pague e ele volta assim que confirmarmos.',
        pausada: 'Assinatura pausada pelo Ligeiro. Fale com a gente.',
        cancelada: 'Assinatura encerrada. Para voltar, reative em Minha conta.',
      };
      if (a.encerrando) textos.ativa = 'Assinatura encerrada por você: a loja fica no ar até ' + dataBR(a.limite) + '. Mudou de ideia? É só reativar.';
      var alerta = a.estado === 'vencida' || a.estado === 'bloqueada';
      var filhos = [
        el('h3', { class: alerta ? 'titulo-alerta' : null }, [alerta ? UI.iconeLinha('alerta') : null, 'Assinatura · ' + nomePlano + (a.estado === 'gratis' ? ' · período grátis' : a.estado === 'ativa' ? ' · em dia' : '')]),
        el('p', { class: 'pequeno', text: textos[a.estado] || '' }),
      ];
      if (a.estado !== 'cancelada' && a.estado !== 'pausada' && !a.cortesia) {
        /* pagamento avisado: o mesmo aviso de Minha conta (icone, titulo e uma linha), em vez de selo que virava bolha em 2 linhas */
        if (plano.avisoPagamentoEm) filhos.push(el('div', { class: 'aviso-plano aviso-espera aviso-no-cartao', role: 'note' }, [
          el('span', { class: 'aviso-plano-ico', 'aria-hidden': 'true' }, [UI.iconeLinha('ampulheta')]),
          el('span', { class: 'aviso-plano-texto' }, [el('b', { text: 'Pagamento avisado' }), el('span', { text: 'Em ' + dataBR(plano.avisoPagamentoEm) + '. Assim que confirmarmos, os dias entram na hora.' })]),
        ]));
        if (fatura) filhos.push(el('div', { class: 'aviso-plano aviso-espera aviso-no-cartao', role: 'note' }, [
          el('span', { class: 'aviso-plano-ico', 'aria-hidden': 'true' }, [UI.iconeLinha('recibo')]),
          /* plano anual: "Fatura de" (a fatura aberta pode ser a anual, ou a ultima mensal de quem acabou de trocar) */
          el('span', { class: 'aviso-plano-texto' }, [el('b', { text: (a.tipo === 'anual' ? 'Fatura de ' : 'Mensalidade de ') + dinheiro(fatura.valor) }), el('span', { text: C.textoFatura(fatura).replace(/^./, function (c) { return c.toUpperCase(); }) + (fatura.cartao && fatura.vencida ? '. O cartão não passou: pague pela fatura.' : '. Pix, boleto ou cartão.') })]),
        ]));
        filhos.push(el('div', { class: 'linha-botoes acoes-assinatura' }, [
          fatura
            ? el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: 'Pagar a fatura · ' + dinheiro(fatura.valor), onclick: abrirPagamentoAssinatura })
            : (comAssinatura && !alerta) ? null
            : el('button', { class: 'btn ' + (tranquila ? 'btn-fantasma' : 'btn-principal') + ' btn-pequeno', type: 'button', text: (a.gratis ? 'Assinar · ' : 'Pagar ') + dinheiro(valor), onclick: abrirPagamentoAssinatura }),
        ]));
      }
      return el('div', { class: 'cartao' + (tranquila ? '' : ' destaque'), id: 'cartaoAssinatura' }, filhos);
    }

    /* a janela de pagar (js/cobranca.js): o Pix aparece nela mesma. Pagou ou fechou, a conta e lida de novo e o cartao
       da assinatura some (ou muda) sozinho */
    function abrirPagamentoAssinatura() {
      var a = R.assinatura(fonteAssinatura());
      var plano = (fonteAssinatura().plano || {});
      var C = window.LigeiroCobranca;
      var atualizar = function () { carregarConta().then(function () { desenharCabecaPedidos(); if (estado.aba === 'ajustes' && typeof desenharAjustes === 'function') desenharAjustes(); }); };
      C.abrir({
        fatura: estado.conta && C.faturaAberta ? C.faturaAberta(estado.conta, { todas: true }) : null,
        /* so a assinatura que ja pagou conta como "ja assina" (a que so tem fatura ainda escolhe mensal ou anual) */
        assinatura: !D.modoDemo && !!(estado.conta && estado.conta.assinaturaAsaas && C.assinaturaAtiva && C.assinaturaAtiva(estado.conta)), atrasada: a.estado === 'vencida' || a.estado === 'bloqueada',
        valor: precoAssinatura(a.tipo), periodo: a.tipo === 'anual' ? '12 meses' : '30 dias', planoId: plano.planoId || 'uma', tipo: a.tipo, quem: estado.loja.nome, email: (estado.conta && estado.conta.email) || estado.loja.donoEmail || '',
        aoPagar: function (c) { if (c) estado.conta = c; atualizar(); },
        aoFechar: atualizar,
      });
    }

    /* abre a aba e, se tiver bloco, rola ate ele e acende (o dono nao precisa cacar o campo) */
    function irPara(aba, blocoId) {
      trocarAba(aba);
      if (!blocoId) return;
      var alvo = $(blocoId);
      if (!alvo) return;
      var reduzir = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var topo = alvo.getBoundingClientRect().top + window.pageYOffset - 88; /* abaixo da barra fixa do painel */
      window.scrollTo({ top: Math.max(0, topo), behavior: reduzir ? 'auto' : 'smooth' });
      alvo.classList.remove('realce'); void alvo.offsetWidth; alvo.classList.add('realce');
      setTimeout(function () { alvo.classList.remove('realce'); }, 2600);
    }

    /* Loja recem-criada: o que falta pra vender, com um toque pra cada coisa. Some quando o dono manda. */
    function primeirosPassos() {
      var l = estado.loja;
      if (l.configurada !== false) return null;
      var comPreco = (l.produtos || []).filter(function (p) { return p.ativo !== false && p.preco > 0; }).length;
      /* ja entrou pedido neste aparelho alguma vez (a fila e so do dia: sem guardar, o item voltava a ficar pendente) */
      function teveVenda() { var k = 'ligeiro:teve-pedido:' + slug; if ((estado.pedidos || []).length) { UI.guardarLocal(k, true); return true; } return !!UI.lerLocal(k); }
      /* na ordem do que mais importa para vender; cada item leva direto ao bloco certo (e acende ele).
         [feito, titulo, dica, icone, aba, bloco] */
      var cat = R.catalogo(l);
      var itens = [
        /* Pix combinado no WhatsApp tambem resolve o pagamento (loja que escolheu nao usar o Mercado Pago) */
        [!!l.mpAtivo || R.pixCombinadoNaLoja(l), l.mpAtivo ? 'Recebe pelo site: ' + (l.aceitaPix !== false && R.cartaoPeloSite(l) ? 'Pix e cartão' : R.cartaoPeloSite(l) ? 'cartão' : 'Pix') : R.pixCombinadoNaLoja(l) ? 'Recebe o Pix pelo WhatsApp' : 'Conectar o Mercado Pago', 'Pix e cartão caem pagos ' + cat.naTela, 'dinheiro', 'ajustes', 'aj-pagamento'],
        [comPreco > 0, comPreco > 0 ? comPreco + (comPreco === 1 ? ' item' : ' itens') + ' com preço' : 'Montar o ' + cat.nome, comPreco > 0 ? 'Confira os valores antes de divulgar' : 'Categorias, itens e preços', 'cardapio', 'cardapio', ''],
        [l.aceitaEntrega === false || !!l.freteGratis || Number(l.taxaEntrega) > 0, 'Frete: ' + R.descreverFrete(l).replace(/^./, function (c) { return c.toLowerCase(); }).replace(/r\$/g, 'R$'), 'Taxa e tempo de entrega', 'entrega', 'ajustes', 'aj-entrega'],
        /* envio pelos Correios ligado: a tabela do frete precisa de valor (sem ela ninguem de fora consegue fechar) */
        R.enviaCorreios(l) ? [correiosPronto(l), correiosPronto(l) ? 'Frete dos Correios pronto' : 'Frete dos Correios', estado.freteAutoOk ? 'O CEP de onde sai o pacote' : 'Quanto cobrar em cada região', 'caixa', 'ajustes', 'aj-correios'] : null,
        [!!l.whatsapp, 'WhatsApp da loja', 'Para o cliente falar com você', 'telefone', 'ajustes', 'aj-dados'],
        [!!l.usarHorarios || l.aberta !== false, l.usarHorarios ? 'Horários cadastrados' : 'Horários de funcionamento', 'A loja abre e fecha sozinha', 'relogio', 'ajustes', 'aj-funcionamento'],
        [!!D.logoSrc(l) || !!(UI.lojaOficial(slug) && UI.lojaOficial(slug).logo), 'Logo da loja', 'Aparece no topo do seu site', 'imagem', 'ajustes', 'aj-aparencia'],
        [(l.produtos || []).some(function (p) { return p.foto || p.fotoUrl; }), 'Foto nos itens', 'Item com foto vende mais', 'camera', 'cardapio', ''],
        /* o teste que tira o medo: um pedido de verdade pelo proprio link (de R$ 1 no Pix, se quiser), visto chegando aqui */
        [teveVenda(), 'Pedido de teste pelo seu link', 'Peça e veja o pedido chegar aqui', 'link', 'links', ''],
      ].filter(Boolean);
      var feitos = itens.filter(function (i) { return i[0]; }).length;
      var faltam = itens.length - feitos;
      /* o que falta: um cartao por passo, com icone, titulo, dica e a setinha */
      var pendentes = el('div', { class: 'passos-lista' }, itens.filter(function (i) { return !i[0]; }).map(function (i) {
        return el('button', { class: 'passo-item', type: 'button', onclick: function () { irPara(i[4], i[5]); } }, [
          el('span', { class: 'passo-ico' }, [UI.iconeLinha(i[3])]),
          el('span', { class: 'passo-textos' }, [el('b', { text: i[1] }), el('small', { text: i[2] })]),
          el('span', { class: 'passo-seta' }, [UI.iconeLinha('avancar')]),
        ]);
      }));
      /* o que ja foi: recolhido numa linha que abre (a lista nao vira um rolo) */
      var prontos = feitos ? el('details', { class: 'passos-feitos' }, [
        el('summary', {}, [UI.iconeLinha('feito'), el('span', { text: feitos === 1 ? '1 já pronto' : feitos + ' já prontos' }), el('span', { class: 'passos-abre' }, [UI.iconeLinha('avancar')])]),
        el('div', { class: 'passos-feitos-lista' }, itens.filter(function (i) { return i[0]; }).map(function (i) {
          return el('button', { class: 'passo-feito', type: 'button', onclick: function () { irPara(i[4], i[5]); } }, [UI.iconeLinha('feito'), el('span', { class: 'passo-feito-texto', text: i[1] }), el('span', { class: 'passo-seta' }, [UI.iconeLinha('avancar')])]);
        })),
      ]) : null;
      return el('div', { class: 'cartao destaque passos-card' + (faltam ? '' : ' completo'), id: 'primeirosPassosCartao' }, [
        el('div', { class: 'passos-topo' }, [
          el('img', { class: 'passos-mascote', src: 'img/mascote-192.webp', alt: '', width: 192, height: 192 }),
          el('div', { class: 'passos-titulos' }, [
            el('h3', { text: faltam ? 'Primeiros passos' : 'Tudo pronto!' }),
            el('span', { text: faltam ? (faltam === 1 ? 'Falta 1 para a sua loja ficar completa' : 'Faltam ' + faltam + ' para a sua loja ficar completa') : 'Sua loja está completa. Agora é vender!' }),
          ]),
          el('span', { class: 'passos-conta', text: feitos + ' de ' + itens.length }),
        ]),
        el('div', { class: 'progresso-passos', role: 'progressbar', 'aria-label': 'Primeiros passos', 'aria-valuemin': '0', 'aria-valuemax': String(itens.length), 'aria-valuenow': String(feitos) }, [el('span', { style: { width: Math.round(feitos / itens.length * 100) + '%' } })]),
        faltam ? pendentes : null,
        prontos,
        /* dois atalhos lado a lado (nome curto, uma linha) e o "Pronto" embaixo com a largura toda */
        el('div', { class: 'linha-botoes passos-botoes' }, [
          el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: function () { trocarAba('links'); window.scrollTo(0, 0); } }, [UI.iconeLinha('link'), 'Meu link']),
          el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: function () { abrirTour(); } }, [UI.iconeLinha('tocar'), 'Tutorial']),
          el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: faltam ? 'Pronto, esconder' : 'Esconder esta lista', onclick: function () { salvarLoja({ configurada: true }, 'Boa! Agora é vender.').then(desenharCabecaPedidos).catch(function () { /* ja avisou */ }); } }),
        ]),
      ]);
    }

    /* ---------------------------------------------------------- tutorial com o mascote */
    /* O Ligeiro (o ratinho chef) guia o dono pelo painel num balao de fala, como um personagem de jogo: a abertura de
       boas-vindas e depois um lugar por vez, com o resto da tela escurecido. Nao bloqueia nada (o escuro nao pega toque):
       da para ir preenchendo enquanto le. Tudo no aparelho, nada no banco. */
    var CHAVE_TOUR = 'ligeiro:tutorial:' + slug;
    var tour = null;
    function passosDoTour() {
      var l = estado.loja || {};
      var cat = R.catalogo(l);
      return [
        { abertura: true, titulo: 'Bem-vindo à sua loja no Ligeiro!', texto: 'Eu sou o Ligeiro, o ajudante da ' + (l.nome || 'sua loja') + '. Em um minutinho eu te mostro onde fica cada coisa para você começar a vender.' },
        { aba: 'cardapio', alvo: '.aba-painel[data-aba=cardapio]', texto: 'Aqui mora o seu ' + cat.nome + '. Crie as categorias, os itens e os preços. Para mudar um preço, é só tocar nele e digitar.' },
        { aba: 'cardapio', alvo: '#secaoPainel .linha-produto .editar:not(.apagar)', texto: 'No lápis de cada item: até 3 fotos (foto vende mais!), preço por tamanho, estoque e oferta por tempo limitado, com foguinho no site.' },
        { aba: 'ajustes', alvo: '#aj-pagamento', texto: 'Aqui você liga o Pix e o cartão pelo Mercado Pago: o pedido já chega pago ' + cat.naTela + ', sem ninguém conferir comprovante.' + (estado.pixCombinadoOk ? ' Não quer o Mercado Pago? Ligue o Pix pelo WhatsApp.' : '') },
        { aba: 'ajustes', alvo: '#aj-entrega', texto: 'Quanto custa a entrega e em quanto tempo chega. Dá até para dar entrega grátis a partir de um valor.' },
        /* 18/11/2026: vende para outras cidades (loja de comercio, com o mensageiro que conhece os Correios) */
        correiosAparece(l) ? { aba: 'ajustes', alvo: '#aj-correios', texto: estado.freteAutoOk
          ? 'Quer vender para outras cidades? Aqui você liga o envio pelos Correios e coloca o CEP da sua loja. O frete é calculado sozinho: a cliente digita o CEP dela e escolhe PAC ou SEDEX. Quando postar, é só tocar em "Postei nos Correios" no pedido.'
          : 'Quer vender para outras cidades? Aqui você liga o envio pelos Correios e diz quanto cobra de frete em cada região do Brasil. A cliente digita o CEP e o frete entra sozinho no pedido. Quando postar, é só tocar em "Postei nos Correios" no pedido.' } : null,
        { aba: 'ajustes', alvo: '#aj-funcionamento', texto: 'Seus horários. Com eles cadastrados, a loja abre e fecha sozinha, sem você lembrar.' },
        { aba: 'links', alvo: '.aba-painel[data-aba=links]', texto: 'Aqui está o link da sua loja. Mande no WhatsApp, ponha na bio do Instagram e no Google.' },
        estado.servicosVisivel ? { aba: 'links', alvo: '.srv-banner', texto: 'E aqui fica a Loja do Ligeiro: logo, fotos do ' + cat.nome + ' e vídeo feitos pela nossa equipe, com preço fechado. O vídeo aparece no seu site com botão de play.' } : null,
        { aba: 'pedidos', alvo: '.cartao-avisos', texto: 'Os pedidos chegam aqui, apitando. Ligue os avisos para ouvir até com a tela apagada.' },
        { aba: 'pedidos', alvo: '#primeirosPassosCartao', texto: 'Pronto! Esta lista mostra o que ainda falta. Faça um pedido de teste pelo seu link e veja ele chegar aqui. Boas vendas!' },
      ].filter(Boolean); /* o passo da Loja do Ligeiro so entra quando ela aparece para este dono */
    }
    function fecharTour(concluido) {
      if (!tour) return;
      window.removeEventListener('scroll', tour.reposicionar);
      window.removeEventListener('resize', tour.reposicionar);
      document.removeEventListener('keydown', tour.tecla);
      if (tour.caixa.parentNode) tour.caixa.parentNode.removeChild(tour.caixa);
      if (tour.foco.parentNode) tour.foco.parentNode.removeChild(tour.foco);
      if (tour.escuro.parentNode) tour.escuro.parentNode.removeChild(tour.escuro);
      tour = null;
      UI.guardarLocal(CHAVE_TOUR, true);
      if (concluido) UI.soar('sucesso');
    }
    /* Termos novos (ou loja de antes do aceite registrado): o Ligeiro pede o aceite antes de tudo, no mesmo balao do
       tutorial. Sem "Pular": ou aceita, ou fica na tela (a loja continua recebendo pedidos normalmente) */
    function pedirAceiteDosTermos(depois) {
      if (estado.equipe || !estado.loja || R.termosEmDia(estado.loja) || R.ehDoLigeiro(estado.loja) || raiz.querySelector('.tour')) { if (depois) depois(); return; }
      /* so o dono aceita: o admin (Central) ou outra conta abrindo o painel nao aceita por ele. Fica guardado quem aceitou */
      var quem = D.modoDemo || !store.usuarioAtual ? Promise.resolve(null) : store.usuarioAtual().catch(function () { return null; });
      quem.then(function (u) {
        if (!vivo || !raiz.isConnected) return;
        var email = u && u.email ? String(u.email).toLowerCase() : '';
        if (!D.modoDemo && (!email || email !== String(estado.loja.donoEmail || '').toLowerCase())) { if (depois) depois(); return; }
        mostrarTermos(depois, email);
      });
    }
    function mostrarTermos(depois, email) {
      if (raiz.querySelector('.tour')) { if (depois) depois(); return; }
      var botao = el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: 'Li e aceito' });
      var caixa = el('div', { class: 'tour tour-abertura tour-termos', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Termos de uso', tabindex: '-1' }, [
        el('span', { class: 'tour-mascote-caixa' }, [el('img', { class: 'tour-mascote pulando', src: 'img/mascote-192.webp', alt: '', width: 192, height: 192 })]),
        el('div', { class: 'tour-balao entrando' }, [
          el('span', { class: 'tour-nome', text: 'Ligeiro' }),
          el('div', { class: 'tour-titulo', text: 'Combinado entre a gente' }),
          el('p', { class: 'tour-texto', text: 'Antes de continuar, confira o que combinamos. Em resumo:' }),
          el('ul', { class: 'termos-resumo' }, [
            el('li', { text: 'Quem vende é a sua loja: ' + catLoja().nome + ', preços, entrega e qualidade são seus.' }),
            el('li', { text: 'O dinheiro dos pedidos vai direto para o seu Mercado Pago. O Ligeiro não encosta nele.' }),
            el('li', { text: 'Os dados dos seus clientes são para atender e avisar da sua loja, nunca para repassar.' }),
            el('li', { text: 'Sem fidelidade: parou de pagar, a loja para de receber pedidos pelo site.' }),
          ]),
          el('p', { class: 'termos-links' }, [el('a', { href: '#/termos', target: '_blank', rel: 'noopener', text: 'Ler os termos de uso' }), el('a', { href: '#/privacidade', target: '_blank', rel: 'noopener', text: 'Política de privacidade' })]),
          el('div', { class: 'tour-rodape' }, [botao]),
        ]),
      ]);
      botao.addEventListener('click', function () {
        botao.disabled = true;
        botao.textContent = 'Guardando…';
        var aceite = { versao: R.TERMOS_VERSAO, aceitoEm: new Date().toISOString() };
        /* quem aceitou (o e-mail) fica na parte privada da loja: o documento da loja vira a copia publica da borda, que
           nao leva o e-mail do dono. Na loja fica so a versao e a data, como antes */
        var guardarQuem = store.guardarSegredo && email ? store.guardarSegredo(slug, 'termos', Object.assign({ aceitoPor: email }, aceite)) : Promise.resolve();
        guardarQuem.then(function () { return salvarLoja({ termos: aceite }); }).then(function () {
          if (caixa.parentNode) caixa.parentNode.removeChild(caixa);
          UI.soar('sucesso');
          if (depois) depois();
        }).catch(function (e) {
          botao.disabled = false;
          botao.textContent = 'Li e aceito';
          UI.avisar(D.erroAmigavel(e, 'Não deu para guardar agora. Tente de novo.'));
        });
      });
      raiz.appendChild(caixa);
      estado.parar.push(function () { if (caixa.parentNode) caixa.parentNode.removeChild(caixa); });
      try { caixa.focus({ preventScroll: true }); } catch (_) { caixa.focus(); }
    }

    function abrirTour() {
      if (tour || estado.equipe) return;
      var passos = passosDoTour();
      /* anima sempre, tambem com "Reduzir movimento" (o dono pediu): so transform e opacity, que o celular faz de graca */
      var foco = el('div', { class: 'tour-foco', 'aria-hidden': 'true', hidden: true });
      /* o escuro e uma camada com um recorte no lugar certo (sombra gigante nao aparece em todo celular) */
      var escuro = el('div', { class: 'tour-escuro', 'aria-hidden': 'true', hidden: true });
      var titulo = el('div', { class: 'tour-titulo' });
      var texto = el('p', { class: 'tour-texto' });
      var conta = el('span', { class: 'tour-conta' });
      var pular = el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Pular' });
      var proximo = el('button', { class: 'btn btn-principal btn-pequeno', type: 'button' });
      /* o nome do personagem na etiqueta da esquerda e o "3 de 7" na da direita: o rodape fica so com os botoes */
      var balao = el('div', { class: 'tour-balao' }, [el('span', { class: 'tour-nome', text: 'Ligeiro' }), conta, titulo, texto, el('div', { class: 'tour-rodape' }, [pular, proximo])]);
      var mascote = el('img', { class: 'tour-mascote', src: 'img/mascote-192.webp', alt: '', width: 192, height: 192 });
      /* a caixa flutua devagar; a imagem dentro dela pula a cada passo (dois movimentos que nao brigam) */
      var caixa = el('div', { class: 'tour', role: 'dialog', 'aria-label': 'Tutorial do painel', 'aria-live': 'polite', tabindex: '-1' }, [
        el('span', { class: 'tour-mascote-caixa' }, [mascote]),
        balao,
      ]);
      tour = { caixa: caixa, foco: foco, escuro: escuro, i: 0, alvo: '' };
      /* o escuro com o buraco em volta do lugar certo acompanha a rolagem */
      var pedido = 0;
      tour.reposicionar = function () {
        if (pedido) return;
        pedido = requestAnimationFrame(function () {
          pedido = 0;
          if (!tour) return;
          var alvo = tour.alvo && raiz.querySelector(tour.alvo);
          var r = alvo && alvo.getBoundingClientRect();
          if (!r || !r.height) { foco.hidden = true; escuro.hidden = true; return; }
          var m = 6;
          foco.hidden = false;
          escuro.hidden = false;
          var x1 = r.left - m, y1 = r.top - m, x2 = r.right + m, y2 = r.bottom + m;
          escuro.style.clipPath = 'polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ' + x1 + 'px ' + y1 + 'px, ' + x1 + 'px ' + y2 + 'px, ' + x2 + 'px ' + y2 + 'px, ' + x2 + 'px ' + y1 + 'px, ' + x1 + 'px ' + y1 + 'px)';
          foco.style.top = (r.top - m) + 'px';
          foco.style.left = (r.left - m) + 'px';
          foco.style.width = (r.width + m * 2) + 'px';
          foco.style.height = (r.height + m * 2) + 'px';
        });
      };
      tour.tecla = function (e) { if (e.key === 'Escape' && !$('modal').classList.contains('aberto')) fecharTour(false); };
      /* onde o lugar deveria ficar: logo abaixo das abas (que ficam presas no topo) */
      function destinoDe(alvo) {
        if (alvo.classList.contains('aba-painel')) return 0;
        var abas = raiz.querySelector('.abas-painel');
        var livre = abas ? abas.getBoundingClientRect().bottom + 16 : 100;
        return Math.max(0, Math.round(alvo.getBoundingClientRect().top + window.pageYOffset - livre));
      }
      function rolarAte(alvo) {
        if (!alvo) return;
        window.scrollTo({ top: destinoDe(alvo), behavior: 'smooth' });
      }
      function mostrar(i) {
        var passo = passos[i];
        tour.i = i;
        if (passo.aba && estado.aba !== passo.aba) trocarAba(passo.aba);
        tour.alvo = passo.alvo || '';
        caixa.classList.toggle('tour-abertura', !!passo.abertura); /* nome proprio: "abertura" ja e a capa da loja no tema da Conizza */
        titulo.hidden = !passo.titulo;
        titulo.textContent = passo.titulo || '';
        texto.textContent = passo.texto;
        conta.textContent = passo.abertura ? '' : i + ' de ' + (passos.length - 1);
        conta.hidden = !!passo.abertura;
        pular.hidden = i === passos.length - 1;
        proximo.textContent = passo.abertura ? 'Vamos lá!' : (i === passos.length - 1 ? 'Começar a vender' : 'Próximo');
        /* reinicia a animacao do balao e o pulo do mascote a cada passo */
        balao.classList.remove('entrando'); mascote.classList.remove('pulando'); void balao.offsetWidth;
        balao.classList.add('entrando'); mascote.classList.add('pulando');
        /* espera a aba desenhar para achar o lugar; e confere de novo quando a tela assenta (a caixa do Mercado Pago
           cresce depois de conferir a conexao e empurrava o lugar para baixo do balao) */
        var este = i;
        setTimeout(function () {
          if (!tour || tour.i !== este) return;
          rolarAte(tour.alvo && raiz.querySelector(tour.alvo));
          tour.reposicionar();
        }, 80);
        [700, 1500].forEach(function (ms) {
          setTimeout(function () {
            if (!tour || tour.i !== este) return;
            var alvo = tour.alvo && raiz.querySelector(tour.alvo);
            if (alvo && Math.abs(destinoDe(alvo) - window.pageYOffset) > 24) rolarAte(alvo);
            tour.reposicionar();
          }, ms);
        });
      }
      proximo.addEventListener('click', function () { if (tour.i >= passos.length - 1) fecharTour(true); else mostrar(tour.i + 1); });
      pular.addEventListener('click', function () { fecharTour(false); });
      window.addEventListener('scroll', tour.reposicionar, { passive: true });
      window.addEventListener('resize', tour.reposicionar);
      document.addEventListener('keydown', tour.tecla);
      raiz.appendChild(escuro);
      raiz.appendChild(foco);
      raiz.appendChild(caixa);
      /* sai do painel (outra tela): o tutorial vai junto, sem marcar como visto */
      var este = tour;
      estado.parar.push(function () { if (tour === este) { tour = null; [este.caixa, este.foco, este.escuro].forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); }); window.removeEventListener('scroll', este.reposicionar); window.removeEventListener('resize', este.reposicionar); document.removeEventListener('keydown', este.tecla); } });
      mostrar(0);
      /* o foco vai para o balao (leitor de tela le o texto), sem acender o anel de teclado no botao */
      try { caixa.focus({ preventScroll: true }); } catch (_) { caixa.focus(); }
    }

    function desenharPedidos() {
      var s = $('secaoPainel');
      if (!s) return;
      var antigo = $('listaPedidos');
      var caixa = el('div', { id: 'listaPedidos', class: 'pilha' });
      /* ficaram andando de outros dias: um aviso so, com as senhas e um toque para concluir tudo */
      var velhos = estado.deOutrosDias || [];
      if (velhos.length) {
        var senhas = velhos.map(function (x) { return x.senha; });
        var btnConcluir = el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', onclick: function (e) {
          if (estado.concluindoVelhos) return;
          var b = e.currentTarget;
          var lista = velhos.slice();
          /* concluir mexe em varios pedidos de uma vez: pergunta antes */
          UI.perguntar((lista.length === 1 ? 'O pedido sai' : 'Os ' + lista.length + ' pedidos saem') + (catLoja().comida ? ' da cozinha' : ' da separação') + ' e do entregador e ' + (lista.length === 1 ? 'conta' : 'contam') + ' nas vendas do dia em que ' + (lista.length === 1 ? 'foi feito.' : 'foram feitos.'), {
            titulo: lista.length === 1 ? 'Concluir o pedido de outro dia?' : 'Concluir os ' + lista.length + ' pedidos?', sim: 'Concluir',
          }).then(function (sim) {
            if (!sim || estado.concluindoVelhos) return;
            /* a fila se redesenha a cada pedido concluido: a marca faz o botao novo nascer ocupado */
            estado.concluindoVelhos = true;
            UI.ocupar(b, 'Concluindo…');
            Promise.all(lista.map(function (x) { return store.atualizarPedido(slug, x.id, { status: R.STATUS.FINALIZADO }); })).then(function () {
              estado.concluindoVelhos = false;
              estado.deOutrosDias = [];
              UI.avisar(lista.length === 1 ? 'Pedido concluído.' : lista.length + ' pedidos concluídos.');
              if (vivo && estado.aba === 'pedidos') desenharPedidos();
            }).catch(function () {
              estado.concluindoVelhos = false;
              if (vivo && estado.aba === 'pedidos') desenharPedidos();
              UI.avisar('Não deu para concluir agora. Confira a internet e tente de novo.');
            });
          });
        } }, [UI.iconeLinha('check'), velhos.length === 1 ? 'Concluir pedido' : 'Concluir todos']);
        if (estado.concluindoVelhos) UI.ocupar(btnConcluir, 'Concluindo…');
        var um = velhos.length === 1;
        var onde = catLoja().comida ? 'da cozinha' : 'da separação';
        var numeros = (catLoja().comida ? (um ? 'Senha ' : 'Senhas ') : (um ? 'Pedido nº ' : 'Pedidos nº ')) + (senhas.length > 1 ? senhas.slice(0, -1).join(', ') + ' e ' + senhas[senhas.length - 1] : senhas[0]);
        /* o icone num circulo e o titulo na mesma linha, o texto embaixo na largura toda e os dois botoes lado a lado (um
           embaixo do outro no 320): o desenho dos outros avisos do painel */
        caixa.appendChild(el('div', { class: 'aviso aviso-falta aviso-bloco de-outros-dias' }, [
          el('div', { class: 'aviso-cabeca' }, [el('span', { class: 'aviso-ico' }, [UI.iconeLinha('relogio')]), el('b', { text: um ? 'Um pedido ficou aberto de outro dia' : velhos.length + ' pedidos ficaram abertos de outros dias' })]),
          el('p', { class: 'aviso-corpo', text: numeros + '. ' + (um ? 'Se ele já foi entregue, conclua: ele sai ' + onde + ' e do entregador.' : 'Se já foram entregues, conclua todos de uma vez: eles saem ' + onde + ' e do entregador.') }),
          el('div', { class: 'aviso-botoes' }, [
            btnConcluir,
            /* ver antes de concluir: abre a lista "De outros dias", com cada pedido */
            el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: function () {
              estado.gruposAbertos = estado.gruposAbertos || {};
              estado.gruposAbertos['De outros dias'] = true;
              desenharPedidos();
              var alvo = $('grupoOutrosDias');
              if (alvo) alvo.scrollIntoView({ block: 'start' });
            } }, [UI.iconeLinha('olho'), um ? 'Ver pedido' : 'Ver pedidos']),
          ]),
        ]));
      }
      /* "hoje" e o dia de trabalho da fila (desde as 5 h; de madrugada, desde as 5 h de ontem), contado agora */
      var ini = new Date(); if (ini.getHours() < 5) ini.setDate(ini.getDate() - 1);
      ini.setHours(5, 0, 0, 0);
      var inicioDoDia = ini.toISOString();
      var grupos = [
        /* cancelado com o dinheiro ainda com a loja: fica no topo, aberto, ate devolver (de qualquer dia) */
        { titulo: 'Falta devolver', lista: estado.aDevolver || [] },
        { titulo: 'Aguardando pagamento', curto: 'Aguardando', icone: 'relogio', id: 'grupo-aguardando', filtro: function (p) { return p.status === R.STATUS.AGUARDANDO; } },
        { titulo: catLoja().novos, curto: 'Novos', icone: 'sino', id: 'grupo-novos', filtro: function (p) { return p.status === R.STATUS.PAGO; } },
        { titulo: catLoja().preparando, curto: catLoja().preparando, icone: 'caixa', id: 'grupo-preparando', filtro: function (p) { return p.status === R.STATUS.PRODUCAO; } },
        { titulo: grupoDoStatus(null, R.STATUS.PRONTO), curto: catLoja().comida ? 'Prontos' : 'Prontos ou enviados', icone: 'check', id: 'grupo-prontos', filtro: function (p) { return p.status === R.STATUS.PRONTO; } },
      ];
      /* os de outros dias, fechados embaixo da fila (o aviso la em cima abre e conclui) */
      if (velhos.length) grupos.push({ titulo: 'De outros dias', lista: velhos.slice().sort(function (a, b) { return a.criadoEm < b.criadoEm ? -1 : 1; }), fechado: true, id: 'grupoOutrosDias' });
      /* "hoje" e o dia de trabalho da fila (desde as 5 h): depois da meia-noite os pedidos da noite continuam aqui.
         Concluidos e cancelados so depois que o dono abre (a fila nao escuta mais o dia inteiro) */
      var encerrados = estado.encerrados ? Object.keys(estado.encerrados).map(function (id) { return estado.encerrados[id]; }).filter(function (p) { return p.criadoEm >= inicioDoDia; }) : null;
      if (encerrados) {
        var devolver = {};
        (estado.aDevolver || []).forEach(function (p) { devolver[p.id] = true; });
        grupos.push({ titulo: 'Concluídos hoje', lista: encerrados.filter(function (p) { return p.status === R.STATUS.FINALIZADO; }), fechado: true });
        grupos.push({ titulo: 'Cancelados hoje', lista: encerrados.filter(function (p) { return p.status === R.STATUS.CANCELADO && !devolver[p.id]; }), fechado: true });
      }
      var algum = false;
      /* 19/11/2026: o resumo da fila no topo: quantos em cada passo, num toque a tela vai ao grupo (o pedido que muda de
         passo aparece no contador do outro grupo, a vista) */
      var resumo = grupos.filter(function (g) { return g.curto; }).map(function (g) { return { g: g, n: estado.pedidos.filter(g.filtro).length }; }).filter(function (x) { return x.n > 0; });
      if (resumo.length > 1) {
        caixa.appendChild(el('div', { class: 'fila-resumo', role: 'navigation', 'aria-label': 'Pedidos em cada passo' }, resumo.map(function (x) {
          return el('button', { class: 'fila-resumo-item', type: 'button', onclick: function () {
            var alvo = $(x.g.id);
            if (!alvo) return;
            var topo = document.querySelector('.painel-topo'), abas = document.querySelector('.abas-painel');
            var tampa = (topo ? topo.getBoundingClientRect().height : 0) + (abas ? abas.getBoundingClientRect().height : 0);
            window.scrollTo({ top: Math.max(0, alvo.getBoundingClientRect().top + window.pageYOffset - tampa - 8), behavior: 'smooth' });
          } }, [UI.iconeLinha(x.g.icone), el('span', { text: x.g.curto }), el('b', { class: 'fila-resumo-n', text: String(x.n) })]);
        })));
      }
      grupos.forEach(function (g) {
        var lista = g.lista || estado.pedidos.filter(g.filtro);
        if (lista.length === 0) return;
        algum = true;
        var titulo = el('div', { class: 'fila-titulo', id: g.id || null }, [el('span', { text: g.titulo }), el('span', { text: lista.length })]);
        caixa.appendChild(titulo);
        if (g.fechado) {
          var det = el('details');
          /* a lista redesenha a cada minuto e a cada pedido: lembra se estava aberta */
          estado.gruposAbertos = estado.gruposAbertos || {};
          det.open = !!estado.gruposAbertos[g.titulo];
          /* aberto, o mesmo lugar fecha: "Esconder" (antes continuava "Mostrar 3" com a lista aberta) */
          var resumoGrupo = el('summary', { class: 'fila-mostrar' });
          var rotularGrupo = function (d, r, n) { r.textContent = d.open ? 'Esconder' : 'Mostrar ' + n; };
          det.addEventListener('toggle', function () { estado.gruposAbertos[g.titulo] = det.open; rotularGrupo(det, resumoGrupo, lista.length); });
          rotularGrupo(det, resumoGrupo, lista.length);
          det.appendChild(resumoGrupo);
          lista.forEach(function (p) { det.appendChild(cartaoSeguro(p)); });
          caixa.appendChild(det);
        } else {
          lista.sort(function (a, b) { return a.criadoEm < b.criadoEm ? -1 : 1; });
          lista.forEach(function (p) { caixa.appendChild(cartaoSeguro(p)); });
        }
      });
      /* a fila ainda nao respondeu: o mascote espera (antes dizia "nenhum pedido" com pedido chegando) */
      if (!algum) caixa.appendChild(!estado.filaChegou ? UI.carregandoMascote('Carregando os pedidos…') : el('div', { class: 'vazio' }, [el('div', { class: 'icone' }, [UI.iconeLinha('recibo')]), el('p', { text: 'Nenhum pedido por enquanto. Quando entrar, ele aparece aqui apitando.' })]));
      /* carregou e o dia nao tem concluido nem cancelado: o titulo fica e diz isso (antes o "Mostrar" sumia sem explicar) */
      if (encerrados && !encerrados.some(function (p) { return p.status === R.STATUS.FINALIZADO || (p.status === R.STATUS.CANCELADO && !devolver[p.id]); })) {
        caixa.appendChild(el('div', { class: 'fila-titulo' }, [el('span', { text: 'Concluídos e cancelados hoje' }), el('span')]));
        caixa.appendChild(el('p', { class: 'fila-nenhum', text: 'Nenhum pedido concluído ou cancelado hoje.' }));
      }
      /* concluidos e cancelados do dia: um toque carrega (uma leitura por pedido do dia, so quando o dono quer ver) */
      if (!encerrados && store.pedidosDoDia) {
        var carregar = el('details', {}, [el('summary', { class: 'fila-mostrar', text: estado.carregandoEncerrados ? 'Carregando…' : 'Mostrar' })]);
        carregar.addEventListener('toggle', function () {
          if (!carregar.open || estado.carregandoEncerrados) return;
          estado.carregandoEncerrados = true;
          carregar.querySelector('summary').textContent = 'Carregando…';
          store.pedidosDoDia(slug, inicioDoDia).then(function (l) {
            estado.encerrados = {};
            l.forEach(function (p) { if (p.status === R.STATUS.FINALIZADO || p.status === R.STATUS.CANCELADO) estado.encerrados[p.id] = p; if (p.status === R.STATUS.CANCELADO) devolverReserva(p); });
            estado.gruposAbertos = estado.gruposAbertos || {};
            estado.gruposAbertos['Concluídos hoje'] = true;
            estado.gruposAbertos['Cancelados hoje'] = true;
          }).catch(function () { UI.avisar('Não deu para carregar agora. Confira a internet e tente de novo.'); })
            .then(function () { estado.carregandoEncerrados = false; if (vivo && estado.aba === 'pedidos') desenharPedidos(); });
        });
        caixa.appendChild(el('div', { class: 'fila-titulo' }, [el('span', { text: 'Concluídos e cancelados hoje' }), el('span')]));
        caixa.appendChild(carregar);
      }
      if (antigo) antigo.replaceWith(caixa); else s.appendChild(caixa);
      botaoVoltarAoTopo();
    }
    /* 19/11/2026: lista comprida: o botao redondo de voltar ao topo aparece depois de descer bastante (so no painel) */
    function botaoVoltarAoTopo() {
      if ($('botaoTopo')) return;
      var b = el('button', { id: 'botaoTopo', class: 'botao-topo', type: 'button', 'aria-label': 'Voltar ao topo', title: 'Voltar ao topo', onclick: function () { window.scrollTo({ top: 0, behavior: 'smooth' }); } }, [UI.iconeLinha('subir')]);
      document.body.appendChild(b);
      var pintar = function () { b.classList.toggle('visivel', !!document.querySelector('.painel-topo') && window.pageYOffset > 900); };
      window.addEventListener('scroll', pintar, { passive: true });
      pintar();
    }

    /* 19/11/2026: o pedido que andou muda de grupo (de "Novos" para "Separando"...) e saia da tela: parecia que tinha
       sumido. Sobe uma barrinha embaixo dizendo para onde ele foi, com o "Ver": a tela vai ate ele e o cartao fica
       marcado uns segundos (o jeito do Gmail e dos apps de pedido: a tela nao pula sozinha, a pessoa escolhe ir) */
    function grupoDoStatus(p, status) {
      if (status === R.STATUS.PAGO) return catLoja().novos;
      if (status === R.STATUS.PRODUCAO) return catLoja().preparando;
      if (status === R.STATUS.PRONTO) return catLoja().comida ? 'Saiu ou pronto' : 'Pronto ou enviado';
      if (status === R.STATUS.FINALIZADO) return 'Concluídos hoje';
      return '';
    }
    function irAoPedido(id) {
      var card = document.querySelector('.pedido-card[data-pedido="' + id + '"]');
      if (!card) { UI.avisar('Esse pedido não está mais na lista de agora.'); return; }
      var topo = document.querySelector('.painel-topo'), abas = document.querySelector('.abas-painel');
      var tampa = (topo ? topo.getBoundingClientRect().height : 0) + (abas ? abas.getBoundingClientRect().height : 0);
      var titulo = card.previousElementSibling && card.previousElementSibling.classList.contains('fila-titulo') ? 48 : 12;
      window.scrollTo({ top: Math.max(0, card.getBoundingClientRect().top + window.pageYOffset - tampa - titulo), behavior: 'smooth' });
      card.classList.add('acompanhar');
      setTimeout(function () { card.classList.remove('acompanhar'); }, 3000);
    }
    function seguirPedido(p, status) {
      var grupo = grupoDoStatus(p, status);
      if (!grupo) return;
      var barra = $('barraAndou');
      if (!barra) { barra = el('div', { id: 'barraAndou', class: 'barra-andou', role: 'status' }); document.body.appendChild(barra); }
      UI.limpar(barra);
      var concluido = status === R.STATUS.FINALIZADO;
      barra.appendChild(UI.iconeLinha('check'));
      barra.appendChild(el('span', { class: 'barra-andou-texto' }, [(catLoja().comida ? 'Senha ' : 'Pedido ') + p.senha + ' foi para ', el('b', { text: grupo })]));
      if (!concluido) barra.appendChild(el('button', { class: 'btn btn-pequeno barra-andou-ver', type: 'button', onclick: function () { barra.classList.remove('aberta'); irAoPedido(p.id); } }, ['Ver']));
      /* um quadro depois de entrar na pagina, para a subida aparecer */
      requestAnimationFrame(function () { barra.classList.add('aberta'); });
      clearTimeout(estado.tempoBarraAndou);
      estado.tempoBarraAndou = setTimeout(function () { barra.classList.remove('aberta'); }, 7000);
    }

    /* um pedido torto nunca apaga a fila inteira: ele vira um cartao curto e os outros aparecem normais */
    function cartaoSeguro(p) {
      try { return cartaoPedido(p); } catch (_) {
        return el('div', { class: 'pedido-card' }, [el('div', { class: 'cliente', text: catLoja().senha + ' ' + String((p && p.senha) || '?') + ': pedido com dados incompletos. Abra a ficha ou fale com o cliente.' })]);
      }
    }
    function cartaoPedido(p) {
      var loja = estado.loja;
      var novo = estado.novos && estado.novos.indexOf(p.id) >= 0;
      var entrega = p.tipoEntrega === 'entrega';
      /* "Diz que pagou" so no Pix pela chave da loja (conferido a mao no app). No Pix pelo Mercado Pago quem diz e o
         Mercado Pago: a palavra do cliente (ou um print) nao vale nada ali */
      var dizQuePagou = p.status === R.STATUS.AGUARDANDO && p.clientePagou && !(p.mp && p.mp.id);
      var card = el('div', { class: 'pedido-card' + (novo ? ' novo' : '') + (dizQuePagou ? ' atencao' : ''), 'data-pedido': p.id });

      /* ordem fixa em todo cartao: pagamento e entrega numa linha, extras (troco, cancelado) na linha de baixo */
      var selos = [], extras = [];
      /* Pix a combinar em laranja: e a loja que age (chamar o cliente e confirmar), como o "Diz que pagou" */
      /* cada selo com o icone do que ele e (o mesmo desenho do cartao da cozinha e do entregador) */
      if (p.status === R.STATUS.AGUARDANDO) selos.push(UI.seloCom(dizQuePagou ? 'alerta' : R.pixCombinado(p) ? 'telefone' : 'ampulheta', dizQuePagou || R.pixCombinado(p) ? 'laranja' : 'cinza', dizQuePagou ? 'Diz que pagou' : (p.formaPagamento === 'cartao_online' ? 'Aguardando cartão' : R.pixCombinado(p) ? 'Pix a combinar' : 'Aguardando Pix'))); /* curtos: cabem com o selo de entrega na mesma linha ate em 320 */
      else if (p.devolvidoEm || p.pagamentoStatus === 'devolvido') selos.push(UI.seloCom('desfazer', 'cinza', 'Devolvido'));
      else if (p.formaPagamento === 'pix') selos.push(UI.seloCom(p.total === 0 ? 'presente' : 'celular', '', p.total === 0 ? 'Cortesia' : 'Pix confirmado'));
      else if (R.pixCombinado(p)) selos.push(UI.seloCom(p.total === 0 ? 'presente' : 'telefone', '', p.total === 0 ? 'Cortesia' : 'Pix combinado'));
      else if (p.formaPagamento === 'cartao_online') selos.push(UI.seloCom('cartao', '', 'Cartão pago'));
      else if (p.formaPagamento === 'cartao_entrega') selos.push(UI.seloCom('maquininha', 'laranja', 'Maquininha')); /* onde paga ja esta no selo do lado (Entrega, Retirada, Balcao) */
      else if (p.formaPagamento === 'vale_entrega') selos.push(UI.seloCom('carteira', 'laranja', 'Vale-refeição'));
      else if (p.formaPagamento === 'pix_entrega') selos.push(UI.seloCom('celular', 'laranja', 'Pix na hora'));
      else if (p.formaPagamento === 'dinheiro_entrega') {
        selos.push(UI.seloCom('dinheiro', 'laranja', 'Dinheiro'));
        if (p.trocoPara > 0) extras.push(UI.seloCom('desfazer', 'laranja', 'Troco de ' + dinheiro(p.trocoPara - p.total)));
      }
      selos.push(UI.seloTipo(p));
      /* "pix-vencido" e o prazo do pagamento pelo site: no cartao, o selo diz cartao (antes todo vencido dizia "Pix venceu") */
      if (p.status === R.STATUS.CANCELADO) extras.push(UI.seloCom(p.canceladoPor === 'pix-vencido' ? 'ampulheta' : 'fechar', 'fechado', p.canceladoPor === 'pix-vencido' ? (p.formaPagamento === 'cartao_online' ? 'Cartão não pago' : 'Pix venceu') : 'Cancelado' + (p.canceladoPor === 'cliente' ? ' pelo cliente' : '')));
      if (p.pagoAposCancelar && !p.devolvidoEm && p.pagamentoStatus !== 'devolvido') extras.push(UI.seloCom('alerta', 'laranja', 'Pagou depois de cancelado'));

      /* mesmo desenho em todo cartao: senha e "ha X" em cima, selos embaixo (antes o selo de entrega pulava de linha so em alguns) */
      card.appendChild(el('div', { class: 'cabeca' }, [
        UI.fichaDoNumero(catLoja().comida ? 'Senha' : 'Pedido', p.senha, catLoja().senha + ' ' + p.senha),
        UI.seloHorario(p.criadoEm, p.status === R.STATUS.PAGO ? (p.pagoEm || p.criadoEm) : null), /* pago esperando comecar: cor avisa o atraso */
        el('div', { class: 'cabeca-selos' }, selos),
        el('div', { class: 'cabeca-selos' }, extras), /* extras numa linha propria: a de cima fica igual em todo cartao */
      ]));
      card.appendChild(el('div', { class: 'cliente' }, [UI.iconeLinha('pessoa'), el('span', { class: 'cliente-texto' }, [el('span', { class: 'cliente-nome', text: p.cliente.nome }), p.cliente.telefone ? el('span', { class: 'cliente-fone', text: R.formatarTelefone(p.cliente.telefone) }) : null])]) /* o nome e, embaixo, o telefone inteiro (sem "·" pendurado no fim da linha) */);
      if (entrega) {
        var e = p.endereco || {};
        card.appendChild(el('div', { class: 'endereco' }, [UI.iconeLinha(R.ehCorreios(p) ? 'caixa' : 'mapa'), UI.enderecoEmLinhas(e)]));
      }
      /* 19/11/2026: Pix direto esperando a loja conferir: o que procurar no extrato (o valor e a descricao do Pix) */
      if (R.pixCombinado(p) && p.status === R.STATUS.AGUARDANDO && R.pixDiretoNaLoja(estado.loja)) {
        card.appendChild(el('p', { class: 'aviso pix-conferir' }, [UI.iconeLinha('busca'), el('span', {}, ['Procure no extrato um Pix de ', el('b', { text: dinheiro(p.total) }), ' com a descrição ', el('b', { text: (R.pedidoDeComercio(p, estado.loja) ? 'PEDIDO ' : 'SENHA ') + p.senha }), '. Comprovante no WhatsApp não vale: confira no banco. Dica: ligue as notificações do app do seu banco, ele avisa quando o Pix\u00a0cai.'])]));
      }
      /* Correios ainda nao postado (18/11/2026): o passo a passo do envio, com a etiqueta de endereco para imprimir */
      if (R.ehCorreios(p) && (p.status === R.STATUS.PAGO || p.status === R.STATUS.PRODUCAO)) card.appendChild(comoEnviar(p));
      /* loja de comercio, retirada ou entrega na cidade: o passo a passo com a etiqueta (a comida segue com a ficha da cozinha) */
      else if (!R.ehCorreios(p) && !catLoja().comida && p.origem !== 'balcao' && (p.status === R.STATUS.PAGO || p.status === R.STATUS.PRODUCAO || p.status === R.STATUS.PRONTO)) card.appendChild(comoEntregar(p));
      /* Correios postado: o codigo de rastreio (ou o lembrete de colocar), com o botao de mudar */
      if (R.ehCorreios(p) && (p.status === R.STATUS.PRONTO || p.status === R.STATUS.FINALIZADO)) {
        var cod = R.limparRastreio(p.rastreio);
        /* 19/11/2026: postado com o codigo e ainda a caminho: o quadro do que fazer agora (avisar, esperar, marcar quando chegar) */
        if (cod && p.status === R.STATUS.PRONTO) card.appendChild(postadoNosCorreios(p, cod));
        else card.appendChild(el('div', { class: 'rastreio-linha' + (cod ? '' : ' rastreio-falta') }, [
          UI.iconeLinha('caixa'),
          el('span', { class: 'rastreio-texto' }, cod ? ['Rastreio: ', el('b', { text: cod })] : ['Falta o código de rastreio. Ele está no comprovante dos Correios.']),
          estado.equipe ? null : el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: function () { pedirRastreio(p, false); } }, [UI.iconeLinha(cod ? 'lapis' : 'mais'), cod ? 'Mudar' : 'Colocar']),
        ]));
      }
      /* os itens: a quantidade numa pilula, o nome em negrito e o resto (tamanho, adicionais) mais leve */
      var itens = el('div', { class: 'itens' });
      p.itens.forEach(function (it) { itens.appendChild(UI.linhaDoItem(it, false, estado.loja)); });
      card.appendChild(itens);
      if (p.observacao) card.appendChild(el('div', { class: 'obs' }, [UI.iconeLinha('nota'), el('span', { text: p.observacao })]));
      var conferencia = R.conferirTotal(loja, p);
      if (!conferencia.ok) card.appendChild(el('div', { class: 'divergente', text: conferencia.esperado == null
        ? 'Atenção: este pedido tem item que não está no ' + R.catalogo(estado.loja).nome + ' e veio com ' + dinheiro(p.total) + '. Confira antes de ' + (catLoja().comida ? 'fazer.' : 'separar.')
        : 'Atenção: pelo ' + R.catalogo(estado.loja).nome + ' de hoje este pedido daria ' + dinheiro(conferencia.esperado) + ', mas veio com ' + dinheiro(p.total) + '. Confira antes de ' + (catLoja().comida ? 'fazer.' : 'separar.') }));
      /* pagou depois de cancelado e o que ele tinha reservado ja foi vendido: o dinheiro entrou, mas falta peca */
      if (p.estoqueFaltou && p.status !== R.STATUS.CANCELADO && p.status !== R.STATUS.FINALIZADO) card.appendChild(el('div', { class: 'divergente', text: 'Atenção: o pagamento caiu depois que o estoque deste pedido acabou. Combine com o cliente uma troca, ou cancele e devolva o dinheiro.' }));
      /* a carteira no meio da altura do bloco; o texto ao lado: o valor e, na direita (embaixo dele no celular), como o
         cliente recebe */
      card.appendChild(el('div', { class: 'total' }, [
        el('span', { class: 'total-ico' }, [UI.iconeLinha('carteira')]),
        el('span', { class: 'total-texto' }, [
          el('span', { class: 'total-valor' }, [el('small', { text: 'Total' }), el('b', { text: dinheiro(p.total) })]),
          el('span', { class: 'forma' }, [
            el('span', { text: (p.desconto > 0 ? 'cupom ' + p.cupom + ' · ' : '') + (p.acrescimoCartao > 0 ? 'taxa do cartão ' + dinheiro(p.acrescimoCartao) + ' · ' : '') + (p.taxaEntrega > 0 ? (R.ehCorreios(p) ? 'frete ' : 'entrega ') + dinheiro(p.taxaEntrega) : (p.tipoEntrega === 'entrega' ? 'entrega grátis' : (p.origem === 'balcao' ? 'balcão' : 'retirada'))) }),
            UI.iconeLinha(R.ehCorreios(p) ? 'caixa' : entrega ? 'entrega' : (p.origem === 'balcao' ? 'balcao' : 'retirada')),
          ]),
        ]),
      ]));

      /* cliente que ligou o aviso no celular: recebe sozinho. Os outros: um toque manda a mensagem certa do status no WhatsApp */
      var avisoSozinho = !!(p.aviso && (p.aviso.e || p.aviso.demo));
      if (avisoSozinho && p.status !== R.STATUS.FINALIZADO) {
        card.appendChild(el('div', { class: 'cliente-avisado' }, [
          el('span', { class: 'cliente-avisado-ico', 'aria-hidden': 'true', html: window.LigeiroAvisos ? window.LigeiroAvisos.icone() : '' }),
          el('span', { text: 'Cliente recebe os avisos no celular' }),
        ]));
      } else if (!avisoSozinho && p.cliente.telefone) {
        var mandado = zapMandados()[p.id] === p.status;
        var rotuloZap = function (feito) { return [el('span', { class: 'zap-status-texto' }, [feito ? 'Avisado: ' : 'Avisar: ', el('b', { text: R.rotuloAvisoWhats(p, estado.loja) })]), el('span', { class: 'zap-status-fim', 'aria-hidden': 'true' }, [UI.iconeLinha(feito ? 'check' : 'avancar')])]; };
        var zap = el('a', { class: 'zap-status' + (mandado ? ' feito' : ''), href: R.linkWhatsapp(p.cliente.telefone, R.mensagemParaCliente(loja, p)), target: '_blank', rel: 'noopener', onclick: function (e) {
          /* demonstracao: os clientes sao de mentira (o numero pode ser de alguem de verdade): mostra o que aconteceria, sem abrir o WhatsApp */
          if (estado.loja && estado.loja.demoPainel) { e.preventDefault(); UI.avisar('Na loja de verdade, abre o WhatsApp do cliente com esta mensagem pronta.'); }
          marcarZap(p.id, p.status);
          setTimeout(function () { zap.classList.add('feito'); UI.limpar(zap); zap.appendChild(UI.icone('zap')); rotuloZap(true).forEach(function (n) { zap.appendChild(n); }); }, 400);
        } }, [UI.icone('zap')].concat(rotuloZap(mandado)));
        card.appendChild(zap);
      }

      var acoes = el('div', { class: 'acoes acoes-pedido' });
      var proximo = R.proximoStatus(p);
      if (p.status === R.STATUS.AGUARDANDO && p.mp && p.mp.id) {
        /* Pix (ou cartao) pelo Mercado Pago: so ele confirma. "Conferir" pergunta ao Mercado Pago pelo mensageiro, que
           libera o pedido se caiu mesmo. Nada de "marcar como pago" na mao: um print falso liberava pedido sem pagar */
        var conferir = el('button', { class: 'btn btn-principal', type: 'button', onclick: function () { if (travarToque()) conferirPagamento(p, conferir); } }, [UI.iconeLinha('atualizar'), 'Conferir pagamento']);
        acoes.appendChild(conferir);
        /* conferindo: a fila redesenha a cada minuto e o botao novo nasce ocupado */
        if (estado.conferindo && estado.conferindo[p.id]) UI.ocupar(conferir, 'Conferindo…');
      } else if (proximo && R.rotuloProximoPasso(p) && !(p.status === R.STATUS.AGUARDANDO && estado.equipe)) {
        /* Pix pela chave da loja: so o dono marca como pago (quem entra com a senha da equipe nao ve o dinheiro cair) */
        acoes.appendChild(el('button', { class: 'btn btn-principal', onclick: function (ev) { if (travarToque()) avancar(p, ev.currentTarget); } }, [UI.iconeLinha('check'), p.status === R.STATUS.AGUARDANDO ? 'Marcar como pago' : R.rotuloProximoPasso(p)]));
      }
      /* cancelado com o dinheiro ainda com a loja (pagou depois de cancelar, ou a devolucao falhou): devolve daqui,
         no lugar do botao principal (o mesmo desenho dos outros cartoes). So o dono devolve: a equipe nao ve o botao */
      if (p.status === R.STATUS.CANCELADO && pagoPeloSite(p) && !estado.equipe) {
        var btnDevolver = el('button', { class: 'btn btn-principal', onclick: function () {
          if (!travarToque() || (estado.devolvendo && estado.devolvendo[p.id])) return;
          UI.perguntar('Devolver ' + dinheiro(p.total) + ' ' + daSenha(p) + ' para o cliente pelo Mercado Pago?', { sim: 'Devolver', nao: 'Voltar' }).then(function (sim) {
            if (!sim) return;
            UI.avisar('Devolvendo o dinheiro…');
            devolverPagamento(p);
          });
        } }, [UI.iconeLinha('desfazer'), 'Devolver ' + dinheiro(p.total)]);
        acoes.appendChild(btnDevolver);
        /* devolucao andando (2 a 5 s no Mercado Pago): o botao fica ocupado, mesmo com a fila se redesenhando */
        if (estado.devolvendo && estado.devolvendo[p.id]) UI.ocupar(btnDevolver, 'Devolvendo…');
      }
      /* conversa com quem ja recebe os avisos sozinho (duvida, troco, endereco) */
      if (avisoSozinho && p.cliente.telefone) {
        acoes.appendChild(el('a', { class: 'btn btn-whats btn-pequeno btn-so-icone', href: R.linkWhatsapp(p.cliente.telefone, R.mensagemParaCliente(loja, p)), target: '_blank', rel: 'noopener', title: 'Falar com o cliente no WhatsApp', 'aria-label': 'Falar com o cliente no WhatsApp' }, [UI.icone('zap')]));
      }
      acoes.appendChild(el('button', { class: 'btn btn-fantasma btn-pequeno btn-so-icone', title: 'Imprimir', 'aria-label': 'Imprimir', onclick: function () { imprimir(p); } }, [UI.iconeLinha('imprimir')]));
      acoes.appendChild(el('button', { class: 'btn btn-fantasma btn-pequeno btn-so-icone', title: 'Comprovante do pedido', 'aria-label': 'Comprovante do pedido', onclick: function () { UI.abrirComprovante(estado.loja, p, { paraLoja: true }); } }, [UI.iconeLinha('recibo')]));
      if (p.status !== R.STATUS.FINALIZADO && p.status !== R.STATUS.CANCELADO) {
        acoes.appendChild(el('button', { class: 'btn btn-erro btn-pequeno', onclick: function (ev) { if (travarToque()) cancelar(p, ev.currentTarget); } }, [UI.iconeLinha('fechar'), 'Cancelar']));
      }
      card.appendChild(acoes);
      return card;
    }

    /* Toque duplo nos botoes do cartao: o cartao se redesenha na hora e o botao do passo seguinte cai debaixo do dedo
       (pulava um passo e avisava o cliente duas vezes). Depois de um toque, 700 ms sem aceitar outro */
    function travarToque() {
      if (Date.now() < (estado.travaAte || 0)) return false;
      estado.travaAte = Date.now() + 700;
      return true;
    }
    function avancar(p, botao) {
      var proximo = R.proximoStatus(p);
      if (!proximo) return;
      if (proximo === R.STATUS.PAGO && p.status === R.STATUS.AGUARDANDO) {
        /* so o Pix pela chave da loja chega aqui, e so o dono: o do Mercado Pago tem o "Conferir pagamento" */
        if (estado.equipe || (p.mp && p.mp.id) || R.pagaPeloSite(p)) return;
        UI.perguntar('O Pix de ' + dinheiro(p.total) + ' ' + daSenha(p) + ' caiu mesmo? Confira no extrato da conta da sua chave Pix antes: print ou comprovante mandado pelo cliente não vale. O pedido vai para ' + catLoja().aTela + '.', { sim: 'Caiu, marcar como pago', nao: 'Voltar' }).then(function (sim) { if (sim) avancarAgora(p, proximo, botao); });
        return;
      }
      /* Correios: "Postei nos Correios" pede o codigo de rastreio (o dono; a equipe so anda com o pedido) */
      if (R.ehCorreios(p) && proximo === R.STATUS.PRONTO && !estado.equipe) { pedirRastreio(p, true, botao); return; }
      /* 19/11/2026: Correios: o pacote viaja dias. Concluir antes da hora faz a cliente ver "Entregue" com o pacote na estrada */
      if (R.ehCorreios(p) && proximo === R.STATUS.FINALIZADO) {
        UI.perguntar('A cliente já recebeu o pacote? Toque em "Sim" só quando o rastreio disser Entregue ou quando ela avisar que chegou. Ela vai ver "Entregue" no pedido.', { sim: 'Sim, recebeu', nao: 'Ainda não' }).then(function (sim) { if (sim) avancarAgora(p, proximo, botao); });
        return;
      }
      avancarAgora(p, proximo, botao);
    }
    /* a janela do codigo de rastreio: explicada, com o codigo opcional (ela pode colocar depois, no proprio pedido) */
    function pedirRastreio(p, avancando) {
      var campo = campoTexto('Código de rastreio', R.limparRastreio(p.rastreio), { max: 40, placeholder: 'Ex: AB123456789BR' });
      campo.input.setAttribute('autocapitalize', 'characters');
      campo.input.setAttribute('autocomplete', 'off');
      campo.input.setAttribute('autocorrect', 'off');
      campo.input.setAttribute('spellcheck', 'false');
      campo.input.classList.add('campo-rastreio');
      /* 19/11/2026: o codigo confere na hora (o digito do padrao dos Correios pega numero trocado). Com 13 letras e numeros
         a caixinha diz se confere; codigo fora do padrao salva no segundo toque (ela confere no papel e insiste) */
      var confere = el('p', { class: 'taxa-exemplo rastreio-confere', role: 'status', hidden: true });
      campo.appendChild(confere);
      var insistiu = '';
      function pintarConfere(forcar) {
        var c = R.limparRastreio(campo.input.value);
        UI.limpar(confere);
        if (!c || (!forcar && c.length < 13)) { confere.hidden = true; campo.input.classList.remove('erro'); return 'vazio'; }
        var r = R.conferirRastreio(c);
        confere.hidden = false;
        confere.className = 'taxa-exemplo rastreio-confere' + (r === 'ok' ? '' : ' erro');
        campo.input.classList.toggle('erro', r !== 'ok');
        confere.appendChild(UI.iconeLinha(r === 'ok' ? 'check' : 'alerta'));
        confere.appendChild(el('span', { text: r === 'ok' ? 'Código certo: ' + c + '.' : r === 'digito' ? 'Um dos números parece trocado. Confira com o comprovante dos Correios.' : 'O código dos Correios tem 2 letras, 9 números e 2 letras, como AB123456789BR. Confira no comprovante.' }));
        return r;
      }
      campo.input.addEventListener('input', function () { pintarConfere(false); });
      pintarConfere(false);
      var texto = avancando
        ? 'Já postou ' + oPedido(p) + ' nos Correios? Digite o código de rastreio que está no comprovante dos Correios: 2 letras, 9 números e 2 letras. Ainda não tem? Pode deixar vazio e colocar depois, no próprio pedido.'
        : 'Digite o código de rastreio ' + daSenha(p) + '. Ele está no comprovante dos Correios: 2 letras, 9 números e 2 letras.';
      var botao = el('button', { class: 'btn btn-principal btn-largo', type: 'button', text: avancando ? 'Pronto, foi postado' : 'Salvar o código' });
      botao.addEventListener('click', function () {
        var digitado = campo.input.value.trim();
        var cod = R.limparRastreio(digitado);
        if (!avancando && !cod) { UI.avisar('Digite o código de rastreio.'); return; }
        if (cod && pintarConfere(true) !== 'ok' && insistiu !== cod) {
          insistiu = cod;
          campo.input.focus();
          UI.avisar('Confira o código no comprovante. Se estiver igual ao papel, toque de novo para salvar assim mesmo.');
          return;
        }
        var soltar = UI.ocupar(botao, 'Salvando…');
        if (!soltar) return;
        var mud = avancando ? { status: R.STATUS.PRONTO, postadoEm: new Date().toISOString() } : {};
        if (avancando) seguirPedido(p, R.STATUS.PRONTO);
        if (cod) mud.rastreio = cod;
        store.atualizarPedido(slug, p.id, mud).then(function () {
          UI.fecharModal();
          UI.soar('toque');
          if (avancando) avisarQueAndou(Object.assign({}, p, { rastreio: cod, postadoEm: mud.postadoEm }), R.STATUS.PRONTO);
          var sozinho = !!(p.aviso && (p.aviso.e || p.aviso.demo));
          /* com o codigo, o quadro "Postado" do pedido ja diz o proximo passo (e a barrinha de baixo diz para onde ele foi) */
          if (!cod) UI.avisar('Marcado como postado. Quando tiver o código, toque em "Colocar" no pedido.');
          else if (!avancando) UI.avisar(sozinho ? 'Código salvo. A cliente recebe o código no celular dela.' : 'Código salvo. Toque em "Mandar o rastreio" no pedido para a cliente receber.');
        }).catch(function (e) { soltar(); UI.avisar(D.erroAmigavel(e)); });
      });
      UI.abrirModal({ titulo: avancando ? 'Postei nos Correios' : 'Código de rastreio', corpo: el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [el('p', { class: 'muted', text: texto }), campo]), rodape: [botao] });
      setTimeout(function () { campo.input.focus(); }, 60);
    }
    /* pedido de dia ja fechado mudou o valor do dia: o resumo guardado sai (o relatorio refaz) */
    function esquecerResumo(p) { if (store.esquecerResumoDoPedido) store.esquecerResumoDoPedido(slug, p); }
    function avancarAgora(p, proximo, botao) {
      var soltar = botao ? UI.ocupar(botao, 'Salvando…') : null;
      if (botao && !soltar) return;
      estado.travaAte = Date.now() + 700; /* depois da pergunta tambem: o cartao muda agora */
      var mudancas = { status: proximo };
      seguirPedido(p, proximo);
      if (proximo === R.STATUS.PAGO) { mudancas.pagamentoStatus = 'pago'; mudancas.pagoEm = new Date().toISOString(); }
      store.atualizarPedido(slug, p.id, mudancas).then(function () { UI.soar('toque'); avisarQueAndou(p, proximo); if (proximo === R.STATUS.PAGO) esquecerResumo(p); }).catch(function (e) { if (soltar) soltar(); UI.avisar(D.erroAmigavel(e)); });
    }

    /* "Conferir pagamento" (Pix ou cartao pelo Mercado Pago): pergunta ao mensageiro (/status), que pergunta ao Mercado
       Pago e, se caiu mesmo, libera o pedido no banco (a fila muda sozinha, com o som de pago). Daqui nada grava "pago" */
    function conferirPagamento(p, botao) {
      var cfg = window.LIGEIRO_CONFIG || {};
      if (D.modoDemo || (p.mp && p.mp.simulado) || !cfg.proxyMercadoPago) { UI.avisar('Na demonstração, o pagamento simulado cai sozinho em alguns segundos.'); return; }
      estado.conferindo = estado.conferindo || {};
      if (estado.conferindo[p.id]) return;
      var soltar = UI.ocupar(botao, 'Conferindo…');
      if (!soltar) return;
      estado.conferindo[p.id] = true; /* o cartao redesenhado no meio tambem mostra o botao ocupado */
      var leve = p.pixExpiraEm ? '&mp=' + encodeURIComponent(p.mp.id) + '&expira=' + encodeURIComponent(p.pixExpiraEm) : '';
      fetch(cfg.proxyMercadoPago.replace(/\/$/, '') + '/status?loja=' + encodeURIComponent(slug) + '&pedido=' + encodeURIComponent(p.id) + leve)
        .then(function (r) { return r.json().then(function (j) { return r.ok && j && typeof j === 'object' ? j : null; }); })
        .catch(function () { return null; })
        .then(function (j) {
          delete estado.conferindo[p.id];
          soltar();
          if (!vivo) return;
          /* a fila se redesenhou no meio: o botao novo nasceu ocupado e volta agora */
          if (!botao.isConnected && estado.aba === 'pedidos') desenharPedidos();
          if (!j) { UI.avisar('Não deu para conferir agora. Confira a internet e tente de novo.'); return; }
          if (j.status === 'pago') { UI.avisar('O Mercado Pago confirmou o pagamento ' + daSenha(p) + '. O pedido já vai para a fila.'); return; }
          UI.avisar('O Mercado Pago ainda não recebeu o pagamento ' + daSenha(p) + '. Comprovante ou print do cliente não vale: quando cair, o pedido muda sozinho.');
        });
    }

    /* pago pelo site (Pix ou cartao, pelo Mercado Pago): cancelar devolve o dinheiro sozinho, sem a loja abrir o app */
    function pagoPeloSite(p) { return R.pagaPeloSite(p) && p.pagamentoStatus === 'pago' && p.total > 0 && !!(p.mp && p.mp.id) && !p.devolvidoEm; }
    /* pedido cancelado que reservou estoque: as pecas voltam (o mensageiro confere que esta cancelado e so devolve uma vez).
       Uma vez por pedido neste aparelho; quem ja voltou (estoqueDevolvido) nem chama */
    function devolverReserva(p) {
      if (!p || !p.estoque || p.estoqueDevolvido === true || p.status !== R.STATUS.CANCELADO || !store.devolverEstoque) return;
      estado.devolvidos = estado.devolvidos || {};
      if (estado.devolvidos[p.id]) return;
      estado.devolvidos[p.id] = true;
      store.devolverEstoque(slug, p.id).then(function (r) {
        if (!r || !r.ok) { delete estado.devolvidos[p.id]; return; }
        estado.estoquePainel = null; /* a proxima olhada no catalogo le de novo */
      }, function () { delete estado.devolvidos[p.id]; });
    }
    function cancelar(p, botao) {
      var devolver = pagoPeloSite(p);
      var qualPedido = catLoja().comida ? 'o pedido de senha ' + p.senha : 'o pedido nº ' + p.senha;
      /* senha da equipe: o mensageiro so deixa o dono devolver. A equipe cancela e o dono devolve pelo painel dele */
      var texto = devolver && estado.equipe
        ? 'Cancelar ' + qualPedido + '? Ele já foi pago pelo site: só o dono da loja devolve os ' + dinheiro(p.total) + ', pelo painel dele. Avise o dono.'
        : devolver
        ? 'Cancelar ' + qualPedido + '? Os ' + dinheiro(p.total) + ' voltam para o cliente pelo Mercado Pago, ' + (p.formaPagamento === 'cartao_online' ? 'no mesmo cartão.' : 'na mesma conta do Pix.')
        : 'Cancelar ' + qualPedido + '? Avise o cliente pelo WhatsApp se ele já pagou.';
      UI.perguntar(texto, { sim: devolver && !estado.equipe ? 'Cancelar e devolver' : 'Cancelar pedido', nao: 'Voltar', perigo: true }).then(function (sim) {
        if (!sim) return;
        var soltar = botao ? UI.ocupar(botao, 'Cancelando…') : null;
        if (botao && !soltar) return;
        estado.travaAte = Date.now() + 700; /* o cartao muda agora */
        /* cancelado e pago: ele cai em "Falta devolver" antes da devolucao automatica responder. Com a marca, o botao
           Devolver de la nasce ocupado (sem dois toques devolvendo o mesmo dinheiro) */
        var devolveAqui = devolver && !estado.equipe;
        if (devolveAqui) { estado.devolvendo = estado.devolvendo || {}; estado.devolvendo[p.id] = true; }
        store.atualizarPedido(slug, p.id, { status: R.STATUS.CANCELADO, canceladoPor: 'loja' }).then(function () {
          avisarQueAndou(p, R.STATUS.CANCELADO);
          esquecerResumo(p);
          devolverReserva(Object.assign({}, p, { status: R.STATUS.CANCELADO }));
          if (devolver && estado.equipe) { UI.avisar('Pedido cancelado. Avise o dono para devolver o dinheiro.'); return; }
          if (!devolver) { UI.avisar('Pedido cancelado.'); return; }
          UI.avisar('Pedido cancelado. Devolvendo o dinheiro…');
          return devolverPagamento(p);
        }).catch(function () {
          if (soltar) soltar();
          if (devolveAqui) delete estado.devolvendo[p.id];
          UI.avisar('Não deu para cancelar agora. Confira a internet e tente de novo.');
        });
      });
    }
    /* devolvido por fora (no app do Mercado Pago, ou venda velha que o Mercado Pago nao devolve mais): sai do "Falta devolver" */
    function marcarDevolvido(p) {
      UI.perguntar('Você já devolveu os ' + dinheiro(p.total) + ' ' + daSenha(p) + ' pelo app do Mercado Pago? O pedido sai de "Falta devolver".', { sim: 'Já devolvi', nao: 'Voltar' }).then(function (sim) {
        if (!sim) return;
        store.atualizarPedido(slug, p.id, { devolvidoEm: new Date().toISOString(), pagamentoStatus: 'devolvido', devolvidoPor: 'app' })
          .then(function () { UI.avisar('Pronto. ' + maiuscula(aSenhaN(p)) + ' saiu de "Falta devolver".'); })
          .catch(function (e) { UI.avisar(D.erroAmigavel(e, 'Não deu para marcar agora. Tente de novo.')); });
      });
    }
    function devolverPagamento(p) {
      var cfg = window.LIGEIRO_CONFIG || {};
      /* do toque ate a resposta, o botao Devolver do cartao fica ocupado (a fila se redesenha no meio) */
      estado.devolvendo = estado.devolvendo || {};
      estado.devolvendo[p.id] = true;
      if (vivo && estado.aba === 'pedidos') desenharPedidos();
      /* nao devolveu: o botao volta. Devolveu: a marca fica e o pedido sai sozinho de "Falta devolver" */
      var naoDeu = function () {
        delete estado.devolvendo[p.id];
        if (vivo && estado.aba === 'pedidos') desenharPedidos();
      };
      if (D.modoDemo || (p.mp && p.mp.simulado)) {
        return store.atualizarPedido(slug, p.id, { devolvidoEm: new Date().toISOString(), pagamentoStatus: 'devolvido' }).then(function () { UI.avisar('Dinheiro devolvido ao cliente (simulado).'); }, naoDeu);
      }
      /* a devolucao pelo Mercado Pago nao deu: ensina a devolver pelo app e, feito isso, um toque tira da lista */
      var semDevolver = function (motivo) {
        UI.abrirModal({
          titulo: 'Falta devolver',
          corpo: el('p', { text: (motivo ? motivo + ' ' : '') + 'Devolva pelo app do Mercado Pago: abra a venda de ' + dinheiro(p.total) + ' ' + daSenha(p) + ' e toque em Devolver. Depois, toque em "Já devolvi pelo app".', style: { fontSize: '17px', padding: '6px 0 12px' } }),
          rodape: [
            el('button', { class: 'btn btn-fantasma', type: 'button', style: { flex: '1' }, text: 'Já devolvi pelo app', onclick: function () { UI.fecharModal(); marcarDevolvido(p); } }),
            el('button', { class: 'btn btn-principal', type: 'button', style: { flex: '1' }, text: 'Entendi', onclick: UI.fecharModal }),
          ],
        });
      };
      if (!cfg.proxyMercadoPago || !store.obterIdToken) { naoDeu(); semDevolver(''); return Promise.resolve(); }
      return store.obterIdToken().then(function (idToken) {
        return fetch(cfg.proxyMercadoPago.replace(/\/$/, '') + '/devolver', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
          body: JSON.stringify({ loja: slug, pedido: p.id }),
        });
      }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j && j.ok, erro: (j && j.erro) || '' }; }); })
        .then(function (res) {
          if (res.ok) { UI.soar('sucesso'); UI.avisar('Pronto: ' + dinheiro(p.total) + ' devolvidos ao cliente.'); return; }
          naoDeu();
          semDevolver(/dono/.test(res.erro) ? 'Só o dono da loja devolve pagamentos.' : 'O Mercado Pago não devolveu agora.');
        }, function () { naoDeu(); semDevolver('Sem internet agora.'); });
    }

    /* Liga ou desliga o motor do Mercado Pago conforme o interruptor da loja. */
    function ligarMP() {
      if (estado.mp) { estado.mp.parar(); estado.mp = null; }
      if (!estado.loja.mpAtivo || !window.LigeiroMP) return;
      /* a faixa do Pix so aparece com problema (ligado, some: o estado fica em Ajustes). "Sem token" so para o dono:
         a equipe nao le a conexao do Mercado Pago e veria "desligado" com o Pix funcionando */
      var mostrar = function (texto) { estado.mpStatus = texto; if (estado.aba === 'pedidos') desenharCabecaPedidos(); };
      estado.mp = window.LigeiroMP.iniciar(slug, estado.loja, function (texto, _e, tipo) {
        if (tipo === 'ok') { mostrar(''); return; }
        if (tipo !== 'semToken' || D.modoDemo) { mostrar(texto); return; }
        store.usuarioAtual().then(function (u) { mostrar(u && u.email && u.email === String(estado.loja.donoEmail || '').toLowerCase() ? texto : ''); }).catch(function () { mostrar(''); });
      });
      estado.mp.processar(estado.pedidos || []);
    }

    /* um passo do envio (19/11/2026, pensado para quem e mais velho): o numero na bolinha (o check, quando ja foi), o
       titulo curto em negrito com o icone e, embaixo, a explicacao. Texto e negrito seguidos viram UM paragrafo.
       situacao: 'feito' (check), 'agora' (o cartao branco com o selo AGORA: o botao dele esta la embaixo), 'depois'
       (apagado, com o selo DEPOIS: o botao dele ainda nao apareceu) ou '' (um passo sem botao, como a etiqueta) */
    function passoDoEnvio(n, situacao, titulo, icone, filhos) {
      var blocos = [], linha = null;
      var selo = situacao === 'agora' ? 'Agora' : situacao === 'depois' ? 'Depois' : '';
      if (titulo) blocos.push(el('b', { class: 'envio-passo-titulo' }, [icone ? UI.iconeLinha(icone) : null, el('span', { class: 'envio-passo-nome', text: titulo }), selo ? el('span', { class: 'envio-passo-selo', text: selo }) : null]));
      filhos.forEach(function (f) {
        if (f == null) return;
        if (typeof f === 'string' || f.tagName === 'B') {
          if (!linha) { linha = el('span', { class: 'envio-passo-linha' }); blocos.push(linha); }
          linha.appendChild(typeof f === 'string' ? document.createTextNode(f) : f);
        } else { linha = null; blocos.push(f); }
      });
      return el('li', { class: 'envio-passo' + (situacao ? ' ' + situacao : '') }, [
        el('span', { class: 'envio-passo-n', 'aria-hidden': 'true' }, [situacao === 'feito' ? UI.iconeLinha('check') : String(n)]),
        el('div', { class: 'envio-passo-texto' }, blocos),
      ]);
    }
    /* o nome de um botao inteiro numa linha so ("Postei nos Correios" nao quebra no meio) */
    function nomeDoBotao(t) { return el('b', { text: String(t).replace(/ /g, '\u00a0') }); }
    /* o botao da etiqueta: de contorno (o unico botao cheio do cartao e o do proximo passo, la embaixo) */
    function botaoEtiqueta(p) { return el('button', { class: 'btn btn-fantasma btn-largo', type: 'button', onclick: function () { UI.imprimirEnvio(estado.loja, p); } }, [UI.iconeLinha('imprimir'), 'Imprimir etiqueta']); }
    /* 19/11/2026: como imprimir a etiqueta pelo celular (com e sem impressora), em passos curtos */
    function comoImprimir() {
      var lista = function (itens) { return el('ol', { class: 'envio-passos' }, itens.map(function (t, i) { return passoDoEnvio(i + 1, '', null, null, [t]); })); };
      var parte = function (icone, t) { return el('b', { class: 'envio-passo-titulo como-imprimir-parte' }, [UI.iconeLinha(icone), el('span', { text: t })]); };
      UI.abrirModal({ titulo: 'Como imprimir pelo celular', corpo: el('div', { class: 'pilha como-imprimir', style: { paddingTop: '8px' } }, [
        parte('imprimir', 'Impressora com Wi-Fi'),
        lista(['Ligue a impressora e deixe no mesmo Wi-Fi do\u00a0celular.', 'No pedido, toque em "Imprimir etiqueta".', 'Na tela que abrir, escolha a sua impressora e o papel A4. Toque em\u00a0Imprimir.']),
        el('p', { class: 'ajuda', text: 'A impressora não aparece? Instale o aplicativo da marca dela (HP Smart, Epson Smart Panel, Canon PRINT) ou o Mopria Print Service, e tente de\u00a0novo.' }),
        parte('imprimir', 'Impressora de cupom (térmica, Bluetooth)'),
        lista(['No Android, instale o aplicativo RawBT e ligue a impressora no\u00a0Bluetooth.', 'Toque em "Imprimir etiqueta" e escolha RawBT como\u00a0impressora.']),
        parte('site', 'Impressora só no computador'),
        lista(['Abra o painel do Ligeiro no computador, com a mesma conta do\u00a0Google.', 'No pedido, clique em "Imprimir etiqueta" e imprima por\u00a0lá.']),
        parte('celular', 'Sem impressora'),
        lista(['Toque em "Imprimir etiqueta" e escolha "Salvar como PDF".', 'Mande o PDF no WhatsApp de uma papelaria e peça para\u00a0imprimir.', 'Ou escreva no pacote, com letra grande, o nome, o endereço e o CEP da\u00a0cliente.']),
        el('p', { class: 'ajuda', text: 'A tela de imprimir não abriu ou travou? Feche e toque de novo em "Imprimir etiqueta". Se continuar, use o "Salvar como PDF" ou escreva à mão: o pedido segue normal do\u00a0mesmo\u00a0jeito.' }),
      ]), rodape: [el('button', { class: 'btn btn-principal btn-largo', type: 'button', text: 'Entendi', onclick: function () { UI.fecharModal(); } })] });
    }
    var LA_EMBAIXO = ', no botão grande lá\u00a0embaixo.';
    /* o quadrinho "Como enviar" do pedido dos Correios (19/11/2026, mastigado para quem nunca enviou): os 4 passos na ordem
       dos botoes, o da vez destacado (AGORA), os que faltam apagados (DEPOIS) e quem paga o que no balcao */
    function comoEnviar(p) {
      var servico = R.nomeDoServico(p.envio && p.envio.servico) || 'PAC ou SEDEX';
      var frete = p.taxaEntrega > 0 ? dinheiro(p.taxaEntrega) : '';
      var separando = p.status === R.STATUS.PRODUCAO;
      return el('div', { class: 'como-enviar' }, [
        el('b', { class: 'como-enviar-titulo', text: 'Como enviar este pedido' }),
        el('ol', { class: 'envio-passos' }, [
          passoDoEnvio(1, separando ? 'feito' : 'agora', 'Separe e embale', 'caixa', (separando ? [] : ['Toque em ', nomeDoBotao('Começar a separar'), LA_EMBAIXO + ' ']).concat(['Pegue as peças listadas logo abaixo deste quadro e embale\u00a0bem.'])),
          passoDoEnvio(2, '', 'Cole a etiqueta', 'imprimir', [
            'Imprima e cole na caixa. O comprovante, que sai na mesma folha, vai dentro do\u00a0pacote. Sem impressora? Escreva no pacote, com letra grande, o nome, o endereço e o CEP da\u00a0cliente.',
            el('button', { class: 'envio-link', type: 'button', onclick: comoImprimir }, [UI.iconeLinha('info'), el('span', { text: 'Como imprimir pelo celular' })]),
          ]),
          passoDoEnvio(3, separando ? '' : 'depois', 'Leve aos Correios', 'loja', ['Peça ', el('b', { text: servico }), '. Você paga o envio no balcão' + (frete ? ': a cliente já te pagou ' + frete + ' de\u00a0frete.' : ' (este pedido saiu com frete grátis para a\u00a0cliente).')]),
          passoDoEnvio(4, separando ? 'agora' : 'depois', 'Digite o código', 'recibo', separando ? ['Postou? Toque em ', nomeDoBotao('Postei nos Correios'), LA_EMBAIXO + ' Digite o código de rastreio do\u00a0comprovante.'] : ['Depois de postar, digite o código de rastreio do\u00a0comprovante.']),
        ]),
        botaoEtiqueta(p),
      ]);
    }
    /* 19/11/2026: postado e a caminho: o codigo, a previsao e o que falta (avisar a cliente, esperar e marcar quando chegar) */
    function postadoNosCorreios(p, cod) {
      var quando = p.postadoEm ? new Date(p.postadoEm) : null;
      var dia = quando && !isNaN(quando.getTime()) ? ('0' + quando.getDate()).slice(-2) + '/' + ('0' + (quando.getMonth() + 1)).slice(-2) : '';
      var prev = R.previsaoDeEntrega(p);
      var servico = R.nomeDoServico(p.envio && p.envio.servico);
      var sozinho = !!(p.aviso && (p.aviso.e || p.aviso.demo));
      var avisou = sozinho || zapMandados()[p.id] === p.status;
      return el('div', { class: 'como-enviar envio-postado' }, [
        el('b', { class: 'como-enviar-titulo envio-postado-titulo' }, [UI.iconeLinha('check'), 'Postado nos Correios' + (dia ? ' em ' + dia : '')]),
        el('div', { class: 'rastreio-linha' }, [
          UI.iconeLinha('caixa'),
          el('span', { class: 'rastreio-texto' }, ['Rastreio: ', el('b', { text: cod })]),
          estado.equipe ? null : el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: function () { pedirRastreio(p, false); } }, [UI.iconeLinha('lapis'), 'Mudar']),
        ]),
        prev ? el('p', { class: 'envio-previsao' }, ['Chega até ', el('b', { text: R.diaEData(prev) }), servico ? ' (' + servico + ').' : '.']) : null,
        el('ol', { class: 'envio-passos' }, [
          passoDoEnvio(1, avisou ? 'feito' : 'agora', 'Avise a cliente', 'conversa', sozinho ? ['Ela já recebeu o código no celular.'] : avisou ? ['Você já mandou o código no WhatsApp dela.'] : ['Toque em ', nomeDoBotao('Avisar: Mandar o rastreio'), ', aqui embaixo. O WhatsApp dela abre com o código e o\u00a0link.']),
          passoDoEnvio(2, avisou ? 'agora' : '', 'Espere chegar', 'relogio', ['A cliente acompanha o pacote sozinha.']),
          passoDoEnvio(3, 'depois', 'Chegou?', 'sorriso', ['Quando ela receber, toque em ', nomeDoBotao('A cliente recebeu'), '.']),
        ]),
        el('a', { class: 'btn btn-fantasma btn-largo', href: R.linkRastreio(cod), target: '_blank', rel: 'noopener' }, [UI.iconeLinha('externo'), 'Ver onde está o pacote']),
      ]);
    }
    /* 19/11/2026: retirada e entrega na cidade no mesmo desenho dos Correios (numero, icone, titulo curto, AGORA e DEPOIS).
       O nome de cada botao vem do proprio botao (antes o texto dizia "Pronto para retirar" e o botao era "Esta pronto") */
    function comoEntregar(p) {
      var naCidade = p.tipoEntrega === 'entrega';
      var cob = R.etiquetaDoPedido(estado.loja, p).cobranca;
      var botao = function (st) { return nomeDoBotao(R.rotuloProximoPasso(Object.assign({}, p, { status: st }))); };
      var ordem = [R.STATUS.PAGO, R.STATUS.PRODUCAO, R.STATUS.PRONTO, R.STATUS.FINALIZADO];
      /* o passo do botao de st: ja foi, e agora (o botao esta la embaixo) ou ainda vem */
      var situacao = function (st) { var a = ordem.indexOf(p.status), b = ordem.indexOf(st); return a > b ? 'feito' : a === b ? 'agora' : 'depois'; };
      if (p.status === R.STATUS.CANCELADO) return el('div', { class: 'como-enviar' }, [el('b', { class: 'como-enviar-titulo', text: 'Este pedido foi cancelado. Não entregue.' })]);
      /* a cobranca: o que pegar da cliente na porta ou no balcao (com o troco) */
      var cobrar = [];
      if (p.pagamentoStatus === 'na_entrega' && p.total > 0) {
        var troco = p.formaPagamento === 'dinheiro_entrega' && p.trocoPara > p.total ? p.trocoPara - p.total : 0;
        var como = { dinheiro_entrega: 'em dinheiro', cartao_entrega: 'na maquininha', vale_entrega: 'no vale-refeição, na maquininha', pix_entrega: 'no Pix, na hora' }[p.formaPagamento] || 'na entrega';
        cobrar = ['Cobre ', el('b', { text: dinheiro(p.total) }), ' ' + como + '.' + (troco ? (naCidade ? ' Leve ' : ' Tenha ') + dinheiro(troco) + ' de troco.' : '') + ' '];
      } else if (!cob.pago) cobrar = [el('b', { text: 'Só entregue depois que o pagamento for confirmado.' }), ' '];
      else cobrar = ['Já está pago. '];
      /* o texto do botao: "Toque em X, no botao grande la embaixo" so quando ele ja esta la; antes disso, "Depois, toque em X" */
      var toque = function (st, antes, depois) { return situacao(st) === 'agora' ? [antes || 'Toque em ', botao(st), LA_EMBAIXO + (depois ? ' ' + depois : '')] : [(antes ? antes.replace(/^\w/, function (x) { return x; }) : 'Depois, toque em '), botao(st), '.' + (depois ? ' ' + depois : '')]; };
      var s1 = situacao(R.STATUS.PAGO), s3 = situacao(R.STATUS.PRODUCAO), s4 = situacao(R.STATUS.PRONTO);
      var passos = [
        passoDoEnvio(1, s1, 'Separe e embale', 'caixa', (s1 === 'feito' ? [] : toque(R.STATUS.PAGO, 'Toque em ', '')).concat([(s1 === 'feito' ? '' : ' ') + 'Pegue as peças listadas logo abaixo deste quadro e embale\u00a0bem.'])),
        passoDoEnvio(2, '', 'Etiqueta (se quiser)', 'imprimir', [
          'Ajuda a não trocar os pacotes: tem o número do pedido e o que cobrar. Sem impressora? Pode pular este\u00a0passo.',
          el('button', { class: 'envio-link', type: 'button', onclick: comoImprimir }, [UI.iconeLinha('info'), el('span', { text: 'Como imprimir pelo celular' })]),
        ]),
        naCidade
          ? passoDoEnvio(3, s3, 'Saiu para entregar', 'entrega', s3 === 'feito' ? ['A cliente já sabe que o pedido saiu.'] : toque(R.STATUS.PRODUCAO, s3 === 'agora' ? 'Quando sair, toque em ' : 'Quando sair, toque em ', 'A cliente vê no pedido\u00a0dela.'))
          : passoDoEnvio(3, s3, 'Avise que está pronto', 'sino', s3 === 'feito' ? ['A cliente já sabe que pode vir buscar.'] : toque(R.STATUS.PRODUCAO, 'Com tudo separado, toque em ', 'A cliente vê que já pode vir\u00a0buscar.')),
        naCidade
          ? passoDoEnvio(4, s4, 'Entregue e cobre', 'carteira', cobrar.concat(toque(R.STATUS.PRONTO, s4 === 'agora' ? 'Entregou? Toque em ' : 'Entregou? Depois toque em ')))
          : passoDoEnvio(4, s4, 'Entregue na loja', 'retirada', ['A cliente mostra o número ', el('b', { text: String(p.senha) }), ' no celular: confira com a etiqueta. '].concat(cobrar).concat(toque(R.STATUS.PRONTO, s4 === 'agora' ? 'Entregou? Toque em ' : 'Entregou? Depois toque em '))),
      ];
      return el('div', { class: 'como-enviar' }, [
        el('b', { class: 'como-enviar-titulo', text: naCidade ? 'Como entregar este pedido' : 'Como a cliente retira' }),
        el('ol', { class: 'envio-passos' }, passos),
        botaoEtiqueta(p),
      ]);
    }
    function imprimir(p) {
      document.body.classList.remove('imprimindo-papel');
      var ficha = $('fichaImpressao');
      ficha.textContent = R.fichaDoPedido(estado.loja, p).replace(/\*/g, '');
      window.print();
    }

    /* Imprime uma vez cada pedido que entrou pra fila depois que o painel abriu (Pix confirmado ou pra cobrar na entrega). */
    function imprimirNovosSozinho(lista) {
      var paraCozinha = function (p) { return p.status === R.STATUS.PAGO || p.status === R.STATUS.PRODUCAO; };
      /* o que ja estava pago na primeira leitura da fila nao imprime de novo ao abrir (antes era pela hora do PC, e um PC
         com o relogio adiantado deixava de imprimir os pedidos dos primeiros minutos) */
      if (!estado.jaNaFila) { estado.jaNaFila = {}; lista.forEach(function (p) { if (paraCozinha(p)) estado.jaNaFila[p.id] = true; }); return; }
      if (!estado.impressaoAuto) return;
      var fila = lista.filter(function (p) {
        return !estado.impressos[p.id] && !estado.jaNaFila[p.id] && paraCozinha(p);
      }).sort(function (a, b) { return a.criadoEm < b.criadoEm ? -1 : 1; });
      fila.forEach(function (p, i) {
        estado.impressos[p.id] = true;
        setTimeout(function () { imprimir(p); }, 400 + i * 1500);
      });
    }

    /* ---------------------------------------------------------- cardapio */
    /* O que o cliente precisa ver na hora (a loja fechou, o item acabou, o cupom ou o cartao desligou): a copia da
       loja na borda sai sem esperar a folga de 1,5 s. Preco e texto seguem com a folga (10 edicoes seguidas, um aviso) */
    var CAMPOS_NA_HORA = ['aberta', 'abertaAte', 'usarHorarios', 'horarios', 'ativa', 'aceitaEntrega', 'aceitaRetirada', 'aceitaPix', 'mpAtivo', 'aceitaPixCombinado', 'chavePix', 'aceitaCartaoOnline', 'aceitaCartaoEntrega', 'aceitaDinheiroEntrega', 'aceitaValeEntrega', 'aceitaPixEntrega', 'aceitaPagarNoBalcao', 'temCupom', 'pedidoMinimo'];
    function ligados(lista, campo) { return (lista || []).map(function (x) { return x ? String(x.id) + (x[campo] === false ? ':0' : ':1') : ''; }).join(','); }
    function opcoesLigadas(grupos) {
      return Object.keys(grupos || {}).sort().map(function (k) { return k + '[' + ((grupos[k] && grupos[k].opcoes) || []).map(function (o) { return o && o.ativo === false ? '0' : '1'; }).join('') + ']'; }).join(',');
    }
    function publicarNaHora(antes, mudancas) {
      if (CAMPOS_NA_HORA.some(function (k) { return k in mudancas && JSON.stringify(mudancas[k]) !== JSON.stringify(antes[k]); })) return true;
      /* item ou categoria ligado, desligado, criado ou excluido; opcao (bacon, tamanho) ligada ou desligada */
      if ('produtos' in mudancas && ligados(mudancas.produtos, 'ativo') !== ligados(antes.produtos, 'ativo')) return true;
      if ('categorias' in mudancas && ligados(mudancas.categorias, 'ativa') !== ligados(antes.categorias, 'ativa')) return true;
      return 'grupos' in mudancas && opcoesLigadas(mudancas.grupos) !== opcoesLigadas(antes.grupos);
    }
    /* Manda so o que mudou: o que outro aparelho editou enquanto isso nao e sobrescrito.
       naHora: publica a copia da borda na hora, mesmo sem mudar nenhum campo da lista acima (cupom, que mora a parte) */
    function salvarLoja(mudancas, aviso, naHora) {
      var nova = Object.assign({ slug: slug }, mudancas);
      delete nova.fotosVersao; /* so salvarFoto/excluirFoto mexem nisso */
      /* vale na tela na hora: o proximo toque (a chave logo depois de digitar o preco, o lapis) ja parte do valor novo.
         Antes partia da loja velha e a segunda gravacao desfazia a primeira. Falhou: volta o que era, campo por campo */
      var antes = estado.loja || {};
      var urgente = naHora === true || publicarNaHora(antes, nova);
      estado.loja = Object.assign({}, antes, nova);
      return store.salvarLoja(nova, Object.assign({}, estado.loja)).then(function (salva) {
        estado.loja = Object.assign({}, estado.loja, salva || nova);
        /* o banco ja tem: a loja do cliente muda agora (a gravacao ja pediu a publicacao com folga; esta passa na frente) */
        if (urgente && store.publicarLoja) store.publicarLoja(slug, { agora: true });
        if (aviso) UI.avisar(aviso);
        return estado.loja;
      }).catch(function (e) {
        Object.keys(mudancas).forEach(function (k) { if (estado.loja[k] === nova[k]) estado.loja[k] = antes[k]; });
        UI.avisar(D.erroAmigavel(e, 'Não deu para salvar. Tente de novo.'));
        throw e;
      });
    }

    function desenharCardapio(deAtualizacao) {
      var s = $('secaoPainel');
      if (!s || estado.aba !== 'cardapio') return;
      var foco = document.activeElement;
      if (deAtualizacao && foco && s.contains(foco) && /INPUT|TEXTAREA|SELECT/.test(foco.tagName)) {
        /* alguem esta digitando um preco: redesenha quando soltar o campo */
        foco.addEventListener('blur', function () { setTimeout(function () { desenharCardapio(true); }, 150); }, { once: true });
        return;
      }
      UI.limpar(s);
      var l = estado.loja;
      s.appendChild(interruptorLoja());

      /* categorias */
      var linhaCat = el('div', { class: 'abas-painel abas-categorias' });
      if (!estado.categoriaAtiva || !l.categorias.some(function (c) { return c.id === estado.categoriaAtiva; })) estado.categoriaAtiva = l.categorias[0] ? l.categorias[0].id : null;
      l.categorias.forEach(function (c) {
        var desligada = c.ativa === false;
        var qtd = l.produtos.filter(function (p) { return p.categoria === c.id; }).length;
        linhaCat.appendChild(el('button', { class: 'aba-painel aba-categoria' + (c.id === estado.categoriaAtiva ? ' ativa' : '') + (desligada ? ' apagada' : ''), title: desligada ? 'Categoria desligada: não aparece no site' : qtd + (qtd === 1 ? ' item' : ' itens'), onclick: function () { estado.categoriaAtiva = c.id; desenharCardapio(); } }, [
          el('span', { class: 'cat-emoji', text: emojiSeguro(c.emoji) }),
          el('span', { class: 'cat-nome', text: c.nome }),
          el('span', { class: 'badge cat-qtd', text: desligada ? 'off' : String(qtd) }),
        ]));
      });
      linhaCat.appendChild(el('button', { class: 'aba-painel aba-nova', onclick: function () { if (cabeMais('categorias')) editarCategoria(null); } }, [UI.iconeLinha('mais'), 'Categoria']));
      s.appendChild(el('h2', { text: R.catalogo(estado.loja).Nome }));
      /* 18/11/2026: a chave verde de cada item nao dizia o que faz (so o leitor de tela sabia) */
      /* "verde" so na loja comum: no design exclusivo a chave ligada tem a cor da marca (rosa na Cris Modas) */
      var temaProprio = !!(UI.lojaOficial(slug) && UI.lojaOficial(slug).tema);
      s.appendChild(el('p', { class: 'muted pequeno dica-chave-item', text: 'A chave ' + (temaProprio ? 'colorida' : 'verde') + ' mostra que o item está no site. Acabou? Desligue e ele some na hora.' }));
      /* loja com estoque: o que acabou e o que esta acabando, logo no topo (preenchido quando as quantidades chegam) */
      if ((l.produtos || []).some(R.controlaEstoque)) s.appendChild(el('div', { class: 'aviso aviso-falta aviso-bloco resumo-estoque', id: 'resumoEstoque', hidden: true }));

      /* com muitos itens, achar pelo nome em vez de rolar categoria por categoria */
      var busca = null;
      if (l.produtos.length > 8) {
        busca = el('input', { type: 'search', class: 'busca', placeholder: 'Buscar item pelo nome', 'aria-label': 'Buscar item' });
        busca.value = estado.buscaCardapio || '';
        s.appendChild(busca);
      } else estado.buscaCardapio = '';
      s.appendChild(linhaCat);
      var conteudo = el('div', { class: 'pilha', id: 'conteudoCardapio' });
      s.appendChild(conteudo);

      function desenharConteudo() {
        UI.limpar(conteudo);
        var termo = R.semAcento(String(estado.buscaCardapio || '')).toLowerCase().trim();
        if (termo) {
          var achados = l.produtos.filter(function (p) { return R.semAcento(p.nome + ' ' + (p.descricao || '')).toLowerCase().indexOf(termo) >= 0; });
          conteudo.appendChild(el('p', { class: 'muted pequeno', text: achados.length ? achados.length + (achados.length === 1 ? ' item encontrado' : ' itens encontrados') + (achados.length > 40 ? ' (mostrando 40)' : '') : 'Nenhum item com esse nome.' }));
          achados.slice(0, 40).forEach(function (p) { conteudo.appendChild(linhaProduto(p)); });
          return;
        }
        var cat = l.categorias.filter(function (c) { return c.id === estado.categoriaAtiva; })[0];
        if (!cat) {
          conteudo.appendChild(el('p', { class: 'muted', text: 'Crie a primeira categoria (ex.: Lanches) e depois os itens.' }));
          return;
        }
        if (cat.ativa === false) conteudo.appendChild(el('p', { class: 'aviso', text: 'Esta categoria está desligada: ela e os itens não aparecem no site. Ligue em "Editar categoria".' }));
        conteudo.appendChild(el('div', { class: 'linha-botoes dupla' }, [
          el('button', { class: 'btn btn-fantasma btn-pequeno', title: 'Editar categoria', 'aria-label': 'Editar categoria', onclick: function () { editarCategoria(cat); } }, [UI.iconeLinha('lapis'), 'Editar']),
          el('button', { class: 'btn btn-principal btn-pequeno', onclick: function () { if (cabeMais('itens')) editarProduto(null, cat.id); } }, [UI.iconeLinha('mais'), 'Novo item']),
        ]));
        var lista = el('div', { class: 'pilha' });
        var produtos = l.produtos.filter(function (p) { return p.categoria === cat.id; });
        if (produtos.length === 0) lista.appendChild(el('p', { class: 'muted', text: 'Nenhum item nesta categoria ainda. Toque em "+ Novo item".' }));
        produtos.forEach(function (p) { lista.appendChild(linhaProduto(p)); });
        conteudo.appendChild(lista);

        /* grupos de opcoes desta categoria */
        var chaves = (l.gruposPorCategoria || {})[cat.id] || [];
        var comidaAqui = R.catalogo(estado.loja).comida;
        conteudo.appendChild(el('h2', { text: (comidaAqui ? 'Tamanhos e adicionais de ' : 'Tamanhos e opções de ') + cat.nome, style: { marginTop: '12px' } }));
        /* comercio: o que muda aqui vale para todos os itens da categoria; o que e de um item so fica no lapis dele */
        conteudo.appendChild(el('p', { class: 'muted pequeno', text: comidaAqui ? 'O valor de cada opção soma no preço do item. Acabou o bacon? Desligue aqui e ele some do site na hora.' : 'Valem para todos os itens de ' + cat.nome + '. Para mudar um item só (não tem GG, acabou o M), use o lápis do item.' }));
        chaves.forEach(function (chave) {
          var g = (l.grupos || {})[chave];
          if (g) conteudo.appendChild(blocoGrupo(chave, g, cat.id));
        });
        conteudo.appendChild(el('button', { class: 'btn btn-fantasma btn-pequeno', onclick: function () { if (cabeMais('grupos')) editarGrupo(null, cat.id); } }, [UI.iconeLinha('mais'), 'Novo grupo de opções']));
      }
      if (busca) busca.addEventListener('input', function () { estado.buscaCardapio = busca.value; desenharConteudo(); pintarEstoquePainel(); });
      desenharConteudo();
      pintarEstoquePainel();
      lerEstoquePainel().then(function () { if (vivo && estado.aba === 'cardapio') pintarEstoquePainel(); });
    }

    /* ---------- estoque no painel ---------- */
    /* as quantidades vem do mensageiro (guardadas 30 s); so le quando algum item controla estoque */
    function lerEstoquePainel(fresco) {
      var l = estado.loja;
      if (!l || !(l.produtos || []).some(R.controlaEstoque) || !store.lerEstoque) return Promise.resolve(null);
      var g = estado.estoquePainel;
      if (!fresco && g && Date.now() - g.em < 30000) return Promise.resolve(g.q);
      return store.lerEstoque(slug, !!fresco).then(function (q) {
        estado.estoquePainel = { q: q || {}, em: Date.now() };
        return estado.estoquePainel.q;
      }, function () { return null; });
    }
    /* "Estoque: P 2 · M 0 · G 5" ou "Estoque: 7" ou "Esgotado" */
    function textoEstoque(p, q) {
      var sit = R.situacaoDoProduto(estado.loja, p, q);
      if (!sit || sit.esgotado) return 'Esgotado';
      var tam = R.grupoTamanho(estado.loja, p);
      if (!tam) return 'Estoque: ' + sit.tem;
      return 'Estoque: ' + tam.opcoes.map(function (o) { return o.nome + '\u00a0' + R.situacaoEstoque(p, q, o.id).tem; }).join(' \u00b7\u00a0'); /* o "·" vai junto do tamanho seguinte: nunca fica no fim da linha */
    }
    function pintarEstoquePainel() {
      var q = estado.estoquePainel ? estado.estoquePainel.q : null;
      var raizS = $('secaoPainel');
      if (!raizS || !estado.loja) return;
      raizS.querySelectorAll('[data-estoque]').forEach(function (small) {
        var p = (estado.loja.produtos || []).filter(function (x) { return x.id === small.dataset.estoque; })[0];
        if (!p || !R.controlaEstoque(p) || !q) { small.hidden = true; return; }
        var sit = R.situacaoDoProduto(estado.loja, p, q);
        small.hidden = false;
        small.textContent = textoEstoque(p, q);
        small.classList.toggle('zerado', !!sit.esgotado);
        small.classList.toggle('pouco', !!sit.pouco);
      });
      var resumo = $('resumoEstoque');
      if (!resumo) return;
      /* um item por linha: o nome e, embaixo, os tamanhos em etiquetas ("P", "M · 3"); um toque abre o item para repor.
         Antes era um paragrafo corrido com tudo junto */
      var esgotados = [], acabando = [];
      if (q) R.produtosAtivos(estado.loja).filter(R.controlaEstoque).forEach(function (p) {
        var tam = R.grupoTamanho(estado.loja, p);
        if (!tam) {
          var n = R.situacaoEstoque(p, q).tem;
          if (n <= 0) esgotados.push({ p: p, etiquetas: ['Acabou'] });
          else if (n <= R.ESTOQUE_POUCO) acabando.push({ p: p, etiquetas: [n === 1 ? 'Só 1' : 'Restam ' + n] });
          return;
        }
        var zerados = [], poucos = [];
        tam.opcoes.forEach(function (o) {
          var m = R.situacaoEstoque(p, q, o.id).tem;
          if (m <= 0) zerados.push(o.nome); else if (m <= R.ESTOQUE_POUCO) poucos.push(o.nome + ' \u00b7 ' + m);
        });
        if (zerados.length) esgotados.push({ p: p, etiquetas: zerados.length === tam.opcoes.length ? ['Todos os ' + String(tam.titulo || 'tamanho').toLowerCase().replace(/o$/, 'os').replace(/a$/, 'as')] : zerados });
        if (poucos.length) acabando.push({ p: p, etiquetas: poucos });
      });
      UI.limpar(resumo);
      resumo.hidden = !esgotados.length && !acabando.length;
      if (resumo.hidden) return;
      var unicos = {};
      esgotados.concat(acabando).forEach(function (x) { unicos[x.p.id] = true; });
      var nItens = Object.keys(unicos).length;
      /* comeca fechado (so a linha de cima, sem poluir o catalogo); a seta abre e fecha, e o painel lembra como ficou */
      var chaveAberto = 'ligeiro:estoque-aberto:' + slug;
      var aberto = UI.lerLocal(chaveAberto) === true;
      var corpoEstoque = el('div', { class: 'aviso-bloco-corpo', id: 'estoqueRepor', hidden: !aberto });
      var titulo = nItens === 1 ? 'Um item para repor' : nItens + ' itens para repor';
      var cabeca = el('button', { class: 'aviso-cabeca aviso-abre', type: 'button', 'aria-expanded': aberto ? 'true' : 'false', 'aria-controls': 'estoqueRepor', onclick: function () {
        aberto = !aberto;
        UI.guardarLocal(chaveAberto, aberto);
        corpoEstoque.hidden = !aberto;
        cabeca.setAttribute('aria-expanded', aberto ? 'true' : 'false');
      } }, [el('span', { class: 'aviso-ico' }, [UI.iconeLinha('alerta')]), el('b', { text: titulo }), el('span', { class: 'aviso-seta', 'aria-hidden': 'true' }, [UI.iconeLinha('descer')])]);
      resumo.appendChild(cabeca);
      resumo.appendChild(corpoEstoque);
      function secao(titulo, lista, classe) {
        var linhas = lista.slice(0, 6).map(function (x) {
          return el('button', { class: 'estoque-linha-item', type: 'button', 'aria-label': 'Repor ' + x.p.nome, onclick: function () { editarProduto(x.p, x.p.categoria); } }, [
            el('span', { class: 'estoque-linha-texto' }, [
              el('span', { class: 'estoque-linha-nome', text: x.p.nome }),
              el('span', { class: 'estoque-etiquetas' }, x.etiquetas.map(function (e) { return el('span', { class: 'estoque-etiqueta ' + classe, text: e }); })),
            ]),
            UI.iconeLinha('avancar'),
          ]);
        });
        if (lista.length > 6) linhas.push(el('span', { class: 'estoque-mais', text: 'e mais ' + (lista.length - 6) + (lista.length - 6 === 1 ? ' item' : ' itens') }));
        return el('div', { class: 'estoque-secao' }, [el('div', { class: 'estoque-secao-titulo', text: titulo }), el('div', { class: 'estoque-linhas' }, linhas)]);
      }
      if (esgotados.length) corpoEstoque.appendChild(secao('Esgotado', esgotados, 'zerado'));
      if (acabando.length) corpoEstoque.appendChild(secao('Acabando', acabando, 'pouco'));
      corpoEstoque.appendChild(el('p', { class: 'aviso-corpo', text: 'Toque no item para mudar a quantidade.' }));
    }

    function linhaProduto(p) {
      /* com preco por tamanho, o preco da lista e o menor ("a partir de") e muda dentro do item: um toque abre o item */
      var porTamanho = !!R.precosDoTamanho(p) && !!R.grupoTamanho(estado.loja, p);
      var preco;
      if (porTamanho) {
        var faixa = R.faixaDePreco(estado.loja, Object.assign({}, p, { oferta: null }));
        preco = el('button', { class: 'preco-tamanho preco-por-tamanho', type: 'button', 'aria-label': 'Preços de ' + p.nome + ' por tamanho, a partir de ' + dinheiro(faixa.de), onclick: function () { editarProduto(p, p.categoria); } }, [
          el('small', { text: 'a partir de' }), el('span', { text: dinheiro(faixa.de) }),
        ]);
      } else {
        preco = el('input', { class: 'preco', type: 'text', inputmode: 'numeric', value: dinheiro(p.preco), 'aria-label': 'Preço de ' + p.nome });
        UI.mascaraDinheiro(preco);
        preco.addEventListener('change', function () {
          var c = UI.centavosDoCampo(preco.value);
          if (!c) { preco.value = dinheiro(p.preco); return; }
          var produtos = estado.loja.produtos.map(function (x) { return x.id === p.id ? Object.assign({}, x, { preco: c }) : x; });
          salvarLoja({ produtos: produtos }, 'Preço de ' + p.nome + ' salvo');
        });
      }
      /* por tempo limitado: quanto falta (e o preco da oferta) ou que ja acabou */
      var linhaOferta = null;
      if (p.oferta && !isNaN(Date.parse(p.oferta.ate || ''))) {
        var of = R.ofertaAtiva(p, new Date());
        linhaOferta = el('small', { class: 'oferta-linha' + (of ? '' : ' acabou') }, [UI.iconeLinha('fogo'), el('span', { text: of
          ? R.textoDoPrazo(of.fim, new Date()) + (of.preco ? ' · por ' + dinheiro(of.preco) : '')
          : 'A oferta acabou' + (p.oferta.some !== false ? ': fora do site' : '') })]);
      }
      var chave = el('button', { class: 'chave' + (p.ativo !== false ? ' on' : ''), 'aria-label': 'Ligar ou desligar ' + p.nome, onclick: function () {
        var produtos = estado.loja.produtos.map(function (x) { return x.id === p.id ? Object.assign({}, x, { ativo: !(x.ativo !== false) }) : x; });
        salvarLoja({ produtos: produtos }, p.ativo !== false ? p.nome + ' saiu do site' : p.nome + ' voltou para o site');
      } });
      var srcFoto = D.fotoSrc(p, estado.fotos);
      return el('div', { class: 'linha-produto item' + (p.ativo !== false ? '' : ' desligado') }, [
        srcFoto ? el('img', { class: 'miniatura-produto', src: srcFoto, alt: '' }) : el('span', { class: 'emoji', text: p.emoji || catLoja().vazio }),
        el('div', { class: 'nome' }, [p.nome, el('small', { text: p.descricao || '' }), linhaOferta, R.controlaEstoque(p) ? el('small', { class: 'estoque-linha', dataset: { estoque: p.id }, hidden: true }) : null]),
        preco,
        el('button', { class: 'editar apagar', 'aria-label': 'Excluir ' + p.nome, title: 'Excluir', onclick: function () { excluirProduto(p); } }, [UI.iconeLinha('lixeira')]),
        el('button', { class: 'editar', 'aria-label': 'Editar ' + p.nome, title: 'Editar', onclick: function () { editarProduto(p, p.categoria); } }, [UI.iconeLinha('lapis')]),
        chave,
      ]);
    }

    function campoTexto(rotulo, valor, opcoes) {
      var o = opcoes || {};
      var input = o.area ? el('textarea', { maxlength: o.max || 300 }) : el('input', { type: o.tipo || 'text', maxlength: o.max || 120, placeholder: o.placeholder || '', inputmode: o.inputmode || null });
      input.value = valor == null ? '' : valor;
      var bloco = el('div', { class: 'campo' + (o.largo ? ' largo' : '') }, [el('label', { text: rotulo }), o.ajuda ? el('p', { class: 'ajuda', text: o.ajuda }) : null, input]);
      bloco.input = input;
      return bloco;
    }

    /* Lista de itens curtos (ingredientes que o cliente pode tirar) em etiquetas, sem depender de virgula: escreve um e toca em
       Adicionar (ou Enter); colar ou escrever 'Queijo, Alface e Tomate' separa sozinho; o que ficou escrito sem Adicionar entra
       ao salvar. Antes era um campo de texto so, e quem esquecia a virgula criava uma opcao 'Queijo Alface Tomate' */
    function campoEtiquetas(rotulo, lista, opcoes) {
      var o = opcoes || {};
      var itens = [];
      var caixa = el('div', { class: 'etiquetas', 'aria-live': 'polite' });
      var input = el('input', { type: 'text', maxlength: 200, placeholder: o.placeholder || '', enterkeyhint: 'done', 'aria-label': rotulo });
      var botao = el('button', { class: 'btn btn-escuro', type: 'button', text: 'Adicionar' });
      var SEPARA = /[,;\n\/]/;
      function limpo(t) { t = String(t || '').replace(/\s+/g, ' ').trim().slice(0, 40); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; }
      /* com virgula (ou ponto e virgula, barra, linha): separa, e o ultimo pedaco ainda separa no ' e ' (Alface e Tomate).
         Sem nenhuma virgula fica inteiro: 'Molho de alho e ervas' e um ingrediente so */
      function partes(texto) {
        var s = String(texto || '');
        if (!SEPARA.test(s)) return [s];
        var p = s.split(/[,;\n\/]+/);
        var ultimo = p.pop();
        return p.concat(ultimo.split(/\s+e\s+/i));
      }
      function desenhar() {
        UI.limpar(caixa);
        itens.forEach(function (t, i) {
          caixa.appendChild(el('span', { class: 'etiqueta' }, [el('span', { class: 'etiqueta-texto', text: t }), el('button', { class: 'etiqueta-tirar', type: 'button', 'aria-label': 'Tirar ' + t, onclick: function () { itens.splice(i, 1); desenhar(); input.focus(); } }, [UI.iconeLinha('fechar')])]));
        });
      }
      function somar(texto) {
        partes(texto).map(limpo).filter(Boolean).forEach(function (t) {
          if (itens.some(function (x) { return x.toLowerCase() === t.toLowerCase(); })) { UI.avisar(t + ' já está na lista.'); return; }
          if (itens.length >= 30) { UI.avisar(o.limiteTexto || 'Até 30 ingredientes por item.'); return; }
          itens.push(t);
        });
        desenhar();
      }
      function confirmar() { somar(input.value); input.value = ''; }
      botao.addEventListener('click', function () { confirmar(); input.focus(); });
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); confirmar(); } });
      /* colou uma lista: separa inteira de uma vez (com o ' e ' do fim) */
      input.addEventListener('paste', function (e) {
        var texto = e.clipboardData && e.clipboardData.getData('text');
        if (!texto || !SEPARA.test(texto)) return;
        e.preventDefault();
        somar(input.value + texto); input.value = '';
      });
      /* digitou a virgula: o que veio antes vira etiqueta na hora */
      input.addEventListener('input', function () {
        var v = input.value, corte = Math.max(v.lastIndexOf(','), v.lastIndexOf(';'));
        if (corte < 0) return;
        somar(v.slice(0, corte));
        input.value = v.slice(corte + 1).replace(/^\s+/, '');
      });
      (lista || []).forEach(function (t) { var x = limpo(t); if (x && itens.indexOf(x) < 0) itens.push(x); });
      desenhar();
      var bloco = el('div', { class: 'campo' }, [el('label', { text: rotulo }), o.ajuda ? el('p', { class: 'ajuda', text: o.ajuda }) : null, caixa, el('div', { class: 'etiqueta-linha' }, [input, botao])]);
      bloco.lista = function () { confirmar(); return itens.slice(); };
      return bloco;
    }

    function campoDinheiro(rotulo, centavos, ajuda) {
      var b = campoTexto(rotulo, centavos ? dinheiro(centavos) : '', { inputmode: 'numeric', placeholder: 'R$ 0,00', ajuda: ajuda });
      UI.mascaraDinheiro(b.input);
      b.centavos = function () { return UI.centavosDoCampo(b.input.value); };
      return b;
    }

    /* Estilo do site: cantos, logo, titulos e altura da capa. Sao so variaveis de CSS, nao pesam nada. */
    function campoEstilo(rotulo, atual, aoMudar) {
      var escolhido = Object.assign({ cantos: 'arredondado', logo: 'quadrada', titulos: 'moderna', capa: 'normal' }, atual || {});
      var nomes = { cantos: 'Cantos', logo: 'Formato da logo', titulos: 'Letra dos títulos', capa: 'Altura da capa' };
      var linhas = Object.keys(UI.ESTILOS).map(function (chave) {
        var botoes = UI.ESTILOS[chave].map(function (op) {
          var b = el('button', { type: 'button', class: 'aba-painel' + (escolhido[chave] === op[0] ? ' ativa' : ''), text: op[1], dataset: { chave: chave, valor: op[0] } });
          b.addEventListener('click', function () {
            escolhido[chave] = op[0];
            linha.querySelectorAll('.aba-painel').forEach(function (x) { x.classList.toggle('ativa', x.dataset.valor === op[0]); });
            if (aoMudar) aoMudar(Object.assign({}, escolhido));
          });
          return b;
        });
        var linha = el('div', { class: 'estilo-linha' }, [el('span', { class: 'rotulo', text: nomes[chave] })].concat(botoes));
        return linha;
      });
      var bloco = el('div', { class: 'campo largo campo-estilo' }, [el('label', { text: rotulo }), el('p', { class: 'ajuda', text: 'Combina com a sua cor. Muda na prévia agora e no site quando salvar.' }), el('div', { class: 'estilos' }, linhas)]);
      bloco.valor = function () { return Object.assign({}, escolhido); };
      return bloco;
    }

    /* Frete: dois botoes, "Entrega gratis" ou "Cobro taxa". bloco.valor() -> 'gratis' | 'taxa'. */
    function campoFrete(l, aoMudar) {
      var modo = l.freteGratis ? 'gratis' : 'taxa';
      var opcoes = [['gratis', 'Entrega grátis'], ['taxa', 'Cobro taxa']];
      var botoes = opcoes.map(function (op) {
        var b = el('button', { type: 'button', class: 'aba-painel' + (modo === op[0] ? ' ativa' : ''), text: op[1], dataset: { valor: op[0] } });
        b.addEventListener('click', function () {
          modo = op[0];
          linha.querySelectorAll('.aba-painel').forEach(function (x) { x.classList.toggle('ativa', x.dataset.valor === modo); });
          if (aoMudar) aoMudar(modo);
        });
        return b;
      });
      var linha = el('div', { class: 'estilo-linha' }, botoes);
      var bloco = el('div', { class: 'campo largo' }, [el('label', { text: 'Frete' }), el('p', { class: 'ajuda', text: 'Você decide. Muda para o cliente na hora que salvar. Entrega grátis aparece em destaque no site e na vitrine.' }), linha]);
      bloco.valor = function () { return modo; };
      if (aoMudar) setTimeout(function () { aoMudar(modo); }, 0);
      return bloco;
    }

    /*
     * Previa do site em formato de celular, como a capa do perfil: toca na
     * camera da capa ou da logo e escolhe a foto; cor e estilo mudam na hora.
     * Usa os campos de foto escondidos (f.logo, f.capa) pra ler e trocar a imagem.
     */
    function previaDaLoja(l, f, exclusiva) {
      function imgDe(campo) {
        var img = campo.querySelector('.foto-previa img');
        return img && !img.hidden && img.getAttribute('src') ? img.getAttribute('src') : null;
      }
      function botaoDe(campo, re) { return [].slice.call(campo.querySelectorAll('button')).filter(function (b) { return re.test(b.textContent); })[0]; }
      var capa = el('div', { class: 'previa-capa' });
      var logo = el('div', { class: 'previa-logo' });
      var nome = el('div', { class: 'previa-nome' });
      var texto = el('div', { class: 'previa-tipo' });
      var fraseBotao = el('span', { class: 'sub' });
      var botao = el('span', { class: 'btn btn-principal btn-gigante previa-botao' }, [el('span', {}, [el('span', { text: 'PEDIR AGORA' }), fraseBotao])]);
      /* barra de cima desenhada (sinal, wi-fi, bateria): antes eram letras soltas */
      var icones = '<svg viewBox="0 0 52 12" width="52" height="12" aria-hidden="true">'
        + '<rect x="0" y="8" width="3" height="4" rx="1"/><rect x="4.5" y="5.5" width="3" height="6.5" rx="1"/><rect x="9" y="3" width="3" height="9" rx="1"/><rect x="13.5" y="0.5" width="3" height="11.5" rx="1"/>'
        + '<path d="M26 11.2a1.3 1.3 0 1 0 0-.01zM22.4 7.6a5.1 5.1 0 0 1 7.2 0l-1.1 1.1a3.5 3.5 0 0 0-5 0zM20 5.2a8.5 8.5 0 0 1 12 0l-1.1 1.1a6.9 6.9 0 0 0-9.8 0z"/>'
        + '<rect x="36" y="1.5" width="13" height="9" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="37.6" y="3.1" width="9.8" height="5.8" rx="1.3"/><rect x="49.8" y="4.3" width="1.6" height="3.4" rx="0.8"/>'
        + '</svg>';
      var tela = el('div', { class: 'previa-site' }, [
        el('div', { class: 'previa-status' }, [el('span', { text: '9:41' }), el('span', { class: 'previa-icones', html: icones })]),
        el('div', { class: 'previa-ilha' }),
        capa,
        el('div', { class: 'previa-corpo' }, [logo, nome, texto, el('span', { class: 'selo previa-selo' }, [el('span', { class: 'bolinha' }), 'Aberto agora']), botao]),
        el('div', { class: 'previa-home' }),
      ]);
      var aparelho = el('div', { class: 'previa-aparelho' }, [tela]);
      /* um jeito so de trocar: os botoes com nome (as cameras em cima da previa eram o segundo jeito, e a da capa ficava
         torta na borda). Tirar a capa ou a logo aparece so quando tem */
      var tirarCapa = el('button', { type: 'button', class: 'btn btn-fantasma btn-mini', onclick: function () { var b = botaoDe(f.capa, /Remover/); if (b) b.click(); } }, [UI.iconeLinha('fechar'), 'Tirar a capa']);
      var tirarLogo = el('button', { type: 'button', class: 'btn btn-fantasma btn-mini', onclick: function () { var b = botaoDe(f.logo, /Remover/); if (b) b.click(); } }, [UI.iconeLinha('fechar'), 'Tirar a logo']);
      /* design exclusivo: a capa e parte do design (travada); a logo o dono troca quando quiser */
      /* sem "tirar" no design exclusivo: sem logo o design quebra; o dono so troca por outra */
      var tirar = el('div', { class: 'previa-tirar-linha' }, exclusiva ? [] : [tirarCapa, tirarLogo]);
      var trocarLogo = el('button', { type: 'button', class: 'btn btn-fantasma btn-pequeno', onclick: function () { var b = botaoDe(f.logo, /Escolher|Trocar/); if (b) b.click(); } }, [UI.iconeLinha('sorriso'), 'Trocar logo']);
      var acoes = el('div', { class: 'previa-acoes' + (exclusiva ? ' so-logo' : '') }, exclusiva ? [] : [
        el('button', { type: 'button', class: 'btn btn-fantasma btn-pequeno', onclick: function () { var b = botaoDe(f.capa, /Escolher|Trocar/); if (b) b.click(); } }, [UI.iconeLinha('imagem'), 'Trocar capa']),
        trocarLogo,
      ]);
      function atualizar() {
        var srcCapa = imgDe(f.capa);
        var srcLogo = imgDe(f.logo);
        /* design exclusivo: a previa mostra a logo do design (a que o site usa); a do campo vai para o WhatsApp e a lista */
        var ofPrev = exclusiva && UI.lojaOficial(slug);
        if (ofPrev && ofPrev.logo) srcLogo = ofPrev.logo;
        tela.classList.toggle('previa-exclusiva', !!ofPrev);
        UI.limpar(capa);
        if (srcCapa) capa.appendChild(el('img', { src: srcCapa, alt: '' }));
        capa.classList.toggle('sem-capa', !srcCapa);
        UI.limpar(logo);
        logo.appendChild(srcLogo ? el('img', { src: srcLogo, alt: '' }) : el('span', { class: 'emoji', text: (f.emoji && f.emoji.input.value.trim()) || l.emoji || R.catalogo(tipoDoForm(f, l)).vazio }));
        nome.textContent = f.nome.input.value.trim() || l.nome;
        /* a mesma linha do topo da loja: a frase de apresentacao; sem ela, o tipo e a cidade */
        var frase = f.descricao ? f.descricao.input.value.trim() : (l.descricao || '');
        texto.textContent = frase || (R.tipoVisivel(tipoDoForm(f, l)) + (l.cidade ? ' em ' + l.cidade : ''));
        fraseBotao.textContent = l.aceitaEntrega === false ? 'retirar ' + R.catalogo(tipoDoForm(f, l)).retirada : (R.descreverFrete(l) === 'Entrega grátis' ? 'entrega grátis' : 'entrega') + ' em ~' + (l.tempoEntrega || 40) + ' min';
        tirarCapa.hidden = !srcCapa || !!exclusiva;
        tirarLogo.hidden = !srcLogo;
        tirar.hidden = !!exclusiva || (!srcCapa && !srcLogo);
        var cor = f.cor ? f.cor.valor() : l.cor;
        var estilo = f.estilo ? f.estilo.valor() : l.estilo;
        UI.aplicarTemaEm(tela, cor, estilo);
        tela.classList.toggle('capa-alta', !!(estilo && estilo.capa === 'alta'));
        tela.classList.toggle('com-capa', !!srcCapa);
      }
      /* quando a foto escondida muda (escolheu ou removeu), a previa acompanha */
      var obs = new MutationObserver(function () { atualizar(); });
      obs.observe(f.logo, { subtree: true, attributes: true, childList: true });
      obs.observe(f.capa, { subtree: true, attributes: true, childList: true });
      var bloco = el('div', { class: 'campo largo previa-bloco' }, [
        el('label', { text: 'A cara da sua loja' }),
        el('p', { class: 'ajuda', text: exclusiva ? 'É assim que o cliente vê no celular, com o seu design exclusivo.' : 'É assim que o cliente vê no celular. Troque a capa e a logo nos botões embaixo; a cor e o estilo, mais abaixo.' }),
        aparelho,
        acoes,
        tirar,
      ]);
      bloco.atualizar = atualizar;
      setTimeout(atualizar, 0);
      return bloco;
    }

    /* Como o link da loja aparece no WhatsApp (o mesmo que o site manda para o WhatsApp: imagem quadrada pequena do lado,
       nome e cidade, a frase ou "tipo em cidade" e o endereco). No design exclusivo a imagem so vale aqui e na lista da
       cidade (o site usa a logo do design), entao o dono troca sem risco de quebrar o visual */
    function previaWhats(l, f, exclusiva) {
      /* o mesmo que o site manda para o WhatsApp (ferramentas/worker-site.js): com imagem, ela vai pequena e quadrada do lado
         do texto; sem imagem, vai o cartaz grande do Ligeiro em cima. Sem imagem ainda, mostra os dois: "Hoje" e "Com a sua
         imagem" (com o quadrado da medida), para ninguem achar que a imagem quadrada vira o cartaz grande */
      var agora = new Date();
      var hora = String(agora.getHours()).padStart(2, '0') + ':' + String(agora.getMinutes()).padStart(2, '0');
      var lidos = '<svg viewBox="0 0 16 11" width="16" height="11" aria-hidden="true"><path d="M1 6l3 3 6-7M6 8l1 1 6-7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      var endereco = 'ligeiropedidos.com.br/' + (l.cidadeSlug || 'cidade') + '/' + slug;
      function bolha(src, titulo, frase, grande) {
        var caixaImg = el('span', { class: 'pw-img' + (src ? '' : ' vazia') }, src ? [el('img', { alt: '', src: src })] : [el('span', { text: '500 × 500' })]);
        return el('div', { class: 'pw-bolha' + (grande ? ' grande' : '') }, [
          el('div', { class: 'pw-link' }, [caixaImg, el('span', { class: 'pw-texto' }, [el('b', { class: 'pw-titulo', text: titulo }), el('span', { class: 'pw-desc', text: frase }), el('span', { class: 'pw-site', text: 'ligeiropedidos.com.br' })])]),
          el('span', { class: 'pw-url', text: endereco }),
          el('span', { class: 'pw-hora' }, [hora, el('span', { class: 'pw-lidos', html: lidos })]),
        ]);
      }
      var cartao = el('div', { class: 'previa-whats', 'aria-hidden': 'true' });
      var dica = el('p', { class: 'muted pequeno previa-whats-dica' });
      var trocar = el('button', { type: 'button', class: 'btn btn-fantasma btn-pequeno', onclick: function () {
        var b = [].slice.call(f.logo.querySelectorAll('button')).filter(function (x) { return /Escolher|Trocar/.test(x.textContent); })[0];
        if (b) b.click();
      } }, [UI.iconeLinha('imagem'), '']);
      function atualizar() {
        var lugar = [l.cidade, l.uf].filter(Boolean).join('/');
        var nome = (f.nome.input.value || l.nome || '').trim();
        var frase = f.descricao ? f.descricao.input.value.trim() : String(l.descricao || '').trim();
        var doForm = tipoDoForm(f, l);
        var tipo = doForm.tipo ? R.tipoVisivel(doForm) : '';
        var titulo = nome + (lugar ? ' \u00b7\u00a0' + lugar : ''); /* o "·" vai junto com a cidade: nunca fica sozinho no fim da linha */
        var texto = frase || (tipo ? tipo + (lugar ? ' em ' + lugar : '') + '. ' : '') + 'Veja o ' + R.catalogo(doForm).nome + ' e peça pelo celular: Pix, cartão ou na entrega.';
        var pv = f.logo.querySelector('.foto-previa img');
        var src = pv && !pv.hidden && pv.getAttribute('src');
        UI.limpar(cartao);
        if (src) cartao.appendChild(bolha(src, titulo, texto, false));
        else {
          cartao.appendChild(el('span', { class: 'pw-rotulo', text: 'Agora, sem imagem' }));
          cartao.appendChild(bolha('img/previa-link.jpg', titulo, texto, true));
          cartao.appendChild(el('span', { class: 'pw-rotulo', text: 'Depois que você subir a imagem' }));
          cartao.appendChild(bolha(null, titulo, texto, false));
        }
        var botao = src ? (exclusiva ? 'Trocar a imagem' : 'Trocar logo') : (exclusiva ? 'Escolher a imagem' : 'Escolher a logo');
        var medida = 'uma imagem quadrada, de 500 × 500 px ou maior';
        var fim = exclusiva ? ' O site não muda: continua com a logo do design.' : ' É a mesma logo que aparece no topo do site.'; /* "O" e "É" nunca sozinhos no fim da linha */
        dica.textContent = src
          ? 'Quando alguém manda o link da loja no WhatsApp, aparece este cartão, com a sua imagem pequena do lado do nome. Para trocar, toque em ' + botao + ' e mande ' + medida + '.' + fim
          : 'Quando alguém manda o link da loja no WhatsApp, aparece um cartão. Agora ele usa o cartaz do Ligeiro, porque a loja ainda não tem imagem. Toque em ' + botao + ' e mande ' + medida + ': o cartaz sai e entra a sua imagem, pequena, do lado do nome.' + fim;
        trocar.lastChild.textContent = botao;
      }
      new MutationObserver(atualizar).observe(f.logo, { subtree: true, attributes: true, childList: true });
      [f.nome, f.tipo, f.descricao].forEach(function (c) { if (c) c.input.addEventListener('input', atualizar); });
      if (f.tipo && f.tipo.nome) { f.tipo.input.addEventListener('change', atualizar); f.tipo.nome.input.addEventListener('input', atualizar); }
      var bloco = el('div', { class: 'campo previa-whats-bloco' }, [el('label', { text: 'O link no WhatsApp' }), dica, cartao, trocar]); /* na loja comum o botao repete o Trocar logo do celular: no celular do dono ele fica bem longe, la em cima */
      bloco.atualizar = atualizar;
      setTimeout(atualizar, 0);
      return bloco;
    }

    /* Emojis de comida que todo celular e Windows desenham. O primeiro da lista e o padrao. */
    var EMOJIS = ['🍔', '🍕', '🌭', '🍟', '🥪', '🌮', '🍗', '🥩', '🍖', '🍱', '🍛', '🍝', '🍜', '🥗', '🍣', '🍤', '🥟', '🧀', '🥐', '🍞', '🎂', '🍰', '🍩', '🍪', '🍫', '🍦', '🍨', '🥤', '🍹', '☕', '🍺', '🍷', '🥂', '🥛', '🍇', '🍓', '🥑', '🌽', '🍿', '🍬'];
    /* Comercio: roupa, calcado, presente, eletronico, pet... (os de comida continuam depois: mercado vende comida) */
    var EMOJIS_COMERCIO = ['🛍️', '👕', '👚', '👗', '👖', '👔', '🧥', '👙', '🧦', '🧢', '👒', '👟', '👠', '👡', '👢', '👞', '👜', '👛', '🎒', '👓', '🕶️', '⌚', '💍', '💄', '💅', '🧴', '🎁', '🎀', '🧸', '💐', '📱', '💻', '🎧', '🔌', '📚', '✏️', '🐶', '🐱', '🦴', '🛒', '🧼', '🏷️'];
    /* comercio: so os de comercio (o mercado vende comida: leva os de comida tambem) */
    function emojisDaLoja() {
      if (catLoja().comida) return EMOJIS;
      return /mercado/i.test(String((estado.loja && estado.loja.tipo) || '')) ? EMOJIS_COMERCIO.concat(EMOJIS) : EMOJIS_COMERCIO;
    }
    function emojiSeguro(e) {
      var t = String(e || '').trim();
      return t || catLoja().icone;
    }
    /* Grade de emojis: toca e escolhe. Sem digitar, sem quadradinho quebrado. bloco.valor() -> '🍕' */
    function campoEmoji(rotulo, atual, opcoes) {
      var o = opcoes || {};
      var escolhido = emojiSeguro(atual);
      var lista = emojisDaLoja().slice();
      if (lista.indexOf(escolhido) < 0) lista.unshift(escolhido); /* emoji antigo continua valendo */
      var grade = el('div', { class: 'grade-emoji' });
      var atualEl = el('span', { class: 'emoji-atual', text: escolhido });
      function pintar() {
        grade.querySelectorAll('button').forEach(function (b) { b.classList.toggle('marcado', b.dataset.e === escolhido); });
        atualEl.textContent = escolhido;
        if (o.aoMudar) o.aoMudar(escolhido);
      }
      lista.forEach(function (e) {
        grade.appendChild(el('button', { type: 'button', class: 'emoji-opcao', dataset: { e: e }, text: e, 'aria-label': 'Emoji ' + e, onclick: function () { escolhido = e; pintar(); } }));
      });
      pintar();
      var bloco = el('div', { class: 'campo largo campo-emoji' }, [el('label', {}, [rotulo, ' ', atualEl]), o.ajuda ? el('p', { class: 'ajuda', text: o.ajuda }) : null, grade]);
      bloco.valor = function () { return escolhido; };
      bloco.input = { get value() { return escolhido; } }; /* compatibilidade com quem le .input.value */
      return bloco;
    }

    /* Bolinhas de cor pra loja escolher a cara do site dela. bloco.valor() -> '#RRGGBB' ou '' (padrao). */
    function campoCor(rotulo, atual, aoMudar) {
      var escolhida = UI.corValida(atual) ? atual.toUpperCase() : '';
      var lista = el('div', { class: 'paleta' });
      var previa = el('span', { class: 'btn btn-principal btn-pequeno previa-cor', text: 'PEDIR AGORA' });
      var entrada = el('input', { type: 'color', value: escolhida || '#84CC16', 'aria-label': 'Outra cor' });
      var outra = el('label', { class: 'cor outra', title: 'Outra cor' }, [entrada, UI.iconeLinha('mais')]);
      function pintar() {
        lista.querySelectorAll('button.cor').forEach(function (b) { b.classList.toggle('marcada', b.dataset.cor === escolhida); });
        var naPaleta = UI.PALETA.some(function (c) { return c[0] === escolhida; });
        outra.classList.toggle('marcada', !!escolhida && !naPaleta);
        if (escolhida && !naPaleta) { outra.style.background = escolhida; outra.style.color = UI.corDeTexto(escolhida); } else { outra.style.background = ''; outra.style.color = ''; }
        previa.style.background = escolhida || '#84CC16';
        previa.style.color = UI.corDeTexto(escolhida || '#84CC16');
        if (aoMudar) aoMudar(escolhida);
      }
      UI.PALETA.forEach(function (c) {
        lista.appendChild(el('button', { type: 'button', class: 'cor', dataset: { cor: c[0] }, title: c[1], 'aria-label': c[1], style: { background: c[0] || '#84CC16', color: UI.corDeTexto(c[0] || '#84CC16') }, onclick: function () { escolhida = c[0]; pintar(); } }));
      });
      entrada.addEventListener('input', function () { escolhida = entrada.value.toUpperCase(); pintar(); });
      lista.appendChild(outra);
      pintar();
      var bloco = el('div', { class: 'campo largo campo-cor' }, [el('label', { text: rotulo }), el('p', { class: 'ajuda', text: 'Botões e destaques do seu site ficam nessa cor. Veja na prévia acima.' }), lista]);
      bloco.valor = function () { return escolhida; };
      return bloco;
    }

    function campoSelect(rotulo, valor, opcoes) {
      var sel = el('select', {}, opcoes.map(function (op) { var o = el('option', { value: op[0], text: op[1] }); if (op[0] === valor) o.selected = true; return o; }));
      var bloco = el('div', { class: 'campo' }, [el('label', { text: rotulo }), sel]);
      bloco.input = sel;
      return bloco;
    }

    /* Excluir um item (lixeira da linha e botao de dentro do editar). Devolve a promessa com true se excluiu. */
    function excluirProduto(p) {
      return UI.perguntar('Excluir "' + p.nome + '" do ' + R.catalogo(estado.loja).nome + '? Se for só por hoje, prefira desligar o item.', { sim: 'Excluir', perigo: true }).then(function (sim) {
        if (!sim) return false;
        /* primeiro o item sai da lista; so depois a foto (antes, a foto sumia com o item ainda apontando para ela) */
        return salvarLoja({ produtos: estado.loja.produtos.filter(function (x) { return x.id !== p.id; }) }, 'Item excluído').then(function () {
          if (p.foto) store.excluirFoto(slug, p.foto).catch(function () { /* ignora */ });
          (Array.isArray(p.fotosExtras) ? p.fotosExtras : []).forEach(function (idX) { store.excluirFoto(slug, idX, { extra: true }).catch(function () { /* ignora */ }); });
          desenharCardapio();
          return true;
        });
      });
    }

    /* "Controlar estoque" no item: liga e diz quantas tem (uma por tamanho quando a categoria tem tamanho). Aparece com o
       mensageiro que ja reserva o estoque no pedido (ou quando o item ja controla). As quantidades sao as de agora, lidas
       do mensageiro; so as que mudaram vao para ele ao salvar (o que vendeu enquanto isso nao volta) */
    function campoEstoque(p, selCategoria, campoTam) {
      var chave = interruptorCampo('Controlar estoque', 'Vende só o que você tem. Quando acaba, o site mostra "Esgotado". Pedido cancelado devolve a quantidade sozinho.', !!(p && R.controlaEstoque(p)));
      var nota = el('p', { class: 'ajuda' });
      var lista = el('div', { class: 'estoque-lista' });
      var qtds = el('div', { class: 'estoque-qtds' }, [nota, lista]);
      var bloco = el('div', { class: 'campo largo campo-estoque' }, [chave, qtds]);
      var lido = null, falhou = false, campos = {};
      bloco.hidden = !(p && R.controlaEstoque(p)) && estado.estoqueOk !== true;
      if (estado.estoqueOk !== true) estoquePossivel().then(function (sim) { estado.estoqueOk = sim; bloco.hidden = !sim && !(p && R.controlaEstoque(p)); });
      /* os tamanhos que o item tem agora (os da categoria escolhida, sem os desmarcados ali em cima) */
      function tamanhos() {
        var g = R.gruposDaCategoria(estado.loja, selCategoria.value).filter(function (x) { return x.tipo === 'unico'; })[0];
        if (!g) return null;
        var fora = campoTam && !campoTam.hidden ? campoTam.fora() : (p ? R.tamanhosFora(p) : []);
        var opcoes = g.opcoes.filter(function (o) { return fora.indexOf(String(o.id)) < 0; });
        return opcoes.length ? { titulo: String(g.titulo || 'tamanho'), opcoes: opcoes } : null;
      }
      /* "Esgotado", "Só resta 1", "Últimas 3" ou "Em estoque", como o cliente ve */
      function situacao(n) { return n <= 0 ? ['Esgotado', 'zerado'] : n === 1 ? ['Só resta 1', 'pouco'] : n <= R.ESTOQUE_POUCO ? ['Últimas ' + n, 'pouco'] : ['Em estoque', '']; }
      function linhaDe(tid, nome, atual, antes) {
        var texto = el('span', { class: 'estoque-item-situacao' });
        var input = el('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '5', 'aria-label': nome + ': quantidade em estoque' });
        var menos = el('button', { type: 'button', 'aria-label': 'Uma a menos de ' + nome }, [UI.iconeLinha('menos')]);
        var mais = el('button', { type: 'button', 'aria-label': 'Uma a mais de ' + nome }, [UI.iconeLinha('mais')]);
        function valor() { return Math.max(0, Math.min(99999, Math.floor(Number(String(input.value).replace(/\D/g, ''))) || 0)); }
        function pintar() {
          var n = valor(), sit = situacao(n);
          texto.textContent = sit[0];
          texto.className = 'estoque-item-situacao' + (sit[1] ? ' ' + sit[1] : '');
          menos.disabled = n <= 0;
        }
        input.value = String(atual);
        input.dataset.antes = String(antes);
        input.addEventListener('input', function () { var d = String(input.value).replace(/\D/g, '').slice(0, 5); if (d !== input.value) input.value = d; pintar(); });
        input.addEventListener('blur', function () { input.value = String(valor()); pintar(); });
        input.addEventListener('focus', function () { try { input.select(); } catch (_) { /* segue */ } });
        menos.addEventListener('click', function () { input.value = String(Math.max(0, valor() - 1)); pintar(); });
        mais.addEventListener('click', function () { input.value = String(Math.min(99999, valor() + 1)); pintar(); });
        pintar();
        campos[tid] = { valor: valor, antes: String(antes) };
        return el('div', { class: 'estoque-item' }, [
          el('div', { class: 'estoque-item-texto' }, [el('span', { class: 'estoque-item-nome', text: nome }), texto]),
          el('div', { class: 'contador contador-estoque' }, [menos, input, mais]),
        ]);
      }
      function desenhar() {
        qtds.hidden = !chave.chave.ligado;
        /* o que ja foi digitado nao se perde quando o dono marca ou desmarca um tamanho la em cima */
        var digitado = {};
        Object.keys(campos).forEach(function (tid) { digitado[tid] = campos[tid].valor(); });
        UI.limpar(lista);
        campos = {};
        if (!chave.chave.ligado) return;
        if (p && !lido && !falhou) { nota.textContent = 'Lendo o estoque de agora…'; return; }
        if (falhou) { nota.textContent = 'Não deu para ler o estoque agora. Feche e abra o item de novo daqui a pouco.'; return; }
        var tam = tamanhos();
        var linhas = tam ? tam.opcoes.map(function (o) { return [o.id, o.nome]; }) : [['', 'Quantidade']];
        nota.textContent = tam ? 'Digite quantas peças tem de cada ' + tam.titulo.toLowerCase() + '. Com zero, aparece esgotado no site.' : 'Digite quantas unidades tem. Com zero, o item aparece esgotado no site.';
        linhas.forEach(function (x) {
          var doBanco = p && lido ? (Math.floor(Number(lido[R.chaveEstoque(p.id, x[0])])) || 0) : 0;
          lista.appendChild(linhaDe(x[0], x[1], digitado.hasOwnProperty(x[0]) ? digitado[x[0]] : doBanco, doBanco));
        });
      }
      function ler() {
        if (!p || lido || !store.lerEstoque) { desenhar(); return; }
        store.lerEstoque(slug, true).then(function (q) { lido = q || {}; falhou = false; }, function () { falhou = true; }).then(desenhar);
        desenhar();
      }
      chave.chave.addEventListener('click', function () { if (chave.chave.ligado) ler(); else desenhar(); });
      selCategoria.addEventListener('change', desenhar);
      if (campoTam && campoTam.aoMudar) campoTam.aoMudar(desenhar);
      if (chave.chave.ligado) ler(); else desenhar();
      bloco.valendo = function () { return !bloco.hidden; };
      bloco.ligado = function () { return !!chave.chave.ligado; };
      /* { chave: quantidade } do que mudou (item novo, categoria nova ou estoque recem-ligado: tudo). id: o do item salvo */
      bloco.mudancas = function (id, categoria) {
        if (falhou) return null;
        var saida = {}, tudo = !p || p.categoria !== categoria || !p.controlaEstoque;
        Object.keys(campos).forEach(function (tid) {
          var n = campos[tid].valor();
          if (tudo || String(n) !== campos[tid].antes) saida[R.chaveEstoque(id, tid)] = n;
        });
        return saida;
      };
      return bloco;
    }

    /* comercio: quais tamanhos este item tem (os da categoria, todos marcados no comeco). Desmarcado some so deste item;
       nenhum marcado, o item fica sem tamanho (tamanho unico). Acompanha a categoria escolhida */
    function campoTamanhosDoItem(p, selCategoria, campoPreco) {
      var foraAgora = p ? R.tamanhosFora(p).slice() : [];
      var ouvintes = [];
      var rotulo = el('label');
      var ajuda = el('p', { class: 'ajuda' });
      var chips = el('div', { class: 'tamanhos-item', role: 'group' });
      /* preco diferente por tamanho: uma caixa por tamanho com o preco cheio dele (o GG mais caro). O preco do item vira o
         menor (o "a partir de" do site) e fica travado la em cima, acompanhando */
      var precosIniciais = (p && R.precosDoTamanho(p)) || {};
      var chavePreco = interruptorCampo('Preço diferente por tamanho', 'Ligue se o GG custa mais, por exemplo. O site mostra "a partir de" com o menor preço.', !!(p && R.precosDoTamanho(p)));
      var listaPrecos = el('div', { class: 'precos-tamanho' });
      var blocoPrecos = el('div', { class: 'precos-tamanho-bloco' }, [chavePreco, listaPrecos]);
      var bloco = el('div', { class: 'campo largo campo-tamanhos-item' }, [rotulo, ajuda, chips, blocoPrecos]);
      var camposPreco = {}, difs = {}, digitados = {}, ouvintesPreco = [];
      var notaPreco = el('p', { class: 'ajuda', hidden: true, text: 'Com preço por tamanho, aqui fica o menor deles. Mude cada um lá embaixo.' });
      if (campoPreco && campoPreco.input) campoPreco.insertBefore(notaPreco, campoPreco.input);
      function travarPreco(sim) {
        if (!campoPreco || !campoPreco.input) return;
        campoPreco.input.disabled = sim;
        notaPreco.hidden = !sim;
      }
      function valorDe(input) { return UI.centavosDoCampo(input.value); }
      function acertarDiferencas() {
        var ids = Object.keys(camposPreco);
        var valores = ids.map(function (id) { return valorDe(camposPreco[id]); }).filter(function (v) { return v > 0; });
        var menor = valores.length ? Math.min.apply(null, valores) : 0;
        ids.forEach(function (id) {
          var v = valorDe(camposPreco[id]);
          difs[id].textContent = !v ? 'Falta o preço' : v === menor ? 'Menor preço' : '+ ' + dinheiro(v - menor) + ' no site';
          difs[id].className = 'preco-tam-dif' + (!v ? ' falta' : v === menor ? ' menor' : '');
        });
        if (menor && campoPreco && campoPreco.input && campoPreco.input.disabled) campoPreco.input.value = dinheiro(menor);
        ouvintesPreco.forEach(function (fn) { try { fn(); } catch (_) { /* segue */ } });
      }
      function desenharPrecos(g, titulo) {
        /* o que ja foi digitado nao se perde quando o dono marca ou desmarca um tamanho */
        Object.keys(camposPreco).forEach(function (id) { digitados[id] = valorDe(camposPreco[id]); });
        UI.limpar(listaPrecos);
        camposPreco = {}; difs = {};
        var opcoes = g ? g.opcoes.filter(function (o) { return foraAgora.indexOf(String(o.id)) < 0; }) : [];
        chavePreco.querySelector('.texto').firstChild.textContent = 'Preço diferente por ' + titulo.toLowerCase();
        chavePreco.chave.setAttribute('aria-label', 'Preço diferente por ' + titulo.toLowerCase());
        /* com um tamanho so (ou nenhum) nao tem o que variar; sem o mensageiro que cobra o preco do tamanho, nao aparece */
        blocoPrecos.hidden = opcoes.length < 2 || (estado.precoTamanhoOk !== true && !Object.keys(precosIniciais).length);
        var ligado = !blocoPrecos.hidden && chavePreco.chave.ligado;
        listaPrecos.hidden = !ligado;
        travarPreco(ligado);
        if (!ligado) { ouvintesPreco.forEach(function (fn) { try { fn(); } catch (_) { /* segue */ } }); return; }
        var base = campoPreco && campoPreco.centavos ? campoPreco.centavos() : 0;
        opcoes.forEach(function (o) {
          var id = String(o.id);
          var valor = digitados.hasOwnProperty(id) ? digitados[id] : precosIniciais[id] ? precosIniciais[id] : base ? base + Math.max(0, Number(o.preco) || 0) : 0;
          var input = el('input', { type: 'text', inputmode: 'numeric', placeholder: 'R$ 0,00', 'aria-label': 'Preço no ' + titulo.toLowerCase() + ' ' + o.nome });
          input.value = valor ? dinheiro(valor) : '';
          UI.mascaraDinheiro(input);
          input.addEventListener('input', acertarDiferencas);
          var dif = el('span', { class: 'preco-tam-dif' });
          camposPreco[id] = input; difs[id] = dif;
          listaPrecos.appendChild(el('div', { class: 'preco-tam-item' }, [el('div', { class: 'preco-tam-texto' }, [el('span', { class: 'preco-tam-nome', text: o.nome }), dif]), input]));
        });
        acertarDiferencas();
      }
      chavePreco.chave.addEventListener('click', function () { desenhar(); });
      if (estado.precoTamanhoOk !== true) precoTamanhoPossivel().then(function (sim) { estado.precoTamanhoOk = sim; if (sim) desenhar(); });
      /* o grupo inteiro da categoria (com os desligados): tamanho desligado na categoria nao some da lista do item */
      function grupoBruto() {
        var l = estado.loja;
        var k = ((l.gruposPorCategoria || {})[selCategoria.value] || []).filter(function (x) { return l.grupos && l.grupos[x] && l.grupos[x].tipo === 'unico'; })[0];
        return k ? l.grupos[k] : null;
      }
      function grupoAtivo() { return R.gruposDaCategoria(estado.loja, selCategoria.value).filter(function (x) { return x.tipo === 'unico'; })[0] || null; }
      function avisar() { ouvintes.forEach(function (fn) { try { fn(); } catch (_) { /* segue */ } }); }
      function desenhar() {
        var g = grupoAtivo();
        bloco.hidden = !g;
        UI.limpar(chips);
        if (bloco.hidden) { travarPreco(false); return; }
        var titulo = String(g.titulo || 'Tamanho');
        rotulo.textContent = titulo + ' deste item';
        var marcados = 0;
        g.opcoes.forEach(function (o) {
          var tem = foraAgora.indexOf(String(o.id)) < 0;
          if (tem) marcados++;
          chips.appendChild(el('button', { type: 'button', class: 'tamanho-chip' + (tem ? ' marcado' : ''), 'aria-pressed': tem ? 'true' : 'false', 'aria-label': o.nome + (tem ? ': este item tem' : ': este item não tem'), onclick: function () {
            if (tem) foraAgora.push(String(o.id)); else foraAgora = foraAgora.filter(function (x) { return x !== String(o.id); });
            desenhar();
            avisar();
          } }, [UI.iconeLinha(tem ? 'check' : 'fechar'), el('span', { text: o.nome })]));
        });
        ajuda.textContent = marcados ? 'Toque no tamanho que este item não tem. Os outros itens não mudam.' : 'Nenhum marcado: este item fica sem ' + titulo.toLowerCase() + ' (tamanho único).';
        desenharPrecos(g, titulo);
      }
      selCategoria.addEventListener('change', function () { desenhar(); avisar(); });
      desenhar();
      /* os ids que o item nao tem, so os que existem no grupo da categoria escolhida */
      bloco.fora = function () {
        var g = grupoBruto();
        if (!g) return [];
        var ids = (g.opcoes || []).map(function (o) { return String(o.id); });
        return foraAgora.filter(function (x) { return ids.indexOf(x) >= 0; });
      };
      bloco.aoMudar = function (fn) { ouvintes.push(fn); };
      /* quando muda um preco de tamanho (ou o preco por tamanho liga e desliga) */
      bloco.aoMudarPreco = function (fn) { ouvintesPreco.push(fn); };
      /* { idDoTamanho: centavos } com o preco por tamanho ligado (so os tamanhos que o item tem); null desligado.
         { erro } quando falta o preco de algum */
      bloco.precos = function () {
        if (bloco.hidden || blocoPrecos.hidden || !chavePreco.chave.ligado) return null;
        var saida = {}, falta = '';
        Object.keys(camposPreco).forEach(function (id) { var v = valorDe(camposPreco[id]); if (v > 0) saida[id] = v; else if (!falta) falta = id; });
        if (falta) return { erro: 'Digite o preço de cada ' + String((grupoAtivo() || {}).titulo || 'tamanho').toLowerCase() + '.' };
        return saida;
      };
      /* o menor preco digitado (0 sem preco por tamanho) */
      bloco.menorPreco = function () {
        var v = bloco.precos();
        if (!v || v.erro) return 0;
        var lista = Object.keys(v).map(function (id) { return v[id]; });
        return lista.length ? Math.min.apply(null, lista) : 0;
      };
      return bloco;
    }

    /* as fotos do item num bloco so: a principal grande (a que aparece na lista) e, do lado, a 2a e a 3a, uma em cima da
       outra (aparecem quando o cliente abre o item). Os tres quadrados ocupam a largura toda, sem vao do lado. Toque no
       quadrado escolhe (ou troca) a foto; o X tira. As extras ficam fora do pacote de miniaturas: a que ja existe vem do
       banco (guardada no aparelho) para mostrar aqui. bloco.valor(): a principal { dados, removida }; bloco.slots(): as extras */
    function campoFotosDoItem(p) {
      var comida = catLoja().comida;
      var grade = el('div', { class: 'fotos-item' });
      var ajuda = el('p', { class: 'ajuda', text: comida
        ? 'A principal aparece na lista. As outras duas (outro ângulo, o prato servido) aparecem quando o cliente abre o item. Qualquer foto do celular serve: prato no centro, ocupando a foto toda.'
        : 'A principal aparece na lista. As outras duas (costas, detalhe, a peça vestida) aparecem quando o cliente abre o item. Qualquer foto do celular serve: produto no centro, com fundo limpo.' });
      var bloco = el('div', { class: 'campo largo campo-fotos-item' }, [el('label', { text: 'Fotos do item' }), el('div', { class: 'fotos-item-corpo' }, [grade, ajuda])]);
      /* n = 0 (a principal), 1 e 2 (as extras). srcInicial: a principal ja vem pronta; idExtra: a extra vem do banco */
      function quadrado(n, srcInicial, idExtra) {
        var st = { id: idExtra || '', dados: null, removida: false, faltou: false };
        var principal = n === 0;
        var nomeFoto = principal ? 'a foto principal' : 'a foto ' + (n + 1);
        var img = el('img', { alt: '' });
        var vazio = el('span', { class: 'foto-item-vazio' }, principal
          ? [UI.iconeLinha('camera'), el('b', { text: 'Foto principal' }), el('small', { text: 'Toque para escolher' })]
          : [UI.iconeLinha('camera'), el('span', { text: 'Adicionar' })]);
        var selo = principal ? el('span', { class: 'foto-item-selo', text: 'Principal' }) : null;
        var tirar = el('button', { type: 'button', class: 'foto-item-tirar', 'aria-label': 'Tirar ' + nomeFoto }, [UI.iconeLinha('fechar')]);
        var entrada = el('input', { type: 'file', accept: 'image/*', class: 'oculto-visual', tabindex: '-1', 'aria-hidden': 'true' });
        var quadro = el('div', { class: 'foto-item vazio', role: 'button', tabindex: '0' }, [img, vazio, selo, tirar]);
        var mostrando = null;
        function mostrar(src, carregando) {
          mostrando = src || null;
          img.hidden = !src;
          if (src) img.src = src; else img.removeAttribute('src');
          vazio.hidden = !!src || !!carregando;
          tirar.hidden = !src;
          if (selo) selo.hidden = !src;
          quadro.classList.toggle('vazio', !src && !carregando);
          quadro.classList.toggle('carregando', !!carregando);
          quadro.setAttribute('aria-label', (src ? 'Trocar ' : 'Escolher ') + nomeFoto);
        }
        quadro.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('.foto-item-tirar')) return; entrada.click(); });
        quadro.addEventListener('keydown', function (e) { if (e.target === quadro && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); entrada.click(); } });
        tirar.addEventListener('click', function (e) { e.stopPropagation(); st.dados = null; st.removida = true; mostrar(null); });
        entrada.addEventListener('change', function () {
          var arquivo = entrada.files && entrada.files[0];
          entrada.value = '';
          if (!arquivo) return;
          var antes = mostrando;
          mostrar(null, true);
          UI.lerImagem(arquivo, { lado: 640 }).then(function (d) { st.dados = d; st.removida = false; mostrar(d); }, function (e) {
            UI.avisar(e.message);
            mostrar(antes);
          });
        });
        if (principal) mostrar(srcInicial || null);
        else {
          mostrar(null, !!idExtra);
          if (idExtra) {
            store.obterFoto(slug, idExtra).then(function (src) {
              if (st.dados || st.removida) return;
              if (src) mostrar(src); else { st.faltou = true; mostrar(null); }
            }, function () { if (!st.dados && !st.removida) mostrar(null); });
          }
        }
        grade.appendChild(el('div', { class: 'foto-item-lugar' + (principal ? ' principal' : '') }, [quadro, entrada]));
        return st;
      }
      var principal = quadrado(0, D.fotoSrc(p, estado.fotos), '');
      var ids = p && Array.isArray(p.fotosExtras) ? p.fotosExtras.filter(Boolean).slice(0, 2) : [];
      var extras = [1, 2].map(function (n) { return quadrado(n, null, ids[n - 1] || ''); });
      bloco.valor = function () { return { dados: principal.dados, removida: principal.removida }; };
      bloco.slots = function () { return extras; };
      return bloco;
    }

    /* por tempo limitado: o foguinho no site com quanto falta, o preco da oferta (se tiver) e o que acontece no fim.
       bloco.valor(precoNormal) -> { oferta } (oferta: { ate, preco, some } ou null) ou { erro } */
    function campoOferta(p) {
      var o = p && p.oferta && typeof p.oferta === 'object' && !isNaN(Date.parse(p.oferta.ate || '')) ? p.oferta : null;
      var chave = interruptorCampo('Oferta com prazo', 'O site mostra um foguinho e quanto tempo falta. Bom para a promoção do dia.', !!o);
      var dois = function (n) { return (n < 10 ? '0' : '') + n; };
      /* sem oferta ainda: hoje as 22:00 (ou amanha, depois das 20:00) */
      function padrao() { var d = new Date(); if (d.getHours() >= 20) d.setDate(d.getDate() + 1); d.setHours(22, 0, 0, 0); return d; }
      var fim = o ? new Date(o.ate) : padrao();
      var data = el('input', { type: 'date', 'aria-label': 'Dia em que a oferta acaba' });
      var hora = el('input', { type: 'time', step: '60', 'aria-label': 'Hora em que a oferta acaba' });
      data.value = fim.getFullYear() + '-' + dois(fim.getMonth() + 1) + '-' + dois(fim.getDate());
      hora.value = dois(fim.getHours()) + ':' + dois(fim.getMinutes());
      var previa = el('p', { class: 'oferta-previa' });
      var precoOferta = campoDinheiro('Preço na oferta (opcional)', o && o.preco ? o.preco : 0, 'Menor que o preço normal. Vazio: só o foguinho, o preço continua o mesmo.');
      var chaveSome = interruptorCampo('Sai do site quando acabar', 'Desligado: depois do prazo o item continua no site, com o preço normal.', o ? o.some !== false : true);
      /* oferta nova: com preco de oferta o item costuma voltar ao normal; sem, costuma sair. Segue isso ate o dono mexer */
      var someMexido = !!o;
      chaveSome.chave.addEventListener('click', function () { someMexido = true; });
      var detalhes = el('div', { class: 'oferta-detalhes' }, [
        el('div', { class: 'campo' }, [el('label', { text: 'Acaba em' }), el('div', { class: 'oferta-quando' }, [data, hora]), previa]),
        precoOferta, chaveSome,
      ]);
      var bloco = el('div', { class: 'campo largo campo-oferta' }, [chave, detalhes]);
      bloco.hidden = !o && estado.ofertasOk !== true;
      if (estado.ofertasOk !== true) ofertasPossiveis().then(function (sim) { estado.ofertasOk = sim; bloco.hidden = !sim && !o; });
      var precoNormal = function () { return 0; };
      function instante() {
        var d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data.value), h = /^(\d{2}):(\d{2})/.exec(hora.value);
        if (!d || !h) return NaN;
        return new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(h[1]), Number(h[2]), 0, 0).getTime();
      }
      function pintar() {
        detalhes.hidden = !chave.chave.ligado;
        if (detalhes.hidden) return;
        var t = instante(), promo = precoOferta.centavos(), normal = precoNormal();
        if (!someMexido) { chaveSome.chave.ligado = !promo; chaveSome.chave.classList.toggle('on', !promo); }
        UI.limpar(previa);
        previa.classList.toggle('erro', isNaN(t) || t <= Date.now());
        if (isNaN(t)) { previa.textContent = 'Escolha o dia e a hora.'; return; }
        if (t <= Date.now()) { previa.textContent = 'Esse horário já passou. Escolha um depois de agora.'; return; }
        previa.appendChild(UI.iconeLinha('fogo'));
        previa.appendChild(el('span', { text: 'No site: ' + R.textoDoPrazo(t, new Date()) + (promo && normal && promo < normal ? ', de ' + dinheiro(normal) + ' por ' + dinheiro(promo) : '') }));
      }
      [data, hora].forEach(function (x) { x.addEventListener('input', pintar); x.addEventListener('change', pintar); });
      precoOferta.input.addEventListener('input', pintar);
      chave.chave.addEventListener('click', pintar);
      /* a previa conta os minutos com o editor aberto */
      var relogio = setInterval(function () { if (!bloco.isConnected) { clearInterval(relogio); return; } pintar(); }, 30000);
      bloco.ligarAoPreco = function (fn) { precoNormal = fn; pintar(); };
      bloco.repintar = function () { pintar(); };
      bloco.valor = function (normal) {
        if (bloco.hidden) return { oferta: o || null };
        if (!chave.chave.ligado) return { oferta: null };
        var t = instante(), promo = precoOferta.centavos();
        if (isNaN(t)) return { erro: 'Escolha o dia e a hora em que a oferta acaba.' };
        if (t <= Date.now() + 60000) return { erro: 'A oferta precisa acabar depois de agora. Confira o dia e a hora.' };
        if (t > Date.now() + 366 * 24 * 3600 * 1000) return { erro: 'A oferta vai até daqui a mais de um ano. Confira o ano da data.' };
        if (promo && normal && promo >= normal) return { erro: 'O preço da oferta precisa ser menor que o preço normal (' + dinheiro(normal) + ').' };
        return { oferta: { ate: new Date(t).toISOString(), preco: promo || 0, some: !!chaveSome.chave.ligado } };
      };
      pintar();
      return bloco;
    }

    function editarProduto(p, categoriaId) {
      /* o item como esta agora (o da lista desenhada pode ser de antes de uma mudanca que acabou de sair) */
      if (p) p = estado.loja.produtos.filter(function (x) { return x.id === p.id; })[0] || p;
      var novo = !p;
      var comida = catLoja().comida;
      var f = {
        nome: campoTexto('Nome', p ? p.nome : '', { max: 60, placeholder: comida ? 'Ex: X-Bacon' : 'Ex: Camiseta básica preta' }),
        descricao: campoTexto('Descrição curta', p ? p.descricao : '', { max: 140, placeholder: comida ? 'O que vem, em uma linha' : 'Tecido, modelo ou detalhe, em uma linha' }),
        preco: campoDinheiro('Preço', p ? p.preco : 0),
        emoji: campoEmoji('Desenho no lugar da foto', p ? p.emoji : catLoja().icone),
        categoria: campoSelect('Categoria', categoriaId, estado.loja.categorias.map(function (c) { return [c.id, c.nome]; })),
        /* comercio: a mesma lista vira "o que vem" (kit, combo), so para o cliente ler */
        ingredientes: comida
          ? campoEtiquetas('Ingredientes que o cliente pode tirar', p && p.ingredientes ? p.ingredientes : [], { placeholder: 'Ex.: Cebola', ajuda: 'Escreva um de cada vez e toque em Adicionar. Aparece no "Tirar alguma coisa?". Deixe vazio se não tiver.' })
          : campoEtiquetas('O que vem (opcional)', p && p.ingredientes ? p.ingredientes : [], { placeholder: 'Ex.: Caneca', limiteTexto: 'Até 30 por item.', ajuda: 'Para kit ou combo: escreva um de cada vez e toque em Adicionar. O cliente só lê. Deixe vazio se não for kit.' }),
      };
      f.fotos = campoFotosDoItem(p);
      f.oferta = campoOferta(p);
      f.tamanhos = campoTamanhosDoItem(p, f.categoria.input, f.preco);
      f.estoque = campoEstoque(p, f.categoria.input, f.tamanhos);
      /* o preco normal que a oferta compara: o do item, ou o menor dos tamanhos */
      var precoNormalAgora = function () { return f.tamanhos.menorPreco() || f.preco.centavos(); };
      f.oferta.ligarAoPreco(precoNormalAgora);
      f.preco.input.addEventListener('input', f.oferta.repintar);
      f.tamanhos.aoMudarPreco(f.oferta.repintar);
      /* as fotos no topo, grandes: e o que mais vende. A oferta logo depois do preco; os tamanhos do item e o estoque,
         depois da categoria (dependem dela) */
      /* 19/11/2026: loja que envia pelos Correios com o frete automatico: o peso deste item (o padrao e o da loja) */
      if (estado.freteAutoOk === true && R.enviaCorreios(estado.loja) && R.cepDaLoja(estado.loja)) {
        f.pacote = campoSelect('Peso para envio', R.chaveDePacote(p && p.pacote), [['', 'Automático']].concat(Object.keys(R.PACOTES_DA_PECA).map(function (k) { return [k, R.PACOTES_DA_PECA[k].rotulo]; })));
        /* 19/11/2026: o automatico diz a faixa que vai valer: a da loja ou, pelo nome do item (bota, casaco...), uma mais pesada */
        var opcaoAuto = f.pacote.input.options[0];
        var pintarPesoAuto = function () {
          var k = R.chaveDaPeca(estado.loja, { nome: f.nome.input.value, categoria: f.categoria.input.value });
          opcaoAuto.textContent = 'Automático (' + R.PACOTES_DA_PECA[k].rotulo.split(':')[0].toLowerCase() + ')';
        };
        pintarPesoAuto();
        f.nome.input.addEventListener('input', pintarPesoAuto);
        f.categoria.input.addEventListener('change', pintarPesoAuto);
        f.pacote.insertBefore(el('p', { class: 'ajuda', text: 'Pelos Correios. O automático vê pelo nome do item: bota, casaco e tênis pesam mais. Mude só se este item pesa bem diferente.' }), f.pacote.input);
      }
      var corpo = el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [f.fotos, f.nome, f.preco, f.oferta, f.descricao, f.categoria, f.tamanhos, f.estoque, f.pacote || null, f.ingredientes, f.emoji].filter(Boolean));
      if (!novo) {
        var mesmos = estado.loja.produtos.filter(function (x) { return x.categoria === p.categoria; }).map(function (x) { return x.id; });
        var posP = mesmos.indexOf(p.id);
        if (mesmos.length > 1) {
          var subir = el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', 'aria-label': 'Subir na lista', onclick: function () { moverProduto(p, -1, subir, descer); } }, [UI.iconeLinha('subir'), 'Subir']); /* "Subir na lista" quebrava em duas linhas no celular; o titulo do campo ja diz que e a lista */
          var descer = el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', 'aria-label': 'Descer na lista', onclick: function () { moverProduto(p, 1, descer, subir); } }, [UI.iconeLinha('descer'), 'Descer']);
          subir.disabled = posP <= 0;
          descer.disabled = posP >= mesmos.length - 1;
          corpo.appendChild(el('div', { class: 'campo' }, [el('label', { text: 'Posição na lista: ' + (posP + 1) + ' de ' + mesmos.length }), el('div', { class: 'linha-botoes' }, [subir, descer])]));
        }
      }
      var btnSalvar = el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: novo ? 'Adicionar ao ' + R.catalogo(estado.loja).nome : 'Salvar', onclick: function () {
        var nome = f.nome.input.value.trim();
        /* preco por tamanho: o do item e o menor deles (o "a partir de"); cada tamanho guarda o seu */
        var precosTam = f.tamanhos.hidden ? null : f.tamanhos.precos();
        if (precosTam && precosTam.erro) return UI.avisar(precosTam.erro);
        var preco = precosTam ? f.tamanhos.menorPreco() : f.preco.centavos();
        if (nome.length < 2) return UI.avisar('Digite o nome do item.');
        if (!preco) return UI.avisar('Digite o preço.');
        var oferta = f.oferta.valor(preco);
        if (oferta.erro) return UI.avisar(oferta.erro);
        var dados = {
          nome: nome, descricao: f.descricao.input.value.trim(), preco: preco, emoji: f.emoji.valor() || catLoja().icone,
          categoria: f.categoria.input.value,
          ingredientes: f.ingredientes.lista(),
        };
        /* o estoque so muda quando o bloco aparece (mensageiro com estoque no ar); escondido, o item fica como estava */
        if (f.estoque.valendo()) dados.controlaEstoque = f.estoque.ligado();
        /* o peso para os Correios so muda quando o campo aparece ('' = o da loja) */
        if (f.pacote) dados.pacote = R.chaveDePacote(f.pacote.input.value);
        /* os tamanhos que o item nao tem e o preco de cada um (categoria com tamanho) */
        if (!f.tamanhos.hidden) dados.tamanhosFora = f.tamanhos.fora();
        dados.precosTamanho = precosTam || null;
        dados.oferta = oferta.oferta;
        var idDoItem = p ? p.id : '';
        /* Foto: primeiro guarda a imagem (documento separado), depois o item aponta pra ela, e so entao a antiga sai.
           Enquanto isso, a limpeza de foto solta (carregarFotos) espera: ela via o item na foto velha ja apagada. */
        var foto = f.fotos.valor();
        var fotoAntiga = p && p.foto;
        var apagarDepois = '';
        var passo = Promise.resolve();
        estado.fotoEmTroca = (estado.fotoEmTroca || 0) + 1;
        if (foto.dados) {
          var idFoto = 'f' + D.idAleatorio(10);
          passo = store.salvarFoto(slug, idFoto, foto.dados).then(function () {
            dados.foto = idFoto;
            dados.fotoUrl = '';
            apagarDepois = fotoAntiga || '';
          });
        } else if (foto.removida) {
          dados.foto = '';
          dados.fotoUrl = '';
          apagarDepois = fotoAntiga || '';
        }
        var fimDaTroca = function () { estado.fotoEmTroca = Math.max(0, (estado.fotoEmTroca || 1) - 1); };
        /* a 2a e a 3a foto: a nova sobe agora (fora do pacote); a trocada ou tirada sai depois que o item salvar */
        var extrasVelhas = [];
        passo = passo.then(function () {
          return Promise.all(f.fotos.slots().map(function (st) {
            if (st.dados) {
              var idExtra = 'f' + D.idAleatorio(10);
              return store.salvarFoto(slug, idExtra, st.dados, { extra: true }).then(function () { if (st.id) extrasVelhas.push(st.id); return idExtra; });
            }
            if (st.removida || st.faltou) { if (st.id && st.removida) extrasVelhas.push(st.id); return null; }
            return st.id || null;
          })).then(function (lista) { dados.fotosExtras = lista.filter(Boolean); });
        });
        btnSalvar.disabled = true;
        btnSalvar.textContent = 'Salvando…';
        passo.then(function () {
          var produtos;
          if (novo) {
            var base = R.slug(nome) || 'item';
            var id = base;
            var n = 2;
            while (estado.loja.produtos.some(function (x) { return x.id === id; })) id = base + '-' + (n++);
            idDoItem = id;
            produtos = estado.loja.produtos.concat([Object.assign({ id: id, ativo: true, ordem: estado.loja.produtos.length }, dados)]);
          } else {
            produtos = estado.loja.produtos.map(function (x) { return x.id === p.id ? Object.assign({}, x, dados) : x; });
          }
          return salvarLoja({ produtos: produtos }, novo ? nome + ' entrou no ' + R.catalogo(estado.loja).nome : 'Item salvo');
        }).then(function () {
          /* as quantidades vao depois do item (o mensageiro so aceita chave de item que controla estoque). Falhou: o item
             ficou salvo, e o aviso diz que falta o estoque */
          var qtds = dados.controlaEstoque ? f.estoque.mudancas(idDoItem, dados.categoria) : null;
          if (qtds && Object.keys(qtds).length) {
            store.salvarEstoque(slug, qtds).then(function (q) {
              estado.estoquePainel = { q: q || {}, em: Date.now() };
              UI.avisar('Estoque de ' + nome + ' salvo.');
              if (vivo && estado.aba === 'cardapio') pintarEstoquePainel();
            }, function (e) { UI.avisar('O item foi salvo, mas o estoque não: ' + D.erroAmigavel(e, 'tente de novo daqui a pouco.')); });
          }
          if (apagarDepois) store.excluirFoto(slug, apagarDepois).catch(function () { /* a antiga pode ja ter sumido */ });
          extrasVelhas.forEach(function (idVelho) { store.excluirFoto(slug, idVelho, { extra: true }).catch(function () { /* ja tinha saido */ }); });
          fimDaTroca();
          UI.fecharModal();
          estado.categoriaAtiva = dados.categoria;
          desenharCardapio();
        }).catch(function (e) {
          fimDaTroca();
          UI.avisar(D.erroAmigavel(e, 'Não deu para salvar. Tente de novo.'));
          btnSalvar.disabled = false;
          btnSalvar.textContent = novo ? 'Adicionar ao ' + R.catalogo(estado.loja).nome : 'Salvar';
        });
      } });
      var botoes = [btnSalvar];
      if (!novo) {
        botoes.unshift(el('button', { class: 'btn btn-fantasma btn-pequeno', text: 'Duplicar', onclick: function (ev) { duplicarProduto(p, ev.currentTarget); } }));
        botoes.unshift(el('button', { class: 'btn btn-erro btn-pequeno', text: 'Excluir', onclick: function () {
          excluirProduto(p).then(function (excluiu) { if (excluiu) UI.fecharModal(); else editarProduto(p, categoriaId); });
        } }));
      }
      UI.abrirModal({ titulo: novo ? 'Novo item' : p.nome, corpo: corpo, rodape: botoes });
      if (novo) setTimeout(function () { f.nome.input.focus(); }, 60);
    }

    /* Sobe ou desce o item dentro da categoria dele (a ordem da lista e a ordem do site).
       botao: o tocado (fica ocupado); irmao: o outro sentido (desliga ate o banco responder) */
    function moverProduto(p, delta, botao, irmao) {
      var lista = estado.loja.produtos.slice();
      var indices = [];
      lista.forEach(function (x, i) { if (x.categoria === p.categoria) indices.push(i); });
      var k = indices.indexOf(lista.map(function (x) { return x.id; }).indexOf(p.id));
      var j = k + delta;
      if (k < 0 || j < 0 || j >= indices.length) return;
      var soltar = ocuparComIrmao(botao, irmao, 'Movendo…');
      if (!soltar) return;
      var a = indices[k], b = indices[j];
      var t = lista[a]; lista[a] = lista[b]; lista[b] = t;
      salvarLoja({ produtos: lista }, 'Ordem salva').then(function () {
        UI.fecharModal();
        desenharCardapio();
        editarProduto(estado.loja.produtos.filter(function (x) { return x.id === p.id; })[0], p.categoria);
      }).catch(function () { soltar(); /* ja avisou */ });
    }
    /* ocupa o botao tocado e desliga o do lado; devolve a funcao que volta os dois (null se ja estava ocupado) */
    function ocuparComIrmao(botao, irmao, texto) {
      if (!botao) return function () {};
      var soltar = UI.ocupar(botao, texto);
      if (!soltar) return null;
      var irmaoDesligado = irmao ? irmao.disabled : false;
      if (irmao) irmao.disabled = true;
      return function () { soltar(); if (irmao) irmao.disabled = irmaoDesligado; };
    }

    /* Copia do item logo abaixo dele, sem a foto (foto e por item), pra ajustar nome e preco. */
    function duplicarProduto(p, botao) {
      if (!cabeMais('itens')) return;
      var soltar = botao ? UI.ocupar(botao, 'Duplicando…') : function () {};
      if (!soltar) return;
      var lista = estado.loja.produtos.slice();
      var base = (R.slug(p.nome) || 'item') + '-copia';
      var id = base;
      var k = 2;
      while (lista.some(function (x) { return x.id === id; })) id = base + '-' + (k++);
      var copia = Object.assign({}, D.clonar(p), { id: id, nome: p.nome + ' (cópia)', foto: '', fotosExtras: [], ativo: false });
      var i = lista.map(function (x) { return x.id; }).indexOf(p.id);
      lista.splice(i + 1, 0, copia);
      salvarLoja({ produtos: lista }, 'Cópia criada desligada. Ajuste e ligue.').then(function () {
        UI.fecharModal();
        desenharCardapio();
        editarProduto(copia, copia.categoria);
      }).catch(function () { soltar(); /* ja avisou */ });
    }

    /* Cardapio com tamanho de gente (config.limites): tudo fica num documento so do banco e baixa inteiro no celular
       do cliente. No limite, avisa com calma o que fazer; as regras do banco conferem o mesmo numero */
    /* limites do cardapio (o banco trava categorias, itens e grupos; aqui o dono ouve o motivo antes de tentar) */
    var LIMITES_PADRAO = { categorias: 20, itens: 300, grupos: 30, opcoes: 30 };
    function cabeMais(tipo, chaveGrupo) {
      var lim = ((window.LIGEIRO_CONFIG || {}).limites || {})[tipo] || LIMITES_PADRAO[tipo];
      var l = estado.loja;
      var qtd = tipo === 'categorias' ? l.categorias.length
        : tipo === 'itens' ? l.produtos.length
        : tipo === 'grupos' ? Object.keys(l.grupos || {}).length
        : (((l.grupos || {})[chaveGrupo] || {}).opcoes || []).length;
      if (qtd < lim) return true;
      UI.avisar(tipo === 'categorias' ? 'Chegou no limite de ' + lim + ' categorias. Para criar outra, junte duas ou exclua uma que não usa mais.'
        : tipo === 'itens' ? 'Chegou no limite de ' + lim + ' itens no ' + R.catalogo(l).nome + '. Para criar outro, exclua um que não vende mais.'
        : tipo === 'grupos' ? 'Chegou no limite de ' + lim + ' grupos de opções. Um grupo vale para várias categorias: use o mesmo em vez de criar outro igual.'
        : 'Esse grupo chegou no limite de ' + lim + ' opções. Exclua uma que não usa mais para criar outra.');
      return false;
    }

    function editarCategoria(cat) {
      var novo = !cat;
      var l = estado.loja;
      var nome = campoTexto('Nome da categoria', cat ? cat.nome : '', { max: 40, placeholder: catLoja().comida ? 'Ex: Lanches' : 'Ex: Camisetas' });
      var emoji = campoEmoji('Desenho da categoria', cat ? cat.emoji : catLoja().icone);
      var ligada = novo ? null : interruptorCampo('Categoria ligada', 'Desligada, ela e todos os itens somem do site na hora e voltam quando você ligar. ' + (catLoja().comida ? 'Bom para "Almoço" fora do horário.' : 'Bom para a coleção fora de época.'), cat.ativa !== false);
      var corpo = el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [nome, emoji, ligada]);
      /* comercio: os tamanhos da categoria numa escolha so (antes era preciso abrir o grupo e marcar a categoria nele).
         Categoria nova ja vem com a escala que a loja mais usa */
      var unicos = Object.keys(l.grupos || {}).filter(function (k) { return l.grupos[k] && l.grupos[k].tipo === 'unico'; });
      var tamSel = null;
      if (!catLoja().comida && unicos.length) {
        var usoDe = function (k) { return l.categorias.filter(function (c) { return ((l.gruposPorCategoria || {})[c.id] || []).indexOf(k) >= 0; }).length; };
        var maisUsado = unicos.slice().sort(function (a, b) { return usoDe(b) - usoDe(a); })[0];
        var atualTam = novo ? (usoDe(maisUsado) ? maisUsado : '') : (((l.gruposPorCategoria || {})[cat.id] || []).filter(function (k) { return unicos.indexOf(k) >= 0; })[0] || '');
        var resumo = function (k) {
          var nomes = (l.grupos[k].opcoes || []).filter(function (o) { return o.ativo !== false; }).map(function (o) { return o.nome; });
          return nomes.length > 5 ? nomes[0] + ' a ' + nomes[nomes.length - 1] : nomes.join(', ');
        };
        tamSel = campoSelect('Tamanhos', atualTam, [['', 'Sem tamanho']].concat(unicos.map(function (k) { return [k, l.grupos[k].titulo + (resumo(k) ? ' (' + resumo(k) + ')' : '')]; })));
        tamSel.insertBefore(el('p', { class: 'ajuda', text: 'O cliente escolhe um destes em cada item desta categoria.' }), tamSel.input);
        corpo.insertBefore(tamSel, ligada || null);
      }
      if (!novo) {
        var ids = l.categorias.map(function (c) { return c.id; });
        var pos = ids.indexOf(cat.id);
        var qtd = l.produtos.filter(function (p) { return p.categoria === cat.id; }).length;
        corpo.appendChild(el('p', { class: 'muted pequeno', text: qtd + (qtd === 1 ? ' item' : ' itens') + ' nesta categoria · posição ' + (pos + 1) + ' de ' + ids.length + ' no site' }));
        if (ids.length > 1) {
          var antes = el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: '← Mover para antes', onclick: function () { moverCategoria(cat.id, -1, antes, depois); } });
          var depois = el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Mover para depois →', onclick: function () { moverCategoria(cat.id, 1, depois, antes); } });
          antes.disabled = pos === 0;
          depois.disabled = pos === ids.length - 1;
          corpo.appendChild(el('div', { class: 'linha-botoes' }, [antes, depois]));
        }
      }
      var botoes = [el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: novo ? 'Criar' : 'Salvar', onclick: function () {
        var n = nome.input.value.trim();
        if (n.length < 2) return UI.avisar('Digite o nome.');
        var categorias;
        if (novo) {
          var base = R.slug(n) || 'cat';
          var id = base;
          var k = 2;
          while (estado.loja.categorias.some(function (c) { return c.id === id; })) id = base + '-' + (k++);
          categorias = estado.loja.categorias.concat([{ id: id, nome: n, emoji: emoji.valor(), ativa: true }]);
          estado.categoriaAtiva = id;
        } else {
          categorias = estado.loja.categorias.map(function (c) { return c.id === cat.id ? Object.assign({}, c, { nome: n, emoji: emoji.valor(), ativa: ligada.chave.ligado }) : c; });
        }
        /* a escala de tamanho escolhida: sai a que estava, entra a nova (os grupos de "varios" da categoria ficam) */
        var mudancasCat = { categorias: categorias };
        if (tamSel) {
          var idCat = novo ? categorias[categorias.length - 1].id : cat.id;
          var gpc = D.clonar(estado.loja.gruposPorCategoria || {});
          var lista = (gpc[idCat] || []).filter(function (k) { return unicos.indexOf(k) < 0; });
          if (tamSel.input.value) lista.unshift(tamSel.input.value);
          gpc[idCat] = lista;
          mudancasCat.gruposPorCategoria = gpc;
        }
        /* trava o botao ate o banco responder: toque duplo com internet lenta criava duas categorias */
        var botao = this;
        botao.disabled = true; botao.textContent = 'Salvando…';
        salvarLoja(mudancasCat, 'Categoria salva').then(function () { UI.fecharModal(); desenharCardapio(); })
          .catch(function () { botao.disabled = false; botao.textContent = novo ? 'Criar' : 'Salvar'; });
      } })];
      if (!novo) botoes.unshift(el('button', { class: 'btn btn-erro btn-pequeno', text: 'Excluir', onclick: function () { UI.fecharModal(); excluirCategoria(cat); } }));
      UI.abrirModal({ titulo: novo ? 'Nova categoria' : 'Categoria', corpo: corpo, rodape: botoes });
    }

    /* Troca a categoria de lugar na ordem do site e reabre a janela ja na posicao nova. */
    function moverCategoria(id, delta, botao, irmao) {
      var lista = estado.loja.categorias.slice();
      var i = lista.map(function (c) { return c.id; }).indexOf(id);
      var j = i + delta;
      if (i < 0 || j < 0 || j >= lista.length) return;
      var soltar = ocuparComIrmao(botao, irmao, 'Movendo…');
      if (!soltar) return;
      var t = lista[i]; lista[i] = lista[j]; lista[j] = t;
      salvarLoja({ categorias: lista }, 'Ordem salva').then(function () {
        UI.fecharModal();
        desenharCardapio();
        editarCategoria(estado.loja.categorias.filter(function (c) { return c.id === id; })[0]);
      }).catch(function () { soltar(); /* ja avisou */ });
    }

    /*
     * Excluir categoria. Sem itens: so confirma. Com itens: o dono escolhe
     * mover tudo pra outra categoria ou excluir os itens junto. Os grupos de
     * opcoes que so ela usava vao embora tambem.
     */
    function excluirCategoria(cat) {
      var l = estado.loja;
      var itens = l.produtos.filter(function (p) { return p.categoria === cat.id; });
      var outras = l.categorias.filter(function (c) { return c.id !== cat.id; });
      function limparGrupos() {
        l = estado.loja; /* a loja pode ter mudado enquanto a janela estava aberta */
        var gpc = D.clonar(l.gruposPorCategoria || {});
        var minhas = gpc[cat.id] || [];
        delete gpc[cat.id];
        var usados = {};
        Object.keys(gpc).forEach(function (k) { (gpc[k] || []).forEach(function (ch) { usados[ch] = true; }); });
        var grupos = D.clonar(l.grupos || {});
        minhas.forEach(function (ch) { if (!usados[ch]) delete grupos[ch]; });
        return { gruposPorCategoria: gpc, grupos: grupos };
      }
      function concluir(mudancas, aviso) {
        Object.assign(mudancas, limparGrupos(), { categorias: estado.loja.categorias.filter(function (c) { return c.id !== cat.id; }) });
        return salvarLoja(mudancas, aviso).then(function () { UI.fecharModal(); estado.categoriaAtiva = null; desenharCardapio(); return true; }).catch(function () { return false; /* ja avisou */ });
      }
      var n = itens.length;
      if (!n) {
        UI.perguntar('Excluir a categoria "' + cat.nome + '"? Os grupos de opções que só ela usa vão junto.', { sim: 'Excluir', perigo: true })
          .then(function (sim) { if (sim) concluir({}, 'Categoria excluída'); else editarCategoria(cat); });
        return;
      }
      var destino = outras.length ? campoSelect('Mover os itens para', outras[0].id, outras.map(function (c) { return [c.id, (c.emoji ? c.emoji + ' ' : '') + c.nome]; })) : null;
      var corpo = el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [
        el('p', { text: '"' + cat.nome + '" tem ' + n + (n === 1 ? ' item' : ' itens') + '. O que fazer com ' + (n === 1 ? 'ele' : 'eles') + '?' }),
        destino,
        el('p', { class: 'muted pequeno', text: 'Se for só por hoje, prefira desligar a categoria em "Editar categoria": ela some do site e volta quando você quiser.' }),
      ]);
      var botoes = [];
      if (destino) botoes.push(el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: 'Mover e excluir a categoria', onclick: function () {
        var soltar = UI.ocupar(this, 'Excluindo…');
        if (!soltar) return;
        var alvo = destino.input.value;
        var produtos = estado.loja.produtos.map(function (p) { return p.categoria === cat.id ? Object.assign({}, p, { categoria: alvo }) : p; });
        estado.categoriaAtiva = alvo;
        concluir({ produtos: produtos }, n + (n === 1 ? ' item movido' : ' itens movidos') + '. Categoria excluída.').then(function (ok) {
          if (!ok) { soltar(); return; } /* a janela continua aberta: da para tentar de novo */
          estado.categoriaAtiva = alvo; desenharCardapio();
        });
      } }));
      botoes.push(el('button', { class: 'btn btn-erro' + (destino ? ' btn-pequeno' : ''), style: { flex: '1' }, text: 'Excluir tudo', onclick: function () {
        UI.perguntar('Excluir a categoria e ' + (n === 1 ? 'o item' : 'os ' + n + ' itens') + ' de uma vez? Não dá para desfazer.', { sim: 'Excluir tudo', perigo: true }).then(function (sim) {
          if (!sim) return excluirCategoria(cat);
          var fotos = estado.loja.produtos.filter(function (p) { return p.categoria === cat.id && p.foto; }).map(function (p) { return p.foto; });
          concluir({ produtos: estado.loja.produtos.filter(function (p) { return p.categoria !== cat.id; }) }, 'Categoria e itens excluídos').then(function (ok) {
            if (ok) fotos.forEach(function (id) { store.excluirFoto(slug, id).catch(function () { /* ignora */ }); });
          });
        });
      } }));
      UI.abrirModal({ titulo: 'Excluir "' + cat.nome + '"', corpo: corpo, rodape: botoes });
    }

    function blocoGrupo(chave, g, categoriaId) {
      var bloco = el('div', { class: 'cartao' });
      bloco.appendChild(el('div', { style: { display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' } }, [
        el('div', { style: { flex: '1', minWidth: '0', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px' } }, [
          el('h3', { text: g.titulo }),
          el('span', { class: 'selo cinza', style: { whiteSpace: 'nowrap' }, text: g.tipo === 'unico' ? 'Cliente escolhe 1' : g.max ? 'Cliente escolhe até ' + g.max : 'Cliente escolhe vários' }),
        ]),
        el('button', { class: 'editar editar-grupo', 'aria-label': 'Editar', title: 'Editar', onclick: function () { editarGrupo(chave, categoriaId); } }, [UI.iconeLinha('lapis')]),
      ]));
      var lista = el('div', { class: 'pilha' });
      (g.opcoes || []).forEach(function (op, indice) {
        var semAcrescimo = catLoja().comida ? 'grátis' : dinheiro(0);
        var preco = el('input', { class: 'preco', type: 'text', inputmode: 'numeric', value: op.preco ? dinheiro(op.preco) : semAcrescimo, 'aria-label': 'Acréscimo de ' + op.nome });
        UI.mascaraDinheiro(preco);
        preco.addEventListener('change', function () {
          var c = UI.centavosDoCampo(preco.value);
          atualizarOpcao(chave, indice, { preco: c });
          if (!c) preco.value = semAcrescimo;
        });
        var chaveAtiva = el('button', { class: 'chave' + (op.ativo !== false ? ' on' : ''), 'aria-label': 'Ligar ou desligar ' + op.nome, onclick: function () { atualizarOpcao(chave, indice, { ativo: !(op.ativo !== false) }); } });
        /* comercio, tamanho: o mesmo preco do item, ou quanto ele custa a mais (GG + R$ 5,00). Toca e abre a conta */
        if (!catLoja().comida && g.tipo === 'unico') {
          preco = el('button', { class: 'preco-tamanho' + (op.preco ? '' : ' igual'), type: 'button', 'aria-label': 'Preço do ' + op.nome + ': ' + (op.preco ? dinheiro(op.preco) + ' a mais' : 'o mesmo do item') + '. Toque para mudar', onclick: function () { editarAcrescimo(chave, indice, categoriaId); } }, [op.preco ? '+ ' + dinheiro(op.preco) : 'Mesmo preço']);
        }
        lista.appendChild(el('div', { class: 'linha-produto opcao' + (op.ativo !== false ? '' : ' desligado') }, [
          el('div', { class: 'nome' }, [op.nome + (op.padrao && catLoja().comida ? ' (padrão)' : ''), op.descricao ? el('small', { text: op.descricao }) : null]),
          preco,
          el('button', { class: 'editar', 'aria-label': 'Remover ' + op.nome, onclick: function () {
            UI.perguntar('Remover a opção "' + op.nome + '"?', { sim: 'Remover', perigo: true }).then(function (sim) { if (sim) removerOpcao(chave, indice); });
          } }, [UI.iconeLinha('fechar')]),
          chaveAtiva,
        ]));
      });
      bloco.appendChild(lista);
      /* comercio, tamanho: o botao diz o que faz ("Opção" escondia que era ali que se cria o PP, o XG, o 46) */
      var ehTamanho = !catLoja().comida && g.tipo === 'unico';
      bloco.appendChild(el('button', { class: 'btn btn-fantasma btn-pequeno', style: { marginTop: '12px' }, onclick: function () { novaOpcao(chave); } }, [UI.iconeLinha('mais'), ehTamanho ? 'Adicionar tamanhos' : 'Opção']));
      return bloco;
    }

    /* comercio: quanto o tamanho custa a mais (o GG + R$ 5,00), com a conta de um item de verdade da categoria na frente */
    function editarAcrescimo(chave, indice, categoriaId) {
      var g = (estado.loja.grupos || {})[chave], op = g && g.opcoes[indice];
      if (!op) return;
      var exemplo = estado.loja.produtos.filter(function (x) { return x.categoria === categoriaId && x.ativo !== false && x.preco > 0; })[0];
      var campo = campoDinheiro('A mais no preço', op.preco || 0, 'Vale para todos os itens que usam "' + g.titulo + '". Deixe vazio para o mesmo preço do item.');
      var conta = el('p', { class: 'aviso conta-acrescimo' });
      function pintar() {
        conta.hidden = !exemplo;
        if (!exemplo) return;
        var c = campo.centavos();
        UI.limpar(conta);
        conta.appendChild(UI.iconeLinha('info'));
        conta.appendChild(el('span', { text: exemplo.nome + ': ' + dinheiro(exemplo.preco) + (c ? ' vira ' + dinheiro(exemplo.preco + c) + ' no ' + op.nome + '.' : ', o mesmo preço no ' + op.nome + '.') }));
      }
      campo.input.addEventListener('input', pintar);
      pintar();
      UI.abrirModal({ titulo: 'Preço do ' + op.nome, corpo: el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [campo, conta]), rodape: [el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: 'Salvar', onclick: function () {
        var botao = this;
        botao.disabled = true; botao.textContent = 'Salvando…';
        var grupos = D.clonar(estado.loja.grupos);
        grupos[chave].opcoes[indice].preco = campo.centavos();
        salvarLoja({ grupos: grupos }, 'Preço do ' + op.nome + ' salvo').then(function () { UI.fecharModal(); desenharCardapio(); })
          .catch(function () { botao.disabled = false; botao.textContent = 'Salvar'; });
      } })] });
      setTimeout(function () { campo.input.focus(); }, 60);
    }

    function atualizarOpcao(chave, indice, mudancas) {
      var grupos = D.clonar(estado.loja.grupos);
      Object.assign(grupos[chave].opcoes[indice], mudancas);
      salvarLoja({ grupos: grupos }, 'Salvo').then(desenharCardapio);
    }
    function removerOpcao(chave, indice) {
      var grupos = D.clonar(estado.loja.grupos);
      grupos[chave].opcoes.splice(indice, 1);
      salvarLoja({ grupos: grupos }, 'Opção removida').then(desenharCardapio);
    }
    /* comercio, tamanho (18/11/2026, pedido da Cris Modas: "existem bem mais tamanhos"): os mais comuns prontos para tocar,
       e cada um entra no lugar certo da fila (o PP antes do P, o 38 depois do 36), nao no fim */
    var TAMANHOS_PRONTOS = [['PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG', 'G1', 'G2', 'G3', 'G4', 'Único'], ['34', '36', '38', '40', '42', '44', '46', '48', '50', '52']];
    var ORDEM_LETRAS = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG', 'EXG', 'G1', 'G2', 'G3', 'G4', 'G5'];
    function ordemDoTamanho(nome) {
      var n = String(nome || '').trim().toUpperCase();
      var i = ORDEM_LETRAS.indexOf(n);
      if (i >= 0) return i;
      if (/^\d{1,3}$/.test(n)) return 100 + Number(n);
      return null; /* nome livre (Infantil 8, Único): vai para o fim */
    }
    function inserirTamanho(opcoes, nova) {
      var r = ordemDoTamanho(nova.nome);
      if (r != null) {
        for (var i = 0; i < opcoes.length; i++) {
          var ri = ordemDoTamanho(opcoes[i].nome);
          if (ri != null && ri > r) { opcoes.splice(i, 0, nova); return; }
        }
      }
      opcoes.push(nova);
    }
    function novaOpcao(chave) {
      if (!cabeMais('opcoes', chave)) return;
      var tamanhoDoComercio = !catLoja().comida && ((estado.loja.grupos || {})[chave] || {}).tipo === 'unico';
      if (tamanhoDoComercio) return novosTamanhos(chave);
      var nome = tamanhoDoComercio ? campoTexto('Nome do tamanho', '', { max: 40, placeholder: 'Ex: XG ou 46' })
        : campoTexto('Nome da opção', '', { max: 40, placeholder: catLoja().comida ? 'Ex: Bacon' : 'Ex: Embrulho de presente' });
      var preco = tamanhoDoComercio ? campoDinheiro('A mais no preço (opcional)', 0, 'Deixe vazio para o mesmo preço do item.') : campoDinheiro('Acréscimo no preço', 0, 'Deixe vazio se for grátis');
      UI.abrirModal({ titulo: 'Nova opção', corpo: el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [nome, preco]), rodape: [el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: 'Adicionar', onclick: function () {
        var n = nome.input.value.trim();
        if (n.length < 1) return UI.avisar('Digite o nome.');
        var grupos = D.clonar(estado.loja.grupos);
        var base = R.slug(n) || 'op';
        var id = base;
        var k = 2;
        while (grupos[chave].opcoes.some(function (o) { return o.id === id; })) id = base + '-' + (k++);
        grupos[chave].opcoes.push({ id: id, nome: n, preco: preco.centavos(), ativo: true, padrao: grupos[chave].tipo === 'unico' && grupos[chave].opcoes.length === 0 });
        /* trava o botao ate o banco responder: toque duplo criava a opcao repetida */
        var botao = this;
        botao.disabled = true; botao.textContent = 'Salvando…';
        salvarLoja({ grupos: grupos }, 'Opção adicionada').then(function () { UI.fecharModal(); desenharCardapio(); })
          .catch(function () { botao.disabled = false; botao.textContent = 'Adicionar'; });
      } })] });
      setTimeout(function () { nome.input.focus(); }, 60);
    }

    function novosTamanhos(chave) {
      var g = (estado.loja.grupos || {})[chave];
      var lim = ((window.LIGEIRO_CONFIG || {}).limites || {}).opcoes || LIMITES_PADRAO.opcoes;
      var ja = (g.opcoes || []).map(function (o) { return String(o.nome).trim().toUpperCase(); });
      var marcados = [];
      function fileira(rotulo, nomes) {
        var faltam = nomes.filter(function (n) { return ja.indexOf(n.toUpperCase()) < 0; });
        if (!faltam.length) return null;
        return el('div', { class: 'tamanhos-prontos' }, [
          el('span', { class: 'tamanhos-prontos-rotulo', text: rotulo }),
          el('div', { class: 'tamanhos-prontos-lista', role: 'group', 'aria-label': rotulo }, faltam.map(function (n) {
            return el('button', { type: 'button', class: 'tamanho-pronto', 'aria-pressed': 'false', onclick: function () {
              var i = marcados.indexOf(n);
              if (i >= 0) marcados.splice(i, 1); else marcados.push(n);
              this.classList.toggle('marcado', i < 0);
              this.setAttribute('aria-pressed', i < 0 ? 'true' : 'false');
            } }, [UI.iconeLinha('check'), n]);
          })),
        ]);
      }
      var outro = campoTexto('Outro tamanho', '', { max: 40, placeholder: 'Ex: Infantil 8' });
      var preco = campoDinheiro('A mais no preço (opcional)', 0, 'Deixe vazio para o mesmo preço do item. Vale para os tamanhos que você marcou.');
      UI.abrirModal({ titulo: 'Adicionar tamanhos', corpo: el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [
        el('p', { class: 'muted', text: 'Toque nos que você vende. Dá para marcar vários de uma vez.' }),
        fileira('Letras', TAMANHOS_PRONTOS[0]),
        fileira('Numeração', TAMANHOS_PRONTOS[1]),
        outro, preco,
      ]), rodape: [el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: 'Adicionar', onclick: function () {
        var nomes = marcados.slice();
        var digitado = outro.input.value.trim();
        if (digitado && nomes.concat(ja).every(function (n) { return n.toUpperCase() !== digitado.toUpperCase(); })) nomes.push(digitado);
        if (!nomes.length) return UI.avisar(digitado ? 'Esse tamanho já existe.' : 'Toque num tamanho ou digite o nome.');
        if ((g.opcoes || []).length + nomes.length > lim) return UI.avisar('Cabem ' + lim + ' tamanhos neste grupo. Marque menos ou exclua um que não usa.');
        var grupos = D.clonar(estado.loja.grupos);
        var opcoes = grupos[chave].opcoes;
        var vazio = opcoes.length === 0;
        nomes.forEach(function (n, k) {
          var base = R.slug(n) || 'tam';
          var id = base, j = 2;
          while (opcoes.some(function (o) { return o.id === id; })) id = base + '-' + (j++);
          inserirTamanho(opcoes, { id: id, nome: n, preco: preco.centavos(), ativo: true, padrao: vazio && k === 0 });
        });
        var botao = this;
        botao.disabled = true; botao.textContent = 'Salvando…';
        salvarLoja({ grupos: grupos }, nomes.length === 1 ? 'Tamanho ' + nomes[0] + ' adicionado' : nomes.length + ' tamanhos adicionados').then(function () { UI.fecharModal(); desenharCardapio(); })
          .catch(function () { botao.disabled = false; botao.textContent = 'Adicionar'; });
      } })] });
    }

    function editarGrupo(chave, categoriaId) {
      var novo = !chave;
      var g = novo ? { titulo: '', tipo: 'varios', max: 0, opcoes: [] } : estado.loja.grupos[chave];
      var titulo = campoTexto('Título que o cliente vê', g.titulo, { max: 50, placeholder: catLoja().comida ? 'Ex: Tamanho, Adicionais' : 'Ex: Tamanho, Numeração' });
      var tipo = campoSelect('Como escolhe', g.tipo, catLoja().comida ? [['unico', 'Escolhe só um (tamanho)'], ['varios', 'Pode escolher vários (adicionais)']] : [['unico', 'Escolhe só um (tamanho, numeração)'], ['varios', 'Pode escolher vários (extras, como embrulho)']]);
      var max = campoTexto('Máximo de escolhas (só para "vários")', g.max || '', { tipo: 'number', placeholder: '0 = sem limite' });
      max.input.min = '0';
      var usa = el('div', { class: 'pilha' });
      estado.loja.categorias.forEach(function (c) {
        var marcado = novo ? c.id === categoriaId : ((estado.loja.gruposPorCategoria || {})[c.id] || []).indexOf(chave) >= 0;
        var cb = el('input', { type: 'checkbox', class: 'opcao-campo', value: c.id });
        cb.checked = marcado;
        var linha = el('label', { class: 'opcao' + (marcado ? ' marcada' : '') }, [cb, el('span', { class: 'marcador quadrado' }, [UI.iconeLinha('check')]), el('span', { class: 'rotulo', text: c.nome })]);
        cb.addEventListener('change', function () { linha.classList.toggle('marcada', cb.checked); });
        usa.appendChild(linha);
      });
      var corpo = el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [titulo, tipo, max, el('div', {}, [el('label', { class: 'forte', text: 'Vale para quais categorias?' }), usa])]);
      var botoes = [el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: novo ? 'Criar grupo' : 'Salvar', onclick: function () {
        var t = titulo.input.value.trim();
        if (t.length < 2) return UI.avisar('Digite o título.');
        var grupos = D.clonar(estado.loja.grupos || {});
        var k = chave;
        if (novo) {
          var base = R.slug(t) || 'grupo';
          k = base;
          var n = 2;
          while (grupos[k]) k = base + '-' + (n++);
          grupos[k] = { titulo: t, tipo: tipo.input.value, max: Math.max(0, Math.floor(Number(max.input.value) || 0)), opcoes: [] };
        } else {
          Object.assign(grupos[k], { titulo: t, tipo: tipo.input.value, max: Math.max(0, Math.floor(Number(max.input.value) || 0)) });
        }
        var gpc = D.clonar(estado.loja.gruposPorCategoria || {});
        estado.loja.categorias.forEach(function (c) {
          var lista = (gpc[c.id] || []).filter(function (x) { return x !== k; });
          var cb = usa.querySelector('input[value="' + c.id + '"]');
          if (cb && cb.checked) lista.push(k);
          gpc[c.id] = lista;
        });
        /* o site so guarda uma escolha "Escolhe so um" por item: dois na mesma categoria, o segundo apaga o primeiro */
        if (grupos[k].tipo === 'unico') {
          var repetido = estado.loja.categorias.some(function (c) {
            var doCat = gpc[c.id] || [];
            return doCat.indexOf(k) >= 0 && doCat.some(function (x) { return x !== k && grupos[x] && grupos[x].tipo === 'unico'; });
          });
          if (repetido) return UI.avisar('Só um grupo "Escolhe só um" por categoria. Use "Pode escolher vários" com máximo 1.');
        }
        /* trava o botao ate o banco responder: toque duplo criava dois grupos iguais */
        var botao = this;
        botao.disabled = true; botao.textContent = 'Salvando…';
        salvarLoja({ grupos: grupos, gruposPorCategoria: gpc }, 'Grupo salvo').then(function () { UI.fecharModal(); desenharCardapio(); })
          .catch(function () { botao.disabled = false; botao.textContent = novo ? 'Criar grupo' : 'Salvar'; });
      } })];
      if (!novo) botoes.unshift(el('button', { class: 'btn btn-erro btn-pequeno', text: 'Excluir', onclick: function () {
        UI.perguntar('Excluir o grupo "' + g.titulo + '" e todas as opções dele?', { sim: 'Excluir', perigo: true }).then(function (sim) {
          if (!sim) { editarGrupo(chave, categoriaId); return; }
          var grupos = D.clonar(estado.loja.grupos);
          delete grupos[chave];
          var gpc = D.clonar(estado.loja.gruposPorCategoria || {});
          Object.keys(gpc).forEach(function (c) { gpc[c] = gpc[c].filter(function (x) { return x !== chave; }); });
          salvarLoja({ grupos: grupos, gruposPorCategoria: gpc }, 'Grupo excluído').then(function () { UI.fecharModal(); desenharCardapio(); });
        });
      } }));
      UI.abrirModal({ titulo: novo ? 'Novo grupo de opções' : g.titulo, corpo: corpo, rodape: botoes });
    }

    /* ---------------------------------------------------------- vendas */
    /* dia que ja fechou vem do resumo guardado (1 documento por mes); so hoje le os pedidos.
       Memoria de 5 minutos por periodo: trocar de aba ou de periodo e voltar nao le o banco de novo.
       A busca que ja esta andando vale para quem chegar depois (o toque na aba Vendas ja comeca a somar) */
    function buscarVendas(dias) {
      var mem = estado.vendasMemoria = estado.vendasMemoria || {};
      var guardada = mem[dias];
      if (guardada && guardada.em && Date.now() - guardada.em < 5 * 60 * 1000) return Promise.resolve(guardada.r);
      if (guardada && guardada.buscando) return guardada.buscando;
      var buscando = store.vendasDoPeriodo(slug, dias).then(function (r) { mem[dias] = { em: Date.now(), r: r }; return r; }, function (e) {
        if (mem[dias] && mem[dias].buscando === buscando) delete mem[dias]; /* falhou: a proxima vez tenta de novo */
        throw e;
      });
      mem[dias] = { buscando: buscando };
      return buscando;
    }
    function desenharVendas() {
      var s = $('secaoPainel');
      UI.limpar(s);
      var dias = estado.diasVendas || 7;
      var seletor = el('div', { class: 'seletor-periodo', role: 'group', 'aria-label': 'Período' });
      [[1, 'Hoje'], [7, '7 dias'], [30, '30 dias']].forEach(function (d) {
        seletor.appendChild(el('button', { class: 'aba-painel' + (dias === d[0] ? ' ativa' : ''), text: d[1], onclick: function () { estado.diasVendas = d[0]; desenharVendas(); } }));
      });
      s.appendChild(el('h2', { text: 'Vendas' }));
      s.appendChild(seletor);
      var conteudo = el('div', { class: 'pilha' }, UI.carregandoMascote('Somando as vendas…'));
      s.appendChild(conteudo);

      var buscar = buscarVendas(dias);
      buscar.catch(function () {
        UI.limpar(conteudo); conteudo.appendChild(el('p', { class: 'muted centro', text: 'Não deu para carregar as vendas. Confira a internet e abra a aba de novo.' })); return null;
      }).then(function (r) {
        if (!r) return;
        UI.limpar(conteudo);
        conteudo.appendChild(el('div', { class: 'metricas' }, [
          el('div', { class: 'metrica' }, [el('div', { class: 'v', text: dinheiro(r.total) }), el('div', { class: 'l', text: 'vendido no total' })]),
          el('div', { class: 'metrica' }, [el('div', { class: 'v', text: String(r.pedidos) }), el('div', { class: 'l', text: 'pedidos' })]),
          el('div', { class: 'metrica' }, [el('div', { class: 'v', text: dinheiro(r.ticketMedio) }), el('div', { class: 'l', text: 'por pedido' })]),
        ]));

        if (dias > 1) {
          var maximo = 0;
          var diasLista = [];
          for (var i = dias - 1; i >= 0; i--) {
            /* o dia de trabalho vira as 5 h, como nas vendas somadas (dados.js): a 1 h da manha o "hoje" ainda e ontem.
               Antes a barra de hoje ficava vazia e as vendas da noite caiam no dia de antes */
            var d = new Date(Date.now() - 5 * 60 * 60 * 1000);
            d.setDate(d.getDate() - i);
            var k = R.diaLocal(d);
            var v = r.porDia[k] || 0;
            maximo = Math.max(maximo, v);
            diasLista.push({ k: k, v: v, hoje: i === 0, rotulo: d.getDate() + '/' + (d.getMonth() + 1), semana: ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][d.getDay()] });
          }
          conteudo.appendChild(el('h3', { text: 'Vendido por dia, em reais' }));
          if (!maximo) {
            conteudo.appendChild(el('div', { class: 'grafico-vazio' }, [el('div', { class: 'icone' }, [UI.iconeLinha('vendas')]), el('p', { text: 'Nenhuma venda nesse período ainda. Assim que entrar pedido, o gráfico aparece aqui.' })]));
          } else {
            var poucos = dias <= 7;
            /* o valor em cima da barra, curto como nos graficos de banco: em reais inteiros ("2.662"), e "11 mil" daí para
               cima. "2.661,90" passava da largura da barra no celular */
            var valorDaBarra = function (centavos) {
              var reais = Math.round(centavos / 100);
              if (reais < 10000) return reais.toLocaleString('pt-BR');
              if (reais < 1000000) return Math.round(reais / 1000) + '\u00a0mil';
              return (Math.round(reais / 100000) / 10).toLocaleString('pt-BR') + '\u00a0mi';
            };
            var barras = el('div', { class: 'barras' + (poucos ? ' poucos' : '') });
            diasLista.forEach(function (d, i) {
              var alt = Math.max(2, Math.round((d.v / maximo) * 100));
              barras.appendChild(el('div', { class: 'b' + (d.hoje ? ' hoje' : '') + (d.v ? '' : ' zero'), title: d.rotulo + ': ' + dinheiro(d.v) }, [
                el('div', { class: 'area' }, [
                  poucos && d.v ? el('div', { class: 'val', text: valorDaBarra(d.v) }) : null,
                  el('div', { class: 'col', style: { height: alt + '%' } }),
                ]),
                el('div', { class: 'lab', text: poucos ? (d.hoje ? 'hoje' : d.semana) : ((i % 5 === 0 || d.hoje) ? d.rotulo : '') }),
              ]));
            });
            conteudo.appendChild(barras);
          }
        }

        var horas = Object.keys(r.porHora).map(Number).sort(function (a, b) { return r.porHora[b] - r.porHora[a]; }).slice(0, 3);
        if (horas.length) conteudo.appendChild(el('p', { class: 'muted', text: 'Horários com mais pedidos: ' + horas.map(function (h) { return h + 'h'; }).join(', ') + '.' }));

        if (r.maisVendidos.length) {
          conteudo.appendChild(el('h3', { text: 'Mais vendidos' }));
          conteudo.appendChild(el('div', { class: 'lista-simples' }, r.maisVendidos.map(function (m) { return el('div', { class: 'linha' }, [el('span', { text: m.nome }), el('b', { text: m.quantidade + 'x' })]); })));
        }

        var formas = Object.keys(r.porForma);
        if (formas.length) {
          var nomes = { pix: 'Pix', cartao_online: 'Cartão pelo site', pix_combinado: 'Pix pelo WhatsApp', cartao_entrega: 'Maquininha', dinheiro_entrega: 'Dinheiro', vale_entrega: 'Vale-refeição', pix_entrega: 'Pix na hora' };
          conteudo.appendChild(el('h3', { text: 'Como pagaram' }));
          conteudo.appendChild(el('div', { class: 'lista-simples' }, formas.map(function (f) { return el('div', { class: 'linha' }, [el('span', { text: nomes[f] || f }), el('b', { text: r.porForma[f] + (r.porForma[f] === 1 ? ' pedido' : ' pedidos') })]); })));
        }

        /* clientes (ja somados por dia no resumo) */
        var listaClientes = r.clientes || [];
        if (listaClientes.length) {
          conteudo.appendChild(el('h3', { text: 'Seus clientes no período · ' + listaClientes.length }));
          /* a lista cresce sem limite: 15 de cada vez, com filtro, pra pagina nao virar um rolo */
          var filtro = el('input', { type: 'search', class: 'busca', placeholder: 'Nome, bairro ou telefone', 'aria-label': 'Filtrar clientes' });
          var caixaTabela = el('div', { style: { overflowX: 'auto' } });
          var mostrar = 15;
          function desenharClientes() {
            UI.limpar(caixaTabela);
            var termo = R.semAcento(String(filtro.value || '')).toLowerCase().trim();
            var visiveis = termo ? listaClientes.filter(function (c) { return R.semAcento(String(c.nome + ' ' + c.bairro + ' ' + c.telefone)).toLowerCase().indexOf(termo) >= 0; }) : listaClientes;
            if (!visiveis.length) { caixaTabela.appendChild(el('p', { class: 'muted', text: 'Nenhum cliente com esse nome.' })); return; }
            var tabela = el('table', { class: 'tabela tabela-clientes' }, [el('tr', {}, [el('th', { text: 'Cliente' }), el('th', { text: 'WhatsApp' }), el('th', { text: 'Pedidos' }), el('th', { text: 'Gastou' })])]);
            visiveis.slice(0, mostrar).forEach(function (c) {
              /* no celular as colunas do meio somem e aparecem como segunda linha (tab-sub) */
              tabela.appendChild(el('tr', {}, [
                el('td', {}, [c.nome + (c.bairro ? ' · ' + c.bairro : ''), c.telefone ? el('span', { class: 'tab-sub', text: R.formatarTelefone(c.telefone) }) : null]),
                el('td', { class: 'sem-quebra', text: R.formatarTelefone(c.telefone) }),
                el('td', { text: String(c.pedidos) }),
                el('td', { class: 'sem-quebra' }, [dinheiro(c.total), el('span', { class: 'tab-sub', text: c.pedidos + (c.pedidos === 1 ? ' pedido' : ' pedidos') })]),
              ]));
            });
            caixaTabela.appendChild(tabela);
            if (visiveis.length > mostrar) caixaTabela.appendChild(el('button', { class: 'btn btn-fantasma btn-pequeno', style: { marginTop: '8px' }, text: 'Mostrar mais (' + (visiveis.length - mostrar) + ' restantes)', onclick: function () { mostrar += 25; desenharClientes(); } }));
          }
          filtro.addEventListener('input', function () { mostrar = 15; desenharClientes(); });
          if (listaClientes.length > 8) conteudo.appendChild(filtro);
          conteudo.appendChild(caixaTabela);
          desenharClientes();
          conteudo.appendChild(el('button', { class: 'btn btn-fantasma btn-pequeno', onclick: function () {
            /* celula segura: texto que comeca com = + - @ vira texto (nada de formula no Excel), com aspas quando precisa */
            var celula = function (v) { var t = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' '); if (/^[=+\-@]/.test(t)) t = "'" + t; return /[;"]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
            var csv = 'Nome;WhatsApp;Bairro;Pedidos;Total\n' + listaClientes.map(function (c) { return [celula(c.nome), celula(c.telefone), celula(c.bairro), c.pedidos, (c.total / 100).toFixed(2).replace('.', ',')].join(';'); }).join('\n');
            UI.copiar(csv).then(function () { UI.avisar('Lista copiada. Cole no Excel ou no Planilhas.'); });
          } }, [UI.iconeLinha('copiar'), 'Copiar para o Excel']));
        }
      });
    }

    /* ---------------------------------------------------------- ajustes */
    /* o mensageiro no ar ja aceita pedido no "Pix combinado"? (pergunta uma vez por visita; na demonstracao, sim) */
    var recursos = null;
    function recursoNoAr(nome) {
      if (D.modoDemo) return Promise.resolve(true);
      var base = String((window.LIGEIRO_CONFIG || {}).proxyMercadoPago || '').replace(/\/$/, '');
      if (!base || !window.fetch) return Promise.resolve(false);
      if (!recursos) recursos = fetch(base + '/recursos').then(function (r) { return r.ok ? r.json() : {}; }).then(function (j) { return (j && j.recursos) || []; }).catch(function () { recursos = null; return []; });
      return recursos.then(function (lista) { return lista.indexOf(nome) >= 0; });
    }
    function pixCombinadoPossivel() { return recursoNoAr('pix-combinado'); }
    /* estoque (vender so o que tem): precisa do mensageiro que ja reserva o estoque no pedido */
    function estoquePossivel() { return recursoNoAr('estoque'); }
    /* oferta por tempo limitado e preco por tamanho: precisam do mensageiro que cobra o mesmo preco que o site mostra */
    function ofertasPossiveis() { return recursoNoAr('ofertas'); }
    function precoTamanhoPossivel() { return recursoNoAr('preco-tamanho'); }

    /* o vocabulario da loja (comida ou comercio) e o nome do numero do pedido: "senha 12" na comida, "pedido nº 12" no
       comercio. O numero e o mesmo, so muda o nome */
    function catLoja() { return R.catalogo(estado.loja || {}); }
    function daSenha(p) { return catLoja().comida ? 'da senha ' + p.senha : 'do pedido nº ' + p.senha; }
    function oPedido(p) { return catLoja().comida ? 'o pedido da senha ' + p.senha : 'o pedido nº ' + p.senha; }
    function aSenhaN(p) { return catLoja().comida ? 'a senha ' + p.senha : 'o pedido nº ' + p.senha; }
    function maiuscula(t) { return t.charAt(0).toUpperCase() + t.slice(1); }

    /* a loja como o formulario de Ajustes esta agora (tipo e nome livre), para a previa falar a lingua certa */
    function tipoDoForm(f, l) {
      if (!f || !f.tipo || !f.tipo.input) return { tipo: l.tipo, tipoNome: l.tipoNome };
      return { tipo: f.tipo.input.value || l.tipo, tipoNome: f.tipo.nome && !f.tipo.nome.hidden ? f.tipo.nome.input.value : '' };
    }
    /* Tipo da loja: escolhido numa lista (comida ou comercio), nunca texto solto. "Outra comida" e "Outro comércio" pedem o
       nome que o cliente le ("Papelaria"). Tipo antigo que nao esta na lista continua valendo, no topo */
    function campoTipoLoja(l) {
      var atual = String(l.tipo || '').trim();
      var nomes = R.TIPOS_DE_LOJA.concat(R.TIPOS_DE_COMERCIO).map(function (t) { return t[0]; });
      var sel = el('select', { 'aria-label': 'Tipo da loja' });
      if (!atual) sel.appendChild(el('option', { value: '', text: 'Escolha o tipo' }));
      else if (nomes.indexOf(atual) < 0) sel.appendChild(el('option', { value: atual, text: atual.toLowerCase() === 'outro' ? 'Outro (comida)' : atual }));
      sel.appendChild(el('optgroup', { label: 'Comida' }, R.TIPOS_DE_LOJA.map(function (t) { return el('option', { value: t[0], text: t[0] }); })));
      sel.appendChild(el('optgroup', { label: 'Outros comércios' }, R.TIPOS_DE_COMERCIO.map(function (t) { return el('option', { value: t[0], text: t[0] }); })));
      sel.value = atual;
      var ajuda = el('p', { class: 'ajuda' });
      var bloco = el('div', { class: 'campo' }, [el('label', { text: 'Tipo' }), ajuda, sel]);
      var nome = campoTexto('Nome do tipo', l.tipoNome || '', { max: 24, ajuda: 'O que o cliente lê na lista da cidade, no lugar de "Outro".' });
      function pintar() {
        var comercio = R.segmento({ tipo: sel.value }) === 'comercio';
        nome.hidden = !/^outr[oa] (comida|comércio|comercio)$/i.test(sel.value);
        nome.input.placeholder = comercio ? 'Ex.: Papelaria' : 'Ex.: Tapiocaria';
        ajuda.textContent = comercio
          ? 'É por ele que o cliente acha a loja. Comércio: o site fala em catálogo e em separar o pedido.'
          : 'É por ele que o cliente acha a loja na lista da cidade.';
      }
      sel.addEventListener('change', pintar);
      pintar();
      bloco.input = sel;
      bloco.nome = nome;
      return bloco;
    }

    function interruptorCampo(rotulo, ajuda, valor) {
      var chave = el('button', { class: 'chave' + (valor ? ' on' : ''), type: 'button', 'aria-label': rotulo });
      chave.ligado = !!valor;
      chave.addEventListener('click', function () { chave.ligado = !chave.ligado; chave.classList.toggle('on', chave.ligado); });
      var bloco = el('div', { class: 'interruptor' }, [el('div', { class: 'texto' }, [rotulo, ajuda ? el('small', { text: ajuda }) : null]), chave]);
      bloco.chave = chave;
      return bloco;
    }

    /* ---------- envio pelos Correios (18/11/2026): a tabela do frete por regiao, tudo explicado ---------- */
    function temFreteCorreios(l) { var t = ((l && l.envio) || {}).tabela || {}; return Object.keys(t).some(function (k) { return Math.round(Number(t[k]) || 0) > 0; }); }
    /* pronto para vender pelos Correios: frete automatico com o CEP da loja, ou a tabela com valor */
    function correiosPronto(l) { return (estado.freteAutoOk === true && !!R.cepDaLoja(l)) || temFreteCorreios(l); }
    /* o bloco aparece para loja de comercio (comida nao vai pelos Correios) ou para quem ja ligou */
    function correiosAparece(l) { return !!l && (l.enviaCorreios === true || (R.segmento(l) === 'comercio' && estado.correiosOk === true)); }
    var ESTADOS_DA_REGIAO = { estado: 'Clientes do mesmo estado da loja', sudeste: 'SP, RJ, MG e ES', sul: 'PR, SC e RS', centroOeste: 'DF, GO, MT e MS', nordeste: 'BA, PE, CE, MA, PB, RN, AL, SE e PI', norte: 'AM, PA, AC, RO, RR, AP e TO' };
    function blocoCorreios(f, l) {
      var envio = l.envio || {}, tab = envio.tabela || {}, prazos = envio.prazos || {};
      var bloco = el('div', { class: 'bloco-form', id: 'aj-correios', hidden: !correiosAparece(l) }, [el('div', { class: 'bloco-titulo', text: 'Envio pelos Correios' })]);
      var chave = interruptorCampo('Vender para todo o Brasil', 'Aparece o botão "Receber pelos Correios" no seu site. A cliente de qualquer cidade compra e paga pelo site.', l.enviaCorreios === true);
      bloco.appendChild(chave);
      var detalhes = el('div', { class: 'pilha correios-detalhes', hidden: l.enviaCorreios !== true });
      var primeiroPasso = el('li', { text: 'A cliente digita o CEP. O frete que você puser aqui embaixo entra sozinho no pedido.' });
      detalhes.appendChild(el('div', { class: 'aviso correios-como' }, [UI.iconeLinha('info'), el('div', { class: 'correios-como-texto' }, [
        el('b', { text: 'Como funciona' }),
        el('ol', { class: 'correios-passos' }, [
          primeiroPasso,
          el('li', { text: 'O pedido chega aqui já pago, no Pix ou no cartão. Você separa a peça e leva aos Correios.' }),
          el('li', { text: 'No pedido, toque em "Postei nos Correios" e digite o código de rastreio do comprovante. Depois toque em "Mandar o rastreio": a cliente recebe no WhatsApp.' }),
        ]),
      ])]));
      /* frete automatico (18/11/2026): o Ligeiro calcula o PAC e o SEDEX de verdade; a loja so diz de onde sai o pacote */
      var cepLoja = campoTexto('CEP da sua loja', R.cepDaLoja(l) ? R.formatarCep(R.cepDaLoja(l)) : '', { max: 9, placeholder: '00000-000', inputmode: 'numeric',
        ajuda: 'O CEP de onde você manda o pacote. É dele que o frete é calculado até a casa da cliente.' });
      cepLoja.input.autocomplete = 'postal-code';
      cepLoja.input.addEventListener('input', function () { var c = R.soNumerosDoCep(cepLoja.input.value).slice(0, 8); cepLoja.input.value = c.length > 5 ? c.slice(0, 5) + '-' + c.slice(5) : c; });
      /* 19/11/2026: o peso de cada peca (o frete sai pelo peso): tres escolhas faceis, media se nao mexer */
      var pacoteAtual = R.chavePadraoDaLoja(l);
      var seletorPacote = el('select', { 'aria-label': 'Peso de cada peça' }, Object.keys(R.PACOTES_DA_PECA).map(function (k) { return el('option', { value: k, text: R.PACOTES_DA_PECA[k].rotulo, selected: k === pacoteAtual }); }));
      seletorPacote.value = pacoteAtual;
      var campoPacote = el('div', { class: 'campo' }, [el('label', { text: 'Peso de cada item' }),
        el('p', { class: 'ajuda', text: 'O frete dos Correios sai pelo peso, já com a caixa. Escolha o que vale para a maioria dos seus itens. Os mais pesados, como bota, casaco e tênis, o Ligeiro reconhece pelo nome e cobra o frete\u00a0deles.' }), seletorPacote]);
      var parteAuto = el('div', { class: 'pilha correios-auto', hidden: true }, [
        el('div', { class: 'aviso correios-auto-aviso' }, [UI.iconeLinha('check'), el('span', { text: 'O frete é calculado sozinho, com o preço dos Correios para o CEP de cada cliente. Você não precisa pôr valor nenhum.' })]),
        cepLoja,
        campoPacote,
      ]);
      detalhes.appendChild(parteAuto);
      var parteTabela = el('div', { class: 'pilha correios-manual' });
      detalhes.appendChild(parteTabela);
      parteTabela.appendChild(el('div', { class: 'correios-dica' }, [
        el('b', { text: 'Quanto cobrar de frete?' }),
        el('p', { class: 'ajuda', text: 'Simule no site dos Correios um pacote com uma peça, saindo do CEP da sua loja para uma cidade de cada região. Use o valor do PAC e arredonde um pouco para cima, por causa da caixa.' }),
        el('a', { class: 'btn btn-fantasma btn-pequeno', href: 'https://www2.correios.com.br/sistemas/precosPrazos/', target: '_blank', rel: 'noopener' }, [UI.iconeLinha('externo'), 'Abrir a simulação dos Correios']),
      ]));
      var campos = {};
      var tabela = el('div', { class: 'correios-tabela' });
      R.REGIOES_ENVIO.forEach(function (r) {
        var nome = r[0] === 'estado' ? 'No seu estado' + (l.uf ? ' (' + String(l.uf).toUpperCase() + ')' : '') : r[1];
        var preco = campoDinheiro('Frete', tab[r[0]] || 0);
        /* "Chega em até" quebrava em 2 linhas no iPhone e descia o campo: "Prazo" cabe numa linha so */
        var prazo = campoTexto('Prazo', prazos[r[0]] || '', { tipo: 'number', placeholder: 'dias' });
        prazo.input.min = '1'; prazo.input.max = '60';
        campos[r[0]] = { preco: preco, prazo: prazo };
        tabela.appendChild(el('div', { class: 'correios-regiao' }, [
          el('div', { class: 'correios-regiao-nome' }, [el('b', { text: nome }), el('small', { text: ESTADOS_DA_REGIAO[r[0]] })]),
          el('div', { class: 'linha-campos correios-regiao-campos' }, [preco, prazo]),
        ]));
      });
      parteTabela.appendChild(el('div', { class: 'campo' }, [
        el('label', { text: 'Frete de cada região' }),
        el('p', { class: 'ajuda', text: 'O prazo é em dias úteis depois de postar (o que os Correios mostram na simulação). Deixe o frete vazio na região para onde você não envia: a cliente de lá vê um aviso para falar com você no WhatsApp.' }),
        tabela,
      ]));
      var porPeca = campoDinheiro('Cada peça a mais', envio.porPeca || 0, 'Somado ao frete a partir da 2ª peça, porque o pacote fica maior. Vazio = o frete é o mesmo para qualquer quantidade.');
      var gratis = campoDinheiro('Frete grátis a partir de', envio.gratisAcima || 0, 'Vazio = a cliente sempre paga o frete. Com valor, o site mostra "faltam R$ X para o frete sair de graça".');
      parteTabela.appendChild(porPeca);
      detalhes.appendChild(gratis);
      detalhes.appendChild(el('p', { class: 'ajuda correios-pagamento' }, [UI.iconeLinha('cadeado'), 'Pelos Correios a cliente paga pelo site, antes de você postar. Deixe o Pix ou o cartão ligado no bloco Pagamento.']));
      bloco.appendChild(detalhes);
      chave.chave.addEventListener('click', function () { detalhes.hidden = !chave.chave.ligado; });
      /* automatico no ar: some a tabela (fica guardada de reserva), aparece o CEP da loja */
      var modoAuto = false;
      function aplicarModo(auto) {
        modoAuto = !!auto;
        parteAuto.hidden = !modoAuto;
        parteTabela.hidden = modoAuto;
        primeiroPasso.textContent = modoAuto ? 'A cliente digita o CEP e escolhe PAC ou SEDEX. O preço dos Correios entra sozinho no pedido.' : 'A cliente digita o CEP. O frete que você puser aqui embaixo entra sozinho no pedido.';
        gratis.querySelector('.ajuda').textContent = modoAuto ? 'Vale para o PAC. Vazio = a cliente sempre paga o frete.' : 'Vazio = a cliente sempre paga o frete. Com valor, o site mostra "faltam R$ X para o frete sair de graça".';
      }
      aplicarModo(estado.freteAutoOk === true);
      if (estado.freteAutoOk == null) recursoNoAr('frete-auto').then(function (sim) { estado.freteAutoOk = sim; if (bloco.isConnected) aplicarModo(sim); });
      /* mensageiro que ainda nao conhece os Correios: o bloco so aparece quando ele responder que sim */
      if (bloco.hidden && R.segmento(l) === 'comercio' && estado.correiosOk !== false) {
        recursoNoAr('correios').then(function (sim) { estado.correiosOk = sim; if (sim && bloco.isConnected) { bloco.hidden = false; f.correios.oferecido = true; } });
      }
      f.correios = {
        chave: chave.chave,
        oferecido: !bloco.hidden,
        auto: function () { return modoAuto; },
        cep: function () { return R.soNumerosDoCep(cepLoja.input.value); },
        campoCep: cepLoja.input,
        valor: function () {
          var t = {}, pz = {};
          Object.keys(campos).forEach(function (k) {
            var v = campos[k].preco.centavos();
            if (v > 0) t[k] = Math.min(v, 100000);
            var d = Math.round(Number(campos[k].prazo.input.value));
            if (d >= 1 && d <= 60) pz[k] = d;
          });
          return { tabela: t, prazos: pz, porPeca: Math.min(porPeca.centavos(), 100000), gratisAcima: gratis.centavos(), pacote: R.chaveDePacote(seletorPacote.value) || 'media' };
        },
      };
      return bloco;
    }

    function desenharAjustes() {
      var s = $('secaoPainel');
      UI.limpar(s);
      var l = estado.loja;
      var f = { original: D.clonar(l) };

      s.appendChild(el('h2', { text: 'Ajustes da loja' }));
      var identidade = el('div', { class: 'bloco-form', id: 'aj-dados' }, [el('div', { class: 'bloco-titulo', text: 'Dados da loja' })]);
      var aparencia = el('div', { class: 'bloco-form', id: 'aj-aparencia' }, [el('div', { class: 'bloco-titulo', text: 'Aparência do site' })]);
      var g1 = el('div', { class: 'grade-form' });
      f.nome = campoTexto('Nome', l.nome, { max: 60, ajuda: 'Aparece no topo do site e no link que você manda no WhatsApp.' });
      f.tipo = campoTipoLoja(l);
      f.logo = UI.campoFoto('Logo', D.logoSrc(l), { quadrado: true, lado: 200, qualidade: 0.82, vazio: l.emoji || catLoja().vazio });
      f.capa = UI.campoFoto('Capa', l.capa ? D.fotoSrc({ foto: l.capa }, estado.fotos) : (l.capaUrl || null), { lado: 1080, qualidade: 0.72, larga: true, vazio: 'imagem' });
      f.logo.hidden = true; f.capa.hidden = true; /* quem mostra e a previa; eles so guardam a foto */
      /* loja com design exclusivo (feito pelo Ligeiro): cores, estilo e capa sao do design e ficam travados, para o dono
         nao quebrar o visual sem querer (e o tema passaria por cima do que ele mudasse). So a logo continua livre */
      var exclusiva = !!UI.lojaOficial(slug);
      /* no design exclusivo a logo do site e a do design; a imagem guardada aqui so vale na previa do link no WhatsApp e na
         lista da cidade, entao o dono troca pelo bloco "O link no WhatsApp" (antes so o Ligeiro trocava, e o dono nem via onde) */
      f.previa = previaDaLoja(l, f, exclusiva);
      f.cor = campoCor('Cor da sua loja', l.cor, function () { f.previa.atualizar(); });
      f.estilo = campoEstilo('Estilo do site', l.estilo, function () { f.previa.atualizar(); });
      f.nome.input.addEventListener('input', function () { f.previa.atualizar(); });
      f.tipo.input.addEventListener('change', function () { f.previa.atualizar(); });
      f.tipo.nome.input.addEventListener('input', function () { f.previa.atualizar(); });
      f.medidas = el('details', { class: 'avancado campo largo' }, [
        el('summary', { text: 'Medidas das imagens, para quem for fazer a arte' }),
        exclusiva
          ? el('p', { class: 'muted pequeno' }, [el('b', { text: 'Imagem do WhatsApp: ' }), 'quadrada, 500 × 500 px ou maior (JPG ou PNG). O sistema corta o centro e diminui. Aparece pequena no link do WhatsApp e na lista da cidade: fundo cheio, sem letra pequena.'])
          : el('p', { class: 'muted pequeno' }, [el('b', { text: 'Logo: ' }), 'quadrada, 500 × 500 px ou maior (JPG ou PNG). O sistema corta o centro e diminui. Aparece com 120 px no site, 60 px na vitrine e pequena no link do WhatsApp: símbolo grande, sem letra pequena.']),
        exclusiva ? null : el('p', { class: 'muted pequeno' }, [el('b', { text: 'Capa: ' }), 'deitada, 1200 × 500 px (proporção 12 por 5). No celular aparece só a faixa do meio: deixe o que importa no centro e nada escrito nas bordas. Uma foto do celular na horizontal serve.']),
        el('p', { class: 'muted pequeno' }, [el('b', { text: 'Foto de item: ' }), 'qualquer foto do celular, ' + (catLoja().comida ? 'prato' : 'produto') + ' no centro. O sistema diminui para 640 px.']),
      ]);
      f.emoji = campoEmoji('Desenho da loja', l.emoji, { ajuda: 'Aparece no lugar da logo enquanto você não manda uma.', aoMudar: function () { if (f.previa) f.previa.atualizar(); } });
      f.descricao = campoTexto('Frase de apresentação', l.descricao, { max: 120, largo: true, placeholder: catLoja().comida ? 'Ex: Lanche bem servido, feito na hora.' : 'Ex: Moda feminina com preço justo.', ajuda: 'Aparece no topo do site, embaixo do nome.' });
      f.descricao.input.addEventListener('input', function () { f.previa.atualizar(); });
      f.avisoTopo = campoTexto('Aviso no topo do site', l.avisoTopo, { max: 120, largo: true, placeholder: 'Ex: Hoje só entrega no Centro', ajuda: 'Aparece em destaque para o cliente. Deixe vazio para não mostrar.' });
      f.cidade = window.LigeiroCidades.campo(l.cidade, l.uf, { rotulo: 'Cidade', ajuda: 'Escolha na lista. É a página da cidade em que sua loja aparece.' });
      f.endereco = campoTexto('Endereço da loja', l.endereco, { max: 120, largo: true, ajuda: 'Aparece no rodapé do site e ajuda quem vai buscar.' });
      f.whatsapp = campoTexto('WhatsApp da loja', R.formatarTelefone(l.whatsapp), { max: 16, inputmode: 'numeric', ajuda: 'Com DDD. É para onde o cliente fala com você.' });
      UI.mascaraTelefone(f.whatsapp.input);
      f.instagram = campoTexto('Instagram', UI.instagramDe(l.instagram), { max: 200, placeholder: 'nomedasualoja', ajuda: 'O nome ou o link do perfil. Aparece no rodapé do seu site, com o botão para o cliente seguir a loja.' });
      /* colou o link inteiro ou com @: vira so o nome na hora (o campo aceita o link comprido e guarda o nome) */
      f.instagram.input.addEventListener('change', function () { f.instagram.input.value = UI.instagramDe(f.instagram.input.value); });
      f.instagram.input.addEventListener('paste', function () { setTimeout(function () { f.instagram.input.value = UI.instagramDe(f.instagram.input.value); f.instagram.input.dispatchEvent(new Event('input', { bubbles: true })); }, 0); });
      f.google = campoTexto('Avaliações no Google (opcional)', l.googleUrl, { max: 400, inputmode: 'url', placeholder: 'https://g.page/r/…/review', ajuda: 'No seu Perfil da Empresa no Google, toque em Pedir avaliações e cole o link aqui (serve também o link da loja no Maps). Depois da entrega, o cliente é convidado a avaliar: é o que faz a loja subir no Google.' });
      f.cnpj = campoTexto('CNPJ (opcional)', l.cnpj ? R.formatarCnpj(l.cnpj) : '', { max: 18, inputmode: 'numeric', placeholder: '00.000.000/0000-00', ajuda: 'Se preencher, aparece no rodapé do seu site. Passa confiança para o cliente.' });
      f.cnpj.input.addEventListener('input', function () { var n = f.cnpj.input.value.replace(/\D/g, '').slice(0, 14); f.cnpj.input.value = n.length === 14 ? R.formatarCnpj(n) : n; });
      /* Aparencia: celular de um lado, controles compactos do outro */
      var emojiDetalhe = el('details', { class: 'avancado campo largo' }, [el('summary', { text: 'Sem logo? Escolha um desenho' }), f.emoji]);
      if (!D.logoSrc(l)) emojiDetalhe.open = true;
      var cfgEx = window.LIGEIRO_CONFIG || {};
      var exclusivo = (cfgEx.whatsappLigeiro && !UI.lojaOficial(slug)) ? el('p', { class: 'muted pequeno exclusivo-convite' }, [
        'Quer um visual só seu, desenhado para sua marca? ',
        el('a', { href: R.linkWhatsapp(cfgEx.whatsappLigeiro, 'Oi! Quero um orçamento de design exclusivo para ' + l.nome + ' no Ligeiro.'), target: '_blank', rel: 'noopener', text: 'Peça um orçamento de design exclusivo' }),
        '.',
      ]) : null;
      f.whats = previaWhats(l, f, exclusiva);
      var controles = exclusiva ? el('div', { class: 'aparencia-controles' }, [
        el('div', { class: 'design-exclusivo' }, [
          el('div', { class: 'design-exclusivo-topo' }, [
            el('span', { class: 'design-exclusivo-ico' }, [UI.iconeLinha('cadeado')]),
            el('div', { class: 'design-exclusivo-texto' }, [
              el('b', { text: 'Design exclusivo' }),
              el('span', { text: 'Sua loja tem um visual feito sob medida pelo Ligeiro: as cores, o estilo, a capa e a logo do site ficam travados para nada sair do lugar. A imagem do link no WhatsApp você troca aqui embaixo.' }),
            ]),
          ]),
        ]),
        f.whats,
        f.medidas,
      ]) : el('div', { class: 'aparencia-controles' }, [f.cor, f.estilo, emojiDetalhe, f.whats, f.medidas, exclusivo]);
      /* o emoji fica embaixo da previa, perto do "Trocar logo" (e o lugar dele: sem logo, e ele que aparece). Antes ficava
         do outro lado, e a coluna do celular acabava cedo, com um vao em branco embaixo */
      var ladoPrevia = exclusiva ? f.previa : el('div', { class: 'aparencia-lado' }, [f.previa, emojiDetalhe]); /* sai dos controles e vem para ca */
      aparencia.appendChild(el('div', { class: 'aparencia' }, [ladoPrevia, controles]));
      aparencia.appendChild(f.logo);
      aparencia.appendChild(f.capa);
      s.appendChild(aparencia);
      [f.nome, f.tipo, f.tipo.nome, f.descricao, f.avisoTopo, f.cidade, f.endereco, f.whatsapp, f.instagram, f.google, f.cnpj].forEach(function (c) { g1.appendChild(c); });
      identidade.appendChild(g1);
      /* sem o "ID da loja": o design exclusivo e pedido pela Loja do Ligeiro (o pedido ja sabe a loja) e a Central acha a
         loja pelo nome ou pelo e-mail do dono */
      s.appendChild(identidade);

      var funcionamento = el('div', { class: 'bloco-form', id: 'aj-funcionamento' }, [el('div', { class: 'bloco-titulo', text: 'Funcionamento' })]);
      f.aberta = interruptorCampo('Loja aberta para pedidos', 'É a mesma chave da tela Pedidos: desligada, ninguém consegue pedir.', l.aberta !== false);
      f.usarHorarios = interruptorCampo('Fechar sozinha fora do horário', 'Além do interruptor, respeita os horários abaixo. Para abrir fora do horário, ligue a loja na tela Pedidos.', !!l.usarHorarios);
      funcionamento.appendChild(f.aberta);
      funcionamento.appendChild(f.usarHorarios);
      var dias = [['seg', 'Segunda'], ['ter', 'Terça'], ['qua', 'Quarta'], ['qui', 'Quinta'], ['sex', 'Sexta'], ['sab', 'Sábado'], ['dom', 'Domingo']];
      /* mexeu nos horarios: o que ele quer e que valham. Com "Fechar sozinha fora do horario" desligado eles nao faziam nada:
         loja marcada como fechada em todos os dias continuava aberta no site (Dom Conizza, 03/10/2026) */
      f.horarios = campoHorarios(l.horarios, dias, function () {
        if (f.usarHorarios.chave.ligado) return;
        f.usarHorarios.chave.ligado = true; f.usarHorarios.chave.classList.add('on');
        UI.avisar('Liguei "Fechar sozinha fora do horário" para os horários valerem.');
      });
      funcionamento.appendChild(f.horarios);
      s.appendChild(funcionamento);

      var entrega = el('div', { class: 'bloco-form', id: 'aj-entrega' }, [el('div', { class: 'bloco-titulo', text: 'Entrega e retirada' })]);
      f.aceitaEntrega = interruptorCampo('Faz entrega', 'É o botão "Quero entrega" que o cliente vê.', l.aceitaEntrega !== false);
      f.aceitaRetirada = interruptorCampo('Cliente pode buscar na loja', 'É o botão "Vou buscar". Desligue se você só entrega.', l.aceitaRetirada !== false);
      entrega.appendChild(f.aceitaEntrega);
      entrega.appendChild(f.aceitaRetirada);
      /* Frete: o dono manda. "Entrega gratis" desliga a taxa em todo pedido; "Cobro taxa" mostra os valores. */
      /* 19/11/2026: a taxa e so da entrega na cidade; os Correios tem o frete deles (calculado ou da tabela) */
      f.taxaEntrega = campoDinheiro('Taxa de entrega', l.taxaEntrega, R.enviaCorreios(l) ? 'O que o cliente da sua cidade paga pela entrega. Pelos Correios, o frete é calculado à\u00a0parte.' : 'O que o cliente paga pela entrega.');
      f.entregaGratisAcima = campoDinheiro('Grátis a partir de', l.entregaGratisAcima, 'Vazio = a taxa vale sempre. Com valor, o site mostra "faltam R$ X para entrega grátis", e o pedido cresce.');
      f.frete = campoFrete(l, function (modo) {
        f.taxaEntrega.hidden = modo === 'gratis';
        f.entregaGratisAcima.hidden = modo === 'gratis';
      });
      entrega.appendChild(f.frete);
      var ge = el('div', { class: 'grade-form' });
      f.pedidoMinimo = campoDinheiro('Pedido mínimo', l.pedidoMinimo, 'Vazio = sem pedido mínimo.');
      f.tempoPreparo = campoTexto(catLoja().tempoRotulo + ' (min)', l.tempoPreparo, { tipo: 'number', ajuda: ' ' });
      f.tempoEntrega = campoTexto('Tempo de entrega (min)', l.tempoEntrega, { tipo: 'number', ajuda: ' ' });
      /* a ajuda mostra o que o cliente le no site com o numero digitado (o mesmo padrao do site quando fica vazio: 20 e 40) */
      function ajudaTempo(c, antes, padrao) {
        var p = c.querySelector('.ajuda');
        function pintar() { var n = Math.round(Number(c.input.value)); p.textContent = antes + (n > 0 ? n : padrao) + ' min".'; }
        c.input.addEventListener('input', pintar); pintar();
      }
      ajudaTempo(f.tempoPreparo, 'Quem vai buscar vê "' + catLoja().prontoEm.toLowerCase() + ' ~', 20);
      ajudaTempo(f.tempoEntrega, 'Do pedido até a porta do cliente. O site mostra "entrega em ~', 40);
      f.tempoPreparo.input.min = '1'; f.tempoPreparo.input.max = '240'; f.tempoEntrega.input.min = '1'; f.tempoEntrega.input.max = '240';
      [f.taxaEntrega, f.entregaGratisAcima, f.pedidoMinimo, f.tempoPreparo, f.tempoEntrega].forEach(function (c) { ge.appendChild(c); });
      entrega.appendChild(ge);
      s.appendChild(entrega);
      s.appendChild(blocoCorreios(f, l));

      var pagamento = el('div', { class: 'bloco-form', id: 'aj-pagamento' }, [el('div', { class: 'bloco-titulo', text: 'Pagamento' })]);
      /* Duas turmas, como o cliente ve no fechamento: "Pelo site" (Pix e cartao, pela conta Mercado Pago da loja) e "Na
         entrega ou no balcao". A conexao e uma so para o Pix e o cartao: desconectada, a caixa ensina em 3 passos e os
         interruptores do site nem aparecem (ligado sem conexao dizia "ligado" com nada funcionando). No fim, o resumo do
         que vale hoje, que muda na hora a cada interruptor. */
      var cfgMP = window.LIGEIRO_CONFIG || {};
      var pixPossivel = D.modoDemo || !!cfgMP.proxyMercadoPago;
      var temConexao = D.modoDemo || !!cfgMP.mercadoPagoClientId;
      pagamento.appendChild(el('div', { class: 'forma-grupo', text: 'Pelo site · Mercado Pago' }));
      /* a chave e do Pix (aceitaPix), nao da conexao: com o Pix desligado e o cartao ligado, mpAtivo segue true, e o Pix
         voltava a ligar sozinho no proximo "Salvar tudo" */
      f.mpAtivo = interruptorCampo('Pix pelo site', 'Cai na hora na sua conta. Taxa do Mercado Pago: cerca de 1%.', !!l.mpAtivo && l.aceitaPix !== false);
      f.mpToken = campoTexto('Access Token do Mercado Pago', '', { max: 200, tipo: 'password', placeholder: D.modoDemo ? 'Digite SIMULACAO' : 'Começa com APP_USR-', ajuda: 'Fica guardado em segredo, só a loja e o Ligeiro veem. Cole outro só para trocar.' });
      f.mpToken.input.setAttribute('autocomplete', 'off');
      f.mpToken.temSalvo = false;
      f.mpToken.lido = false; /* vira true quando a leitura da conexao responde */
      f.mpToken.erro = false; /* a leitura falhou: salvar nao mexe no Pix nem no cartao */
      function desligarChavePix() { f.mpAtivo.chave.ligado = false; f.mpAtivo.chave.classList.remove('on'); }
      /* Cartao de credito pelo site: o formulario seguro do Mercado Pago abre no celular do cliente e o pedido cai pago.
         Vem da mesma conexao do Pix (e dela que sai a chave publica do formulario). Conexao antiga, sem a chave: um toque
         em "Liberar o cartao" abre o Mercado Pago, a pessoa toca em Autorizar e volta com o cartao ligado */
      f.aceitaCartaoOnline = interruptorCampo('Cartão de crédito pelo site', 'À vista, cai na hora. Taxa do Mercado Pago: cerca de 5%.', l.aceitaCartaoOnline === true);
      var liberarCartao = el('div', { class: 'mp-liberar', hidden: true }, [
        el('p', { class: 'muted pequeno', text: 'Falta um toque para o cartão: autorize de novo no Mercado Pago e volte. Ele já volta ligado.' }),
        el('button', { class: 'btn btn-principal btn-largo btn-mp', type: 'button', onclick: function (ev) {
          if (ajustesPendentes()) { UI.avisar('Salve os ajustes antes: a liberação sai desta tela.'); return; }
          if (D.modoDemo) { salvarLoja({ mpChavePublica: 'TEST-demo', aceitaCartaoOnline: true, mpAtivo: true }, 'Cartão de crédito ligado (simulado).').then(function () { desenharAjustes(); }); return; }
          var soltar = UI.ocupar(ev.currentTarget, 'Abrindo o Mercado Pago…');
          if (!soltar) return;
          soltarAoVoltar(soltar);
          UI.guardarLocal('ligeiro:ligar-cartao:' + slug, true);
          /* deu certo: a pagina vai para o Mercado Pago e o botao fica ocupado ate sair */
          window.LigeiroMP.conectar(slug).catch(function (e) { soltar(); UI.guardarLocal('ligeiro:ligar-cartao:' + slug, null); UI.avisar(D.erroAmigavel(e, 'Não deu para abrir o Mercado Pago agora.')); });
        } }, [UI.iconeLinha('cartao'), 'Liberar o cartão']),
      ]);
      /* os interruptores do site: so aparecem com o Mercado Pago conectado */
      /* Taxa do cartao: uma chave so, sem porcentagem (o dono nao faz conta). Ligada, o site soma o bastante para a loja
         receber o valor cheio (R.TAXA_CARTAO_PADRAO); o cliente ve em reais antes de pagar, como a lei 13.455/2017 pede.
         Loja com outra % ja gravada mantem a dela. O exemplo em reais diz o que acontece nos dois jeitos */
      var taxaAtual = R.taxaCartaoRepassada(l);
      f.repassarTaxa = interruptorCampo('Cliente paga a taxa do cartão', 'Ele vê o valor antes de pagar. No Pix não muda nada.', taxaAtual > 0);
      f.repassarTaxa.valor = function () { return f.repassarTaxa.chave.ligado ? (taxaAtual || R.TAXA_CARTAO_PADRAO) : 0; };
      var exemploTaxa = el('p', { class: 'taxa-exemplo' });
      function pintarTaxa() {
        var venda = 5000, t = f.repassarTaxa.valor();
        var cliente = venda + Math.round(venda * t / 100);
        var recebe = cliente - Math.round(cliente * 0.0498);
        UI.limpar(exemploTaxa);
        exemploTaxa.appendChild(UI.iconeLinha('cartao'));
        exemploTaxa.appendChild(el('span', { text: t
          ? 'Numa venda de ' + dinheiro(venda) + ', o cliente paga ' + dinheiro(cliente) + ' no cartão e você recebe ' + (recebe >= venda ? 'os ' + dinheiro(venda) + ' inteiros.' : 'cerca de ' + dinheiro(recebe) + '.')
          : 'Numa venda de ' + dinheiro(venda) + ' no cartão, o Mercado Pago desconta cerca de ' + dinheiro(venda - recebe) + ' de você.' }));
      }
      f.repassarTaxa.chave.addEventListener('click', pintarTaxa);
      var taxaDoCartao = el('div', { class: 'mp-taxa' }, [f.repassarTaxa, exemploTaxa]);
      pintarTaxa();
      var formasDoSite = el('div', { class: 'mp-formas', hidden: true }, [f.mpAtivo, f.aceitaCartaoOnline, taxaDoCartao, liberarCartao]);
      var conexao = el('div', { class: 'mp-conexao' });
      /* pe da caixa: o Desconectar fica aqui, pequeno, depois dos interruptores (acao de sair nunca e o maior botao) */
      var rodapeMP = el('div', { class: 'mp-rodape', hidden: true });
      var caixaMP = el('div', { class: 'mp-caixa' }, [conexao, formasDoSite, rodapeMP]);
      function mostrarFormasDoSite(sim) { formasDoSite.hidden = !sim; f.mpAtivo.chave.hidden = !sim; }
      function botaoConectar() {
        return el('button', { class: 'btn btn-principal btn-largo btn-mp', type: 'button', onclick: function (ev) {
          var botao = ev.currentTarget;
          /* 18/11/2026: antes so avisava "salve antes" e, se o salvar travasse, a loja nunca conectava.
             Agora pergunta: salva e conecta, ou conecta sem salvar. Nunca fica sem saida. */
          if (ajustesPendentes()) {
            UI.perguntar('Você mudou coisas aqui nos Ajustes e ainda não salvou. Para conectar, a página vai para o Mercado Pago.', { titulo: 'Salvar antes de conectar?', sim: 'Salvar e conectar', nao: 'Conectar sem salvar' })
              .then(function (salvar) { if (salvar) salvarAjustes(f, function () { irAoMercadoPago(null); }); else irAoMercadoPago(botao); });
            return;
          }
          irAoMercadoPago(botao);
        } }, [UI.iconeLinha('link'), 'Conectar Mercado Pago']);
      }
      function irAoMercadoPago(botao) {
        /* depois de salvar, a tela foi redesenhada: o botao velho saiu, o aviso faz as vezes dele */
        var temBotao = !!(botao && botao.isConnected);
        var soltar = temBotao ? UI.ocupar(botao, 'Abrindo o Mercado Pago…') : function () { /* nada a soltar */ };
        if (!soltar) return;
        if (!temBotao) UI.avisar('Abrindo o Mercado Pago…');
        soltarAoVoltar(soltar);
        /* deu certo: a pagina vai para o Mercado Pago e o botao fica ocupado ate sair */
        window.LigeiroMP.conectar(slug).then(function (r) {
          if (r === 'demo') { UI.avisar('Na demonstração, conectado (simulado).'); return salvarLoja({ mpAtivo: true, aceitaPix: true, mpChavePublica: 'TEST-demo' }, 'Mercado Pago conectado. Pix ligado.').then(function () { ligarMP(); desenharAjustes(); }); }
        }).catch(function (e) { soltar(); UI.avisar(D.erroAmigavel(e, 'Não deu para conectar agora.')); });
      }
      /* voltou do Mercado Pago pelo "voltar" do navegador (a pagina volta da memoria como estava): o botao volta a funcionar */
      function soltarAoVoltar(soltar) {
        var volta = function (e) { if (!e.persisted) return; window.removeEventListener('pageshow', volta); soltar(); };
        window.addEventListener('pageshow', volta);
      }
      /* caixa da conexao: desconectada ensina em 3 passos; conectada, o selo com a data e o Desconectar */
      function desenharConexao(c) {
        UI.limpar(rodapeMP); rodapeMP.hidden = true; /* o Desconectar so aparece conectado */
        f.mpToken.lido = true;
        f.mpToken.erro = false;
        UI.limpar(conexao);
        var conectado = !!(c && c.token);
        f.mpToken.temSalvo = conectado;
        /* sem conexao o Pix nao funciona: os interruptores somem e salvar grava desligado (o cliente para de ver um Pix quebrado) */
        mostrarFormasDoSite(conectado);
        if (!conectado) desligarChavePix();
        pintarCartao();
        pintarResumo();
        if (conectado) {
          /* conectado, como as integracoes das plataformas grandes: marca, nome e o selo "Conectado" no topo, os dados numa
             linha discreta embaixo e o Desconectar pequeno no pe da caixa */
          var dadosMP = [];
          if (c.mpUserId) dadosMP.push('Conta ' + c.mpUserId);
          if (c.conectadoEm) dadosMP.push('desde ' + new Date(c.conectadoEm).toLocaleDateString('pt-BR'));
          conexao.appendChild(el('div', { class: 'mp-conectado' }, [
            el('span', { class: 'mp-marca', 'aria-hidden': 'true' }, [UI.iconeLinha('cartao')]),
            el('b', { class: 'mp-nome', text: 'Mercado Pago' }),
            el('span', { class: 'selo mp-status' }, [el('span', { class: 'bolinha', 'aria-hidden': 'true' }), 'Conectado']),
            /* "Conta 538606607 · desde 24/09/2026": se nao couber, quebra depois do ponto (a data nunca parte) */
            dadosMP.length ? el('span', { class: 'mp-dados' }, dadosMP.map(function (t, i) { return el('span', { class: 'sem-quebra', text: t + (i < dadosMP.length - 1 ? ' ·' : '') }); })) : null,
          ]));
          rodapeMP.hidden = false;
          rodapeMP.appendChild(el('button', { class: 'mp-desconectar', type: 'button', onclick: function (ev) {
              var b = ev.currentTarget;
              UI.perguntar('Desconectar o Mercado Pago? O Pix e o cartão pelo site param até conectar de novo.', { sim: 'Desconectar', perigo: true }).then(function (sim) {
                if (!sim) return;
                var soltar = UI.ocupar(b, 'Desconectando…');
                if (!soltar) return;
                /* redesenha so a caixa da conexao (e desliga as chaves do site): o resto dos Ajustes, talvez com algo
                   digitado e nao salvo, fica como esta */
                window.LigeiroMP.desconectar(slug).then(function () {
                  return salvarLoja({ mpAtivo: false, aceitaPix: false, aceitaCartaoOnline: false }, 'Mercado Pago desconectado.')
                    .then(function () { if (conexao.isConnected) desenharConexao(null); }, function () { soltar(); /* salvarLoja ja avisou */ });
                }, function (e) { soltar(); UI.avisar(D.erroAmigavel(e, 'Não deu para desconectar agora. Tente de novo.')); });
              });
            } }, [UI.iconeLinha('sair'), 'Desconectar o Mercado Pago']));
          return;
        }
        conexao.appendChild(el('div', { class: 'mp-convite' }, [
          el('b', { text: 'Receba Pix e cartão pelo site' }),
          el('span', { class: 'muted pequeno', text: 'O pedido chega pago ' + catLoja().naTela + '. Ninguém confere comprovante, e print falso não passa.' }),
        ]));
        /* amostra: o Mercado Pago e do dono, depois da entrega (conectado aqui, o dinheiro cairia na conta de quem montou) */
        if (estado.loja.amostra === true) {
          conexao.appendChild(el('p', { class: 'aviso', role: 'note', style: { fontSize: '14px' } }, [UI.iconeLinha('cadeado'), el('span', { text: 'Na amostra o Mercado Pago fica desligado. O dono conecta o dele depois que você entregar a loja pela Central.' })]));
          return;
        }
        conexao.appendChild(el('ol', { class: 'passos-conectar' }, [
          el('li', {}, [el('span', { class: 'numero', text: '1' }), el('span', {}, ['Toque em ', el('b', { text: 'Conectar Mercado Pago' })])]),
          el('li', {}, [el('span', { class: 'numero', text: '2' }), el('span', { text: 'Entre na sua conta do Mercado Pago (ou crie uma, grátis)' })]),
          el('li', {}, [el('span', { class: 'numero', text: '3' }), el('span', {}, ['Toque em ', el('b', { text: 'Autorizar' }), ' e volte: o Pix já volta ligado'])]),
        ]));
        /* medo de conectar a conta: o que acontece de verdade, com a explicacao oficial do proprio Mercado Pago */
        conexao.appendChild(el('div', { class: 'mp-seguro' }, [
          el('b', { text: 'É seguro conectar?' }),
          el('ul', { class: 'garantias' }, [
            el('li', {}, [UI.iconeLinha('escudo'), el('span', { text: 'Você autoriza dentro do próprio Mercado Pago. O Ligeiro nunca vê a sua senha.' })]),
            el('li', {}, [UI.iconeLinha('cadeado'), el('span', { text: 'O dinheiro cai direto na sua conta. O Ligeiro não recebe, não guarda e não repassa.' })]),
            el('li', {}, [UI.iconeLinha('sair'), el('span', { text: 'Você desconecta quando quiser, aqui mesmo.' })]),
          ]),
          el('div', { class: 'mp-seguro-links' }, [
            el('a', { href: 'https://www.mercadopago.com.br/developers/pt/docs/security/oauth/introduction', target: '_blank', rel: 'noopener noreferrer' }, [el('span', { text: 'Como funciona a autorização' }), UI.iconeLinha('externo')]),
            el('a', { href: 'https://www.mercadopago.com.br/seguranca', target: '_blank', rel: 'noopener noreferrer' }, [el('span', { text: 'Segurança no Mercado Pago' }), UI.iconeLinha('externo')]),
          ]),
        ]));
        conexao.appendChild(botaoConectar());
        conexao.appendChild(el('p', { class: 'muted pequeno', text: 'Taxas do Mercado Pago: cerca de 1% no Pix e 5% no cartão. O dinheiro cai na sua conta e o Ligeiro não cobra nada por venda.' }));
      }
      /* a leitura falhou (internet caiu): diz e deixa tentar de novo. Os interruptores ficam como estavam: salvar nao mexe */
      function erroConexao() {
        UI.limpar(conexao); UI.limpar(rodapeMP); rodapeMP.hidden = true;
        f.mpToken.lido = true;
        f.mpToken.erro = true;
        formasDoSite.hidden = true;
        pintarResumo();
        conexao.appendChild(el('p', { class: 'aviso aviso-falta' }, [UI.iconeLinha('alerta'), el('span', { text: 'Não deu para conferir a conexão com o Mercado Pago agora.' })]));
        conexao.appendChild(el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Tentar de novo', onclick: lerConexaoAgora }));
      }
      function lerConexaoAgora() {
        UI.limpar(conexao); UI.limpar(rodapeMP); rodapeMP.hidden = true;
        formasDoSite.hidden = true;
        conexao.appendChild(el('p', { class: 'mp-lendo' }, [el('span', { class: 'girando' }), 'Conferindo a conexão com o Mercado Pago…']));
        window.LigeiroMP.lerConexao(l.slug).then(desenharConexao, erroConexao);
      }
      if (!pixPossivel) {
        desligarChavePix();
        f.mpToken.lido = true;
        conexao.appendChild(el('p', { class: 'muted pequeno', text: 'Pix e cartão pelo site chegam em breve.' }));
      } else if (temConexao) {
        if (window.LigeiroMP) lerConexaoAgora(); else desenharConexao(null);
      } else {
        /* sem o aplicativo do Ligeiro no Mercado Pago: colar o token (so o Pix; o cartao pede a conexao pelo botao) */
        f.mpToken.lido = true;
        mostrarFormasDoSite(true);
        caixaMP.appendChild(el('details', { class: 'avancado', open: true }, [
          el('summary', { text: 'Colar o token do Mercado Pago' }),
          f.mpToken,
          el('ol', { class: 'passos-mp' }, [
            el('li', {}, [el('b', { text: 'Tenha uma conta no Mercado Pago' }), ' (app, grátis) com uma chave Pix cadastrada nela. É lá que o dinheiro do cliente cai; você transfere para o banco quando quiser.']),
            el('li', {}, [el('b', { text: 'Pegue o Access Token' }), ': no site do Mercado Pago, Suas integrações › Criar aplicação › Credenciais de produção › Access Token. Começa com APP_USR.']),
            el('li', {}, [el('b', { text: 'Cole acima, ligue e salve.' }), ' Faça um pedido de teste de R$ 1 pelo seu site: pagou, o pedido vira "pago" sozinho em segundos.']),
          ]),
        ]));
        if (window.LigeiroMP) window.LigeiroMP.lerConexao(l.slug).then(function (c) { f.mpToken.temSalvo = !!(c && c.token); pintarResumo(); }, function () { /* fica o que esta na tela */ });
      }
      pagamento.appendChild(caixaMP);
      /* pode ligar: Mercado Pago conectado pelo botao e com a chave publica */
      function cartaoPodeLigar() { return pixPossivel && temConexao && f.mpToken.temSalvo && !!estado.loja.mpChavePublica; }
      function pintarCartao() {
        if (!liberarCartao) return; /* a conexao respondeu antes de a linha do cartao existir: ela se pinta ao nascer */
        if (f.mpToken.erro) return; /* sem saber da conexao: fica como estava */
        var pode = cartaoPodeLigar();
        var falta = pixPossivel && temConexao && f.mpToken.temSalvo && !estado.loja.mpChavePublica;
        f.aceitaCartaoOnline.hidden = !pode && !falta;
        f.aceitaCartaoOnline.chave.hidden = !pode;
        liberarCartao.hidden = !falta;
        taxaDoCartao.hidden = !pode || !f.aceitaCartaoOnline.chave.ligado;
        if (!pode && f.mpToken.lido) { f.aceitaCartaoOnline.chave.ligado = false; f.aceitaCartaoOnline.chave.classList.remove('on'); }
      }
      f.aceitaCartaoOnline.chave.addEventListener('click', pintarCartao);
      pintarCartao();
      f.aceitaCartaoEntrega = interruptorCampo('Cartão na maquininha', 'Crédito ou débito, quando o cliente recebe ou busca.', !!l.aceitaCartaoEntrega);
      f.aceitaDinheiroEntrega = interruptorCampo('Dinheiro', 'O cliente já diz se precisa de troco.', !!l.aceitaDinheiroEntrega);
      /* 18/11/2026: vale-refeicao (o cliente passa o cartao do vale na maquininha da loja) e Pix na hora de receber */
      f.aceitaValeEntrega = interruptorCampo('Vale-refeição', 'VR, Alelo, Ticket, Pluxee e outros, na sua maquininha.', l.aceitaValeEntrega === true);
      f.aceitaPixEntrega = interruptorCampo('Pix na hora', 'O cliente paga o Pix quando recebe ou busca. Entregue depois de ver cair.', l.aceitaPixEntrega === true);
      f.aceitaPagarNoBalcao = interruptorCampo('Quem retira pode pagar ' + catLoja().retirada, 'Desligado, quem retira paga pelo site.', l.aceitaPagarNoBalcao !== false);
      /* Pix combinado no WhatsApp: para quem nao quer o Mercado Pago. O cliente manda o pedido e combina o Pix com a loja;
         o pedido so vai para a cozinha quando a loja marca que o Pix caiu. Um ou outro: com os dois, o cliente veria dois
         "Pix". So aparece com o mensageiro que ja aceita esse pedido (o antigo recusaria) */
      f.aceitaPixCombinado = interruptorCampo('Pix pelo WhatsApp', 'Sem Mercado Pago: o cliente combina o Pix com você no WhatsApp. O pedido só vai para ' + catLoja().aTela + ' quando você marcar que caiu.', l.aceitaPixCombinado === true);
      var grupoCombinado = el('div', { class: 'forma-grupo mais-longe', text: 'Pix sem Mercado Pago' });
      grupoCombinado.hidden = f.aceitaPixCombinado.hidden = true;
      pagamento.appendChild(grupoCombinado);
      pagamento.appendChild(f.aceitaPixCombinado);
      /* 19/11/2026: a chave Pix (opcional): com ela a cliente ve o QR com o valor certo na tela e paga na hora */
      f.chavePix = campoTexto('Sua chave Pix (opcional)', l.chavePix || '', { max: 77, placeholder: 'CPF, CNPJ, celular, e-mail ou aleatória',
        ajuda: 'Com a chave, o cliente vê o QR do Pix com o valor certo e paga na hora. O dinheiro cai direto na sua conta. Você confere no banco e marca como pago.' });
      /* a chave como a loja reconhece: o celular com DDD, o CPF e o CNPJ com pontos (nunca o +55 cru) */
      function chaveLegivel(chave, tipo) {
        if (tipo === 'telefone') return 'o seu celular ' + R.formatarTelefone(chave.replace(/^\+55/, ''));
        if (tipo === 'CPF') return 'o seu CPF ' + chave.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
        if (tipo === 'CNPJ') return 'o seu CNPJ ' + R.formatarCnpj(chave);
        if (tipo === 'e-mail') return 'o seu e-mail ' + chave;
        return 'a sua chave aleatória ' + chave;
      }
      var conferePix = el('p', { class: 'taxa-exemplo chave-pix-confere', role: 'status', hidden: true });
      f.chavePix.appendChild(conferePix);
      function pintarChavePix() {
        var bruta = f.chavePix.input.value.trim();
        var chave = Pix.normalizarChave(bruta), tipo = Pix.tipoDaChave(chave);
        var torta = !!bruta && tipo === 'desconhecida';
        UI.limpar(conferePix);
        conferePix.hidden = !bruta;
        if (!bruta) return;
        conferePix.className = 'taxa-exemplo chave-pix-confere' + (torta ? ' erro' : '');
        f.chavePix.input.classList.toggle('erro', torta);
        conferePix.appendChild(UI.iconeLinha(torta ? 'alerta' : 'check'));
        conferePix.appendChild(el('span', { text: torta ? 'Essa chave não parece um CPF, CNPJ, celular, e-mail ou chave aleatória. Confira.' : 'O cliente vai pagar para ' + chaveLegivel(chave, tipo) + '.' }));
      }
      f.chavePix.input.addEventListener('input', pintarChavePix);
      pintarChavePix();
      f.chavePix.hidden = true;
      pagamento.appendChild(f.chavePix);
      f.aceitaPixCombinado.chave.addEventListener('click', function () { f.chavePix.hidden = !(f.aceitaPixCombinado.oferecido && f.aceitaPixCombinado.chave.ligado); });
      pixCombinadoPossivel().then(function (sim) {
        estado.pixCombinadoOk = sim;
        if (!sim) return;
        f.aceitaPixCombinado.oferecido = true;
        grupoCombinado.hidden = f.aceitaPixCombinado.hidden = false;
        f.chavePix.hidden = !f.aceitaPixCombinado.chave.ligado;
        pintarResumo();
      });
      /* um desliga o outro, e diz o que fez */
      f.aceitaPixCombinado.chave.addEventListener('click', function () {
        if (f.aceitaPixCombinado.chave.ligado && f.mpAtivo.chave.ligado) { f.mpAtivo.chave.click(); UI.avisar('Pix pelo site desligado: agora o cliente combina o Pix com você no WhatsApp.'); }
      });
      f.mpAtivo.chave.addEventListener('click', function () {
        if (f.mpAtivo.chave.ligado && f.aceitaPixCombinado.chave.ligado) { f.aceitaPixCombinado.chave.click(); UI.avisar('Pix pelo WhatsApp desligado: agora o Pix cai sozinho pelo Mercado Pago.'); }
      });
      pagamento.appendChild(el('div', { class: 'forma-grupo mais-longe', text: 'Na entrega ou ' + catLoja().retirada }));
      [f.aceitaCartaoEntrega, f.aceitaValeEntrega, f.aceitaPixEntrega, f.aceitaDinheiroEntrega, f.aceitaPagarNoBalcao].forEach(function (c) { pagamento.appendChild(c); });
      /* o que vale hoje, com as mesmas contas do site do cliente: sem Pix e sem "pagar no balcao", quem busca nao tem como pagar */
      var resumoPag = el('p', { class: 'aviso', hidden: true });
      function pintarResumo() {
        if (!f.mpToken.lido || f.mpToken.erro) { resumoPag.hidden = true; return; }
        var pix = pixPossivel && f.mpAtivo.chave.ligado && (f.mpToken.temSalvo || !!f.mpToken.input.value.trim());
        var cartaoSite = cartaoPodeLigar() && f.aceitaCartaoOnline.chave.ligado;
        var cartao = f.aceitaCartaoEntrega.chave.ligado, dinheiroNaPorta = f.aceitaDinheiroEntrega.chave.ligado;
        var vale = f.aceitaValeEntrega.chave.ligado, pixNaPorta = f.aceitaPixEntrega.chave.ligado;
        var combinado = !!f.aceitaPixCombinado.oferecido && f.aceitaPixCombinado.chave.ligado;
        var formas = [];
        if (pix) formas.push('Pix');
        if (combinado) formas.push('Pix pelo WhatsApp');
        if (cartaoSite) formas.push('cartão pelo site');
        if (cartao) formas.push('maquininha');
        if (vale) formas.push('vale-refeição');
        if (pixNaPorta) formas.push('Pix na hora');
        if (dinheiroNaPorta) formas.push('dinheiro');
        /* "pagar no balcao" so faz sentido com alguma forma cobrada na porta ligada */
        f.aceitaPagarNoBalcao.hidden = !cartao && !dinheiroNaPorta && !vale && !pixNaPorta;
        var retiradaSemComo = !pix && !cartaoSite && !combinado && formas.length && f.aceitaRetirada.chave.ligado && !f.aceitaPagarNoBalcao.chave.ligado;
        var texto = !formas.length ? 'Nenhuma forma de pagamento ligada: o cliente não consegue fechar o pedido.'
          : retiradaSemComo ? 'Sem pagar pelo site, quem vai buscar não tem como pagar. Ligue "Quem retira pode pagar ' + catLoja().retirada + '".'
          : 'Hoje o cliente paga com ' + (formas.length > 1 ? formas.slice(0, -1).join(', ') + ' e ' + formas[formas.length - 1] : formas[0]) + '.';
        var falta = !formas.length || retiradaSemComo;
        UI.limpar(resumoPag);
        resumoPag.hidden = false;
        resumoPag.classList.toggle('aviso-falta', falta);
        resumoPag.appendChild(UI.iconeLinha(falta ? 'alerta' : 'feito'));
        resumoPag.appendChild(el('span', { text: texto }));
      }
      pagamento.appendChild(resumoPag);
      /* os interruptores trocam no clique deles; o resumo vem logo depois (o clique sobe ate o bloco) */
      pagamento.addEventListener('click', function (e) { if (e.target.closest('.chave')) pintarResumo(); });
      pagamento.addEventListener('input', pintarResumo);
      f.aceitaRetirada.chave.addEventListener('click', pintarResumo);
      pintarResumo();
      s.appendChild(pagamento);

      var noSite = el('div', { class: 'bloco-form', id: 'aj-site' }, [el('div', { class: 'bloco-titulo', text: 'No seu site' })]);
      f.permitePersonalizar = catLoja().comida
        ? interruptorCampo('Cliente pode tirar ingredientes e mandar recado', 'Ex.: sem cebola, molho à parte.', l.permitePersonalizar !== false)
        : interruptorCampo('Cliente pode mandar recado', 'No item e no pedido. Ex.: é para presente.', l.permitePersonalizar !== false);
      f.mostrarOutras = interruptorCampo('Mostrar "outros estabelecimentos da cidade" no meu site', 'Desligado, o seu link é só seu: o cliente não vê concorrente. Ligado, sua loja vira parte da vitrine da cidade e ganha o link de volta.', l.mostrarOutras === true);
      noSite.appendChild(f.permitePersonalizar);
      noSite.appendChild(f.mostrarOutras);
      /* o jogo vem ligado em toda loja; so some se o dono desligar aqui (campo jogoDesligado) */
      f.jogo = interruptorCampo('Joguinhos enquanto o cliente espera', 'Depois de pago, a tela do pedido convida para a Corrida e o Pulo do Ligeiro. Não custam nada para você.', l.jogoDesligado !== true);
      noSite.appendChild(f.jogo);
      s.appendChild(noSite);

      /* id proprio: tocar nas chaves dos cupons nao marca "Alteracoes nao salvas" (o cupom se salva sozinho, na hora) */
      var cupons = el('div', { class: 'bloco-form', id: 'aj-cupons' }, [
        el('div', { class: 'bloco-titulo', text: 'Cupons de desconto' }),
        el('p', { class: 'bloco-texto', text: 'Um código que o cliente digita no carrinho para ganhar desconto. Você liga, desliga ou exclui quando quiser.' }),
      ]);
      var listaCupons = el('div', { class: 'pilha' });
      /* a lista mora na parte privada da loja (o cliente nao ve os codigos): le de novo a cada vez que os Ajustes abrem
         (outro aparelho pode ter mudado), e so a lista se redesenha (o resto dos Ajustes, talvez com algo digitado, fica) */
      function buscarCupons() {
        UI.limpar(listaCupons);
        listaCupons.appendChild(el('small', { class: 'muted', text: 'Carregando os cupons…' }));
        carregarCupons().then(function () { if (vivo && listaCupons.isConnected) pintarCupons(); }, function () {
          if (!vivo || !listaCupons.isConnected) return;
          UI.limpar(listaCupons);
          listaCupons.appendChild(el('div', { class: 'aviso' }, [UI.iconeLinha('alerta'), el('span', { text: 'Não deu para carregar os cupons agora.' })]));
          listaCupons.appendChild(el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Tentar de novo', onclick: buscarCupons }));
        });
      }
      if (!estado.cupons) buscarCupons(); /* trocarAba zera a lista: abrir os Ajustes sempre le a de agora */
      else pintarCupons();
      /* criar cupom (fora daqui) redesenha so esta lista */
      estado.pintarCupons = function () { if (vivo && listaCupons.isConnected) pintarCupons(); };
      function pintarCupons() {
        UI.limpar(listaCupons);
        listaCupons.hidden = !(estado.cupons || []).length; /* sem cupom: sem o vao de uma lista vazia entre o texto e o botao */
        (estado.cupons || []).forEach(function (c) {
          var chave = el('button', { class: 'chave' + (c.ativo !== false ? ' on' : ''), type: 'button', 'aria-label': 'Ligar ou desligar ' + c.codigo, onclick: function () {
            /* liga ou desliga o que a pessoa viu, na lista de agora do banco (outro aparelho pode ter mexido) */
            var ligar = c.ativo === false;
            /* a chave vira na hora e fica esperando; falhou, a lista redesenhada mostra o que vale */
            chave.classList.toggle('on', ligar);
            chave.setAttribute('aria-busy', 'true');
            chave.disabled = true;
            mudarCupons(function (lista) {
              var achado = lista.filter(function (x) { return x.codigo === c.codigo; })[0];
              if (!achado) throw avisoCupom('O cupom ' + c.codigo + ' não existe mais. A lista foi atualizada.');
              achado.ativo = ligar;
              return lista;
            }, 'Cupom ' + (ligar ? 'ligado' : 'desligado')).then(function () { chave.disabled = false; chave.removeAttribute('aria-busy'); estado.pintarCupons(); });
          } });
          var excluindo = false;
          var excluir = el('button', { class: 'editar', type: 'button', 'aria-label': 'Excluir ' + c.codigo, onclick: function () {
            UI.perguntar('Excluir o cupom ' + c.codigo + '?', { sim: 'Excluir', perigo: true }).then(function (sim) {
              if (!sim || excluindo) return;
              /* a linha apaga e diz "Excluindo…" ate o banco responder; falhou, a lista redesenhada volta como era */
              excluindo = true;
              linha.classList.add('desligado');
              linha.setAttribute('aria-busy', 'true');
              usosTexto.textContent = 'Excluindo…';
              excluir.disabled = true; chave.disabled = true;
              mudarCupons(function (lista) { return lista.filter(function (x) { return x.codigo !== c.codigo; }); }, 'Cupom excluído').then(function () { estado.pintarCupons(); });
            });
          } }, [UI.iconeLinha('fechar')]);
          function textoUsos(usos) { return (c.minimo ? 'a partir de ' + dinheiro(c.minimo) + ' · ' : '') + (c.limite ? usos + ' de ' + c.limite + ' usos' : usos + ' usos'); }
          var usosTexto = el('small', { text: textoUsos(c.usos || 0) });
          /* na nuvem os usos contam em contadores/cupom-CODIGO (o numero do cupom nao muda): mostra o de verdade.
             Guardado 2 min: os Ajustes redesenham a cada salvar, e cada conferida era uma leitura por cupom */
          estado.usosCupom = estado.usosCupom || {};
          var sabido = estado.usosCupom[c.codigo];
          if (sabido && Date.now() - sabido.em < 2 * 60 * 1000) usosTexto.textContent = textoUsos(sabido.n);
          else if (store.usosDoCupom) store.usosDoCupom(slug, c.codigo).then(function (n) { estado.usosCupom[c.codigo] = { n: Number(n) || 0, em: Date.now() }; if (!excluindo) usosTexto.textContent = textoUsos(Number(n) || 0); }).catch(function () { /* fica o que estava */ });
          var linha = el('div', { class: 'linha-produto' + (c.ativo !== false ? '' : ' desligado') }, [
            /* o codigo num span: e ele o primeiro filho do nome (o small dos usos fica em segundo, como o CSS espera) */
            el('div', { class: 'nome nome-cupom' }, [el('span', { text: c.codigo + ' · ' + c.percentual + '%' }), usosTexto]),
            excluir,
            chave,
          ]);
          listaCupons.appendChild(linha);
        });
      }
      cupons.appendChild(listaCupons);
      cupons.appendChild(el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: novoCupom }, [UI.iconeLinha('mais'), 'Criar cupom']));
      s.appendChild(cupons);

      /* sons do painel: o dono ouve cada um e sabe o que significa */
      var listaSons = [['apito', 'Pedido novo', catLoja().comida ? 'Alto, para ouvir da cozinha' : 'Alto, para ouvir de longe', 'sino'], ['pago', 'Pagamento caiu', 'Pix ou cartão: o pedido já pode começar', 'dinheiro'], ['cancelado', 'Cliente cancelou', 'O pedido saiu da fila', 'fechar'], ['lembrete', 'Pedido parado', 'Pago há mais de 5 minutos sem começar', 'relogio']];
      s.appendChild(el('div', { class: 'bloco-form' }, [
        el('div', { class: 'bloco-titulo', text: 'Sons do painel' }),
        el('p', { class: 'muted pequeno', text: 'Toque para ouvir cada aviso. Para silenciar tudo, use o botão do som lá em cima.' }),
        el('div', { class: 'sons-lista' }, listaSons.map(function (x) {
          return el('button', { type: 'button', class: 'som-linha', onclick: function () { if (!UI.somLigado()) { UI.avisar('O som está desligado. Ligue no botão do som, lá em cima.'); return; } UI.soar(x[0]); } }, [
            el('span', { class: 'som-texto' }, [el('b', {}, [UI.iconeLinha(x[3]), x[1]]), el('small', { text: x[2] })]),
            el('span', { class: 'som-tocar', 'aria-hidden': 'true' }, [UI.iconeLinha('tocar')]),
          ]);
        })),
      ]));

      /* senha do painel: nenhuma no site de verdade (o dono entra com a conta Google). Na demonstracao ela e a senha da
         equipe (Minha loja, Senha da equipe): um lugar so, igual ao site de verdade */

      /* 18/11/2026: Funcionamento, Entrega e Pagamento no topo (antes o Pagamento so comecava depois de 6.000 px de
         aparencia e dados, no celular); Dados e Aparencia logo depois. So a ordem na tela muda */
      [funcionamento, entrega, pagamento, identidade].forEach(function (b) { if (b.parentNode === s) s.insertBefore(b, aparencia); });
      var btnSalvarFim = el('button', { class: 'btn btn-principal btn-largo', text: 'Salvar tudo', onclick: function () { salvarAjustes(f); } });
      s.appendChild(btnSalvarFim);
      /* barra fixa: salva de qualquer ponto da pagina, sem descer ate o fim */
      var estadoSalvar = el('span', { class: 'salvar-estado', text: 'Ajustes da loja' });
      var btnSalvarBarra = el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', onclick: function () { salvarAjustes(f); } }, [UI.iconeLinha('check'), 'Salvar tudo']);
      var barraSalvar = el('div', { class: 'salvar-fixo' }, [estadoSalvar, btnSalvarBarra]);
      /* salvarAjustes ocupa os dois botoes e troca o texto do estado enquanto grava */
      f.telaSalvar = { botoes: [btnSalvarFim, btnSalvarBarra], estado: estadoSalvar };
      s.appendChild(barraSalvar);
      s.classList.add('com-salvar');
      function marcarMudanca() {
        if (estadoSalvar.classList.contains('pendente')) return;
        UI.limpar(estadoSalvar);
        estadoSalvar.appendChild(el('span', { class: 'bolinha', 'aria-hidden': 'true' }));
        estadoSalvar.appendChild(document.createTextNode('Alterações não salvas'));
        estadoSalvar.classList.add('pendente');
      }
      s.addEventListener('input', marcarMudanca);
      s.addEventListener('change', marcarMudanca);
      s.addEventListener('click', function (e) { if (e.target.closest('.chave, .cor, .aba-painel, .foto-botoes button') && !e.target.closest('#aj-cupons')) marcarMudanca(); });
    }

    /* Aceita "18:00-23:00", "18h-23h30", "11:00 as 14:00; 18:00-23:00". Se nao entender, avisa e devolve null. */
    /* Devolve { seg: [['18:00','23:00'], ...], ... } ou null (ja avisou o que falta). */
    function lerHorarios(f) {
      return f.horarios.valor();
    }

    /*
     * Horarios sem digitar nada: cada dia tem um interruptor Aberto/Fechado, um
     * relogio "de" e "ate" (o seletor nativo do celular) e, se quiser, um
     * segundo turno (almoco e janta). "Copiar pra todos" repete a segunda.
     */
    function campoHorarios(horarios, dias, aoEditar) {
      var nomes = {};
      dias.forEach(function (d) { nomes[d[0]] = d[1]; });
      function faixaPar(fx) {
        if (typeof fx === 'string') { var p = fx.split('-'); return p.length === 2 ? [p[0].trim(), p[1].trim()] : null; }
        return Array.isArray(fx) && fx.length === 2 ? [String(fx[0]), String(fx[1])] : null;
      }
      var estadoH = {};
      dias.forEach(function (d) {
        var faixas = ((horarios && horarios[d[0]]) || []).map(faixaPar).filter(Boolean).slice(0, 2);
        estadoH[d[0]] = { aberto: faixas.length > 0, turnos: faixas.length ? faixas : [catLoja().comida ? ['18:00', '23:00'] : ['09:00', '18:00']] };
      });

      var caixa = el('div', { class: 'horarios' });
      function relogio(valor, aoMudar) {
        var i = el('input', { type: 'time', value: valor, step: '300', required: true });
        i.addEventListener('change', function () { aoMudar(i.value); });
        return i;
      }
      /* o 2o turno nasce sem bater no primeiro: quem abre a noite ganha o almoco; quem abre de dia ganha a janta */
      function segundoTurno(e) {
        var t = e.turnos[0] || ['', ''];
        /* comercio: o 2o turno e a volta do almoco (o primeiro termina ao meio-dia) */
        if (!catLoja().comida && t[0] < '12:00') { var fim = t[1] > '14:00' ? t[1] : '18:00'; if (t[1] > '12:00') t[1] = '12:00'; return ['14:00', fim]; }
        return t[0] >= '15:00' ? ['11:00', '14:00'] : ['18:00', '23:00'];
      }
      /* "2º turno" no PC; no celular o botao fica do lado das horas e mostra so "2º" (o nome inteiro vai no aria-label) */
      function textoTurno() { return el('span', { class: 'dia-mais-texto' }, ['2º', el('span', { class: 'dia-mais-resto', text: ' turno' })]); }
      function desenharDia(dia) {
        var e = estadoH[dia];
        var linha = el('div', { class: 'dia-linha' + (e.aberto ? '' : ' fechado') });
        var chave = el('button', { type: 'button', class: 'chave' + (e.aberto ? ' on' : ''), 'aria-label': (e.aberto ? 'Fechar ' : 'Abrir ') + nomes[dia] });
        chave.addEventListener('click', function () { e.aberto = !e.aberto; redesenhar(dia); });
        linha.appendChild(el('div', { class: 'dia-cabeca' }, [el('b', { class: 'dia-nome', text: nomes[dia] }), chave, el('span', { class: 'dia-estado', text: e.aberto ? 'Aberto' : 'Fechado' })]));
        if (e.aberto) {
          var turnos = el('div', { class: 'turnos' + (e.turnos.length > 1 ? ' dois' : '') });
          e.turnos.forEach(function (t, i) {
            var turno = el('div', { class: 'turno' }, [
              el('span', { class: 'muted', text: i === 0 ? 'das' : 'e das' }),
              relogio(t[0], function (v) { t[0] = v; }),
              el('span', { class: 'muted', text: 'até' }),
              relogio(t[1], function (v) { t[1] = v; }),
            ]);
            turnos.appendChild(turno);
          });
          linha.appendChild(turnos);
          /* tirar o 2o turno: na mesma coluna e no mesmo formato do "+ 2º turno", na altura da linha do 2o turno */
          if (e.turnos.length > 1) linha.appendChild(el('button', { type: 'button', class: 'btn btn-fantasma btn-mini dia-mais dia-tirar', 'aria-label': 'Tirar o 2º turno de ' + nomes[dia], onclick: function () { e.turnos.splice(1, 1); redesenhar(dia); } }, [UI.iconeLinha('fechar'), textoTurno()]));
          if (e.turnos.length < 2) linha.appendChild(el('button', { type: 'button', class: 'btn btn-fantasma btn-mini dia-mais', title: catLoja().comida ? 'Adicionar 2º turno (para quem abre no almoço e na janta)' : 'Adicionar 2º turno (para quem fecha para o almoço)', 'aria-label': 'Adicionar 2º turno em ' + nomes[dia], onclick: function () { e.turnos.push(segundoTurno(e)); redesenhar(dia); } }, [UI.iconeLinha('mais'), textoTurno()]));
        }
        return linha;
      }
      /* qualquer toque nos dias ou nas horas avisa quem chamou (os botoes sao redesenhados, entao o ouvinte fica na caixa) */
      function editou() { if (aoEditar) aoEditar(); }
      caixa.addEventListener('click', function (ev) { if (ev.target.closest && ev.target.closest('button')) editou(); });
      caixa.addEventListener('change', editou);
      var linhas = {};
      function redesenhar(dia) {
        var nova = desenharDia(dia);
        linhas[dia].replaceWith(nova);
        linhas[dia] = nova;
      }
      dias.forEach(function (d) { linhas[d[0]] = desenharDia(d[0]); caixa.appendChild(linhas[d[0]]); });
      caixa.appendChild(el('div', { class: 'linha-botoes', style: { marginTop: '12px' } }, [
        el('button', { type: 'button', class: 'btn btn-fantasma btn-pequeno', title: 'Copia o horário de segunda para todos os outros dias', onclick: function () {
          var base = estadoH.seg;
          dias.forEach(function (d) { if (d[0] !== 'seg') { estadoH[d[0]] = { aberto: base.aberto, turnos: base.turnos.map(function (t) { return [t[0], t[1]]; }) }; redesenhar(d[0]); } });
          UI.avisar('Segunda copiada para os outros dias. Ajuste o que for diferente.');
        } }, [UI.iconeLinha('copiar'), 'Repetir a segunda']),
      ]));
      var bloco = el('div', { class: 'campo largo' }, [
        el('label', { text: 'Horário de cada dia' }),
        el('p', { class: 'ajuda', text: catLoja().comida ? 'Fecha depois da meia-noite? Coloque "até 01:00" que o sistema entende. Abre no almoço e na janta? Use o 2º turno.' : 'Fecha para o almoço? Use o 2º turno: o primeiro até o meio-dia e o segundo na volta.' }),
        caixa,
      ]);
      bloco.valor = function (silencioso) {
        var saida = {};
        var erro = null;
        dias.forEach(function (d) {
          var e = estadoH[d[0]];
          saida[d[0]] = [];
          if (!e.aberto) return;
          e.turnos.forEach(function (t) {
            if (!/^\d{2}:\d{2}$/.test(t[0]) || !/^\d{2}:\d{2}$/.test(t[1])) { erro = erro || ('Preencha o horário de ' + nomes[d[0]].toLowerCase() + ' (de e até).'); return; }
            if (t[0] === t[1]) { erro = erro || ('Em ' + nomes[d[0]].toLowerCase() + ' o horário de abrir e fechar está igual.'); return; }
            /* fecha "antes" de abrir: madrugada (ate 06:00) e normal; depois disso parece invertido */
            if (t[1] < t[0] && t[1] > '06:00') { erro = erro || ('Em ' + nomes[d[0]].toLowerCase() + ' o horário parece invertido (das ' + t[0] + ' até ' + t[1] + '). Se fecha de madrugada, tudo bem até 06:00.'); return; }
            saida[d[0]].push([t[0], t[1]]);
          });
        });
        if (erro) { if (!silencioso) UI.avisar(erro); return null; }
        return saida;
      };
      return bloco;
    }

    /* minutos: inteiro entre 1 e 240; vazio ou invalido volta pro padrao */
    function minutos(v, padrao) {
      var n = Math.round(Number(v));
      if (!n || n < 1) return padrao;
      return Math.min(240, n);
    }

    /* depois: o que fazer quando gravou (o "Salvar e conectar" do Mercado Pago) */
    function salvarAjustes(f, depois) {
      /* com "fechar sozinha" desligado, um horario mal preenchido nao trava o resto dos ajustes */
      var usaHorarios = f.usarHorarios.chave.ligado;
      var horarios = usaHorarios ? lerHorarios(f) : (f.horarios.valor(true) || estado.loja.horarios || {});
      if (!horarios) return;
      var tokenDigitado = f.mpToken.input.value.trim();
      var aceitaPix = f.mpAtivo.chave.ligado;
      var cartaoLigado = f.mpToken.erro ? estado.loja.aceitaCartaoOnline === true : (!f.aceitaCartaoOnline.hidden && !f.aceitaCartaoOnline.chave.hidden && f.aceitaCartaoOnline.chave.ligado);
      /* taxa do cartao: desligada grava 0 (a loja paga); ligada, a padrao (ou a que a loja ja tinha) */
      var taxaCartao = f.repassarTaxa ? f.repassarTaxa.valor() : 0;
      /* Pix que ja estava ligado so passa sem token enquanto a leitura da conexao nao respondeu (ela pode atrasar).
         Depois que respondeu sem token, trava: loja com Pix ligado e sem token nao recebe Pix nenhum. */
      var aindaLendo = estado.loja.mpAtivo === true && !f.mpToken.lido;
      if (aceitaPix && !tokenDigitado && !f.mpToken.temSalvo && !aindaLendo) return UI.avisar((D.modoDemo || !!(window.LIGEIRO_CONFIG || {}).mercadoPagoClientId) ? 'Conecte o Mercado Pago no botão do bloco Pagamento, ou desligue o Pix.' : 'Cole o Access Token do Mercado Pago ou desligue o Pix.');
      var mudancas = {
        nome: f.nome.input.value.trim() || estado.loja.nome,
        tipo: f.tipo.input.value.trim(),
        /* "Outra comida" e "Outro comércio": o nome que o cliente le; os outros tipos nao tem */
        tipoNome: f.tipo.nome.hidden ? '' : f.tipo.nome.input.value.trim().slice(0, 24),
        emoji: f.emoji.input.value.trim() || R.catalogo({ tipo: f.tipo.input.value }).icone,
        cor: f.cor.valor(),
        estilo: f.estilo.valor(),
        descricao: f.descricao.input.value.trim(),
        avisoTopo: f.avisoTopo.input.value.trim(),
        cidade: (f.cidade.valor() || { nome: estado.loja.cidade }).nome,
        cidadeSlug: R.slugDaCidade((f.cidade.valor() || { nome: estado.loja.cidade }).nome, (f.cidade.valor() || { uf: estado.loja.uf }).uf),
        uf: (f.cidade.valor() || { uf: estado.loja.uf }).uf,
        endereco: f.endereco.input.value.trim(),
        whatsapp: f.whatsapp.input.value.replace(/\D/g, ''),
        cnpj: R.cnpjValido(f.cnpj.input.value),
        instagram: UI.instagramDe(f.instagram.input.value),
        googleUrl: R.linkGoogle(f.google.input.value),
        aberta: f.aberta.chave.ligado,
        usarHorarios: f.usarHorarios.chave.ligado,
        horarios: horarios,
        aceitaEntrega: f.aceitaEntrega.chave.ligado,
        aceitaRetirada: f.aceitaRetirada.chave.ligado,
        freteGratis: f.frete.valor() === 'gratis',
        taxaEntrega: f.taxaEntrega.centavos(),
        entregaGratisAcima: f.entregaGratisAcima.centavos(),
        pedidoMinimo: f.pedidoMinimo.centavos(),
        tempoPreparo: minutos(f.tempoPreparo.input.value, 20),
        tempoEntrega: minutos(f.tempoEntrega.input.value, 40),
        aceitaPix: aceitaPix,
        aceitaCartaoOnline: cartaoLigado,
        taxaCartao: taxaCartao,
        /* Mercado Pago em uso: Pix ou cartao (o cartao sozinho, com o Pix desligado, tambem precisa dele) */
        mpAtivo: aceitaPix || cartaoLigado,
        aceitaCartaoEntrega: f.aceitaCartaoEntrega.chave.ligado,
        aceitaDinheiroEntrega: f.aceitaDinheiroEntrega.chave.ligado,
        aceitaValeEntrega: f.aceitaValeEntrega.chave.ligado,
        aceitaPixEntrega: f.aceitaPixEntrega.chave.ligado,
        aceitaPagarNoBalcao: f.aceitaPagarNoBalcao.chave.ligado,
        permitePersonalizar: f.permitePersonalizar.chave.ligado,
        mostrarOutras: f.mostrarOutras.chave.ligado,
        jogoDesligado: !f.jogo.chave.ligado,
      };
      /* envio pelos Correios: so grava quando o bloco apareceu (mensageiro antigo ou loja de comida: fica como estava).
         18/11/2026: ligado sem frete nenhum NAO trava o salvar (travava tudo, ate a conexao do Mercado Pago):
         grava desligado e avisa. O resto dos ajustes salva normalmente. */
      var avisoCorreios = '';
      if (f.correios && f.correios.oferecido) {
        mudancas.envio = f.correios.valor();
        var cepOrigem = f.correios.cep();
        var cepOk = cepOrigem.length === 8 && !!R.ufDoCep(cepOrigem);
        if (f.correios.auto()) mudancas.cepOrigem = cepOk ? cepOrigem : '';
        var freteOk = (f.correios.auto() && cepOk) || temFreteCorreios({ envio: mudancas.envio });
        mudancas.enviaCorreios = f.correios.chave.ligado && freteOk;
        if (f.correios.chave.ligado && !mudancas.enviaCorreios) {
          avisoCorreios = f.correios.auto()
            ? (cepOrigem ? 'Ajustes salvos. Confira o CEP da loja: ele tem 8 números. O envio pelos Correios ficou desligado até lá.' : 'Ajustes salvos. O envio pelos Correios ficou desligado, porque falta o CEP da loja.')
            : 'Ajustes salvos. O envio pelos Correios ficou desligado, porque falta o valor do frete.';
        }
      }
      /* desligou a loja aqui: o "Abrir agora" que estivesse valendo sai junto (religar depois nao traz ele de volta) */
      if (!mudancas.aberta && estado.loja.abertaAte) mudancas.abertaAte = '';
      /* so grava o Pix combinado quando o interruptor apareceu (mensageiro antigo: fica como estava) */
      if (f.aceitaPixCombinado.oferecido) mudancas.aceitaPixCombinado = f.aceitaPixCombinado.chave.ligado;
      /* a chave Pix: vazia apaga; torta nao grava (o resto salva) e avisa */
      var avisoPix = '';
      if (f.chavePix && f.aceitaPixCombinado.oferecido) {
        var brutaPix = f.chavePix.input.value.trim();
        var chavePixNova = Pix.normalizarChave(brutaPix);
        if (!brutaPix) mudancas.chavePix = '';
        else if (Pix.tipoDaChave(chavePixNova) === 'desconhecida' || chavePixNova.length > 77) avisoPix = 'Ajustes salvos, menos a chave Pix: ela não confere. Confira e salve de novo.';
        else mudancas.chavePix = chavePixNova;
      }
      var logo = f.logo.valor();
      if (logo.dados) { mudancas.logoDados = logo.dados; mudancas.logoUrl = ''; }
      else if (logo.removida) { mudancas.logoDados = ''; mudancas.logoUrl = ''; }
      /* o mesmo do cadastro: sem o WhatsApp certo, o botao "Falar com a loja" do site do cliente nao abre conversa nenhuma */
      if (mudancas.whatsapp.length < 10) { f.whatsapp.input.focus(); return UI.avisar('Digite o WhatsApp da loja com DDD.'); }
      if (f.cnpj.input.value.trim() && !mudancas.cnpj) { f.cnpj.input.focus(); return UI.avisar('Esse CNPJ não confere. Veja se digitou os 14 números certos, ou deixe o campo vazio.'); }
      if (f.google.input.value.trim() && !mudancas.googleUrl) { f.google.input.focus(); return UI.avisar('Esse link não é do Google. No Google Maps, abra sua loja, toque em Compartilhar e cole o link aqui.'); }
      /* nenhum jeito de receber: barra (ninguem conseguiria pedir). Com os Correios ligados mas sem o que falta, diz o que falta */
      if (!mudancas.aceitaEntrega && !mudancas.aceitaRetirada && !mudancas.enviaCorreios) {
        var correiosIncompleto = f.correios && f.correios.oferecido && f.correios.chave.ligado;
        return UI.avisar(correiosIncompleto
          ? (f.correios.auto() ? 'Coloque o CEP da loja no bloco Envio pelos Correios, ou ligue a entrega ou a retirada. Senão ninguém consegue pedir.' : 'Coloque o frete de uma região no bloco Envio pelos Correios, ou ligue a entrega ou a retirada. Senão ninguém consegue pedir.')
          : 'Ligue entrega ou retirada, senão ninguém consegue pedir.');
      }
      /* o mesmo que o resumo do bloco Pagamento: sem nenhuma forma ligada, o cliente monta o pedido e nao consegue fechar */
      var pixValendo = aceitaPix && (!!tokenDigitado || f.mpToken.temSalvo || aindaLendo);
      if (!pixValendo && !cartaoLigado && !mudancas.aceitaPixCombinado && !mudancas.aceitaCartaoEntrega && !mudancas.aceitaDinheiroEntrega && !mudancas.aceitaValeEntrega && !mudancas.aceitaPixEntrega) { document.getElementById('aj-pagamento').scrollIntoView({ block: 'center' }); return UI.avisar('Ligue pelo menos uma forma de pagamento, senão ninguém consegue fechar o pedido.'); }
      /* pelos Correios a cliente paga pelo site: sem Pix, cartao ou Pix pelo WhatsApp, o botao aparece e ninguem fecha */
      var pixCombValendo = mudancas.aceitaPixCombinado != null ? mudancas.aceitaPixCombinado : R.pixCombinadoNaLoja(estado.loja);
      /* nao trava (o Pix so liga depois de conectar o Mercado Pago, e conectar pede salvar antes): salva e avisa.
         O site do cliente ja esconde os Correios enquanto nao houver pagamento pelo site. */
      if (mudancas.enviaCorreios && !pixValendo && !cartaoLigado && !pixCombValendo) avisoCorreios = 'Ajustes salvos. Os Correios aparecem no seu site quando o Pix ou o cartão estiver ligado.';
      if (mudancas.aceitaEntrega && !mudancas.freteGratis && mudancas.taxaEntrega <= 0) return UI.avisar('Taxa de entrega em branco. Coloque o valor ou marque "Entrega grátis".');
      if (mudancas.aceitaEntrega && !mudancas.freteGratis && mudancas.entregaGratisAcima > 0 && mudancas.entregaGratisAcima <= mudancas.taxaEntrega) return UI.avisar('"Grátis a partir de" precisa ser maior que a taxa de entrega.');
      var novaSenha = f.senhaPainel ? f.senhaPainel.input.value.trim() : '';
      if (novaSenha && novaSenha.length < 4) return UI.avisar('A senha do painel precisa ter pelo menos 4 caracteres.');
      if (novaSenha) mudancas.senhaPainel = novaSenha;
      /* Campo igual ao que estava na tela nao vai: assim nao apaga o que mudou em outro aparelho enquanto isso. */
      var original = f.original || {};
      Object.keys(mudancas).forEach(function (k) { if (k !== 'senhaPainel' && JSON.stringify(mudancas[k]) === JSON.stringify(original[k])) delete mudancas[k]; });
      /* Token do Mercado Pago: segredo, fora do documento da loja. So grava se a pessoa digitou algo. */
      var tokenMP = f.mpToken.input.value.trim();
      if (tokenMP && !/^(APP_USR-|TEST-)/.test(tokenMP) && !(D.modoDemo && tokenMP === 'SIMULACAO')) {
        /* para aqui: salvar assim ligaria o Pix sem token nenhum */
        return UI.avisar('Esse token não parece do Mercado Pago: o de produção começa com APP_USR-. Confira em Credenciais › Produção.');
      }
      /* um salvar por vez (os dois botoes, toque duplo): o segundo gravava por cima do primeiro */
      if (estado.salvandoAjustes) return;
      estado.salvandoAjustes = true;
      var tela = f.telaSalvar || { botoes: [] };
      var textoEspera = f.capa.valor().dados ? 'Enviando a capa…' : 'Salvando…';
      var soltarBotoes = tela.botoes.map(function (b) { return UI.ocupar(b, textoEspera); });
      var estadoAntes = tela.estado ? Array.prototype.slice.call(tela.estado.childNodes) : [];
      if (tela.estado) tela.estado.textContent = 'Salvando…'; /* a marca "pendente" fica: sair no meio ainda pergunta */
      var liberar = function () {
        estado.salvandoAjustes = false;
        soltarBotoes.forEach(function (soltar) { if (soltar) soltar(); });
        if (tela.estado) { tela.estado.textContent = ''; estadoAntes.forEach(function (n) { tela.estado.appendChild(n); }); }
      };
      /* token primeiro: o Pix so liga na loja depois que o segredo ficou guardado */
      var passo = Promise.resolve();
      if (tokenMP && window.LigeiroMP) {
        passo = window.LigeiroMP.guardarToken(slug, tokenMP)
          .catch(function () { var e = new Error('Não deu para guardar o token do Mercado Pago. Confira a internet e tente de novo.'); e.publico = true; throw e; })
          .then(function () { if (estado.loja.mpAtivo) ligarMP(); });
      }

      /* Capa: e uma foto grande, vai num documento separado (igual as fotos dos produtos). */
      var capa = f.capa.valor();
      var capaAntiga = estado.loja.capa;
      if (capa.dados) {
        var idCapa = 'capa-' + D.idAleatorio(8);
        passo = passo.then(function () { return store.salvarFoto(slug, idCapa, capa.dados); }).then(function () {
          mudancas.capa = idCapa;
          mudancas.capaUrl = '';
        });
      } else if (capa.removida) {
        mudancas.capa = '';
        mudancas.capaUrl = '';
      }
      /* a capa antiga sai so depois que a loja apontou para a nova */
      var capaSai = (capa.dados || capa.removida) && capaAntiga ? capaAntiga : '';
      passo.then(function () { return salvarLoja(mudancas, avisoCorreios || avisoPix || 'Ajustes salvos'); })
        .then(function () { liberar(); if (capaSai) store.excluirFoto(slug, capaSai).catch(function () { /* ignora */ }); window.scrollTo(0, 0); desenharAjustes(); if (depois) depois(); })
        .catch(function (e) { liberar(); UI.avisar(D.erroAmigavel(e, 'Não deu para salvar. Tente de novo.')); });
    }

    var MAX_CUPONS = 20;
    function novoCupom() {
      if (!estado.cupons) { UI.avisar('Espere os cupons carregarem para criar outro.'); return; }
      /* ate 20 por loja: cada cupom da lista custa uma leitura (os usos) a cada vez que os Ajustes abrem */
      if (estado.cupons.length >= MAX_CUPONS) { UI.avisar('Sua loja já tem ' + MAX_CUPONS + ' cupons, o máximo. Exclua um antigo para criar outro.'); return; }
      var codigo = campoTexto('Código', '', { max: 20, placeholder: 'Ex: BEMVINDO' });
      var percentual = campoTexto('Desconto em %', '10', { tipo: 'number' });
      var minimo = campoDinheiro('Vale a partir de', 0, 'Vazio = qualquer valor');
      var limite = campoTexto('Quantas vezes pode ser usado', '', { tipo: 'number', placeholder: 'vazio = sem limite' });
      UI.abrirModal({ titulo: 'Novo cupom', corpo: el('div', { class: 'pilha', style: { paddingTop: '8px' } }, [codigo, percentual, minimo, limite]), rodape: [el('button', { class: 'btn btn-principal', style: { flex: '1' }, text: 'Criar cupom', onclick: function () {
        var cod = R.semAcento(codigo.input.value).toUpperCase().replace(/[^A-Z0-9]/g, '');
        var pct = Number(percentual.input.value);
        if (cod.length < 3) return UI.avisar('Código com pelo menos 3 letras ou números.');
        if (!(pct >= 1 && pct <= 100)) return UI.avisar('Desconto entre 1 e 100.');
        var soltar = UI.ocupar(this, 'Criando…');
        if (!soltar) return;
        var antigo = null;
        /* sobre a lista de agora do banco: o cupom criado em outro aparelho nao some */
        mudarCupons(function (lista) {
          antigo = lista.filter(function (c) { return c.codigo === cod; })[0] || null;
          if (!antigo && lista.length >= MAX_CUPONS) throw avisoCupom('Sua loja já tem ' + MAX_CUPONS + ' cupons, o máximo. Exclua um antigo para criar outro.');
          var nova = lista.filter(function (c) { return c.codigo !== cod; });
          nova.push({ codigo: cod, percentual: pct, minimo: minimo.centavos(), limite: Number(limite.input.value) || 0, usos: antigo ? (antigo.usos || 0) : 0, ativo: true });
          /* codigo novo (ou de um cupom excluido): zera o contador antigo antes, senao o cupom nasce esgotado.
             Se o banco recusar (regra antiga), segue e cria do mesmo jeito. */
          var zerar = antigo || !store.zerarUsosDoCupom ? Promise.resolve() : store.zerarUsosDoCupom(slug, cod).catch(function () { /* ignora */ });
          return zerar.then(function () { return nova; });
        }, function () { return 'Cupom ' + cod + (antigo ? ' atualizado' : ' criado'); }).then(function (deu) {
          if (!deu) { soltar(); return; }
          UI.fecharModal();
          if (estado.pintarCupons) estado.pintarCupons();
        });
      } })] });
    }

    /* Cupons na parte privada da loja (lojas/{slug}/privado/cupons): o cliente nao le a lista (antes qualquer um via os
       codigos, ate um cupom secreto de 100%). A loja publica guarda so "temCupom", para o site mostrar o campo.
       Loja antiga, com a lista no documento: passa para a parte privada aqui, uma vez */
    /* a lista mora na parte privada da loja. Leitura que falha (internet, banco) NAO vira lista vazia: salvar em cima
       apagaria os cupons de verdade. Loja antiga, com a lista ainda no documento publico: passa para a parte privada */
    function carregarCupons() {
      if (estado.cupons) return Promise.resolve(estado.cupons);
      return lerCuponsAgora().then(function (x) {
        estado.cupons = x.lista;
        if (x.antigos) return salvarCupons(x.lista, '').then(function () { return estado.cupons; }, function () { return estado.cupons; });
        return estado.cupons;
      });
    }
    /* a lista como esta no banco agora (mais os cupons antigos do documento publico, que passam para a parte privada) */
    function lerCuponsAgora() {
      var antigos = D.clonar(estado.loja.cupons || []);
      if (!store.lerSegredo) return Promise.resolve({ lista: D.clonar(estado.cupons || antigos), antigos: 0 });
      return store.lerSegredo(slug, 'cupons', true).then(function (seg) {
        var lista = seg && Array.isArray(seg.lista) ? D.clonar(seg.lista) : [];
        antigos.forEach(function (c) { if (!lista.some(function (x) { return x.codigo === c.codigo; })) lista.push(c); });
        return { lista: lista, antigos: antigos.length };
      });
    }
    /* o aviso de um cupom (esgotou a lista, sumiu em outro aparelho) vai para a tela como esta */
    function avisoCupom(texto) { var e = new Error(texto); e.publico = true; return e; }
    /* Mudar a lista: le a de agora do banco, aplica a mudanca e grava. A tela so muda depois que gravou (antes mudava
       antes, e com erro ficava mostrando um cupom que nao existia). Sempre resolve: true se gravou, false se nao (ja avisou).
       msg: texto do aviso, ou funcao que devolve o texto (quando depende do que a lista tinha) */
    function mudarCupons(mudar, msg) {
      return lerCuponsAgora().then(function (x) {
        estado.cupons = x.lista; /* mesmo se a mudanca falhar, a tela mostra a lista de agora */
        return Promise.resolve(mudar(D.clonar(x.lista))).then(function (nova) { return salvarCupons(nova, typeof msg === 'function' ? msg() : msg); });
      }).then(function () { return true; }, function (e) {
        if (!(e && e.jaAvisou)) UI.avisar(D.erroAmigavel(e, 'Não deu para salvar o cupom. Confira a internet e tente de novo.'));
        return false;
      });
    }
    /* grava a lista (parte privada) e o "temCupom" da loja. estado.cupons so muda depois que o banco aceitou */
    function salvarCupons(lista, msg) {
      return store.guardarSegredo(slug, 'cupons', { lista: D.clonar(lista), atualizadoEm: new Date().toISOString() })
        .then(function () {
          estado.cupons = D.clonar(lista);
          /* ligar, desligar ou apagar cupom vale no site na hora (o mensageiro confere o cupom pela copia da loja) */
          return salvarLoja({ cupons: [], temCupom: lista.some(function (c) { return c.ativo !== false; }) }, msg, true).catch(function (e) { if (e && typeof e === 'object') e.jaAvisou = true; throw e; });
        });
    }

    /* ---------------------------------------------------------- links */
    /* Avisos com a tela apagada neste aparelho: ligar, testar e desligar (cozinha e entregador ligam na tela deles) */
    function blocoDosAvisos() {
      var A = window.LigeiroAvisos;
      if (!A) return null;
      var sit = A.situacao();
      var ligado = A.aparelhoLigado(slug, 'painel');
      if (sit === 'sem' && !ligado) return null;
      if ((estado.loja.amostra === true || estado.loja.demoPainel) && !ligado) return null; /* amostra e painel de demonstracao: os apitos seriam de quem montou */
      var texto = ligado ? 'Ligados neste aparelho: pedido novo e Pix pago apitam aqui mesmo com a tela apagada.'
        : sit === 'instalar' ? 'No iPhone, coloque o painel na tela de início e ligue os avisos por lá.'
        : sit === 'pronto' ? 'Desligados neste aparelho. Ligue para receber pedido novo com a tela apagada.'
        : A.motivo(sit);
      var botoes = [];
      if (ligado) {
        botoes.push(el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Testar', onclick: function (e) {
          var soltar = UI.ocupar(e.currentTarget, 'Testando…');
          if (!soltar) return;
          A.testarAparelho(slug, 'painel').then(function (j) { UI.avisar(j && j.simulado ? 'Na demonstração, o teste é simulado.' : 'Aviso de teste enviado. Chegou?'); }, function (err) { UI.avisar((err && err.message) || 'Não deu para testar agora.'); }).then(soltar);
        } }));
        botoes.push(el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', text: 'Desligar', onclick: function (e) {
          var soltar = UI.ocupar(e.currentTarget, 'Desligando…');
          if (!soltar) return;
          /* desligou: a tela se redesenha sem o botao */
          A.desligarAparelho(slug, 'painel').then(function () { UI.avisar('Avisos desligados neste aparelho.'); desenharLinks(); }, soltar);
        } }));
      } else if (sit === 'pronto') {
        botoes.push(el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: 'Ligar avisos', onclick: function (e) { ligarAvisos(e.currentTarget); } }));
      } else if (sit === 'instalar') {
        botoes.push(el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: 'Ver como', onclick: function () { A.explicarIphone(); } }));
      }
      return el('div', { class: 'bloco-form senha-equipe bloco-avisos' }, [
        el('div', { class: 'senha-equipe-texto' }, [
          el('div', { class: 'bloco-titulo' }, [UI.iconeLinha('celular'), 'Avisos com a tela apagada']),
          el('p', { class: 'muted pequeno', text: texto + ' ' + catLoja().tela + ' e entregador ligam na tela deles, no botão Tela apagada.' }),
        ]),
        botoes.length ? el('div', { class: 'bloco-avisos-botoes' }, botoes) : null,
      ]);
    }

    /* Aba "Minha loja": as telas da equipe (cozinha e entregador) e o material pra divulgar. */
    function desenharLinks() {
      var s = $('secaoPainel');
      UI.limpar(s);
      var l = estado.loja;
      var linkLoja = UI.linkDaLoja(l);
      var linkPainel = UI.linkDoPainel(l);

      function copiar(texto, aviso) { return function () { UI.copiar(texto).then(function () { UI.avisar(aviso || 'Link copiado.'); }); }; }
      /* o cartao de uma tela da equipe: o mesmo cabecalho dos outros blocos da aba (icone ao lado do titulo, texto cinza embaixo; antes
         o icone ficava em cima e o titulo menor) e os dois botoes no pe (na mesma altura nos dois cartoes lado a lado) */
      function tela(icone, titulo, texto, link, abrir) {
        return el('div', { class: 'bloco-form tela-card' }, [
          el('div', { class: 'bloco-cabeca' }, [
            el('div', { class: 'bloco-titulo' }, [UI.iconeLinha(icone), titulo]),
            el('p', { class: 'muted pequeno', text: texto }),
          ]),
          el('div', { class: 'linha-botoes dupla' }, [
            el('a', { class: 'btn btn-principal btn-pequeno', href: link, target: '_blank', rel: 'noopener', text: abrir || 'Abrir', onclick: function (e) {
              /* demonstracao: a cozinha e o entregador de verdade pedem a senha da equipe (sairia da demonstracao para uma tela fechada) */
              if (estado.loja && estado.loja.demoPainel) { e.preventDefault(); UI.avisar('Na loja de verdade, a tela ' + ({ 'Cozinha': 'da cozinha', 'Separação': 'da separação', 'Entregador': 'do entregador' }[titulo] || 'da equipe') + ' abre por este link, num tablet ou celular.'); }
            } }),
            el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: copiar(link) }, [UI.iconeLinha('copiar'), 'Copiar link']), /* fila .tela-acoes: duas metades iguais */
          ]),
        ]);
      }

      /* 0. Loja do Ligeiro: o banner fixo no topo (so o dono; a equipe nao compra nada) */
      if (!estado.equipe && window.LigeiroServicos && store.usuarioAtual && !(estado.loja && estado.loja.demoPainel)) { /* na demonstracao nao: ali nao se vende nada, as duvidas vao para o WhatsApp */
        var lugarBanner = el('div', { hidden: true });
        s.appendChild(lugarBanner);
        store.usuarioAtual().then(function (u) {
          var b = window.LigeiroServicos.banner(l.slug, u && u.email);
          if (b && lugarBanner.isConnected) lugarBanner.parentNode.replaceChild(b, lugarBanner);
        }).catch(function () { /* sem banner */ });
      }

      /* 1. telas */
      s.appendChild(el('h2', { text: 'Minha loja' }));
      s.appendChild(el('p', { class: 'muted', text: 'Cada tela abre em outra aba, sem fechar o painel. As duas usam a senha da equipe, que você define aqui embaixo.' }));
      s.appendChild(el('div', { class: 'telas-grade' }, [
        catLoja().comida
          ? tela('chef', 'Cozinha', 'Fila do dia em letra grande, apita quando entra pedido. Num tablet ou celular velho na cozinha.', UI.linkDoSite('cozinha/' + l.slug))
          : tela('caixa', 'Separação', 'Fila do dia em letra grande, apita quando entra pedido. Num tablet ou celular velho no estoque.', UI.linkDoSite('cozinha/' + l.slug)),
        tela('entrega', 'Entregador', 'No celular do motoboy: endereço, o que cobrar, mapa, WhatsApp do cliente e "entregue".', UI.linkDoSite('entrega/' + l.slug)),
      ]));
      /* o link do painel: um cartao como o da senha logo abaixo (antes era uma linha solta com um botao menor) */
      s.appendChild(el('div', { class: 'bloco-form senha-equipe' }, [
        el('div', { class: 'senha-equipe-texto' }, [
          el('div', { class: 'bloco-titulo' }, [UI.iconeLinha('link'), 'Painel em outro\u00a0aparelho']),
          el('p', { class: 'muted pequeno', text: 'Mande o link para abrir este painel no tablet do balcão ou em outro celular.' }),
        ]),
        el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: copiar(linkPainel, 'Link do painel copiado.') }, [UI.iconeLinha('copiar'), 'Copiar link']),
      ]));
      s.appendChild(el('div', { class: 'bloco-form senha-equipe' }, [
        el('div', { class: 'senha-equipe-texto' }, [
          el('div', { class: 'bloco-titulo' }, [UI.iconeLinha('chave'), 'Senha da equipe']),
          el('p', { class: 'muted pequeno', text: catLoja().tela + ' e entregador abrem com ela (8 a 10 números). Você, logado, entra sem senha. Esqueceu? É só definir outra.' }),
        ]),
        el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', text: estado.loja.senhaEquipeEm ? 'Trocar a senha' : 'Definir a senha', onclick: function () { window.LigeiroEquipe.definirSenha(estado.loja); } }),
      ]));
      var blocoAvisos = blocoDosAvisos();
      if (blocoAvisos) s.appendChild(blocoAvisos);

      /* 2. divulgar */
      var msgWhats = 'Olá! 😊 Faça seu pedido pelo nosso ' + R.catalogo(estado.loja).nome + ': ' + linkLoja + '. É rápido, você ' + R.frasePagamento(estado.loja) + ' e acompanha ' + R.catalogo(estado.loja).pelaSenha + '.';
      var qr = el('div', { class: 'qr-caixa divulgar-qr' }); /* tamanho no CSS: no PC ele estica ate a altura da coluna do lado */
      /* justo na caixa (209 no PC, 180 no celular): tira a borda (3) e pelo menos 4 px de respiro de cada lado */
      Pix.desenharQr(qr, linkLoja, (window.matchMedia && window.matchMedia('(min-width: 900px)').matches ? 209 : 180) - 11, true);
      /* no PC, com a caixa na tela, confere com a borda e o canto do tema: no da Dom Conizza (borda 3, canto 18) o QR
         encostava. O respiro cresce com o canto (a quina do QR fica fora da curva): 4 px no tema padrao, 6 no de borda
         grossa. No celular fica como esta (ja tem respiro; um quadradinho a menos ali deixava o QR pequeno demais) */
      /* a caixa pode entrar na tela depois (aba fechada): confere quando ela ganha tamanho */
      var tentativasQr = 0;
      function ajustarQr() {
        if (!(window.matchMedia && window.matchMedia('(min-width: 900px)').matches)) return true;
        var caixa = qr.getBoundingClientRect().width;
        if (!caixa) return false;
        /* o programa do QR pode chegar depois (baixa na primeira vez): espera o desenho */
        if (!qr.querySelector('svg')) { if (tentativasQr++ < 40) setTimeout(ajustarQr, 150); return true; }
        var cs = getComputedStyle(qr), borda = parseFloat(cs.borderTopWidth) || 0, canto = parseFloat(cs.borderTopLeftRadius) || 0;
        var folga = Math.max(4, Math.ceil((canto - borda) * 0.3) + 1);
        var lado = Math.floor(caixa - 2 * borda - 2 * folga);
        var atual = qr.querySelector('svg');
        if (lado > 0 && atual && Math.round(atual.getBoundingClientRect().width) > lado) Pix.desenharQr(qr, linkLoja, lado, true);
        return true;
      }
      if (window.ResizeObserver) {
        var olhoQr = new ResizeObserver(function () { if (ajustarQr()) olhoQr.disconnect(); });
        olhoQr.observe(qr);
      }
      s.appendChild(el('div', { class: 'bloco-form' }, [
        el('div', { class: 'bloco-cabeca' }, [
          el('div', { class: 'bloco-titulo' }, [UI.iconeLinha('megafone'), 'Divulgar o ' + R.catalogo(estado.loja).nome]),
          el('p', { class: 'muted pequeno', text: 'Quanto mais gente vê o link, mais pedido entra. Ele abre o ' + R.catalogo(estado.loja).nome + ' em qualquer celular, sem baixar nada.' }),
        ]),
        el('div', { class: 'divulgar' }, [
          qr,
          el('div', { class: 'divulgar-acoes' }, [
            /* o link com o botao de copiar colado nele (campo com botao) */
            el('div', { class: 'link-grupo' }, [
              el('div', { class: 'caixa-link' }, UI.pedacosDeLink(linkLoja)),
              el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', onclick: copiar(linkLoja) }, [UI.iconeLinha('copiar'), 'Copiar link']),
            ]),
            el('div', { class: 'divulgar-botoes' }, [
              el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: copiar(msgWhats, 'Mensagem copiada. Mande para os clientes ou poste no status.') }, [UI.icone('zap'), 'Copiar a mensagem']),
              /* 18/11/2026: o texto aqui embaixo manda imprimir o QR, e nao havia botao para isso no painel */
              el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: function () {
                Pix.baixarQr(qr, { nome: estado.loja.nome, legenda: 'Aponte a câmera para pedir', arquivo: 'qr-' + estado.loja.slug + '.png' })
                  .then(function () { UI.avisar('QR baixado. Imprima e deixe no balcão ou na sacola.'); })
                  .catch(function () { UI.avisar('Não deu para baixar agora. Tire um print do QR.'); });
              } }, [UI.iconeLinha('descer'), 'Baixar o QR para imprimir']),
              el('button', { class: 'btn btn-fantasma btn-pequeno', type: 'button', onclick: function () { UI.copiar(R.cardapioEmTexto(estado.loja, linkLoja)).then(function () { UI.avisar(R.catalogo(estado.loja).Nome + ' copiado. Cole no WhatsApp.'); }); } }, [UI.iconeLinha('texto'), 'Copiar ' + R.catalogo(estado.loja).nome + ' em texto']),
            ]),
            /* onde usar: tres linhas curtas no lugar do paragrafo corrido (no PC cada uma cabe numa linha: a coluna tem altura fixa e o QR acompanha) */
            el('ul', { class: 'divulgar-onde' }, [
              el('li', {}, [UI.icone('insta'), el('span', {}, [el('strong', { text: 'Instagram: ' }), 'link na bio e nos stories.'])]),
              el('li', {}, [UI.icone('zap'), el('span', {}, [el('strong', { text: 'WhatsApp Business: ' }), 'ligue a resposta automática aqui embaixo.'])]),
              el('li', {}, [UI.iconeLinha('imprimir'), el('span', {}, [el('strong', { text: 'Balcão e sacola: ' }), 'imprima o QR para o cliente apontar a câmera.'])]),
            ]),
          ]),
        ]),
      ]));

      /* 3. resposta automatica do WhatsApp (08/10/2026): as duas mensagens do proprio WhatsApp Business (Ferramentas comerciais),
         prontas com o link e o horario da loja, para copiar e colar; e o passo a passo para ligar. De graca, sem robo e sem outro
         chip: quem chama a loja recebe o link na hora */
      var cat = R.catalogo(estado.loja);
      /* o link no balao: quebra so depois de uma barra (nunca no meio do nome da loja, que fica inteiro na linha dele) */
      function linkQuebravel(link) {
        var fim = link.lastIndexOf('/') + 1, nos = [], pedaco = '';
        for (var i = 0; i < fim; i++) {
          pedaco += link[i];
          if (link[i] === '/' && link[i + 1] !== '/' && link[i - 1] !== '/' && link[i - 1] !== ':') { nos.push(document.createTextNode(pedaco), el('wbr')); pedaco = ''; }
        }
        if (pedaco) nos.push(document.createTextNode(pedaco));
        nos.push(el('span', { class: 'auto-link-fim', text: link.slice(fim) }));
        return nos;
      }
      /* o balao verde do WhatsApp: cada linha da mensagem numa linha, o link em azul; na previa as duas ultimas palavras de cada
         linha ficam presas (nunca uma sozinha embaixo). O que se copia e o texto normal */
      function previa(texto) {
        return el('div', { class: 'auto-bolha' }, texto.split('\n').map(function (linha) {
          if (linha === linkLoja) return el('div', { class: 'auto-link' }, linkQuebravel(linha));
          var k = linha.lastIndexOf(' ');
          return el('div', { text: k > 0 ? linha.slice(0, k) + '\u00a0' + linha.slice(k + 1) : linha });
        }));
      }
      function mensagem(titulo, paraQuem, texto, aviso) {
        return el('div', { class: 'auto-card' }, [
          el('div', { class: 'auto-card-cabeca' }, [el('b', { text: titulo }), el('p', { text: paraQuem })]),
          previa(texto),
          el('button', { class: 'btn btn-principal btn-pequeno', type: 'button', onclick: copiar(texto, aviso) }, [UI.iconeLinha('copiar'), 'Copiar mensagem']),
        ]);
      }
      var comHorario = !!(estado.loja.usarHorarios && R.horariosEmTexto(estado.loja.horarios));
      s.appendChild(el('div', { class: 'bloco-form auto-resposta' }, [
        el('div', { class: 'bloco-cabeca' }, [
          el('div', { class: 'bloco-titulo' }, [UI.iconeLinha('conversa'), 'Resposta automática no\u00a0WhatsApp']),
          el('p', { class: 'muted pequeno', text: 'Quem chama a loja no WhatsApp recebe o link na hora, sem você digitar. É de graça e fica no seu próprio WhatsApp Business.' }),
        ]),
        el('div', { class: 'auto-grade' }, [
          mensagem('Mensagem de saudação', 'Vai para quem chama pela primeira vez e para quem volta depois de 14 dias.', R.mensagemDeSaudacao(estado.loja, linkLoja), 'Saudação copiada. Cole no WhatsApp Business, em Mensagem de saudação.'),
          mensagem('Mensagem de ausência', comHorario ? 'Vai quando a loja está fechada, com o seu horário.' : 'Vai quando a loja está fechada.', R.mensagemDeAusencia(estado.loja, linkLoja), 'Mensagem copiada. Cole no WhatsApp Business, em Mensagem de ausência.'),
        ]),
        el('div', { class: 'auto-como' }, [
          el('b', { class: 'auto-como-titulo', text: 'Como ligar no WhatsApp\u00a0Business' }),
          el('ol', { class: 'auto-passos' }, [
            el('li', {}, [el('span', { class: 'num', text: '1' }), el('span', {}, ['Abra ', el('strong', { text: 'Ferramentas comerciais' }), ': no Android, nos três pontinhos; no iPhone, em Configurações.'])]),
            el('li', {}, [el('span', { class: 'num', text: '2' }), el('span', {}, ['Em ', el('strong', { text: 'Mensagem de saudação' }), ', ligue, apague o exemplo e cole a sua. Em Destinatários, escolha Todos e salve.'])]),
            el('li', {}, [el('span', { class: 'num', text: '3' }), el('span', {}, ['Em ', el('strong', { text: 'Mensagem de ausência' }), ', ligue e cole a sua. Em Programar, escolha Fora do horário comercial e salve.'])]),
          ]),
          el('ul', { class: 'divulgar-onde auto-dicas' }, [
            el('li', {}, [UI.iconeLinha('relogio'), el('span', {}, [el('strong', { text: 'Horário: ' }), 'confira se o do Perfil comercial do WhatsApp é o mesmo da loja.'])]),
            el('li', {}, [UI.icone('zap'), el('span', {}, [el('strong', { text: 'WhatsApp comum? ' }), 'O Business é grátis e usa o mesmo número.'])]),
          ]),
        ]),
      ]));
    }

    return function () { vivo = false; pararTudo(); lojaViva.parar(); UI.limparTemaOficial(raiz); };
  }

  window.LigeiroPainel = { abrir: abrir };
})();
