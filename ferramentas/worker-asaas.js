/*
 * Ligeiro - mensageiro do Asaas (Cloudflare Workers, plano gratis).
 *
 * O Asaas avisa aqui quando uma cobranca e paga (webhook). Este worker descobre
 * o e-mail do cliente, calcula ate quando a conta fica paga e grava no Firestore:
 * contas/{email}.plano (status ativo, pagoAte, planoPago) e o espelho em cada
 * lojas/{slug}.plano e vitrine/{slug}.plano. Ninguem precisa apertar nada.
 *
 * Como publicar (15 minutos):
 *   1. Cloudflare > Workers & Pages > Create Worker > nome "ligeiro-asaas" > cole este arquivo > Deploy.
 *   2. Settings > Variables and Secrets (todos como Secret):
 *        ASAAS_KEY        chave da API do Asaas (Integracoes > Chave de API)
 *        ASAAS_WEBHOOK    um token inventado por voce (letras e numeros); o mesmo vai no webhook do Asaas
 *        FIREBASE_SA      o JSON inteiro da conta de servico do Firebase
 *                         (Firebase > Configuracoes do projeto > Contas de servico > Gerar nova chave privada)
 *      Os precos moram neste arquivo (PRECOS_PADRAO, iguais aos do js/config.js; um teste confere): mudou o preco, e so
 *      colar o arquivo novo. O segredo PLANOS antigo nao e mais lido (pode apagar). PRECOS (opcional) troca os precos
 *      sem colar o arquivo, no mesmo formato: {"uma":{"mensal":3990,"anual":39900,"fm":3990,"fa":39900}}
 *        FUNDADOR_VAGAS   (opcional, padrao 10) quantas vagas de fundador existem; FUNDADOR_JA (opcional, padrao 0)
 *                         quantas ja estavam ocupadas fora da contagem publica (igual ao config.js: fundador.vagas e jaOcupadas)
 *   2b. Settings > Bindings > Add binding > KV namespace: Variable name CARDAPIO, namespace ligeiro-cardapio
 *      (o mesmo do ligeiro-mp). Com ele, a loja destrava para o cliente na hora em que o pagamento cai.
 *   3. No Asaas: Integracoes > Webhooks > Adicionar: URL do worker, token = ASAAS_WEBHOOK,
 *      eventos PAYMENT_CONFIRMED e PAYMENT_RECEIVED, e tambem os de estorno e contestacao: PAYMENT_REFUNDED,
 *      PAYMENT_REFUND_IN_PROGRESS, PAYMENT_CHARGEBACK_REQUESTED, PAYMENT_CHARGEBACK_DISPUTE e
 *      PAYMENT_AWAITING_CHARGEBACK_REVERSAL (a conta fica pausada ate o admin olhar). Fila sincrona, versao 3.
 *      E os da fatura do mes: PAYMENT_CREATED, PAYMENT_UPDATED, PAYMENT_OVERDUE, PAYMENT_DELETED e PAYMENT_RESTORED
 *      (o painel da loja mostra "sua mensalidade vence dia X" com o botao da fatura: sem os avisos pagos do Asaas).
 *   3b. Lembrete por e-mail (gratis, pelo Gmail do Ligeiro, ate 100 por dia): cole ferramentas/lembrete-email.gs num
 *      projeto novo do Google Apps Script na conta do Ligeiro (instrucoes no proprio arquivo) e ponha aqui, como Secret,
 *      EMAIL_URL (o endereco do app da Web, .../exec) e EMAIL_TOKEN (a mesma senha das Propriedades do script).
 *      Em Settings > Trigger events > Cron triggers: "0 12 * * *" (todo dia as 9 h de Brasilia).
 *   4. O e-mail do cliente no Asaas tem que ser o MESMO e-mail com que o dono entra no Ligeiro
 *      (o link de assinatura ja pede o e-mail; confira em Clientes).
 *
 * O worker e idempotente: o mesmo pagamento avisado duas vezes nao soma dias duas vezes
 * (guarda o id da cobranca em contas/{email}.pagamentos).
 *
 * Um plano so (25/09/2026): 1 loja por conta, mensal ou anual. Outra loja = outra conta (outro e-mail), com a propria
 * assinatura. O dono logado chama, pelo site (nada novo para configurar):
 *   POST /plano/pagar    {tipo, forma, documento}  cria (ou acha) a assinatura da conta no Asaas e devolve o Pix copia e
 *                        cola e o endereco da fatura: o dono paga sem sair do painel e sem digitar e-mail (15/11/2026)
 *   POST /plano/conferir {cobranca}  "Ja paguei": le a cobranca no Asaas e libera na hora, sem esperar o aviso
 *   POST /plano/historico            os pagamentos que a conta ja fez (dia, valor, forma e o comprovante), para Minha conta
 *   POST /plano/simular  {tipo}  diz o que vai acontecer (valor novo e a partir de quando), sem mexer em nada
 *   POST /plano/trocar   {tipo}  mensal <-> anual: a MESMA assinatura do Asaas muda de valor e ciclo, e vale na proxima fatura
 *   POST /plano/encerrar         cancela a assinatura no Asaas (nenhuma cobranca nova) e encerra a conta
 * Rede de seguranca: uma assinatura so por conta (a nova paga cancela a velha, mas nunca toma o lugar de uma viva com dias
 * pagos pela frente: ai o admin recebe e-mail); cobranca de assinatura de conta encerrada e devolvida sozinha; pagamento
 * com e-mail sem conta no Ligeiro nao cria conta e avisa o admin; cobranca avulsa fora do preco do plano nao vira dias;
 * pago dentro da tolerancia conta do vencimento (nao de hoje); estorno ou contestacao tira os dias daquele pagamento e
 * pausa a conta (e so a Central tira a pausa); encerrar tira o preco de fundador e para tambem a assinatura extra; link de
 * fundador sem vaga passa a assinatura para o preco normal; multa e juros nao mudam o plano (vale o valor original).
 */
export default {
  async fetch(request, env) {
    const caminhoPedido = new URL(request.url).pathname.replace(/\/+$/, '');
    if (caminhoPedido.indexOf('/plano/') === 0) return rotaDoDono(request, env, caminhoPedido);
    /* Loja do Ligeiro (servicos para as lojas): rotas do dono, da Central e os videos entregues */
    if (caminhoPedido.indexOf('/servicos/') === 0) return rotaServicos(request, env, caminhoPedido);
    /* Central: pagamentos que entraram sem conta no Ligeiro (vincular a conta certa) e a conferencia da configuracao */
    if (caminhoPedido.indexOf('/admin/') === 0) return rotaAdmin(request, env, caminhoPedido);
    if (caminhoPedido === '/saude') return saude(env);
    if (request.method !== 'POST') return new Response('Ligeiro + Asaas: ok (versao ' + VERSAO + ')', { status: 200 });
    const token = request.headers.get('asaas-access-token') || '';
    if (!env.ASAAS_WEBHOOK || !igual(token, env.ASAAS_WEBHOOK)) return json({ ok: false, erro: 'token' }, 401);

    let corpo;
    try { corpo = await request.json(); } catch (_) { return json({ ok: false, erro: 'json' }, 400); }
    const evento = corpo.event || '';
    const pag = corpo.payment || {};
    /* so pagamento confirmado, estorno, contestacao e a fatura do mes interessam; o resto responde 200 pra fila do Asaas nao travar */
    if (['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'].concat(EVENTOS_DE_ESTORNO, EVENTOS_DE_FATURA).indexOf(evento) < 0) return json({ ok: true, ignorado: evento });
    if (!pag.id || !pag.customer) return json({ ok: false, erro: 'sem pagamento' }, 400);

    if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(pag.id)) || !/^[A-Za-z0-9_-]{1,80}$/.test(String(pag.customer))) return json({ ok: false, erro: 'sem pagamento' }, 400);
    /* cobranca da Loja do Ligeiro (servico avulso): caminho proprio, nunca vira dias de plano nem pausa a conta */
    if (/^srv:/.test(String(pag.externalReference || ''))) {
      try { return await avisoDeServico(env, pag, evento); } catch (e) { console.error('asaas servico', e && e.message || e); return json({ ok: false, erro: 'falhou, o Asaas tenta de novo' }, 500); }
    }
    if (EVENTOS_DE_ESTORNO.indexOf(evento) >= 0) {
      try { return await pausarPorEstorno(env, pag); } catch (e) { console.error('asaas estorno', e && e.message || e); return json({ ok: false, erro: 'falhou, o Asaas tenta de novo' }, 500); }
    }
    if (EVENTOS_DE_FATURA.indexOf(evento) >= 0) {
      try { return await anotarFatura(env, pag, evento); } catch (e) { console.error('asaas fatura', e && e.message || e); return json({ ok: false, erro: 'falhou, o Asaas tenta de novo' }, 500); }
    }

    try {
      /* a conta mudou entre a leitura e a gravacao (o dono encerrou ou trocou, outro aviso, a vaga de fundador foi pega):
         nada foi gravado; le tudo de novo e refaz (no maximo 3 vezes; depois, o Asaas tenta de novo) */
      for (let vez = 0; ; vez++) {
        try { return await processarPagamento(env, pag); } catch (e) { if (e && e.conflito && vez < 3) continue; throw e; }
      }
    } catch (e) {
      /* o detalhe fica no log do Cloudflare; a resposta nao conta nada de dentro */
      console.error('asaas', e && e.message || e);
      return json({ ok: false, erro: 'falhou, o Asaas tenta de novo' }, 500);
    }
  },
  /* todo dia (Cron trigger): primeiro a vigia do aviso do Asaas e a conferencia dos pagamentos, depois os lembretes por
     e-mail. Pentest 17/11/2026: a ordem era a contraria, e o plano gratis da Cloudflare corta cada execucao em 50 pedidos:
     num dia com uns 25 lembretes a fila parada nao era religada e o pagamento perdido nao entrava (loja paga bloqueada).
     Lembrete que fica de fora sai no dia seguinte; pagamento que nao entra para a loja */
  async scheduled(evento, env, ctx) {
    const tarefa = conferenciaDoDia(env).catch((e) => console.error('conferencia do dia', e && e.message || e)).then(() => Promise.all([
      lembrarFaturas(env).then((r) => console.log('lembretes', JSON.stringify(r))).catch((e) => console.error('lembretes', e && e.message || e)),
      lembrarTestes(env).then((r) => console.log('testes', JSON.stringify(r))).catch((e) => console.error('testes', e && e.message || e)),
      sincronizarEncerradas(env).then((r) => console.log('encerradas', JSON.stringify(r))).catch((e) => console.error('encerradas', e && e.message || e)),
    ]));
    if (ctx && ctx.waitUntil) ctx.waitUntil(tarefa); else await tarefa;
  },
};

/* cliente do Asaas lido de novo: apagado la (404) vira null, para o aviso responder ok e nao travar a fila de todo mundo */
async function lerCliente(env, id) {
  if (!id || !/^[A-Za-z0-9_-]{1,80}$/.test(String(id))) return null;
  return asaas(env, '/customers/' + encodeURIComponent(id)).catch((e) => { if (e && e.status === 404) return null; throw e; });
}
/* e-mail que vira endereco no banco: so o formato comum (nada de barra, espaco ou letra estranha) */
const EMAIL_OK = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/;

/* Um pagamento confirmado: quantos dias ele vale e a gravacao na conta e nas lojas */
async function processarPagamento(env, pag) {
      /* segredo PRECOS torto (JSON quebrado, "Uma", preco em reais): antes, qualquer pagamento valia um ano. Agora nada e
         gravado, o admin recebe e-mail e o Asaas tenta de novo (depois de corrigir, os pagamentos entram) */
      if (!planosCertos(env)) {
        await avisarAdmin(env, 'Segredo PRECOS errado', 'O segredo PRECOS do ligeiro-asaas está errado, e o pagamento ' + String(pag.id) + ' ficou esperando (o Asaas tenta de novo). Apague o segredo (os preços do arquivo passam a valer) ou corrija em Settings > Variables and Secrets para exatamente: ' + JSON.stringify(PRECOS_PADRAO));
        return json({ ok: false, erro: 'configuracao' }, 500);
      }
      /* o aviso diz o que foi pago, mas quem manda e o Asaas: le a cobranca de novo pela chave da API (valor, cliente e
         situacao de verdade). Um aviso inventado, mesmo com o token vazado, nao libera dia nenhum */
      /* cobranca que o Asaas nao conhece: responde ok (erro repetido faz o Asaas pausar a fila de avisos inteira) */
      const real = await asaas(env, '/payments/' + encodeURIComponent(pag.id)).catch((e) => { if (e && e.status === 404) return null; throw e; });
      if (!real) return json({ ok: true, ignorado: 'cobranca desconhecida' });
      /* pentest 27/11/2026: o "ja contei" e guardado pelo id pedido. Se o Asaas respondesse a mesma cobranca para um id
         escrito de outro jeito (maiuscula no lugar de minuscula), cada jeito somaria os dias de novo */
      if (String(real.id || '') !== String(pag.id)) return json({ ok: true, ignorado: 'cobranca desconhecida' });
      /* rede: cobranca da Loja do Ligeiro que chegou sem a referencia no aviso nunca vira dias de plano */
      if (/^srv:/.test(String(real.externalReference || ''))) return avisoDeServico(env, Object.assign({}, pag, { externalReference: real.externalReference }), 'PAYMENT_CONFIRMED');
      if (['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].indexOf(String(real.status || '')) < 0) return json({ ok: true, ignorado: 'status ' + String(real.status || '') });
      Object.assign(pag, { value: real.value, originalValue: real.originalValue, customer: real.customer, description: real.description, externalReference: real.externalReference, subscription: real.subscription, billingType: real.billingType });
      if (!pag.customer) return json({ ok: false, erro: 'sem pagamento' }, 400);
      const cliente = await lerCliente(env, pag.customer);
      if (!cliente) {
        await avisarAdmin(env, 'Pagamento de cliente que nao existe mais', 'A cobranca ' + String(pag.id) + ' e de um cliente que o Asaas nao encontra. Nada foi liberado. Confira no Asaas.');
        return json({ ok: true, ignorado: 'cliente desconhecido' });
      }
      const email = String(cliente.email || '').trim().toLowerCase();
      /* pagou sem e-mail, ou com um e-mail que nao tem conta no Ligeiro (digitou outro no Asaas): o dinheiro entrou, entao
         nada se perde. Fica em pagamentosSemConta e a Central mostra, com o botao de vincular a conta certa (que troca o
         e-mail do cliente no Asaas, para as proximas mensalidades ja cairem certo, e libera os dias) */
      const semConta = async (motivo) => {
        await fb0().then((fb) => fb.merge('pagamentosSemConta/' + encodeURIComponent(pag.id), {
          id: String(pag.id), email: email, nome: nomeDeFora(cliente.name), documento: documentoMascarado(cliente.cpfCnpj), clienteAsaas: String(pag.customer), valor: Math.round(Number(pag.value || 0) * 100),
          assinatura: String(pag.subscription || ''), forma: String(pag.billingType || ''), motivo: motivo, em: new Date().toISOString(),
        }));
        /* pentest 17/11/2026: sem o .catch. Se o banco falhar, o aviso responde erro e o Asaas manda de novo (antes o
           registro se perdia e so sobrava o e-mail ao admin, que tambem pode falhar) */
      };
      let fbCache = null;
      const fb0 = async () => { if (!fbCache) fbCache = await firebase(env); return fbCache; };
      if (!email) {
        await semConta('sem e-mail');
        await avisarAdmin(env, 'Pagamento sem e-mail', 'Entrou ' + reais(Math.round(Number(pag.value || 0) * 100)) + ' (cobrança ' + pag.id + ', cliente ' + (nomeDeFora(cliente.name) || String(pag.customer)) + ') de um cliente sem e-mail no Asaas. Vincule à conta certa na Central (Visão geral, Pagamentos sem conta).');
        return json({ ok: true, ignorado: 'cliente sem e-mail' });
      }
      /* e-mail fora do formato: nunca vira endereco no banco (e o aviso responde ok, para nao travar a fila) */
      if (!EMAIL_OK.test(email)) {
        await semConta('e-mail invalido');
        await avisarAdmin(env, 'Pagamento com e-mail estranho', 'Entrou ' + reais(Math.round(Number(pag.value || 0) * 100)) + ' (cobranca ' + pag.id + ') com um e-mail fora do formato. Ficou em Pagamentos sem conta, na Central.');
        return json({ ok: true, ignorado: 'e-mail invalido' });
      }
      /* a conta do Ligeiro e cortesia e nao assina nada: pagamento com esse e-mail nunca mexe nela nem nas lojas dela */
      if (email === ADMIN) {
        await semConta('e-mail do Ligeiro');
        await avisarAdmin(env, 'Pagamento com o e-mail do Ligeiro', 'Alguem pagou ' + reais(Math.round(Number(pag.value || 0) * 100)) + ' (cobranca ' + pag.id + ') digitando o e-mail do Ligeiro. A conta do Ligeiro nao foi mexida; o pagamento ficou em Pagamentos sem conta, na Central.');
        return json({ ok: true, ignorado: 'e-mail do Ligeiro' });
      }

      /* multa e juros de atraso nao mudam o plano: vale o valor original da cobranca (o que entrou vai para o e-mail) */
      const centavos = Math.round(Number(pag.originalValue || pag.value || 0) * 100);
      const entrou = Math.round(Number(pag.value || 0) * 100);
      const sub = pag.subscription && /^[A-Za-z0-9_-]{1,80}$/.test(String(pag.subscription)) ? String(pag.subscription) : '';
      /* a folga da multa (ate 10% acima de um preco) so vale para cobranca de assinatura: avulsa, so o preco exato */
      const plano = descobrirPlano(env, centavos, !!sub);
      const fb = await fb0();
      const caminhoConta = 'contas/' + encodeURIComponent(email);
      const conta = await fb.get(caminhoConta, true);
      const p = (conta && conta.plano) || {};
      const jaFeito = Array.isArray(conta && conta.pagamentos) && conta.pagamentos.indexOf(pag.id) >= 0;
      /* aviso repetido: os dias ja entraram. Se da outra vez a copia nas lojas falhou no meio, grava de novo (e o plano
         de agora; repetir nao estraga nada) */
      if (jaFeito) {
        /* e nunca responde erro por isso: aviso repetido com erro faria o Asaas parar a fila de todo mundo */
        await espelharPlano(env, fb, email, p).catch((e) => console.error('espelho no aviso repetido', e && e.message || e));
        return json({ ok: true, repetido: pag.id });
      }
      /* e-mail que nao tem conta no Ligeiro (digitou outro no Asaas): antes nascia uma conta fantasma paga e a de verdade
         ficava travada. Agora nao cria nada e o admin recebe um e-mail para acertar na Central */
      if (!conta) {
        await semConta('e-mail sem conta');
        await avisarAdmin(env, 'Pagamento sem conta no Ligeiro', 'Entrou ' + reais(entrou) + ' do e-mail ' + email + ', que não tem conta no Ligeiro (a pessoa digitou outro e-mail no Asaas). Ache o dono e toque em Vincular na Central (Visão geral, Pagamentos sem conta): o e-mail do cliente no Asaas é trocado e os dias entram na hora.');
        return json({ ok: true, ignorado: 'sem conta no Ligeiro' });
      }
      /* cobranca avulsa (sem assinatura): so vale se for exatamente o preco do plano. Outra (a loja personalizada, por
         exemplo) nao vira dias de plano: o admin recebe e-mail e, se era mensalidade, confirma na Central */
      if (!sub && !plano.preco) {
        await semConta('cobranca avulsa');
        await avisarAdmin(env, 'Cobrança avulsa', 'Entrou ' + reais(entrou) + ' da conta ' + email + ' numa cobrança avulsa (' + pag.id + '), fora de uma assinatura. Ela não liberou dias de plano. Se era a mensalidade, confirme na Central.');
        return json({ ok: true, ignorado: 'cobranca avulsa' });
      }
      /* pentest 27/11/2026: cada cobranca libera dias em UMA conta so. O "ja contei" morava so na conta; com o e-mail do
         cliente trocado no Asaas (Vincular, ou o suporte acertando o cadastro), a conta do e-mail novo ganhava de novo os
         dias de tudo o que o cliente ja tinha pago. A marca fica em creditados/<cobranca>, gravada junto com os dias */
      const caminhoMarca = 'creditados/' + encodeURIComponent(pag.id);
      const marca = await fb.get(caminhoMarca);
      if (marca && marca.conta) {
        if (String(marca.conta) === email) return json({ ok: true, repetido: pag.id });
        console.error('cobranca ' + pag.id + ' ja liberou dias em outra conta');
        return json({ ok: true, ignorado: 'ja liberou dias em outra conta' });
      }
      const antigas = Array.isArray(conta.assinaturasAntigas) ? conta.assinaturasAntigas : [];
      const extras = Array.isArray(conta.assinaturasExtras) ? conta.assinaturasExtras.map(String) : [];
      /* pentest 27/11/2026: o cliente do Asaas que o proprio Pagar do painel criou para esta conta. Pagamento de OUTRO cliente
         com o mesmo e-mail (alguem digitou o e-mail do dono num link) soma os dias, mas nunca toma o lugar da assinatura
         da conta, nunca apaga a fatura dela e, se for estornado, nunca pausa a loja */
      const clienteDaConta = ID_ASAAS.test(String(conta.clienteAsaas || '')) ? String(conta.clienteAsaas) : '';
      const deFora = !!clienteDaConta && String(pag.customer || '') !== clienteDaConta;
      let subCancelada = '', subCanceladaApagada = false;
      /* e-mails para o admin: saem so depois de gravar (se a gravacao for refeita por conflito, nao vao repetidos) */
      const avisos = [];
      /* conta encerrada e uma assinatura dela cobrou mesmo assim (a da conta, uma velha ou uma extra, que tambem e
         cancelada ao encerrar): devolve e cancela. Uma assinatura nova e reativacao, vale */
      if (p.status === 'cancelado' && sub && (sub === conta.assinaturaAsaas || antigas.indexOf(sub) >= 0 || extras.indexOf(sub) >= 0)) {
        let devolveu = await estornar(env, pag.id, 'Assinatura encerrada no Ligeiro');
        /* pentest 27/11/2026: o estorno falhou. Antes isso queria dizer "boleto, o dinheiro ficou" e os dias entravam. Mas
           o aviso do Asaas e o "Ja paguei" chegando juntos pedem o estorno os dois: o segundo falha porque o primeiro ja
           devolveu, e a conta ganhava o dinheiro de volta E os dias. Agora a cobranca e lida de novo: so vale como paga
           se o Asaas disser que ela continua paga (sem resposta, erro: o Asaas tenta de novo) */
        if (!devolveu) {
          const agoraReal = await asaas(env, '/payments/' + encodeURIComponent(pag.id));
          if (!agoraReal || PAGOS.indexOf(String(agoraReal.status || '')) < 0) devolveu = true;
        }
        const apagou = await apagarAssinatura(env, sub);
        if (devolveu) {
          const volta = { pagamentos: (conta.pagamentos || []).concat([pag.id]).slice(-50), estornosAutomaticos: (conta.estornosAutomaticos || []).concat([{ id: pag.id, motivo: 'conta encerrada', em: new Date().toISOString() }]).slice(-20), atualizadoEm: new Date().toISOString() };
          /* so esquece a assinatura se o Asaas cancelou mesmo; senao o Cron de todo dia tenta de novo */
          if (apagou) {
            if (sub === conta.assinaturaAsaas) volta.assinaturaAsaas = '';
            volta.assinaturasAntigas = juntar(antigas, sub);
            if (extras.indexOf(sub) >= 0) volta.assinaturasExtras = extras.filter((x) => x !== sub);
          }
          /* com a trava da conta: dois caminhos juntos, so um grava; o outro le de novo e ve a cobranca ja devolvida */
          await fb.gravarJuntos([{ caminho: caminhoConta, campos: volta, versao: conta._versao }]);
          return json({ ok: true, devolvido: pag.id });
        }
        /* boleto nao tem estorno pela API: o dinheiro entrou, entao vale (a conta volta a ativa) e o admin fica sabendo */
        subCancelada = sub; subCanceladaApagada = apagou;
        avisos.push(['Pagamento depois de encerrar', 'A conta ' + email + ' estava encerrada e pagou ' + reais(entrou) + ' (cobranca ' + pag.id + '). Nao deu para devolver sozinho: a assinatura foi cancelada e os dias entraram. Veja com o cliente se ele quer continuar ou a devolucao.']);
      }

      /* quem assina no periodo gratis nao perde os dias que faltam: os dias pagos contam depois do gratis (igual a Central
         ao confirmar um pagamento e igual ao R.assinatura do site, que usa o maior entre o pago e o fim do gratis) */
      const agoraMs = Date.now();
      const agoraIso = new Date(agoraMs).toISOString();
      const inicio = p.desde ? new Date(p.desde).getTime() : NaN;
      const fimGratis = isFinite(inicio) ? inicio + DIAS_GRATIS * 864e5 : 0;
      const pagoAteMs = p.pagoAte ? Date.parse(p.pagoAte) || 0 : 0;
      /* pagou dentro da tolerancia (a loja seguiu no ar depois de vencer): os dias contam do vencimento, e nao de hoje.
         Antes, cada atraso de 9 dias virava 9 dias de graca, todo mes. Conta encerrada, ou que ja passou da tolerancia
         (loja parada), conta de hoje */
      /* pentest 17/11/2026: a tolerancia conta em dias de Brasilia, como o site (R.assinatura), que deixa a loja no ar ate o fim
         do 10o dia. Em milissegundos ela acabava antes: quem pagava no 10o dia, com a loja ainda no ar, tinha os dias contados
         de hoje e ganhava uns 10 dias por mes */
      const noPrazo = pagoAteMs > 0 && p.status !== 'cancelado' && p.status !== 'pausado'
        && diasAte(diaDeBrasilia(new Date(pagoAteMs)), diaDeBrasilia(new Date(agoraMs))) <= DIAS_TOLERANCIA;
      const base = noPrazo ? Math.max(pagoAteMs, fimGratis) : Math.max(agoraMs, pagoAteMs, fimGratis);
      /* Quantos dias o pagamento vale. Preco cheio: o periodo inteiro. Preco de fundador: so para quem ja e fundador ou
         enquanto houver vaga (conferida aqui, no servidor, na hora do pagamento; o site nao decide). Sem vaga, ou valor
         que nao bate com nenhum plano: dias proporcionais ao que entrou, e o painel mostra a diferenca */
      const planosPreco = lerPlanos(env)[plano.id] || {};
      const cheio = Number(planosPreco[plano.tipo]) || 0;
      /* o periodo cheio e o mes (ou ano) de calendario, como o Asaas cobra: com 30 dias fixos, nos meses de 31 o cartao em
         dia aparecia "Vencida" (com o botao Pagar) um dia antes da cobranca automatica, e a diferenca crescia todo ano */
      const fimCheio = somarPeriodo(base, plano.tipo);
      let dias = Math.round((fimCheio - base) / 864e5);
      let fundador = p.fundador === true;
      let parcial = null;
      const escritas = [];
      if (plano.preco === 'fundador' && !fundador) {
        const pubDoc = await fb.get('publico/fundadores', true);
        const usados = Number((pubDoc || {}).usados) || 0;
        const total = Number(env.FUNDADOR_VAGAS || 10), ja = Number(env.FUNDADOR_JA || 0);
        /* so perde a chance quem ja pagou alguma vez sem ser fundador (a mesma regra do site) */
        if (!p.ultimoPagamentoEm && usados + ja < total) {
          fundador = true;
          /* dois pagamentos disputando a ultima vaga: so um grava (a trava e a hora da leitura do contador) */
          escritas.push({ caminho: 'publico/fundadores', campos: { usados: usados + 1, atualizadoEm: agoraIso }, versao: pubDoc ? pubDoc._versao : '', novo: !pubDoc });
        } else if (cheio > 0) {
          parcial = { cobrado: centavos, cheio: cheio, motivo: 'fundador-sem-vaga' };
        }
      } else if (!plano.preco) {
        /* valor que nao bate com preco nenhum (link antigo de 2 ou 3 lojas, cobranca editada): proporcional ao mensal, o de
           fundador para quem e fundador. Antes, pelo anual, R$ 217 davam 3 meses a R$ 74 */
        const mes = p.fundador === true ? Number(planosPreco.fm) || cheio : cheio;
        if (mes > 0) parcial = { cobrado: centavos, cheio: mes, motivo: 'valor-diferente' };
      }
      if (parcial) dias = Math.min(365, Math.max(0, Math.floor((dias * parcial.cobrado) / parcial.cheio)));
      const pagoAte = new Date(parcial ? base + dias * 864e5 : fimCheio).toISOString();
      /* Uma assinatura so por conta. Uma NOVA (o primeiro pagamento dela, pelo link) vira a da conta e a velha e cancelada.
         So nao toma o lugar de uma viva com dias pagos pela frente: alguem pode ter assinado com o e-mail do dono, e a do
         dono seria apagada. Ai os dias entram (o dinheiro entrou), a da conta fica e o admin confere qual cancelar */
      const atual = String(conta.assinaturaAsaas || '');
      const novaAssinatura = !!sub && !subCancelada && antigas.indexOf(sub) < 0 && sub !== atual;
      const ehExtra = extras.indexOf(sub) >= 0;
      let adota = false;
      if (novaAssinatura) {
        let atualViva = false;
        /* a assinatura viva fica quando o plano ainda corre, e tambem quando a nova e de OUTRO pagador (cliente do Asaas): alguem
           que assinou com o e-mail do dono vira assinatura extra e nunca cancela a do dono, nem na vespera da renovacao */
        if (atual) {
          const a = await asaas(env, '/subscriptions/' + encodeURIComponent(atual)).catch((e) => { if (e && e.status === 404) return null; throw e; });
          const viva = !!a && a.deleted !== true && String(a.status || 'ACTIVE') === 'ACTIVE';
          const outroPagador = !!a && !!a.customer && String(a.customer) !== String(pag.customer || '');
          atualViva = viva && ((Date.parse(p.pagoAte || '') || 0) > agoraMs + 864e5 || outroPagador);
        }
        adota = !atualViva && !deFora;
      }
      /* conta pausada por estorno ou contestacao: o pagamento entra (os dias somam), mas a pausa so sai pela Central. Antes,
         qualquer pagamento (ate a proxima mensalidade do proprio cartao) tirava a pausa e a conta ficava com os dias do
         pagamento devolvido */
      const pausada = p.status === 'pausado';
      /* so os campos deste pagamento (uma troca mensal/anual no mesmo instante nao se perde) */
      const campos = {
        email: email, pagamentos: ((conta && conta.pagamentos) || []).concat([pag.id]).slice(-200), atualizadoEm: agoraIso,
        /* quantos dias cada pagamento deu: se ele for devolvido ou contestado, esses dias saem */
        creditos: (Array.isArray(conta.creditos) ? conta.creditos : []).concat([Object.assign({ id: pag.id, dias: dias, assinatura: sub, cliente: String(pag.customer || '') }, fundador === true && p.fundador !== true ? { vaga: true } : {})]).slice(-24),
        'plano.status': pausada ? 'pausado' : 'ativo', 'plano.pagoAte': pagoAte, 'plano.planoId': PLANO, 'plano.planoPago': PLANO,
        'plano.avisoPagamentoEm': '', 'plano.avisoValor': 0, 'plano.ultimoPagamentoEm': agoraIso, 'plano.cobrancaAsaas': pag.id, 'plano.fundador': fundador,
        /* pago a menos: guarda o que entrou, o que faltava e quantos dias valeu (Minha conta mostra; ninguem ganha o periodo inteiro) */
        'plano.pagamentoParcial': parcial ? Object.assign({ em: agoraIso, dias: dias }, parcial) : null,
      };
      /* a assinatura nova traz a escolha de quem pagou pelo link (mensal ou anual) */
      if (!p.tipo || adota) campos['plano.tipo'] = plano.tipo;
      /* a fatura que estava em aberto e esta: sai do painel */
      if (conta.faturaAsaas && conta.faturaAsaas.id === pag.id) campos.faturaAsaas = null;
      if (subCancelada) {
        if (subCanceladaApagada) { campos.assinaturaAsaas = ''; campos.assinaturasAntigas = juntar(antigas, subCancelada); }
      } else if (adota) {
        let antigasNovas = antigas;
        let extrasNovas = extras.filter((x) => x !== sub);
        /* outra assinatura que so tinha fatura (nunca pagou): tambem sai, para nao virar cobranca em dobro depois */
        const pendente = conta.assinaturaPendente && conta.assinaturaPendente !== sub ? String(conta.assinaturaPendente) : '';
        for (const velha of [atual, pendente]) {
          if (!velha) continue;
          /* so vira antiga se o Asaas cancelou mesmo; senao fica como extra (o encerrar e o Cron alcancam) e o admin sabe */
          if (await apagarAssinatura(env, velha)) antigasNovas = juntar(antigasNovas, velha);
          else { extrasNovas = juntar(extrasNovas, velha); avisos.push(['Assinatura antiga ainda ativa', 'A conta ' + email + ' trocou para a assinatura ' + sub + ', mas o Asaas não cancelou a antiga (' + velha + '). Cancele no Asaas, em Assinaturas.']); }
        }
        if (antigasNovas !== antigas) campos.assinaturasAntigas = antigasNovas;
        if (JSON.stringify(extrasNovas) !== JSON.stringify(extras)) campos.assinaturasExtras = extrasNovas;
        campos.assinaturaAsaas = sub;
        if (conta.assinaturaPendente) campos.assinaturaPendente = '';
      } else if (novaAssinatura && !ehExtra) {
        /* duas cobrando na mesma conta: o admin confere no Asaas (Assinaturas) e cancela uma. Uma extra que ja estava na
           lista e cobra de novo: os dias entram, sem repetir o aviso todo mes */
        campos.assinaturasExtras = juntar(conta.assinaturasExtras, sub);
        if (conta.assinaturaPendente === sub) campos.assinaturaPendente = '';
        avisos.push(['Duas assinaturas na mesma conta', 'A conta ' + email + (atual ? ' já tem a assinatura ' + atual + ' ativa e com dias pagos' : ' paga pelo painel, com outro cadastro no Asaas') + ', e entrou ' + reais(centavos) + ' de outra (' + sub + ', cobrança ' + pag.id + '). Os dias entraram e a assinatura da conta continua a mesma. Veja no Asaas, em Assinaturas, qual cancelar: pode ter sido alguém usando o e-mail do dono no link.']);
      }
      /* a conta so e gravada se ninguem mexeu nela desde a leitura (o dono encerrando agora, outro aviso): senao, conflito
         e tudo e refeito com a conta nova. A vaga de fundador vai junto, na mesma gravacao */
      escritas.unshift({ caminho: caminhoConta, campos: campos, versao: conta._versao });
      escritas.push({ caminho: caminhoMarca, campos: { conta: email, dias: dias, em: agoraIso }, novo: true });
      await fb.gravarJuntos(escritas);
      for (const a of avisos) await avisarAdmin(env, a[0], a[1]);

      /* link de fundador sem vaga (ou de quem ja tinha pago sem ser fundador): a assinatura passa para o preco normal (a
         proxima fatura ja vem certa) e o admin fica sabendo. Antes, R$ 79 com 26 dias e a tolerancia seguravam a loja no
         ar para sempre pelo preco de fundador */
      if (parcial && parcial.motivo === 'fundador-sem-vaga' && sub) {
        await asaas(env, '/subscriptions/' + encodeURIComponent(sub), 'PUT', { value: cheio / 100, updatePendingPayments: true })
          .catch((e) => console.error('assinatura sem vaga de fundador', e && e.message || e));
        await avisarAdmin(env, 'Preço de fundador sem vaga', 'A conta ' + email + ' pagou ' + reais(centavos) + ' pelo link de fundador, mas não tinha vaga. Valeu ' + dias + ' dias, e a assinatura ' + sub + ' passou para ' + reais(cheio) + ' (confira no Asaas).');
      }
      if (pausada) await avisarAdmin(env, 'Pagamento de conta pausada', 'A conta ' + email + ' está pausada (estorno ou contestação) e pagou ' + reais(entrou) + ' (cobrança ' + pag.id + '). Os dias entraram, mas ela continua pausada até você liberar na Central.');

      const lojas = await espelharPlano(env, fb, email, Object.assign({}, p, {
        status: pausada ? 'pausado' : 'ativo', pagoAte: pagoAte, planoId: PLANO, planoPago: PLANO, tipo: campos['plano.tipo'] || p.tipo, avisoPagamentoEm: '', avisoValor: 0, desde: p.desde || agoraIso, fundador: fundador,
      }));
      /* o dono recebe "Pagamento confirmado" (so aqui: aviso repetido ou ignorado volta antes). Falhar o e-mail nunca
         desfaz o pagamento */
      if (env.EMAIL_URL && env.EMAIL_TOKEN) {
        const loja0 = typeof lojas[0] === 'string' ? decodeURIComponent(lojas[0]) : '';
        await mandarEmail(env, email, emailPagamentoConfirmado({ nome: textoLimpo(conta.nome || cliente.name || '', 60), pagoAte: pagoAte, valor: entrou, tipo: campos['plano.tipo'] || p.tipo || plano.tipo, fundador: fundador === true, pausada: pausada, slug: /^[a-z0-9-]{2,60}$/.test(loja0) ? loja0 : '' }))
          .catch((e) => console.error('e-mail de pagamento confirmado', e && e.message || e));
      }
      /* se esse pagamento tinha ficado em Pagamentos sem conta (o e-mail foi acertado no Asaas depois), sai de la: senao
         o Vincular da Central ainda dava os mesmos dias para uma segunda conta */
      await fb.apagar('pagamentosSemConta/' + encodeURIComponent(pag.id)).catch((e) => console.error('limpar sem conta', e && e.message || e));
      delete MEM.hist[email];
      return json({ ok: true, email: email, plano: PLANO, tipo: plano.tipo, pagoAte: pagoAte, lojas: lojas.length });
}

/* ---------------- lembrete por e-mail da fatura do mes (gratis, pelo Gmail do Ligeiro) ----------------
   Uma vez por dia, olha as contas com fatura em aberto e manda, uma vez cada: "vence em 3 dias" e "vence hoje" (Pix e
   boleto; o cartao e cobrado sozinho), "venceu" e, 7 dias depois, "pode parar" (qualquer forma: no cartao, e porque nao
   passou). O que ja foi mandado fica em faturaAsaas.lembretes (fatura nova, lista nova) */
function diaDeBrasilia(agora) { return new Date((agora || new Date()).getTime() - 3 * 36e5).toISOString().slice(0, 10); }
function diasAte(hoje, dia) { return Math.round((Date.parse(dia + 'T00:00:00Z') - Date.parse(hoje + 'T00:00:00Z')) / 864e5); }
async function lembrarFaturas(env, agora) {
  if (!env.EMAIL_URL || !env.EMAIL_TOKEN || !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(env.EMAIL_URL).trim())) return { ok: false, motivo: 'sem EMAIL_URL ou EMAIL_TOKEN' };
  const fb = await firebase(env);
  const contas = await fb.consultarEm('contas', 'faturaAsaas.status', ['PENDING', 'OVERDUE']);
  const hoje = diaDeBrasilia(agora);
  let enviados = 0, falhas = 0;
  for (const c of contas) {
    const f = c.faturaAsaas;
    const email = String(c._id || '').toLowerCase();
    if (!f || !f.url || !/^\d{4}-\d{2}-\d{2}$/.test(String(f.vencimento || '')) || email.indexOf('@') < 1) continue;
    const pl = c.plano || {};
    if (pl.status === 'cancelado' || pl.status === 'pausado') continue;
    const dias = diasAte(hoje, f.vencimento);
    const vencida = f.status === 'OVERDUE' || dias < 0;
    const cartao = f.forma === 'CREDIT_CARD';
    let qual = '';
    if (vencida) qual = dias <= -7 ? 'vencida7' : 'vencida';
    else if (!cartao && dias === 3) qual = 'd3';
    else if (!cartao && dias === 0) qual = 'd0';
    if (!qual) continue;
    const ja = Array.isArray(f.lembretes) ? f.lembretes : [];
    if (ja.indexOf(qual) >= 0 || (qual === 'vencida' && ja.indexOf('vencida7') >= 0)) continue;
    const ok = await mandarEmail(env, email, mensagemDoLembrete(qual, f, cartao, c.nome, !!(c.plano && c.plano.tipo === 'anual')));
    if (!ok) { falhas++; continue; }
    /* pentest 27/11/2026: antes gravava a fatura INTEIRA como foi lida no comeco. Se o dono pagasse durante a rodada de
       e-mails, a fatura ja paga voltava para o painel como aberta, escondia as proximas e ele recebia "venceu". Agora
       a conta e lida de novo e so a lista de lembretes muda, com a trava da conta */
    const caminhoC = 'contas/' + encodeURIComponent(email);
    for (let vez = 0; vez < 2; vez++) {
      const agoraC = await fb.get(caminhoC, true);
      const fa = agoraC && agoraC.faturaAsaas;
      if (!fa || fa.id !== f.id) break;
      const jaAgora = Array.isArray(fa.lembretes) ? fa.lembretes : [];
      try {
        await fb.gravarJuntos([{ caminho: caminhoC, campos: { 'faturaAsaas.lembretes': jaAgora.indexOf(qual) < 0 ? jaAgora.concat([qual]) : jaAgora }, versao: agoraC._versao }]);
        break;
      } catch (e) { if (!(e && e.conflito)) throw e; }
    }
    enviados++;
  }
  return { ok: true, contas: contas.length, enviados: enviados, falhas: falhas };
}
/* O e-mail: logo em cima; cartao branco com a faixa colorida (selo, titulo e o ratinho nas cores do aviso: verde antes de
   vencer, laranja vencida, vermelho com 7 dias); "Ola, nome"; o quadro da fatura (valor grande e quando vence); o botao;
   e o rodape com o logo. Feito de tabelas e estilo na linha, que e o que o Gmail, o Outlook e o app do celular mostram
   igual; no celular a faixa encolhe pelo @media. As imagens sao PNG do site (img/email, feitas por
   comercial/scripts/selos_email.mjs), porque e-mail nao mostra SVG */
const SITE = 'https://ligeiropedidos.com.br';
/* dias gratis do teste: o mesmo numero de precos.diasGratis em js/config.js (mudou la, muda aqui) */
const DIAS_GRATIS = 7;
/* dias que a loja segue no ar depois de vencer (o mesmo diasTolerancia de js/regras.js) */
const DIAS_TOLERANCIA = 10;
/* quem pode chamar as rotas do dono (o site) */
const ORIGENS = ['https://ligeiropedidos.com.br', 'https://www.ligeiropedidos.com.br', 'https://ligeiropedidos.github.io', 'http://localhost:8765'];
const EMAIL_EQUIPE = /^equipe-[a-z0-9-]+@equipe\.(ligeiropedidos\.com\.br|ligeiro\.app\.br)$/i;
const ADMIN = 'ligeiro.pedidos@gmail.com';
/* o plano: um so, 1 loja por conta (outra loja = outra conta) */
const PLANO = 'uma';
const MEM = { quem: {}, vez: {}, pagar: {}, hist: {}, folego: {}, nao: {}, avisoPrecos: 0, pix: null, aviso: null, conta: null, conf: null, fb: null };
/* a versao deste arquivo (aparece em GET / e em /saude: e por ela que se confere se o arquivo novo foi colado) */
const VERSAO = '2026-11-27';
/* Os precos, em centavos: os mesmos de js/config.js (precos e planos; testes/site.test.mjs confere). Desde 15/11/2026 e um
   preco so, R$ 39,90 por mes ou R$ 399 por ano (fm e fa, os de fundador, ficam iguais: ninguem paga diferente). Antes
   eles vinham do segredo PLANOS: trocar o preco pedia mexer em dois lugares, e esquecer um deixava pagamento parado */
const PRECOS_PADRAO = { uma: { mensal: 3990, anual: 39900, fm: 3990, fa: 39900 } };
function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function mensagemDoLembrete(qual, f, cartao, nome, anual) {
  /* plano anual: a fatura e do ano (antes o e-mail chamava de mensalidade) */
  const SUA = anual ? 'Sua fatura anual do Ligeiro' : 'Sua mensalidade do Ligeiro';
  const valor = 'R$ ' + (Math.round(Number(f.valor) || 0) / 100).toFixed(2).replace('.', ',');
  const p = f.vencimento.split('-');
  const dia = p[2] + '/' + p[1];
  const naoPassou = cartao ? 'A cobrança no seu cartão não passou. ' : '';
  const m = {
    d3: { assunto: SUA + ' vence em 3 dias', quando: 'Vence em 3 dias · ' + dia, tom: 'vence',
      titulo: 'Fatura em aberto', sub: ['É só um lembrete:', 'está tudo em dia.'],
      texto: SUA + ' vence em 3 dias. Pague agora, no Pix, em menos de um minuto, e sua loja segue recebendo pedidos sem parar.' },
    d0: { assunto: SUA + ' vence hoje', quando: 'Vence hoje · ' + dia, tom: 'vence',
      titulo: 'Último dia', sub: ['Ainda dá tempo', 'de pagar sem atraso.'],
      texto: SUA + ' vence hoje. É só tocar no botão e pagar no Pix: leva menos de um minuto.' },
    vencida: { assunto: SUA + ' venceu', quando: 'Venceu em ' + dia, tom: 'venceu',
      titulo: 'Fatura vencida', sub: ['Calma, ainda dá', 'tempo de resolver.'],
      texto: naoPassou + SUA + ' venceu. Sua loja segue no ar por mais alguns dias: pague agora, no Pix, para ela não parar.' },
    vencida7: { assunto: 'Sua loja pode parar de receber pedidos', quando: 'Venceu em ' + dia, tom: 'parar',
      titulo: 'Fatura atrasada', sub: ['Este é o último', 'lembrete que mandamos.'],
      texto: naoPassou + SUA + ' venceu há uma semana e ainda não foi paga. Pague agora para sua loja não parar de receber pedidos.' },
  }[qual];
  const primeiro = String(nome || '').trim().split(/\s+/)[0].slice(0, 30);
  return emailMarca({
    assunto: m.assunto, tom: m.tom, titulo: m.titulo, sub: m.sub, ola: primeiro ? 'Olá, ' + primeiro + '!' : 'Olá!', texto: m.texto,
    quadro: { rotulo: anual ? 'Fatura anual do Ligeiro' : 'Mensalidade do Ligeiro', valor: valor, quando: m.quando },
    botao: { texto: 'Pagar agora', url: f.url, icone: 'icone-cartao.png' }, abaixo: 'Pix, boleto ou cartão. Também dá para pagar pelo painel.',
    fecho: 'Pagou? A loja segue sozinha, sem mandar comprovante. Dúvida? É só responder este e-mail.',
  });
}

/* O modelo de todos os e-mails do Ligeiro para o cliente (o dos lembretes): o logo, o cartao com a faixa colorida (selo,
   titulo, subtitulo e o ratinho), o texto, o quadro do valor, o botao e o fecho. Tabelas e cores lisas: abre igual no
   Gmail, no Outlook e no celular.
   m = { assunto, tom: 'vence'|'venceu'|'parar'|'pago', titulo, sub: [pedacos que nao se partem], ola, texto,
         elo?: {texto, url} (um link em destaque logo abaixo do texto), passos?: [[titulo, texto], ...] (lista numerada,
         15/11/2026), quadro?: {rotulo, valor, quando?},
         botao?: {texto, url, icone?}, abaixo?, fecho } */
function emailMarca(m) {
  /* faixa: cor lisa (Outlook) e o degrade por cima; titulo, subtitulo, borda do quadro e a cor do "quando" */
  const tons = {
    vence: { faixa: '#D9F99D', degrade: 'linear-gradient(120deg,#EDFBD2 0%,#C2EC72 100%)', titulo: '#0F3D2E', sub: '#365314', borda: '#BEF264', cor: '#4D7C0F' },
    venceu: { faixa: '#FED7AA', degrade: 'linear-gradient(120deg,#FFF3E4 0%,#FDC895 100%)', titulo: '#7C2D12', sub: '#9A3412', borda: '#FDBA74', cor: '#C2410C' },
    parar: { faixa: '#FECACA', degrade: 'linear-gradient(120deg,#FFEDED 0%,#FCB8B8 100%)', titulo: '#7F1D1D', sub: '#991B1B', borda: '#FCA5A5', cor: '#B91C1C' },
    pago: { faixa: '#BBF7D0', degrade: 'linear-gradient(120deg,#EAFBF0 0%,#A7EBBE 100%)', titulo: '#14532D', sub: '#166534', borda: '#86EFAC', cor: '#15803D' },
  };
  const t = tons[m.tom] || tons.vence;
  const ola = m.ola || 'Olá!', fecho = m.fecho, q = m.quadro, b = m.botao;
  const passos = Array.isArray(m.passos) ? m.passos : [];
  const texto = ola + '\n\n' + m.texto + (m.elo ? '\n' + m.elo.url : '') + (passos.length ? '\n\n' + passos.map((x, i) => (i + 1) + '. ' + x[0] + ': ' + x[1]).join('\n') : '') + (q ? '\n\n' + q.rotulo + ': ' + q.valor + (q.quando ? ' (' + q.quando + ')' : '') : '') + (b ? '\n' + b.texto + ': ' + b.url : '') + '\n\n' + fecho + '\n\nLigeiro\n' + SITE.replace('https://', '');
  const fonte = 'font-family:Arial,Helvetica,sans-serif;';
  const img = SITE + '/img/email/';
  const tabela = '<table role="presentation" cellpadding="0" cellspacing="0" border="0"';
  const logo = (tam, letra) => '<a href="' + SITE + '" style="text-decoration:none;">'
    + '<img src="' + SITE + '/img/favicon-96.png" width="' + tam + '" height="' + tam + '" alt="" style="border:0;vertical-align:middle;">'
    + '<span style="' + fonte + 'font-size:' + letra + 'px;font-weight:bold;color:#0F3D2E;vertical-align:middle;padding-left:8px;">Ligei<span style="color:#65A30D;">ro</span></span></a>';
  const html = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(m.assunto) + '</title>'
    + '<style>@media (max-width:480px){'
    + '.h-esq{padding:16px 12px 16px 24px !important}.h-tit{font-size:22px !important}.h-selo{width:40px !important;height:40px !important}'
    + '.h-sub{font-size:13px !important}.h-dir{width:136px !important}.h-masc{width:136px !important}.pad{padding-left:24px !important;padding-right:24px !important}}</style></head>'
    + '<body style="margin:0;padding:0;background:#EEF6E4;">'
    + '<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">' + esc(m.texto) + '</div>'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#EEF6E4" style="background-color:#EEF6E4;background-image:linear-gradient(180deg,#E2F1CF 0%,#F4F9EE 360px);"><tr><td align="center" style="padding:32px 16px;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">'
    /* logo */
    + '<tr><td align="center" style="padding:0 0 24px;">' + logo(44, 26) + '</td></tr>'
    /* cartao */
    + '<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid #E3EBD9;border-radius:16px;overflow:hidden;box-shadow:0 8px 24px rgba(15,61,46,0.08);">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">'
    /* faixa: selo e titulo, o subtitulo embaixo (em dois pedacos que nao se partem: nada de palavra sozinha na linha) e o ratinho no canto */
    + '<tr><td bgcolor="' + t.faixa + '" style="background-color:' + t.faixa + ';background-image:' + t.degrade + ';border-radius:16px 16px 0 0;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
    + '<td class="h-esq" valign="middle" style="padding:24px 16px 24px 32px;">'
    + tabela + '><tr><td valign="middle" style="padding-right:12px;"><img class="h-selo" src="' + img + 'selo-' + m.tom + '.png" width="52" height="52" alt="" style="border:0;display:block;"></td>'
    + '<td class="h-tit" valign="middle" style="' + fonte + 'font-size:30px;line-height:1.1;font-weight:bold;color:' + t.titulo + ';">' + esc(m.titulo) + '</td></tr></table>'
    + '<div class="h-sub" style="padding-top:12px;' + fonte + 'font-size:14px;line-height:1.5;color:' + t.sub + ';">' + m.sub.map((x) => '<span style="white-space:nowrap;">' + esc(x) + '</span>').join(' ') + '</div></td>'
    + '<td class="h-dir" valign="bottom" align="right" width="216" style="width:216px;padding:16px 0 0;">'
    + '<img class="h-masc" src="' + img + 'mascote-' + m.tom + '.png" width="216" height="175" alt="" style="border:0;display:block;width:216px;max-width:100%;height:auto;"></td>'
    + '</tr></table></td></tr>'
    + '<tr><td class="pad" style="padding:32px 32px 0;' + fonte + 'font-size:16px;line-height:1.6;color:#1F2937;">'
    + '<p style="margin:0 0 12px;font-size:18px;font-weight:bold;color:#0F3D2E;">' + esc(ola) + '</p>'
    + '<p style="margin:0 0 ' + (m.elo ? 12 : 24) + 'px;">' + esc(m.texto) + '</p></td></tr>'
    /* o link em destaque: uma linha so quando cabe (link comprido parte em qualquer letra, nunca estoura) */
    + (m.elo ? '<tr><td class="pad" style="padding:0 32px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F4F9EC" style="background:#F4F9EC;border-radius:12px;">'
      + '<tr><td align="center" style="padding:12px 16px;' + fonte + 'font-size:15px;line-height:1.4;font-weight:bold;word-break:break-all;"><a href="' + esc(m.elo.url) + '" style="color:#1B6B4A;text-decoration:none;">' + esc(m.elo.texto) + '</a></td></tr></table></td></tr>' : '')
    /* os passos: a bolinha com o numero, o titulo e uma linha; 16 entre um e outro e 24 ate o que vem depois */
    + (passos.length ? '<tr><td class="pad" style="padding:0 32px 8px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">'
      + passos.map((x, i) => '<tr><td valign="top" width="44" style="width:44px;padding:0 0 16px;">'
        + tabela + ' width="32"><tr><td align="center" valign="middle" width="32" height="32" bgcolor="#EEF9DC" style="width:32px;height:32px;background:#EEF9DC;border-radius:16px;' + fonte + 'font-size:15px;line-height:32px;font-weight:bold;color:#1B6B4A;">' + (i + 1) + '</td></tr></table></td>'
        + '<td valign="top" style="padding:0 0 16px;' + fonte + 'font-size:15px;line-height:1.5;color:#4B5563;"><div style="font-size:16px;font-weight:bold;color:#0F3D2E;padding-top:4px;">' + esc(x[0]) + '</div>' + esc(x[1]) + '</td></tr>').join('')
      + '</table></td></tr>' : '')
    /* quadro do valor */
    + (q ? '<tr><td class="pad" style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F7FAF3" style="background:#F7FAF3;border:1px solid ' + t.borda + ';border-radius:12px;">'
      + '<tr><td align="center" style="padding:24px 16px;' + fonte + '">'
      + '<div style="font-size:12px;font-weight:bold;letter-spacing:1px;color:#6B7280;text-transform:uppercase;">' + esc(q.rotulo) + '</div>'
      + '<div style="font-size:34px;font-weight:bold;color:#0F3D2E;line-height:1.2;padding:8px 0 4px;">' + esc(q.valor) + '</div>'
      + (q.quando ? '<div style="font-size:15px;font-weight:bold;color:' + t.cor + ';">' + esc(q.quando) + '</div>' : '')
      + '</td></tr></table></td></tr>' : '')
    /* botao (tabela: funciona ate no Outlook) */
    + (b ? '<tr><td class="pad" align="center" style="padding:' + (q ? 24 : 0) + 'px 32px 0;">' + tabela + '><tr>' /* sem quadro, o texto ja deixa 24 */
      + '<td align="center" bgcolor="#84CC16" style="background-color:#84CC16;background-image:linear-gradient(180deg,#93D62B 0%,#7AC211 100%);border-radius:12px;">'
      + '<a href="' + esc(b.url) + '" style="display:inline-block;padding:14px 32px;' + fonte + 'font-size:17px;line-height:20px;font-weight:bold;color:#0E1F14;text-decoration:none;border-radius:12px;">'
      + (b.icone ? '<img src="' + img + b.icone + '" width="20" height="20" alt="" style="border:0;vertical-align:middle;margin-right:12px;">' : '') + '<span style="vertical-align:middle;">' + esc(b.texto) + '</span></a>'
      + '</td></tr></table>'
      + (m.abaixo ? '<p style="margin:12px 0 0;' + fonte + 'font-size:14px;color:#6B7280;">' + esc(m.abaixo) + '</p>' : '') + '</td></tr>' : '')
    /* fecho */
    + '<tr><td class="pad" style="padding:24px 32px 32px;"><div style="border-top:1px solid #EEF2E8;padding-top:24px;' + fonte + 'font-size:14px;line-height:1.6;color:#6B7280;">' + esc(fecho).replace('e-mail', '<span style="white-space:nowrap;">e-mail</span>') + '</div></td></tr>'
    + '</table></td></tr>'
    /* rodape: o logo e a frase */
    + '<tr><td align="center" style="padding:32px 16px 0;">' + logo(32, 20)
    + '<div style="padding-top:12px;' + fonte + 'font-size:11px;letter-spacing:2px;color:#4B5563;text-transform:uppercase;">Simples · rápido · sem comissão</div></td></tr>'
    + '</table></td></tr></table></body></html>';
  return { assunto: m.assunto, texto: texto, html: html };
}
/* "Pagamento confirmado" para o dono: o valor, ate quando a loja esta garantida e (fundador) o preco travado */
function emailPagamentoConfirmado(o) {
  /* a data de Brasilia, a mesma do painel (antes era a de Londres: pagamento a noite saia com um dia a mais no e-mail) */
  const ate = diaDeBrasilia(new Date(o.pagoAte)).split('-').reverse().join('/');
  const primeiro = String(o.nome || '').trim().split(/\s+/)[0].slice(0, 30);
  return emailMarca({
    assunto: 'Pagamento confirmado: sua loja está garantida até ' + ate, tom: 'pago', titulo: 'Pagamento confirmado',
    sub: ['Obrigado por confiar', 'no Ligeiro!'], ola: primeiro ? 'Olá, ' + primeiro + '!' : 'Olá!',
    texto: 'Recebemos o seu pagamento. Sua loja está garantida até ' + ate + ' e segue recebendo pedidos normalmente.'
      + (o.fundador ? ' Você é fundador: o preço fica travado enquanto a assinatura continuar.' : '')
      + (o.pausada ? ' Sua conta está em revisão por um estorno anterior; a gente libera em breve.' : ''),
    quadro: { rotulo: 'Plano Ligeiro ' + (o.tipo === 'anual' ? 'anual' : 'mensal') + (o.fundador ? ' · fundador' : ''), valor: reaisEmail(o.valor), quando: 'Pago até ' + ate },
    botao: { texto: 'Abrir o painel', url: o.slug ? SITE + '/painel/' + o.slug : SITE },
    fecho: 'A próxima fatura aparece no painel e chega por e-mail uns dias antes de vencer (no cartão, ela cai sozinha). Dúvida? É só responder este e-mail.',
  });
}
function reaisEmail(c) { return 'R$ ' + (Math.round(Number(c) || 0) / 100).toFixed(2).replace('.', ','); }
async function mandarEmail(env, para, m) {
  const r = await fetch(String(env.EMAIL_URL).trim(), { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: String(env.EMAIL_TOKEN).trim(), para: para, assunto: m.assunto, texto: m.texto, html: m.html }) });
  const j = await r.json().catch(() => ({}));
  /* no registro, o e-mail sai escondido (so a primeira letra) */
  if (!j.ok) console.error('email', String(para).replace(/^(.).*@/, '$1***@'), j.erro || r.status);
  return !!j.ok;
}

/* Estorno ou contestacao (chargeback) de uma cobranca que ja liberou dias: a conta fica pausada ate o admin olhar na
   Central (o dono nao tira a pausa sozinho; as regras do banco nao deixam). Antes, o plano seguia pago o ano inteiro
   com o dinheiro devolvido. Quem manda e o Asaas: a cobranca e lida de novo pela chave da API */
const EVENTOS_DE_ESTORNO = ['PAYMENT_REFUNDED', 'PAYMENT_REFUND_IN_PROGRESS', 'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'];
async function pausarPorEstorno(env, pag) {
  const real = await asaas(env, '/payments/' + encodeURIComponent(pag.id)).catch((e) => { if (e && e.status === 404) return null; throw e; });
  if (!real) return json({ ok: true, ignorado: 'cobranca desconhecida' });
  const st = String(real.status || '');
  if (['REFUNDED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'].indexOf(st) < 0) return json({ ok: true, ignorado: 'status ' + st });
  const fb = await firebase(env);
  /* pentest 27/11/2026: a conta que perde os dias e a que GANHOU os dias desta cobranca (a marca em creditados). Antes era
     a do e-mail que o cliente do Asaas tem hoje: com o e-mail trocado depois, o estorno nao achava a conta e os dias ficavam */
  const marca = await fb.get('creditados/' + encodeURIComponent(pag.id));
  let email = marca && EMAIL_OK.test(String(marca.conta || '')) && String(marca.conta) !== ADMIN ? String(marca.conta) : '';
  if (!email) {
    const cliente = await lerCliente(env, real.customer || pag.customer);
    if (!cliente) return json({ ok: true, ignorado: 'cliente desconhecido' });
    email = String(cliente.email || '').trim().toLowerCase();
    if (!email) return json({ ok: false, erro: 'cliente sem e-mail' }, 200);
    if (!EMAIL_OK.test(email) || email === ADMIN) return json({ ok: true, ignorado: 'e-mail fora do formato' });
  }
  const caminho = 'contas/' + encodeURIComponent(email);
  /* com trava: um pagamento que grave no meio (pagoAte novo) faz reler e refazer a conta, em vez de perder os dias dele */
  for (let vez = 0; ; vez++) {
    try { return await pausarUmaVez(env, fb, pag, real, st, email, caminho); } catch (e) { if (e && e.conflito && vez < 3) continue; throw e; }
  }
}
async function pausarUmaVez(env, fb, pag, real, st, email, caminho) {
  const conta = await fb.get(caminho, true);
  /* so cobranca que liberou dias (esta nos pagamentos da conta) pausa alguma coisa */
  if (!conta || !Array.isArray(conta.pagamentos) || conta.pagamentos.indexOf(pag.id) < 0) return json({ ok: true, ignorado: 'cobranca que nao liberou dias' });
  const estornos = Array.isArray(conta.estornos) ? conta.estornos : [];
  const p = conta.plano || {};
  /* aviso repetido: se da outra vez a copia nas lojas falhou no meio, grava de novo o plano de agora */
  if (estornos.some((x) => x && x.id === pag.id)) {
    await espelharPlano(env, fb, email, p).catch((e) => console.error('espelho no estorno repetido', e && e.message || e));
    return json({ ok: true, repetido: pag.id });
  }
  /* devolucao que o proprio Ligeiro fez (cobranca de assinatura depois de encerrar): nao e golpe, nao pausa */
  if ((conta.estornosAutomaticos || []).some((x) => x && x.id === pag.id)) return json({ ok: true, ignorado: 'devolvido pelo Ligeiro' });
  const agora = new Date().toISOString();
  /* os dias que esse pagamento deu saem (o dinheiro voltou): senao a conta pausada ainda tinha o ano pago, e bastava um
     pagamento qualquer para voltar com ele */
  const credito = (Array.isArray(conta.creditos) ? conta.creditos : []).filter((x) => x && x.id === pag.id)[0];
  const tirar = credito ? Math.max(0, Number(credito.dias) || 0) : 0;
  const pagoAteMs = Date.parse(p.pagoAte || '') || 0;
  const pagoAte = tirar && pagoAteMs ? new Date(pagoAteMs - tirar * 864e5).toISOString() : (p.pagoAte || '');
  const listaEstornos = estornos.concat([{ id: pag.id, status: st, em: agora, dias: tirar }]).slice(-20);
  /* pagamento de uma assinatura extra (alguem assinou com o e-mail do dono, e a do dono seguiu a da conta): os dias dela
     saem, mas a conta do dono nao pausa. O admin confere */
  const subDoPagamento = String(real.subscription || '');
  /* e pagamento de OUTRO pagador (o dono ja pagou antes por outro cliente do Asaas): mesma coisa, desconta sem pausar */
  const pagador = String((credito && credito.cliente) || real.customer || '');
  const outros = (Array.isArray(conta.creditos) ? conta.creditos : []).filter((x) => x && x.id !== pag.id && x.cliente).map((x) => String(x.cliente));
  /* pentest 27/11/2026: e pagamento de quem nao e o cliente que o Pagar do painel criou para a conta (vale ja no primeiro
     mes, quando ainda nao ha outro pagamento para comparar) */
  const clienteDaConta = ID_ASAAS.test(String(conta.clienteAsaas || '')) ? String(conta.clienteAsaas) : '';
  const deOutroPagador = !!pagador && ((outros.length > 0 && outros.indexOf(pagador) < 0) || (!!clienteDaConta && pagador !== clienteDaConta));
  if ((subDoPagamento && (conta.assinaturasExtras || []).map(String).indexOf(subDoPagamento) >= 0) || deOutroPagador) {
    await fb.gravarJuntos([{ caminho: caminho, campos: { 'plano.pagoAte': pagoAte, estornos: listaEstornos, atualizadoEm: agora }, versao: conta._versao }]);
    await espelharPlano(env, fb, email, Object.assign({}, p, { pagoAte: pagoAte }));
    await avisarAdmin(env, 'Estorno de assinatura extra', 'A cobrança ' + pag.id + ' (assinatura ' + subDoPagamento + ', que não é a da conta ' + email + ') foi estornada ou contestada. Os ' + tirar + ' dias dela saíram e a conta não foi pausada. Confira no Asaas quem assinou.');
    return json({ ok: true, descontado: email, dias: tirar });
  }
  const campos = { 'plano.status': 'pausado', 'plano.pausadoEm': agora, 'plano.motivoPausa': 'estorno', 'plano.pagoAte': pagoAte, estornos: listaEstornos, atualizadoEm: agora };
  const escritas = [{ caminho: caminho, campos: campos, versao: conta._versao }];
  /* a vaga de fundador que esse pagamento pegou volta para a fila (senao estornos gastavam as 10 vagas) */
  let devolveuVaga = false;
  if (credito && credito.vaga === true && p.fundador === true) {
    const pubDoc = await fb.get('publico/fundadores', true);
    const usados = Number((pubDoc || {}).usados) || 0;
    if (pubDoc && usados > 0) {
      escritas.push({ caminho: 'publico/fundadores', campos: { usados: usados - 1, atualizadoEm: agora }, versao: pubDoc._versao });
      campos['plano.fundador'] = false;
      devolveuVaga = true;
    }
  }
  await fb.gravarJuntos(escritas);
  const lojas = await espelharPlano(env, fb, email, Object.assign({}, p, { status: 'pausado', pagoAte: pagoAte, avisoPagamentoEm: '', avisoValor: 0, desde: p.desde || agora }, devolveuVaga ? { fundador: false } : {}));
  await avisarAdmin(env, 'Conta pausada por estorno', 'A cobrança ' + pag.id + ' da conta ' + email + ' foi estornada ou contestada (' + st + '). Os ' + tirar + ' dias dela saíram e a conta ficou pausada.' + (devolveuVaga ? ' A vaga de fundador que ela pegou voltou para a fila.' : '') + ' Se foi outra pessoa pagando com o e-mail do dono, libere a conta na Central.')
    .catch((e) => console.error('aviso de pausa', e && e.message || e));
  return json({ ok: true, pausada: email, lojas: lojas.length, dias: tirar });
}

/* Fatura do mes da assinatura (Pix ou boleto): o painel da loja avisa "vence dia X" com o botao da fatura, entao os
   avisos do Asaas (R$ 0,99 por cobranca) podem ficar desligados. Guarda so a fatura em aberto que vence primeiro;
   paga, removida ou cancelada, sai. Quem manda e o Asaas: a cobranca e lida de novo pela chave da API */
const EVENTOS_DE_FATURA = ['PAYMENT_CREATED', 'PAYMENT_UPDATED', 'PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_RESTORED'];
async function anotarFatura(env, pag, evento) {
  const real = await asaas(env, '/payments/' + encodeURIComponent(pag.id)).catch((e) => { if (e && e.status === 404) return null; throw e; });
  if (!real) return json({ ok: true, ignorado: 'cobranca desconhecida' });
  /* so a cobranca de assinatura (a dos links do Ligeiro); cobranca avulsa nao e mensalidade */
  if (!real.subscription) return json({ ok: true, ignorado: 'cobranca avulsa' });
  const cliente = await lerCliente(env, real.customer || pag.customer);
  if (!cliente) return json({ ok: true, ignorado: 'cliente desconhecido' });
  const email = String(cliente.email || '').trim().toLowerCase();
  if (!email) return json({ ok: true, ignorado: 'cliente sem e-mail' });
  if (!EMAIL_OK.test(email) || email === ADMIN) return json({ ok: true, ignorado: 'e-mail fora do formato' });
  const fb = await firebase(env);
  const caminho = 'contas/' + encodeURIComponent(email);
  const conta = await fb.get(caminho);
  if (!conta) return json({ ok: true, ignorado: 'sem conta no Ligeiro' });
  const st = String(real.status || '');
  const velhas = Array.isArray(conta.assinaturasAntigas) ? conta.assinaturasAntigas : [];
  const daVelha = velhas.indexOf(String(real.subscription)) >= 0;
  /* fatura de OUTRA assinatura numa conta que ja tem a sua: nao aparece no painel. Alguem pode ter assinado com o e-mail do
     dono, e pagar essa fatura por engano dava a assinatura da conta para o outro */
  const deOutra = !!conta.assinaturaAsaas && String(real.subscription) !== String(conta.assinaturaAsaas);
  /* pentest 27/11/2026: fatura de quem nao e o cliente que o Pagar do painel criou para a conta: tambem nao aparece. Quem
     digitasse o e-mail do dono num link punha uma fatura falsa no painel dele (com os e-mails de "venceu") e tirava a dele */
  const clienteDaConta = ID_ASAAS.test(String(conta.clienteAsaas || '')) ? String(conta.clienteAsaas) : '';
  const deFora = !!clienteDaConta && String(real.customer || '') !== clienteDaConta;
  const aberta = (st === 'PENDING' || st === 'OVERDUE') && real.deleted !== true && evento !== 'PAYMENT_DELETED' && !daVelha && !deOutra && !deFora;
  const atual = conta.faturaAsaas && conta.faturaAsaas.id ? conta.faturaAsaas : null;
  const agora = new Date().toISOString();
  if (!aberta) {
    if (atual && atual.id === real.id) await fb.merge(caminho, { faturaAsaas: null, atualizadoEm: agora });
    return json({ ok: true, fatura: 'fechada' });
  }
  const vencimento = /^\d{4}-\d{2}-\d{2}$/.test(String(real.dueDate || '')) ? String(real.dueDate) : '';
  /* outra fatura ainda aberta que vence antes (ou ja venceu) continua sendo a do painel */
  if (atual && atual.id !== real.id && atual.vencimento && vencimento && atual.vencimento <= vencimento) return json({ ok: true, fatura: 'mantida' });
  /* endereco da fatura so do Asaas (o painel abre este link) */
  const url = /^https:\/\/(www\.)?asaas\.com\/[A-Za-z0-9/_-]{1,200}$/.test(String(real.invoiceUrl || '')) ? String(real.invoiceUrl) : '';
  const fatura = {
    id: String(real.id), valor: Math.round(Number(real.value || 0) * 100), vencimento: vencimento, url: url,
    status: st, forma: String(real.billingType || '').slice(0, 20), assinatura: String(real.subscription).slice(0, 80), em: agora,
  };
  /* pentest 27/11/2026: a mesma fatura anotada de novo (o Asaas avisa cada mudanca) leva os lembretes ja mandados: sem
     isso, o "venceu" saia duas vezes */
  if (atual && atual.id === fatura.id && Array.isArray(atual.lembretes)) fatura.lembretes = atual.lembretes;
  /* a assinatura da conta so muda quando uma PAGA (no aviso de pagamento): fatura nova nao amarra nada. Quem digitasse o
     e-mail de outro no link amarraria a assinatura dele na conta alheia; e conta encerrada que assina de novo teria a
     assinatura nova tratada como a velha (devolvida) */
  const anota = { faturaAsaas: fatura, atualizadoEm: agora };
  /* assinatura que so tem fatura (ainda nao pagou): fica como pendente. Trocar de plano e encerrar passam pelo mensageiro,
     que muda ou cancela ela junto (senao a fatura aberta seguia no valor velho, ou seguia cobrando depois de encerrar) */
  if (fatura.assinatura !== String(conta.assinaturaAsaas || '')) anota.assinaturaPendente = fatura.assinatura;
  await fb.merge(caminho, anota);
  return json({ ok: true, fatura: fatura.status, vencimento: vencimento });
}

/* ---------------- Central: pagamentos sem conta ----------------
   POST /admin/sem-conta              a lista (quem pagou com outro e-mail, ou sem e-mail)
   POST /admin/vincular {id, email}   troca o e-mail do cliente no Asaas para o da conta e processa o pagamento de novo
   POST /admin/chamar {email, enviar} o e-mail de "volte" para a conta com o teste gratis acabado (ver chamarDeVolta) */
async function rotaAdmin(request, env, caminho) {
  const origem = request.headers.get('Origin') || '';
  const cors = { Vary: 'Origin', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' };
  if (ORIGENS.indexOf(origem) >= 0) cors['Access-Control-Allow-Origin'] = origem;
  const resp = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }, cors) });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return resp({ ok: false, erro: 'Use POST.' }, 405);
  if (['/admin/sem-conta', '/admin/vincular', '/admin/chamar'].indexOf(caminho) < 0) return resp({ ok: false, erro: 'Rota que não existe.' }, 404);
  try {
    const fb = await firebase(env);
    const email = await quemChamou(fb, request);
    if (email !== ADMIN) return resp({ ok: false, erro: 'Só a Central do Ligeiro faz isso.' }, 403);
    const corpo = await corpoCurto(request);
    if (!corpo) return resp({ ok: false, erro: 'Pedido grande demais.' }, 413);
    if (caminho === '/admin/sem-conta') {
      const lista = (await fb.listar('pagamentosSemConta')).sort((a, b) => String(b.em || '').localeCompare(String(a.em || '')));
      return resp({ ok: true, lista: lista });
    }
    if (caminho === '/admin/chamar') { const r = await chamarDeVolta(env, fb, corpo); return resp(r.corpo, r.status); }
    const id = String(corpo.id || ''), para = String(corpo.email || '').trim().toLowerCase();
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return resp({ ok: false, erro: 'Pagamento inválido.' }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para) || para.length > 120) return resp({ ok: false, erro: 'Digite o e-mail da conta (o do Google que a pessoa usa para entrar).' }, 400);
    if (para === ADMIN || EMAIL_EQUIPE.test(para)) return resp({ ok: false, erro: 'Essa conta não recebe pagamento. Use o e-mail do dono da loja.' }, 400);
    const orf = await fb.get('pagamentosSemConta/' + encodeURIComponent(id));
    if (!orf) return resp({ ok: false, erro: 'Esse pagamento já foi vinculado ou não existe mais.' }, 404);
    const conta = await fb.get('contas/' + encodeURIComponent(para));
    if (!conta) return resp({ ok: false, erro: 'Não existe conta com o e-mail ' + para + ' no Ligeiro. Confira: é o e-mail do Google que a pessoa usa para entrar.' }, 404);
    /* o cliente do Asaas passa a ter o e-mail da conta: esta e as proximas mensalidades caem certo sozinhas */
    if (!ID_ASAAS.test(String(orf.clienteAsaas || ''))) return resp({ ok: false, erro: 'Esse pagamento está sem o cadastro do Asaas. Confira no Asaas.' }, 409);
    await asaas(env, '/customers/' + encodeURIComponent(orf.clienteAsaas), 'POST', { email: para });
    /* pentest 27/11/2026: fica o registro de quem vinculou o que a qual conta (antes o pagamento saia da lista e nao sobrava
       rastro nenhum). E a conta que ainda nao tem cadastro no Asaas passa a ter este (ver processarPagamento) */
    await fb.merge('vinculos/' + encodeURIComponent(id), { id: id, de: String(orf.email || ''), para: para, clienteAsaas: String(orf.clienteAsaas), nome: String(orf.nome || ''), valor: Number(orf.valor) || 0, por: email, em: new Date().toISOString() });
    if (!conta.clienteAsaas) await fb.mergeCampos('contas/' + encodeURIComponent(para), { clienteAsaas: String(orf.clienteAsaas) });
    let res = null;
    for (let vez = 0; ; vez++) {
      try { res = await processarPagamento(env, { id: id, customer: orf.clienteAsaas }); break; } catch (e) { if (e && e.conflito && vez < 3) continue; throw e; }
    }
    const r = await res.json().catch(() => ({}));
    if (r && r.ok && !r.ignorado) {
      await fb.apagar('pagamentosSemConta/' + encodeURIComponent(id));
      return resp({ ok: true, email: para, pagoAte: r.pagoAte || '', repetido: !!r.repetido, devolvido: !!r.devolvido });
    }
    if (r && r.repetido) { await fb.apagar('pagamentosSemConta/' + encodeURIComponent(id)); return resp({ ok: true, email: para, repetido: true }); }
    return resp({ ok: false, erro: 'O e-mail foi trocado no Asaas, mas o pagamento não liberou dias (' + String((r && (r.ignorado || r.erro)) || 'motivo desconhecido') + '). Confira no Asaas.' }, 409);
  } catch (e) {
    console.error('admin', e && e.message || e);
    return resp({ ok: false, erro: 'Não deu agora. Tente de novo em instantes.' }, 500);
  }
}

/* GET /saude: a configuracao do mensageiro, so em sim ou nao (nenhum segredo sai daqui). Para conferir antes de lancar */
async function saude(env) {
  /* tem chave Pix ativa no Asaas? (sem ela, o QR do Pix vale so ate o fim do dia). Uma pergunta ao Asaas a cada 10 minutos */
  let chavePix = null;
  if (env.ASAAS_KEY) {
    if (MEM.pix && Date.now() - MEM.pix.em < 10 * 60 * 1000) chavePix = MEM.pix.tem;
    else {
      try { const l = await asaas(env, '/pix/addressKeys?status=ACTIVE&limit=1'); chavePix = !!(l && (Number(l.totalCount) > 0 || (Array.isArray(l.data) && l.data.length))); } catch (_) { chavePix = null; }
      MEM.pix = { em: Date.now(), tem: chavePix };
    }
  }
  /* o aviso do Asaas (webhook) que libera a loja quando o pagamento entra: esta ligado, sem a fila parada e com os eventos
     de pagamento? (16/11/2026; o Asaas para a fila sozinho quando o aviso falha varias vezes). Uma pergunta a cada 10 minutos.
     So a situacao sai daqui; o endereco e o e-mail do aviso nao */
  let aviso = null;
  if (env.ASAAS_KEY) {
    if (MEM.aviso && Date.now() - MEM.aviso.em < 10 * 60 * 1000) aviso = MEM.aviso.como;
    else {
      try { aviso = (await lerAviso(env)).como; } catch (_) { aviso = null; }
      MEM.aviso = { em: Date.now(), como: aviso };
    }
  }
  const pr = lerPlanos(env)[PLANO] || {};
  /* a conta do Asaas esta aprovada (so conta aprovada recebe tudo, cartao inclusive)? E quantos links de assinatura de
     preco antigo ainda estao ligados la (o painel nao usa mais link; ligado, alguem ainda paga o preco velho por ele)?
     Uma pergunta de cada a cada 10 minutos */
  let contaAprovada = null, linksForaDoPreco = null, linksLigados = null;
  if (env.ASAAS_KEY) {
    if (MEM.conta && Date.now() - MEM.conta.em < 10 * 60 * 1000) { contaAprovada = MEM.conta.aprovada; linksForaDoPreco = MEM.conta.links; linksLigados = MEM.conta.ligados; }
    else {
      try { const c = await asaas(env, '/myAccount/status/'); contaAprovada = c && typeof c.general === 'string' ? c.general === 'APPROVED' : null; } catch (_) { contaAprovada = null; }
      try {
        const l = await asaas(env, '/paymentLinks?active=true&limit=100');
        const certos = [Number(pr.mensal) || 0, Number(pr.anual) || 0];
        linksLigados = (l && Array.isArray(l.data) ? l.data : []).filter((x) => x && x.active === true && x.deleted !== true).length;
        linksForaDoPreco = (l && Array.isArray(l.data) ? l.data : [])
          .filter((x) => x && x.active === true && x.deleted !== true && x.chargeType === 'RECURRENT' && certos.indexOf(Math.round(Number(x.value || 0) * 100)) < 0).length;
      } catch (_) { linksForaDoPreco = null; linksLigados = null; }
      MEM.conta = { em: Date.now(), aprovada: contaAprovada, links: linksForaDoPreco, ligados: linksLigados };
    }
  }
  /* a conferencia de todo dia: quando rodou e o que achou (gravado pelo Cron) */
  let conferencia = null;
  if (env.CARDAPIO) {
    if (MEM.conf && Date.now() - MEM.conf.em < 10 * 60 * 1000) conferencia = MEM.conf.r;
    else {
      const c = await kvJson(env, 'asaas:conferencia');
      conferencia = c && typeof c === 'object' ? {
        em: String(c.em || '').slice(0, 25), aviso: typeof c.aviso === 'string' ? c.aviso.slice(0, 20) : null,
        olhadas: Number(c.olhadas) || 0, achados: Number(c.achados) || 0, faturas: Number(c.faturas) || 0, cortadas: Number(c.cortadas) || 0, falhou: c.falhou === true,
      } : null;
      MEM.conf = { em: Date.now(), r: conferencia };
    }
  }
  let fundadorVagas = null;
  try { fundadorVagas = Number(env.FUNDADOR_VAGAS || 10); } catch (_) { fundadorVagas = null; }
  const corpo = {
    ok: true,
    versao: VERSAO,
    /* o que este mensageiro sabe fazer (o site pergunta antes de mostrar o Pix na tela) e os precos que ele cobra */
    recursos: ['pagar', 'conferir', 'historico', 'chamar'],
    precos: { mensal: Number(pr.mensal) || 0, anual: Number(pr.anual) || 0 },
    chavePix: chavePix,
    avisoDoAsaas: aviso,
    contaAprovada: contaAprovada,
    linksForaDoPreco: linksForaDoPreco,
    /* pentest 27/11/2026: todo link ligado (o painel nao usa nenhum). Por um link, qualquer pessoa paga digitando o e-mail de
       outra conta; o certo e 0 */
    linksLigados: linksLigados,
    conferencia: conferencia,
    planosCertos: planosCertos(env),
    fundadorVagas: fundadorVagas,
    tokenDoAviso: !!env.ASAAS_WEBHOOK,
    chaveDoAsaas: !!env.ASAAS_KEY,
    contaDoBanco: !!env.FIREBASE_SA,
    email: !!(env.EMAIL_URL && env.EMAIL_TOKEN),
    kv: !!env.CARDAPIO,
  };
  return new Response(JSON.stringify(corpo), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
}

/* ---------------- troca mensal/anual e encerramento (o dono logado pede, pelo site) ----------------
   A conta tem uma assinatura so no Asaas. Trocar entre mensal e anual muda o valor DESSA assinatura (nunca cria outra, que
   cobraria em dobro no cartao); encerrar cancela a assinatura no Asaas */
async function rotaDoDono(request, env, caminho) {
  const origem = request.headers.get('Origin') || '';
  const cors = { Vary: 'Origin', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' };
  if (ORIGENS.indexOf(origem) >= 0) cors['Access-Control-Allow-Origin'] = origem;
  const resp = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }, cors) });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return resp({ ok: false, erro: 'Use POST.' }, 405);
  if (['/plano/simular', '/plano/trocar', '/plano/encerrar', '/plano/pagar', '/plano/conferir', '/plano/historico'].indexOf(caminho) < 0) return resp({ ok: false, erro: 'Rota que não existe.' }, 404);
  try {
    const fb = await firebase(env);
    const email = await quemChamou(fb, request);
    if (!email) return resp({ ok: false, erro: 'Entre de novo na sua conta e tente outra vez.' }, 401);
    /* login da equipe (cozinha, entregador) nao mexe na assinatura */
    if (EMAIL_EQUIPE.test(email)) return resp({ ok: false, erro: 'Só o dono da conta mexe na assinatura.' }, 403);
    const corpo = await corpoCurto(request);
    if (!corpo) return resp({ ok: false, erro: 'Pedido grande demais.' }, 413);
    /* so leitura: fica fora da fila do "um por vez" (olhar os pagamentos nunca atrasa o Assinar) */
    if (caminho === '/plano/historico') { const r = await historicoDePagamentos(env, email); return resp(r.corpo, r.status); }
    /* pentest 27/11/2026: simular, trocar e encerrar nao tinham limite (cada um e uma pergunta ao Asaas e leituras no banco;
       quem tem uma conta gratis gastava a cota de todos). 40 pedidos por conta a cada 10 minutos sobram para o uso normal */
    if (!(await folego('plano:' + email, 40, 10 * 60 * 1000))) return resp({ ok: false, erro: 'Muitos pedidos seguidos. Espere uns minutos e tente de novo.' }, 429);
    if (!(await pegarVez(email))) return resp({ ok: false, erro: 'Um instante: o pedido anterior ainda está terminando.' }, 429);
    try {
      const conta = await fb.get('contas/' + encodeURIComponent(email));
      if (!conta || !conta.plano) return resp({ ok: false, erro: 'Não achamos a sua conta. Entre de novo.' }, 404);
      if (caminho === '/plano/encerrar') { const r = await encerrarAssinatura(env, fb, email, conta); return resp(r.corpo, r.status); }
      if (caminho === '/plano/pagar') { const r = await pagarPlano(env, fb, email, conta, corpo); return resp(r.corpo, r.status); }
      if (caminho === '/plano/conferir') { const r = await conferirPagamento(env, fb, email, conta, corpo); return resp(r.corpo, r.status); }
      /* um plano so: quem pede outro (2 ou 3 lojas) ouve o caminho, outra conta */
      if (corpo.planoId && corpo.planoId !== PLANO) return resp({ ok: false, erro: 'Cada conta tem uma loja. Para outra loja, entre com outro e-mail e crie a loja por lá.' }, 400);
      const d = await decidirTroca(env, email, conta, String(corpo.tipo || ''));
      if (d.erro) return resp({ ok: false, erro: d.erro }, d.status || 400);
      if (caminho === '/plano/simular') return resp(Object.assign({ ok: true }, resumoDaTroca(d)));
      const r = await executarTroca(env, fb, email, conta, d);
      return resp(r.corpo, r.status);
    } finally { await soltarVez(email); }
  } catch (e) {
    console.error('plano', e && e.message || e);
    return resp({ ok: false, erro: 'Não deu agora. Tente de novo em instantes.' }, 500);
  }
}

/* ---------------- pagar sem sair do painel (15/11/2026) ----------------
   Antes o dono caia num link do Asaas e digitava nome, CPF, telefone e o e-mail, que tinha de ser o mesmo do login (com
   outro, o dinheiro entrava e a loja nao liberava). A unica cliente de verdade nao passou dessa tela. Agora o mensageiro
   cria o cliente e a assinatura pela API, ja com o e-mail da conta, e devolve:
     pix     o copia e cola da cobranca (o painel desenha o QR), quando a forma e Pix
     fatura  o endereco da fatura no Asaas (e nela que o dono digita o cartao; a mensalidade passa a cair sozinha)
   O resto e o caminho de sempre: o aviso de pagamento acha a conta pelo e-mail do cliente, soma os dias e adota a
   assinatura. Nada aqui libera dia nenhum.
   Uma assinatura so por conta: a que a conta ja tem (paga, ou so com fatura) e reaproveitada, e uma solta do mesmo
   cliente (pedido que caiu no meio) tambem; so nasce outra quando nao ha nenhuma. O Asaas so cobra quem tem CPF ou CNPJ:
   e a unica coisa que o dono digita, e so na primeira vez. */
const FATURA_OK = /^https:\/\/(www\.)?asaas\.com\/[A-Za-z0-9/_-]{1,200}$/;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function cobrancasAbertas(env, subId) {
  const l = await asaas(env, '/subscriptions/' + encodeURIComponent(subId) + '/payments?limit=100');
  return (l && Array.isArray(l.data) ? l.data : [])
    .filter((c) => c && c.id && c.deleted !== true && (c.status === 'PENDING' || c.status === 'OVERDUE'))
    .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
}
/* no maximo 12 pedidos de cobranca por conta a cada 10 minutos (cada um sao varias perguntas ao Asaas) */
async function folegoDoPagar(email) { return folego('pagar:' + email, 12, 10 * 60 * 1000); }
/* pentest 17/11/2026: cobranca desta assinatura que ja foi paga e ainda nao entrou na conta (o aviso do Asaas atrasou)
   entra agora, pelo caminho de sempre (o do aviso, que nao soma duas vezes). Devolve true se algum pagamento entrou.
   Chamada antes de apagar uma assinatura: o dono pagava o Pix, o celular recarregava a pagina no app do banco, ele tocava
   Pagar de novo e a assinatura que acabou de ser paga era apagada (o Cron so le as assinaturas anotadas, entao o
   pagamento sumia) e nascia outra com fatura vencendo hoje (ele pagaria duas vezes) */
async function entrarPagasDaAssinatura(env, conta, subId) {
  const feitos = Array.isArray(conta.pagamentos) ? conta.pagamentos.map(String) : [];
  /* 400 dias: a cobranca que venceu ha meses e foi paga agora (a loja ficou parada e o dono pagou a fatura velha) tambem entra */
  const desde = diaDeBrasilia(new Date(Date.now() - 400 * 864e5));
  const l = await asaas(env, '/payments?subscription=' + encodeURIComponent(subId) + '&dueDate%5Bge%5D=' + desde + '&limit=100').catch((e) => { if (e && e.status === 404) return null; throw e; });
  const pagas = (l && Array.isArray(l.data) ? l.data : []).filter((x) => x && x.deleted !== true && ID_ASAAS.test(String(x.id || ''))
    && ID_ASAAS.test(String(x.customer || '')) && PAGOS.indexOf(String(x.status || '')) >= 0 && feitos.indexOf(String(x.id)) < 0);
  let entrou = false;
  for (const x of pagas) {
    let res = null;
    for (let vez = 0; ; vez++) {
      try { res = await processarPagamento(env, { id: String(x.id), customer: String(x.customer) }); break; } catch (e) { if (e && e.conflito && vez < 3) continue; throw e; }
    }
    const j = await res.json().catch(() => ({}));
    if (j && j.ok && (!j.ignorado || j.repetido) && !j.devolvido) entrou = true;
  }
  return entrou;
}
async function pagarPlano(env, fb, email, conta, corpo) {
  const erro = (status, texto, extra) => ({ status: status, corpo: Object.assign({ ok: false, erro: texto }, extra || {}) });
  const p = conta.plano || {};
  if (email === ADMIN) return erro(400, 'A conta do Ligeiro não tem assinatura para pagar.');
  if (p.status === 'pausado') return erro(409, 'Sua conta está pausada. Fale com o Ligeiro.');
  if (p.status === 'cancelado') return erro(409, 'Sua assinatura está encerrada. Toque em Reativar, em Minha conta, e pague por lá.');
  /* pentest 27/11/2026: o limite vem antes de tudo (com o segredo PRECOS torto, cada toque mandava um e-mail ao admin, sem
     limite) e vale entre as copias do mensageiro */
  if (!(await folegoDoPagar(email))) return erro(429, 'Muitas tentativas seguidas. Espere uns minutos e toque de novo.');
  /* e-mail que o caminho do aviso nao aceita (letra ou sinal fora do comum): antes a cobranca nascia, o dono pagava e os
     dias nunca entravam, nem pelo Vincular */
  if (!EMAIL_OK.test(email)) return erro(400, 'O banco não aceita o formato do e-mail desta conta. Fale com o Ligeiro pelo WhatsApp.');
  if (!planosCertos(env)) {
    if (umaVezPorHora('avisoPrecos')) await avisarAdmin(env, 'Segredo PRECOS errado', 'O segredo PRECOS do ligeiro-asaas está errado e a conta ' + email + ' não conseguiu gerar a cobrança. Apague o segredo ou corrija para: ' + JSON.stringify(PRECOS_PADRAO));
    return erro(500, 'Não deu agora. Tente de novo em instantes.');
  }
  const planos = lerPlanos(env);
  const forma = corpo.forma === 'cartao' ? 'cartao' : 'pix';
  const caminho = 'contas/' + encodeURIComponent(email);
  const agoraMs = Date.now();
  const agora = new Date(agoraMs).toISOString();
  let antigas = Array.isArray(conta.assinaturasAntigas) ? conta.assinaturasAntigas.map(String) : [];
  const extras = Array.isArray(conta.assinaturasExtras) ? conta.assinaturasExtras.map(String) : [];
  const daConta = String(conta.assinaturaAsaas || '');
  /* pentest 27/11/2026: o cliente do Asaas desta conta (anotado na primeira vez que o Pagar acha ou cria). Ver processarPagamento */
  const clienteDaConta = ID_ASAAS.test(String(conta.clienteAsaas || '')) ? String(conta.clienteAsaas) : '';
  const campos = {};
  const lerSub = (id) => asaas(env, '/subscriptions/' + encodeURIComponent(id)).catch((e) => { if (e && e.status === 404) return null; throw e; });
  const estaViva = (a) => !!a && a.deleted !== true && String(a.status || 'ACTIVE') === 'ACTIVE';
  const pagoAteMs = Date.parse(p.pagoAte || '') || 0;
  /* pentest 17/11/2026: pagamento desta assinatura que o aviso ainda nao entregou entra agora e a resposta e "pago" (nada e
     apagado nem criado). O que ja mudou neste pedido (assinatura apagada mais acima) fica gravado antes: o caminho do aviso
     le a conta do banco */
  const entrouAgora = async (sid) => {
    if (Object.keys(campos).length) await fb.mergeCampos(caminho, Object.assign({}, campos, { atualizadoEm: agora }));
    if (!(await entrarPagasDaAssinatura(env, conta, sid))) return null;
    const depois = (await fb.get(caminho)) || {};
    return { status: 200, corpo: { ok: true, pago: true, emDia: true, pagoAte: (depois.plano || {}).pagoAte || '' } };
  };

  /* A cobranca aberta da assinatura (ou null), com ela no plano, no preco e na forma pedidos.
     "paga" = a assinatura da conta, que ja pagou alguma vez: e a mesma para sempre. O ciclo dela so muda pelo
     /plano/trocar, o valor so desce (preco que baixou vale para quem ja assina; preco que subiu, nao) e a forma muda
     nela mesma; se o Asaas recusar a mudanca, o pagamento segue pela fatura que ja existe.
     A que nunca pagou (so tem fatura) nao e mexida: se o plano, o preco ou a forma pedidos sao outros, devolve "trocar" e
     quem chamou apaga ela e cria uma nova, ja certa (criar e apagar sao os pedidos mais simples do Asaas; mexer numa
     assinatura com fatura aberta e onde mora a surpresa) */
  let tipo = corpo.tipo === 'anual' || corpo.tipo === 'mensal' ? corpo.tipo : (p.tipo === 'anual' ? 'anual' : 'mensal');
  async function acertar(a, paga) {
    const ciclo = a.cycle === 'YEARLY' ? 'anual' : 'mensal';
    if (paga) tipo = ciclo;
    const preco = precoDe(planos, tipo, p.fundador === true);
    if (!(preco > 0)) return { erro: erro(400, 'Esse plano não está à venda.') };
    const valorAtual = Math.round(Number(a.value || 0) * 100);
    /* cartao: a assinatura vira de cartao (a fatura pede o cartao e as proximas caem sozinhas). Pix: a de cartao volta a
       aceitar Pix e boleto; as outras ficam como estao */
    const formaAtual = String(a.billingType || 'UNDEFINED');
    const formaNova = forma === 'cartao' ? 'CREDIT_CARD' : (formaAtual === 'CREDIT_CARD' ? 'UNDEFINED' : formaAtual);
    if (!paga && (valorAtual !== preco || ciclo !== tipo || formaNova !== formaAtual)) return { trocar: true };
    const muda = {};
    if (paga && valorAtual > preco) muda.value = preco / 100;
    if (formaNova !== formaAtual) muda.billingType = formaNova;
    if (Object.keys(muda).length) {
      await asaas(env, '/subscriptions/' + encodeURIComponent(a.id), 'PUT', Object.assign(muda, { updatePendingPayments: true }))
        .catch((e) => console.error('acertar a assinatura paga', e && e.message || e));
    }
    const abertas = await cobrancasAbertas(env, a.id);
    return { cobranca: abertas[0] || null };
  }

  let subId = '', cobranca = null, paga = false;
  /* 1. a assinatura que a conta ja tem (a paga primeiro; depois a que so tem fatura) */
  for (const id of [daConta, String(conta.assinaturaPendente || '')]) {
    if (!id || cobranca || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) continue;
    const a = await lerSub(id);
    const ehPaga = id === daConta;
    /* fatura de outro pagador que ficou anotada como a pendente (antes de 27/11): nao e desta conta. So esquece, sem
       pagar nem apagar a assinatura dos outros */
    if (estaViva(a) && !ehPaga && clienteDaConta && a.customer && String(a.customer) !== clienteDaConta) { campos.assinaturaPendente = ''; continue; }
    if (estaViva(a)) {
      const r = await acertar(a, ehPaga);
      if (r.erro) return r.erro;
      if (r.cobranca) { subId = id; cobranca = r.cobranca; paga = ehPaga; break; }
      /* sem nada em aberto: pode ser porque acabou de ser paga (o aviso atrasou). Entra agora, e nada e apagado */
      const ja = await entrouAgora(id);
      if (ja) return ja;
      /* viva, em dia e sem nada em aberto: nao ha o que pagar agora (a proxima fatura aparece perto do vencimento) */
      if (!r.trocar && ehPaga && pagoAteMs > agoraMs) return { status: 200, corpo: { ok: true, emDia: true, pagoAte: p.pagoAte || '' } };
      /* a que nunca pagou e esta em outro plano, preco ou forma; ou viva, sem cobranca nenhuma e a conta sem dias: nao
         serve. Sai do Asaas e da conta, e nasce outra (so segue se o Asaas apagou mesmo: duas vivas cobrariam em dobro) */
      if (!(await apagarAssinatura(env, id))) return erro(502, 'Não deu para atualizar a cobrança agora. Tente de novo em instantes.');
    }
    antigas = juntar(antigas, id);
    campos.assinaturasAntigas = antigas;
    if (ehPaga) campos.assinaturaAsaas = ''; else campos.assinaturaPendente = '';
  }

  if (!cobranca) {
    /* 2. o cliente no Asaas, pelo e-mail da conta (o CPF ou CNPJ e pedido uma vez; depois o Asaas lembra) */
    const cli = await clienteDoServico(env, email, textoLimpo(conta.nome || corpo.nome, 80), '', corpo.documento, true, clienteDaConta);
    if (cli.erro) return erro(400, cli.erro);
    if (cli.precisaDocumento) return { status: 200, corpo: { ok: false, precisaDocumento: true, erro: 'Para gerar a cobrança, o banco pede o CPF ou o CNPJ de quem paga. É só na primeira vez.' } };
    if (ID_ASAAS.test(String(cli.id || '')) && cli.id !== clienteDaConta) campos.clienteAsaas = cli.id;
    /* 3. uma assinatura viva desse cliente que a conta nao conhece (o pedido anterior caiu no meio, ou o aviso da fatura
       nao chegou): usa ela. Senao cada toque criava mais uma, e todas mandariam fatura por e-mail todo mes */
    const dele = await asaas(env, '/subscriptions?customer=' + encodeURIComponent(cli.id) + '&limit=20').catch(() => null);
    const soltas = (dele && Array.isArray(dele.data) ? dele.data : [])
      .filter((a) => estaViva(a) && a.id && /^[A-Za-z0-9_-]{1,80}$/.test(String(a.id)) && String(a.customer || cli.id) === cli.id && antigas.indexOf(String(a.id)) < 0 && extras.indexOf(String(a.id)) < 0)
      .sort((a, b) => String(b.dateCreated || '').localeCompare(String(a.dateCreated || ''))).slice(0, 3);
    for (const a of soltas) {
      const r = await acertar(a, false);
      if (r.erro) return r.erro;
      if (r.cobranca) { subId = String(a.id); cobranca = r.cobranca; break; }
      /* solta e fora do pedido (outro plano, preco antigo, outra forma) ou sem cobranca: sai, para nao sobrar assinatura
         viva mandando fatura todo mes */
      const jaSolta = await entrouAgora(String(a.id));
      if (jaSolta) return jaSolta;
      if (await apagarAssinatura(env, String(a.id))) { antigas = juntar(antigas, String(a.id)); campos.assinaturasAntigas = antigas; }
    }
    /* 4. nenhuma: nasce a assinatura. A primeira cobranca vence quando acabam os dias que a conta ja tem (o gratis ou o
       que ja pagou), ou hoje: quem assina no meio do teste nao recebe "venceu" no dia seguinte, e o vencimento de todo mes
       cai junto com o dia em que os dias pagos acabam */
    if (!cobranca) {
      const preco = precoDe(planos, tipo, p.fundador === true);
      if (!(preco > 0)) return erro(400, 'Esse plano não está à venda.');
      const inicio = p.desde ? Date.parse(p.desde) : NaN;
      const fimGratis = isFinite(inicio) ? inicio + DIAS_GRATIS * 864e5 : 0;
      const cobertoAte = Math.max(agoraMs, fimGratis, pagoAteMs);
      if (cobertoAte - agoraMs > 40 * 864e5) return { status: 200, corpo: { ok: true, emDia: true, pagoAte: p.pagoAte || '' } };
      const nova = await asaas(env, '/subscriptions', 'POST', {
        customer: cli.id, billingType: forma === 'cartao' ? 'CREDIT_CARD' : 'UNDEFINED', value: preco / 100,
        nextDueDate: diaDeBrasilia(new Date(cobertoAte)), cycle: tipo === 'anual' ? 'YEARLY' : 'MONTHLY',
        description: 'Ligeiro: assinatura ' + (tipo === 'anual' ? 'anual' : 'mensal'), externalReference: 'plano',
      });
      if (!nova || !/^[A-Za-z0-9_-]{1,80}$/.test(String(nova.id || ''))) return erro(502, 'Não deu para gerar a cobrança agora. Tente de novo em instantes.');
      subId = String(nova.id);
      /* ja fica na conta (o aviso da fatura faz o mesmo, mas pode demorar: um segundo toque criaria outra assinatura) */
      await fb.mergeCampos(caminho, Object.assign({}, campos, { assinaturaPendente: subId, 'plano.tipo': tipo, atualizadoEm: agora }));
      /* o Asaas gera a primeira cobranca na hora; se ela ainda nao apareceu, espera um instante */
      for (let vez = 0; vez < 4 && !cobranca; vez++) {
        if (vez) await esperar(env.SEM_ESPERA ? 0 : 600);
        cobranca = (await cobrancasAbertas(env, subId))[0] || null;
      }
      if (!cobranca) return erro(503, 'A cobrança está sendo gerada. Toque de novo em alguns segundos.');
    }
  }

  /* o Pix copia e cola da cobranca (sem ele, o painel mostra o botao da fatura, que tambem tem o Pix) */
  let pix = null;
  if (forma === 'pix') {
    const q = await asaas(env, '/payments/' + encodeURIComponent(cobranca.id) + '/pixQrCode').catch((e) => { console.error('pix da cobranca', e && e.message || e); return null; });
    if (q && typeof q.payload === 'string' && /^[\x20-\x7E]{30,1024}$/.test(q.payload)) pix = { codigo: q.payload, vence: String(q.expirationDate || '').slice(0, 25) };
  }
  const centavos = Math.round(Number(cobranca.value || 0) * 100);
  const vencimento = /^\d{4}-\d{2}-\d{2}$/.test(String(cobranca.dueDate || '')) ? String(cobranca.dueDate) : '';
  const url = FATURA_OK.test(String(cobranca.invoiceUrl || '')) ? String(cobranca.invoiceUrl) : '';
  /* a fatura fica anotada na conta, no mesmo formato do aviso do Asaas (o painel mostra o valor e quando vence) */
  const velha = conta.faturaAsaas && conta.faturaAsaas.id === cobranca.id ? conta.faturaAsaas : null;
  const fatura = {
    id: String(cobranca.id), valor: centavos, vencimento: vencimento, url: url, status: String(cobranca.status || 'PENDING'),
    forma: String(forma === 'cartao' ? 'CREDIT_CARD' : (cobranca.billingType === 'CREDIT_CARD' ? 'UNDEFINED' : cobranca.billingType || 'UNDEFINED')).slice(0, 20),
    assinatura: subId, em: agora,
  };
  if (velha && Array.isArray(velha.lembretes)) fatura.lembretes = velha.lembretes;
  Object.assign(campos, { faturaAsaas: fatura, atualizadoEm: agora });
  if (!paga) { campos.assinaturaPendente = subId; campos['plano.tipo'] = tipo; }
  await fb.mergeCampos(caminho, campos);
  return { status: 200, corpo: { ok: true, cobranca: String(cobranca.id), valor: centavos, vencimento: vencimento, tipo: tipo, forma: forma, pix: pix, fatura: url } };
}

/* "Ja paguei": o dono nao espera o aviso do Asaas. A cobranca e lida no Asaas e, se entrou, passa pelo mesmo caminho do
   aviso (que nao soma duas vezes). So a cobranca do proprio dono: o cliente dela tem o e-mail de quem chamou */
async function conferirPagamento(env, fb, email, conta, corpo) {
  const id = String(corpo.cobranca || (conta.faturaAsaas && conta.faturaAsaas.id) || '');
  const p = conta.plano || {};
  const nao = { status: 200, corpo: { ok: true, pago: false } };
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return nao;
  /* o aviso ja processou: a conta diz que sim sem perguntar nada ao Asaas */
  if (Array.isArray(conta.pagamentos) && conta.pagamentos.indexOf(id) >= 0) return { status: 200, corpo: { ok: true, pago: true, pagoAte: p.pagoAte || '' } };
  if (!(await folegoDoPagar(email))) return { status: 429, corpo: { ok: false, erro: 'Muitas tentativas seguidas. Espere uns minutos e toque de novo.' } };
  const real = await asaas(env, '/payments/' + encodeURIComponent(id)).catch((e) => { if (e && e.status === 404) return null; throw e; });
  if (!real || !real.customer || String(real.id || '') !== id) return nao;
  const cliente = await lerCliente(env, real.customer);
  /* cobranca de outra conta responde igual a cobranca que nao existe (nao da para descobrir cobranca alheia por aqui) */
  if (!cliente || String(cliente.email || '').trim().toLowerCase() !== email) return nao;
  if (['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].indexOf(String(real.status || '')) < 0) {
    /* 17/11/2026: a cobranca da tela nao foi paga, mas o dono pode ter pago outra (um Pix velho guardado no app do banco, de
       antes de trocar a forma ou o plano). Qualquer cobranca de assinatura paga com o e-mail dele e que ainda nao entrou
       entra agora, pelo caminho do aviso (que nao soma duas vezes) */
    const cl = await asaas(env, '/customers?email=' + encodeURIComponent(email) + '&limit=10').catch(() => null);
    const deles = (cl && Array.isArray(cl.data) ? cl.data : []).filter((x) => x && ID_ASAAS.test(String(x.id || '')) && String(x.email || '').trim().toLowerCase() === email).slice(0, 3);
    const feitos = Array.isArray(conta.pagamentos) ? conta.pagamentos.map(String) : [];
    const desde = diaDeBrasilia(new Date(Date.now() - 400 * 864e5));
    let entrou = false;
    for (const cli of deles) {
      const l = await asaas(env, '/payments?customer=' + encodeURIComponent(cli.id) + '&dueDate%5Bge%5D=' + desde + '&limit=100').catch(() => null);
      const pagas = (l && Array.isArray(l.data) ? l.data : []).filter((x) => x && x.subscription && x.deleted !== true && ID_ASAAS.test(String(x.id || ''))
        && !/^srv:/.test(String(x.externalReference || '')) && PAGOS.indexOf(String(x.status || '')) >= 0 && feitos.indexOf(String(x.id)) < 0);
      for (const x of pagas) {
        let res2 = null;
        for (let vez = 0; ; vez++) {
          try { res2 = await processarPagamento(env, { id: String(x.id), customer: String(x.customer || cli.id) }); break; } catch (e) { if (e && e.conflito && vez < 3) continue; throw e; }
        }
        const j2 = await res2.json().catch(() => ({}));
        if (j2 && j2.ok && (!j2.ignorado || j2.repetido) && !j2.devolvido) entrou = true;
      }
    }
    if (!entrou) return nao;
    const depois = (await fb.get('contas/' + encodeURIComponent(email))) || {};
    return { status: 200, corpo: { ok: true, pago: true, pagoAte: (depois.plano || {}).pagoAte || '' } };
  }
  let res = null;
  for (let vez = 0; ; vez++) {
    try { res = await processarPagamento(env, { id: id, customer: String(real.customer) }); break; } catch (e) { if (e && e.conflito && vez < 3) continue; throw e; }
  }
  const r = await res.json().catch(() => ({}));
  if (!r || !r.ok || (r.ignorado && !r.repetido)) return { status: 200, corpo: { ok: true, pago: false, esperando: true } };
  const depois = (await fb.get('contas/' + encodeURIComponent(email))) || {};
  return { status: 200, corpo: { ok: true, pago: true, pagoAte: (depois.plano || {}).pagoAte || r.pagoAte || '' } };
}

/* ---------------- os pagamentos da assinatura, em Minha conta (15/11/2026) ----------------
   O dono ve o que ja pagou: o dia, o valor, a forma e o comprovante do Asaas. Vem do Asaas na hora (nada novo no banco),
   e so dos clientes do Asaas que tem o e-mail de quem chamou (o e-mail e o do login conferido pelo Google). A fatura em
   aberto nao entra (ela aparece em cima, com o botao de pagar), nem a compra da Loja do Ligeiro (tem a lista dela).
   Fica guardado 1 minuto por conta: abrir e fechar a janela nao vira uma fila de perguntas ao Asaas */
const SITUACAO_DO_PAGAMENTO = {
  CONFIRMED: 'pago', RECEIVED: 'pago', RECEIVED_IN_CASH: 'pago',
  REFUNDED: 'devolvido', REFUND_REQUESTED: 'devolvido', REFUND_IN_PROGRESS: 'devolvido',
  CHARGEBACK_REQUESTED: 'contestado', CHARGEBACK_DISPUTE: 'contestado', AWAITING_CHARGEBACK_REVERSAL: 'contestado',
};
async function historicoDePagamentos(env, email) {
  if (email === ADMIN) return { status: 200, corpo: { ok: true, pagamentos: [] } };
  const agora = Date.now();
  const guardado = MEM.hist[email];
  if (guardado && agora - guardado.em < 60 * 1000) return { status: 200, corpo: { ok: true, pagamentos: guardado.lista } };
  const lista = await asaas(env, '/customers?email=' + encodeURIComponent(email) + '&limit=10');
  const deles = (lista && Array.isArray(lista.data) ? lista.data : [])
    .filter((c) => c && /^[A-Za-z0-9_-]{1,80}$/.test(String(c.id || '')) && String(c.email || '').trim().toLowerCase() === email).slice(0, 3);
  const linhas = [];
  for (const c of deles) {
    const l = await asaas(env, '/payments?customer=' + encodeURIComponent(c.id) + '&limit=50');
    (l && Array.isArray(l.data) ? l.data : []).forEach((pg) => {
      const situacao = pg ? SITUACAO_DO_PAGAMENTO[String(pg.status || '')] : '';
      if (!situacao || pg.deleted === true || !/^[A-Za-z0-9_-]{1,80}$/.test(String(pg.id || ''))) return;
      /* so o que e desse cliente (o Asaas ja filtra; a conferencia e a rede) e so a assinatura */
      if (String(pg.customer || '') !== String(c.id) || /^srv:/.test(String(pg.externalReference || ''))) return;
      const dia = [pg.clientPaymentDate, pg.paymentDate, pg.confirmedDate, pg.dueDate].map((d) => String(d || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))[0] || '';
      const forma = { PIX: 'pix', CREDIT_CARD: 'cartao', DEBIT_CARD: 'cartao', BOLETO: 'boleto' }[String(pg.billingType || '')] || '';
      /* o comprovante (ou a fatura, que tambem mostra o pagamento): so endereco do Asaas */
      const recibo = [pg.transactionReceiptUrl, pg.invoiceUrl].map((u) => String(u || '')).filter((u) => FATURA_OK.test(u))[0] || '';
      linhas.push({ id: String(pg.id), dia: dia, valor: Math.round(Number(pg.value || 0) * 100), forma: forma, situacao: situacao, recibo: recibo });
    });
  }
  linhas.sort((a, b) => b.dia.localeCompare(a.dia) || b.id.localeCompare(a.id));
  const curta = linhas.slice(0, 24);
  if (Object.keys(MEM.hist).length > 500) MEM.hist = {};
  MEM.hist[email] = { em: agora, lista: curta };
  return { status: 200, corpo: { ok: true, pagamentos: curta } };
}

/* ---------------- a vigia do aviso e a conferencia de todo dia (15/11/2026) ----------------
   Tudo o que libera a loja sozinho depende do aviso (webhook) do Asaas. Se ele falha varias vezes, o Asaas para a fila e
   nao conta para ninguem: a mensalidade cai no cartao e a loja aparece "vencida". Uma vez por dia, depois dos lembretes:
     1. a fila parada e religada sozinha (os avisos guardados voltam a chegar) e o admin recebe um e-mail; aviso desligado,
        sem os eventos de pagamento ou apagado nao da para consertar daqui: o admin recebe o e-mail com o que fazer;
     2. as contas com fatura em aberto, ou com os dias pagos acabando (de 12 dias atras a 2 dias a frente), tem as
        cobrancas da assinatura lidas no Asaas: a que foi paga e nao entrou passa pelo caminho de sempre (o do aviso, que
        nao soma duas vezes), e a fatura do mes que nao foi anotada passa a aparecer no painel.
   No maximo CONFERIR_POR_DIA contas por dia (o plano gratis da Cloudflare limita os pedidos de cada execucao); com mais
   contas na fila, ela roda: cada dia comeca de onde o outro parou, e o que ficou de fora aparece em "cortadas" */
const PAGOS = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'];
const ESTORNADAS = ['REFUNDED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'];
const CONFERIR_POR_DIA = 8;
const ID_ASAAS = /^[A-Za-z0-9_-]{1,80}$/;
async function lerAviso(env) {
  const l = await asaas(env, '/webhooks?limit=50');
  const meus = (l && Array.isArray(l.data) ? l.data : []).filter((w) => w && /ligeiro-asaas/.test(String(w.url || '')));
  const bom = meus.find((w) => w.enabled === true && w.interrupted !== true && Array.isArray(w.events) && w.events.indexOf('PAYMENT_RECEIVED') >= 0 && w.events.indexOf('PAYMENT_CONFIRMED') >= 0);
  const como = bom ? 'ok' : (!meus.length ? 'nao achei' : (meus.some((w) => w.enabled === true && w.interrupted === true) ? 'parado' : (meus.some((w) => w.enabled === true) ? 'sem eventos' : 'desligado')));
  return { como: como, meus: meus };
}
async function vigiarAviso(env) {
  if (!env.ASAAS_KEY) return { aviso: null };
  const a = await lerAviso(env);
  MEM.aviso = { em: Date.now(), como: a.como };
  if (a.como === 'ok') return { aviso: 'ok' };
  if (a.como === 'parado') {
    let religados = 0;
    for (const w of a.meus) {
      if (w.enabled !== true || w.interrupted !== true || !ID_ASAAS.test(String(w.id || ''))) continue;
      const r = await asaas(env, '/webhooks/' + encodeURIComponent(w.id), 'PUT', { interrupted: false }).catch((e) => { console.error('religar o aviso', e && e.message || e); return null; });
      if (r && r.interrupted !== true) religados++;
    }
    MEM.aviso = null;
    if (religados) await avisarAdmin(env, 'Aviso do Asaas religado', 'A fila de avisos do Asaas tinha parado (o Asaas para sozinho quando o aviso falha várias vezes) e foi religada agora. Os pagamentos que ficaram guardados voltam a chegar. Se parar de novo, veja o motivo no Asaas, em Integrações > Webhooks > Logs.');
    else await avisarAdmin(env, 'Aviso do Asaas parado', 'A fila de avisos do Asaas está parada e não deu para religar daqui. Sem ela, quem paga não é liberado na hora. Religue no Asaas, em Integrações > Webhooks.');
    return { aviso: religados ? 'religado' : 'parado' };
  }
  const oQue = a.como === 'nao achei' ? 'não existe mais (foi apagado)' : (a.como === 'desligado' ? 'está desligado' : 'está sem os eventos de pagamento');
  await avisarAdmin(env, 'Aviso do Asaas com problema', 'O aviso (webhook) do Asaas ' + oQue + '. Sem ele, quem paga não é liberado na hora: só a conferência de todo dia acha o pagamento, com atraso. Acerte no Asaas, em Integrações > Webhooks: o endereço do ligeiro-asaas, ligado, com os eventos PAYMENT_CONFIRMED e PAYMENT_RECEIVED.');
  return { aviso: a.como };
}
/* as cobrancas que deram dias a conta e que o Asaas diz estornadas ou contestadas, sem o estorno anotado: passam pelo
   caminho do aviso de estorno. Devolve quantas */
async function estornosPerdidos(env, c, cobrancas) {
  const feitos = Array.isArray(c.pagamentos) ? c.pagamentos.map(String) : [];
  const jaEstornadas = (Array.isArray(c.estornos) ? c.estornos : []).concat(Array.isArray(c.estornosAutomaticos) ? c.estornosAutomaticos : []).map((x) => String((x && x.id) || ''));
  let quantas = 0;
  for (const x of cobrancas) {
    if (!x || ESTORNADAS.indexOf(String(x.status || '')) < 0 || feitos.indexOf(String(x.id)) < 0 || jaEstornadas.indexOf(String(x.id)) >= 0) continue;
    const res = await pausarPorEstorno(env, { id: String(x.id), customer: String(x.customer) });
    const j = await res.json().catch(() => ({}));
    if (j && j.ok && (j.pausada || j.descontado)) quantas++;
  }
  return quantas;
}
const ESTORNOS_POR_DIA = 2;
async function conferirPerdidos(env, agora) {
  const r = { olhadas: 0, achados: 0, faturas: 0, cortadas: 0 };
  if (!env.ASAAS_KEY || !env.FIREBASE_SA) return r;
  const fb = await firebase(env);
  const agoraMs = (agora || new Date()).getTime();
  const hoje = diaDeBrasilia(new Date(agoraMs));
  const porEmail = {};
  const entra = (c) => {
    const email = String(c._id || '').toLowerCase();
    /* conta encerrada tem o caminho dela (sincronizarEncerradas); a do Ligeiro nao assina */
    if (!EMAIL_OK.test(email) || email === ADMIN || (c.plano || {}).status === 'cancelado') return;
    porEmail[email] = c;
  };
  /* fatura em aberto que vence por agora (de 20 dias atras a 10 a frente): a mais velha que isso ninguem esta pagando */
  (await fb.consultarEm('contas', 'faturaAsaas.status', ['PENDING', 'OVERDUE'])).forEach((c) => {
    const v = String((c.faturaAsaas || {}).vencimento || '');
    const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? diasAte(hoje, v) : 0;
    if (d >= -20 && d <= 10) entra(c);
  });
  /* dias pagos acabando ou que acabaram ha pouco (a renovacao que o aviso pode ter perdido) */
  (await fb.consultarEntre('contas', 'plano.pagoAte', new Date(agoraMs - 12 * 864e5).toISOString(), new Date(agoraMs + 2 * 864e5).toISOString())).forEach(entra);
  const emails = Object.keys(porEmail).sort();
  const n = emails.length;
  const inicio = n > CONFERIR_POR_DIA ? (Math.floor(agoraMs / 864e5) * CONFERIR_POR_DIA) % n : 0;
  const daVez = n > CONFERIR_POR_DIA ? emails.concat(emails).slice(inicio, inicio + CONFERIR_POR_DIA) : emails;
  r.cortadas = n - daVez.length;
  /* 400 dias (17/11/2026, teste com milhares de sequencias): com 60, a fatura que venceu ha mais de 2 meses e foi paga agora,
     com o aviso perdido, nunca era achada */
  const desde = diaDeBrasilia(new Date(agoraMs - 400 * 864e5));
  const recuperadas = [];
  for (const email of daVez) {
    const c = porEmail[email];
    r.olhadas++;
    try {
      const feitos = Array.isArray(c.pagamentos) ? c.pagamentos.map(String) : [];
      /* 17/11/2026 (teste com milhares de sequencias): todas as cobrancas de assinatura dos clientes do Asaas com o e-mail
         da conta, e nao so as das 2 assinaturas anotadas. O Pix de uma assinatura que ja tinha sido trocada (o dono abriu o
         Pix, trocou para cartao e depois pagou o Pix velho que estava no app do banco) so entrava pelo aviso; se o aviso se
         perdesse, ninguem achava o pagamento. A cobranca avulsa e a da Loja do Ligeiro ficam com o aviso, como antes */
      const cl = await asaas(env, '/customers?email=' + encodeURIComponent(email) + '&limit=10');
      const clientesDaConta = (cl && Array.isArray(cl.data) ? cl.data : [])
        .filter((x) => x && ID_ASAAS.test(String(x.id || '')) && String(x.email || '').trim().toLowerCase() === email).slice(0, 3);
      let lidas = [];
      for (const cli of clientesDaConta) {
        const l = await asaas(env, '/payments?customer=' + encodeURIComponent(cli.id) + '&dueDate%5Bge%5D=' + desde + '&limit=100').catch((e) => { if (e && e.status === 404) return null; throw e; });
        lidas = lidas.concat((l && Array.isArray(l.data) ? l.data : []).filter((x) => x && x.subscription && !/^srv:/.test(String(x.externalReference || ''))));
      }
      /* a fatura anotada que nao veio nas listas (conta sem assinatura anotada, ou fatura mais velha): le so ela */
      const fid = String((c.faturaAsaas || {}).id || '');
      if (ID_ASAAS.test(fid) && !lidas.some((x) => x && String(x.id) === fid)) {
        const uma = await asaas(env, '/payments/' + encodeURIComponent(fid)).catch((e) => { if (e && e.status === 404) return null; throw e; });
        if (uma) lidas.push(uma);
      }
      const validas = lidas.filter((x) => x && x.deleted !== true && ID_ASAAS.test(String(x.id || '')) && ID_ASAAS.test(String(x.customer || '')));
      let entrou = false;
      for (const x of validas) {
        if (PAGOS.indexOf(String(x.status || '')) < 0 || feitos.indexOf(String(x.id)) >= 0) continue;
        let res = null;
        for (let vez = 0; ; vez++) {
          try { res = await processarPagamento(env, { id: String(x.id), customer: String(x.customer) }); break; } catch (e) { if (e && e.conflito && vez < 3) continue; throw e; }
        }
        const j = await res.json().catch(() => ({}));
        if (j && j.ok && !j.ignorado && !j.repetido && !j.devolvido) { r.achados++; entrou = true; }
      }
      /* pentest 27/11/2026: estorno ou contestacao cujo aviso se perdeu. A conferencia so procurava pagamento; um ano
         devolvido com o aviso perdido ficava com os dias para sempre. As cobrancas ja vieram nas listas acima (nenhuma
         pergunta a mais ao Asaas) */
      r.estornos = (r.estornos || 0) + await estornosPerdidos(env, c, validas);
      if (entrou) { recuperadas.push(email); continue; }
      /* a fatura do mes que o aviso nao anotou: passa a aparecer no painel (e a receber os lembretes) */
      const aberta = validas.filter((x) => x.status === 'PENDING' || x.status === 'OVERDUE').sort((x, y) => String(x.dueDate || '').localeCompare(String(y.dueDate || '')))[0];
      if (aberta && !(c.faturaAsaas && c.faturaAsaas.id)) {
        const res = await anotarFatura(env, { id: String(aberta.id), customer: String(aberta.customer) }, 'PAYMENT_CREATED');
        const j = await res.json().catch(() => ({}));
        if (j && j.ok && (j.fatura === 'PENDING' || j.fatura === 'OVERDUE')) r.faturas++;
      }
    } catch (e) { r.falhas = (r.falhas || 0) + 1; console.error('conferencia de uma conta', e && e.message || e); }
  }
  /* pentest 27/11/2026: quem pagou nos ultimos 6 meses e nao entrou na conferencia de hoje (o plano anual so entrava perto
     do fim do ano): 2 contas por dia, em rodizio, so para achar estorno ou contestacao cujo aviso se perdeu. So em dia
     folgado (a conferencia dos pagamentos vem primeiro; o plano gratis da Cloudflare corta em 50 pedidos por rodada) */
  if (daVez.length < CONFERIR_POR_DIA) {
    try {
      const recentes = (await fb.consultarEntre('contas', 'plano.ultimoPagamentoEm', new Date(agoraMs - 180 * 864e5).toISOString(), new Date(agoraMs).toISOString()))
        .filter((c) => { const e = String(c._id || '').toLowerCase(); return EMAIL_OK.test(e) && e !== ADMIN && daVez.indexOf(e) < 0 && (c.plano || {}).status !== 'pausado' && Array.isArray(c.pagamentos) && c.pagamentos.length > 0; })
        .sort((a, b) => String(a._id).localeCompare(String(b._id)));
      const m = recentes.length;
      const comeco = m > ESTORNOS_POR_DIA ? (Math.floor(agoraMs / 864e5) * ESTORNOS_POR_DIA) % m : 0;
      for (const c of (m > ESTORNOS_POR_DIA ? recentes.concat(recentes).slice(comeco, comeco + ESTORNOS_POR_DIA) : recentes)) {
        const email = String(c._id).toLowerCase();
        const clientesDaConta = ID_ASAAS.test(String(c.clienteAsaas || '')) ? [{ id: String(c.clienteAsaas) }]
          : ((await asaas(env, '/customers?email=' + encodeURIComponent(email) + '&limit=10')) || {}).data || [];
        let lidas = [];
        for (const cli of clientesDaConta.filter((x) => x && ID_ASAAS.test(String(x.id || ''))).slice(0, 2)) {
          const l = await asaas(env, '/payments?customer=' + encodeURIComponent(cli.id) + '&dueDate%5Bge%5D=' + desde + '&limit=100').catch((e) => { if (e && e.status === 404) return null; throw e; });
          lidas = lidas.concat(l && Array.isArray(l.data) ? l.data : []);
        }
        r.estornos = (r.estornos || 0) + await estornosPerdidos(env, c, lidas.filter((x) => x && x.deleted !== true && ID_ASAAS.test(String(x.id || '')) && ID_ASAAS.test(String(x.customer || ''))));
      }
    } catch (e) { console.error('estornos perdidos', e && e.message || e); }
  }
  if (recuperadas.length) {
    await avisarAdmin(env, 'Pagamento recuperado pela conferência', 'A conferência de todo dia achou ' + r.achados + (r.achados === 1 ? ' pagamento' : ' pagamentos') + ' que o aviso do Asaas não entregou (' + recuperadas.join(', ') + '). Os dias já entraram e a loja foi liberada. Se acontecer de novo, abra o endereço /saude do mensageiro e veja se avisoDoAsaas está "ok".');
  }
  return r;
}
async function conferenciaDoDia(env, agora) {
  const r = { em: (agora || new Date()).toISOString(), aviso: null, olhadas: 0, achados: 0, faturas: 0, cortadas: 0, falhou: false };
  try { r.aviso = (await vigiarAviso(env)).aviso; } catch (e) { console.error('vigia do aviso', e && e.message || e); }
  try { Object.assign(r, await conferirPerdidos(env, agora)); } catch (e) { r.falhou = true; console.error('conferencia', e && e.message || e); }
  console.log('conferencia', JSON.stringify(r));
  if (env.CARDAPIO) await env.CARDAPIO.put('asaas:conferencia', JSON.stringify(r)).catch((e) => console.error('guardar a conferencia', e && e.message || e));
  MEM.conf = null;
  return r;
}

/* ---------------- lembrete do teste gratis (15/11/2026) ----------------
   Quem esta no gratis e ainda nao tocou em Assinar nao tinha fatura, entao nao recebia lembrete nenhum: o teste acabava,
   a loja parava e ninguem avisava. Uma vez por dia: "acaba em 2 dias" e "acabou" (uma vez cada, em lembretesTeste). Quem
   ja tem fatura recebe os lembretes dela, e nao estes */
async function lembrarTestes(env, agora) {
  if (!env.EMAIL_URL || !env.EMAIL_TOKEN || !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(env.EMAIL_URL).trim())) return { ok: false, motivo: 'sem EMAIL_URL ou EMAIL_TOKEN' };
  const fb = await firebase(env);
  const contas = await fb.consultarEm('contas', 'plano.status', ['teste']);
  const agoraMs = (agora || new Date()).getTime();
  const preco = precoDe(lerPlanos(env), 'mensal', false);
  let enviados = 0, falhas = 0;
  for (const c of contas) {
    const email = String(c._id || '').toLowerCase();
    const pl = c.plano || {};
    if (!EMAIL_OK.test(email) || email === ADMIN || EMAIL_EQUIPE.test(email)) continue;
    /* sem loja os dias nem comecaram; quem ja pagou segue pelos outros lembretes */
    if (!c.lojaCriadaEm || pl.ultimoPagamentoEm || pl.pagoAte) continue;
    const inicio = Date.parse(pl.desde || '');
    if (!isFinite(inicio)) continue;
    const faltam = (inicio + DIAS_GRATIS * 864e5 - agoraMs) / 864e5;
    const criada = Date.parse(c.lojaCriadaEm || '');
    const idade = isFinite(criada) ? (agoraMs - criada) / 36e5 : NaN;
    const comFatura = !!(c.assinaturaAsaas || c.assinaturaPendente || (c.faturaAsaas && c.faturaAsaas.id));
    /* faltando de 1 a 2 dias: "acaba em 2 dias"; acabou ha menos de 2 dias: "acabou" (teste antigo nao recebe nada; quem ja
       tem fatura recebe os lembretes dela). Loja criada ha 12 a 60 horas: "primeiros passos" (uma vez) */
    const qual = !comFatura && faltam > 1 && faltam <= 2 ? 'd2' : (!comFatura && faltam <= 0 && faltam > -2 ? 'fim' : (idade >= 12 && idade < 60 && faltam > 2 ? 'oi' : ''));
    if (!qual) continue;
    const ja = Array.isArray(c.lembretesTeste) ? c.lembretesTeste : [];
    if (ja.indexOf(qual) >= 0 || (qual !== 'fim' && ja.indexOf('fim') >= 0)) continue;
    let mensagem = null;
    if (qual === 'oi') {
      const slugs = await fb.query('lojas', 'donoEmail', email).catch(() => []);
      const slug = typeof slugs[0] === 'string' && /^[a-z0-9-]{2,60}$/.test(decodeURIComponent(slugs[0])) ? decodeURIComponent(slugs[0]) : '';
      if (!slug) continue;
      mensagem = mensagemDosPrimeirosPassos(c.nome, slug, preco);
    } else mensagem = mensagemDoTeste(qual, c.nome, preco, new Date(inicio + DIAS_GRATIS * 864e5));
    const ok = await mandarEmail(env, email, mensagem);
    if (!ok) { falhas++; continue; }
    await fb.merge('contas/' + encodeURIComponent(email), { lembretesTeste: ja.concat([qual]) });
    enviados++;
  }
  return { ok: true, contas: contas.length, enviados: enviados, falhas: falhas };
}
/* no dia seguinte a criacao da loja: o que falta para o primeiro pedido (3 passos, o link dela e o botao do painel) */
function mensagemDosPrimeirosPassos(nome, slug, preco) {
  const primeiro = String(nome || '').trim().split(/\s+/)[0].slice(0, 30);
  return emailMarca({
    assunto: 'Sua loja está no ar: 3 passos para o primeiro pedido', tom: 'pago', titulo: 'Sua loja no ar', sub: ['Faltam 3 passos', 'para o primeiro pedido.'],
    ola: primeiro ? 'Olá, ' + primeiro + '!' : 'Olá!',
    texto: 'A sua loja já pode receber pedidos. O link dela é este:', elo: { texto: SITE.replace('https://', '') + '/' + slug, url: SITE + '/' + slug },
    passos: [
      ['Confira os itens', 'Troque os itens de exemplo pelos seus, com preço e foto. Leva poucos minutos.'],
      ['Espalhe o link', 'Coloque na bio do Instagram, no status e na saudação do WhatsApp.'],
      ['Ligue os avisos', 'No painel, toque em Ligar avisos: o celular apita a cada pedido, mesmo com a tela apagada.'],
    ],
    botao: { texto: 'Abrir o painel', url: SITE + '/painel/' + slug }, abaixo: 'Quer que a gente monte para você? É só responder este e-mail.',
    fecho: 'Você tem ' + DIAS_GRATIS + ' dias grátis, sem cartão. Depois, ' + reaisEmail(preco) + ' por mês, sem comissão e sem fidelidade.',
  });
}
function mensagemDoTeste(qual, nome, preco, fim) {
  const dia = diaDeBrasilia(fim).split('-').reverse().slice(0, 2).join('/');
  const primeiro = String(nome || '').trim().split(/\s+/)[0].slice(0, 30);
  const m = qual === 'd2'
    ? { assunto: 'Seu teste grátis do Ligeiro acaba em 2 dias', tom: 'vence', titulo: 'Faltam 2 dias', sub: ['Para a sua loja', 'não parar.'], quando: 'Grátis até ' + dia,
        texto: 'O seu teste grátis vai até ' + dia + '. Para a loja continuar recebendo pedidos, é só assinar: você paga no Pix pelo próprio painel, em menos de um minuto, ou no cartão. Os dias grátis que faltam não se perdem.' }
    : { assunto: 'Seu teste grátis do Ligeiro acabou', tom: 'venceu', titulo: 'O teste acabou', sub: ['Sua loja volta', 'na hora em que assinar.'], quando: 'Grátis até ' + dia,
        texto: 'O seu teste grátis acabou em ' + dia + ' e o site da loja parou de aceitar pedidos. Nada foi apagado: o cardápio, as fotos e o link continuam iguais. Assine pelo painel, no Pix ou no cartão, e a loja volta na hora.' };
  return emailMarca({
    assunto: m.assunto, tom: m.tom, titulo: m.titulo, sub: m.sub, ola: primeiro ? 'Olá, ' + primeiro + '!' : 'Olá!', texto: m.texto,
    quadro: { rotulo: 'Assinatura do Ligeiro', valor: reaisEmail(preco), quando: 'por mês · ' + m.quando },
    botao: { texto: 'Assinar agora', url: SITE + '/conta', icone: 'icone-cartao.png' }, abaixo: 'Pix ou cartão, sem fidelidade',
    fecho: 'Sem comissão por pedido e sem multa para cancelar. Dúvida? É só responder este e-mail.',
  });
}

/* ---------------- Central: chamar de volta por e-mail (16/11/2026) ----------------
   POST /admin/chamar {email, enviar}. O teste gratis acabou, ninguem pagou e a loja parou: o admin manda um e-mail dizendo
   que esta tudo guardado e quanto custa hoje. Sem enviar:true a rota so devolve o e-mail montado (para ver antes de
   mandar); com enviar:true manda e anota o dia na conta. Um por conta a cada 7 dias (dois toques nao mandam dois).
   Quem ja pagou alguma vez, encerrou ou esta pausada nao recebe este: para esses existem os outros lembretes */
const CHAMAR_DE_NOVO_EM = 7;
const PRECO_BAIXOU_EM = Date.parse('2026-11-15T03:00:00Z'); /* quem testou antes disso viu o preco antigo: para esses, o preco e a novidade */
function mensagemDeVolta(nome, lojaNome, preco, fim, viuPrecoAntigo) {
  const dia = diaDeBrasilia(fim).split('-').reverse().slice(0, 2).join('/');
  const primeiro = String(nome || '').trim().split(/\s+/)[0].slice(0, 30);
  const loja = String(lojaNome || '').trim().slice(0, 60);
  const valor = reaisEmail(preco);
  /* no meio do texto, o preco nao parte entre o R$ e o numero, e a ultima linha nunca fica com uma palavra so */
  const junto = valor.replace(' ', '\u00A0');
  return emailMarca({
    assunto: viuPrecoAntigo ? 'O Ligeiro baixou para ' + valor + ' e a sua loja está guardada' : 'A sua loja no Ligeiro está guardada',
    tom: 'pago', titulo: 'Tudo guardado', sub: ['Sua loja volta', 'na hora em que assinar.'], ola: primeiro ? 'Olá, ' + primeiro + '!' : 'Olá!',
    texto: 'O teste grátis ' + (loja ? 'da loja ' + loja : 'da sua loja') + ' acabou em ' + dia + ' e o site parou de aceitar pedidos, mas nada foi apagado: os itens e o link continuam iguais. '
      + (viuPrecoAntigo ? 'A novidade: o Ligeiro baixou para ' + junto + ' por\u00A0mês. ' : '') + 'Assine pelo painel, no Pix ou no cartão, e a loja volta\u00A0na\u00A0hora.',
    quadro: { rotulo: 'Assinatura do Ligeiro', valor: valor, quando: viuPrecoAntigo ? 'por mês · preço novo' : 'por mês · sem comissão' },
    botao: { texto: 'Assinar agora', url: SITE + '/conta', icone: 'icone-cartao.png' }, abaixo: 'Pix ou cartão, sem fidelidade',
    fecho: 'Sem comissão por pedido e sem multa para cancelar. Quer ajuda para voltar? É só responder\u00A0este\u00A0e-mail.',
  });
}
async function chamarDeVolta(env, fb, corpo) {
  const para = String(corpo.email || '').trim().toLowerCase();
  if (!EMAIL_OK.test(para) || para.length > 120 || para === ADMIN || EMAIL_EQUIPE.test(para)) return { status: 400, corpo: { ok: false, erro: 'E-mail da conta inválido.' } };
  const caminho = 'contas/' + encodeURIComponent(para);
  const conta = await fb.get(caminho);
  if (!conta) return { status: 404, corpo: { ok: false, erro: 'Não existe conta com esse e-mail no Ligeiro.' } };
  const pl = conta.plano || {};
  /* o fim do teste, igual a Central conta (R.assinatura): 7 dias depois do comeco, em dia de Brasilia */
  const inicio = Date.parse(pl.desde || conta.criadoEm || '');
  const fim = inicio + DIAS_GRATIS * 864e5;
  if (pl.status !== 'teste' || pl.ultimoPagamentoEm || pl.pagoAte || !isFinite(inicio) || diaDeBrasilia(new Date(fim)) >= diaDeBrasilia())
    return { status: 409, corpo: { ok: false, erro: 'Este e-mail é só para conta com o teste grátis acabado e sem pagamento.' } };
  const ultima = Date.parse(conta.chamadaPorEmailEm || '');
  if (isFinite(ultima) && Date.now() - ultima < CHAMAR_DE_NOVO_EM * 864e5)
    return { status: 409, corpo: { ok: false, erro: 'Essa conta já recebeu este e-mail em ' + diaDeBrasilia(new Date(ultima)).split('-').reverse().slice(0, 2).join('/') + '. Dá para mandar de novo ' + CHAMAR_DE_NOVO_EM + ' dias depois.' } };
  /* a loja da conta (a primeira que existir): sem loja nao ha para onde voltar */
  const slugs = await fb.query('lojas', 'donoEmail', para).catch(() => []);
  let loja = null;
  for (const bruto of slugs.slice(0, 5)) {
    const slug = typeof bruto === 'string' ? decodeURIComponent(bruto) : '';
    if (!/^[a-z0-9-]{2,60}$/.test(slug)) continue;
    loja = await fb.get('lojas/' + encodeURIComponent(slug));
    if (loja) break;
  }
  if (!loja) return { status: 409, corpo: { ok: false, erro: 'Essa conta não tem loja para voltar.' } };
  const m = mensagemDeVolta(conta.nome, loja.nome, precoDe(lerPlanos(env), 'mensal', false), new Date(fim), inicio < PRECO_BAIXOU_EM);
  if (corpo.enviar !== true) return { status: 200, corpo: { ok: true, previa: true, para: para, assunto: m.assunto, texto: m.texto, html: m.html } };
  if (!env.EMAIL_URL || !env.EMAIL_TOKEN) return { status: 503, corpo: { ok: false, erro: 'O e-mail do Ligeiro não está configurado.' } };
  if (!umPorVez('chamar:' + para)) return { status: 429, corpo: { ok: false, erro: 'Já estou mandando. Espere um instante.' } };
  try {
    if (!(await mandarEmail(env, para, m))) return { status: 502, corpo: { ok: false, erro: 'O e-mail não saiu. Tente de novo em instantes.' } };
    const em = new Date().toISOString();
    await fb.merge(caminho, { chamadaPorEmailEm: em });
    return { status: 200, corpo: { ok: true, enviado: true, em: em } };
  } finally { delete MEM.vez['chamar:' + para]; }
}

/* um pedido por conta de cada vez (clique duplo ou duas abas nao criam duas cobrancas) */
function umPorVez(email) {
  const t = MEM.vez[email];
  if (t && Date.now() - t < 20000) return false;
  MEM.vez[email] = Date.now();
  return true;
}

/* pentest 27/11/2026: os limites e a vez ficavam so na memoria, e cada copia do mensageiro tem a sua (a Cloudflare sobe
   varias): pedidos espalhados passavam por baixo do limite, e dois toques juntos em copias diferentes criavam dois
   cadastros e duas assinaturas no Asaas. Agora valem tambem no cache da borda, que e de graca e e o mesmo para as
   copias do mesmo datacenter. Sem cache (nos testes) vale so a memoria; cache com defeito nunca barra ninguem */
const cacheDaBorda = () => (typeof caches !== 'undefined' && caches && caches.default ? caches.default : null);
async function chaveDaBorda(tipo, chave) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(chave))));
  let h = '';
  for (let i = 0; i < 16; i++) h += b[i].toString(16).padStart(2, '0');
  return new Request('https://borda.ligeiropedidos.com.br/' + tipo + '/' + h);
}
function folegoNaMemoria(chave, teto, janelaMs) {
  const agora = Date.now();
  const vezes = (MEM.folego[chave] || []).filter((t) => agora - t < janelaMs);
  if (vezes.length >= teto) { MEM.folego[chave] = vezes; return false; }
  vezes.push(agora);
  if (Object.keys(MEM.folego).length > 1000) MEM.folego = {};
  MEM.folego[chave] = vezes;
  return true;
}
/* no maximo "teto" pedidos da mesma chave a cada janela. Devolve false quando passou */
async function folego(chave, teto, janelaMs) {
  if (!folegoNaMemoria(chave, teto, janelaMs)) return false;
  const cache = cacheDaBorda();
  if (!cache) return true;
  try {
    const k = await chaveDaBorda('folego', chave);
    const agora = Date.now();
    const g = await cache.match(k);
    const j = g ? await g.json().catch(() => null) : null;
    const vale = !!j && Number(j.ate) > agora;
    const n = vale ? Number(j.n) || 0 : 0, ate = vale ? Number(j.ate) : agora + janelaMs;
    if (n >= teto) return false;
    await cache.put(k, new Response(JSON.stringify({ n: n + 1, ate: ate }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + Math.max(1, Math.ceil((ate - agora) / 1000)) } }));
    return true;
  } catch (_) { return true; }
}
/* a vez da conta (um pedido de cada vez), tambem entre as copias. Vale 20 segundos se o pedido cair no meio */
async function pegarVez(chave) {
  if (!umPorVez(chave)) return false;
  const cache = cacheDaBorda();
  if (!cache) return true;
  try {
    const k = await chaveDaBorda('vez', chave);
    if (await cache.match(k)) { delete MEM.vez[chave]; return false; }
    await cache.put(k, new Response('1', { headers: { 'Cache-Control': 'public, max-age=20' } }));
  } catch (_) { /* segue so com a memoria */ }
  return true;
}
async function soltarVez(chave) {
  delete MEM.vez[chave];
  const cache = cacheDaBorda();
  if (!cache) return;
  try { await cache.delete(await chaveDaBorda('vez', chave)); } catch (_) { /* vence sozinha em 20 segundos */ }
}
function umaVezPorHora(qual) {
  if (Date.now() - (Number(MEM[qual]) || 0) < 60 * 60 * 1000) return false;
  MEM[qual] = Date.now();
  return true;
}
/* o corpo do pedido: so depois do login, e curto (antes era lido inteiro antes de conferir quem chamava) */
async function corpoCurto(request) {
  if (Number(request.headers.get('Content-Length') || 0) > 8000) return null;
  const texto = await request.text();
  if (texto.length > 8000) return null;
  let corpo = {};
  try { corpo = JSON.parse(texto || '{}'); } catch (_) { corpo = {}; }
  return corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {};
}
/* nome que veio de fora (quem paga digita o que quiser no cadastro do Asaas): sem endereco de site, para o e-mail ao
   admin nunca virar um link clicavel escrito por um estranho */
function nomeDeFora(t) {
  return textoLimpo(String(t == null ? '' : t).replace(/https?:\/\/\S*/gi, ' ').replace(/www\.\S*/gi, ' ').replace(/[\/\\:@]/g, ' ').replace(/\.(?=\S)/g, ' '), 60);
}
/* CPF ou CNPJ de quem pagou, escondido como no comprovante do banco (so o miolo aparece): a Central compara com o
   comprovante que a pessoa manda antes de vincular */
function documentoMascarado(d) {
  const n = String(d == null ? '' : d).replace(/\D/g, '');
  if (n.length === 11) return '***.' + n.slice(3, 6) + '.' + n.slice(6, 9) + '-**';
  if (n.length === 14) return '**.' + n.slice(2, 5) + '.' + n.slice(5, 8) + '/' + n.slice(8, 12) + '-**';
  return '';
}

/* quem esta logado: o token do Google conferido no Identity Toolkit. So e-mail conferido e login ativo (quem criou conta
   de e-mail e senha com o e-mail de outro, sem confirmar, nao passa) */
/* O token tem que ser DESTE projeto do Firebase (aud e iss do proprio token). Quem confere a assinatura e o Google, mas um token
   de OUTRO projeto, criado por qualquer pessoa com o e-mail do admin marcado como "verificado", nunca pode valer aqui */
function tokenDoProjeto(idToken, projeto) {
  try {
    const meio = String(idToken).split('.')[1] || '';
    const j = JSON.parse(atob(meio.replace(/-/g, '+').replace(/_/g, '/')));
    return !!j && !!projeto && j.aud === projeto && j.iss === 'https://securetoken.google.com/' + projeto;
  } catch (_) { return false; }
}
async function quemChamou(fb, request) {
  const idToken = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!idToken || idToken.length > 4000) return '';
  if (!tokenDoProjeto(idToken, fb.projeto)) return '';
  const m = MEM.quem[idToken];
  if (m && Date.now() < m.ate) return m.email;
  /* pentest 27/11/2026: cada token recusado custava uma pergunta ao Google, sem limite. Do mesmo endereco, depois de 30
     recusas em 10 minutos, a resposta e "nao" sem perguntar */
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const recusas = ip ? (MEM.nao[ip] || []).filter((t) => Date.now() - t < 10 * 60 * 1000) : [];
  if (recusas.length >= 30) return '';
  const recusou = () => {
    if (!ip) return '';
    if (Object.keys(MEM.nao).length > 500) MEM.nao = {};
    recusas.push(Date.now());
    MEM.nao[ip] = recusas;
    return '';
  };
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup', { method: 'POST', headers: fb.cab, body: JSON.stringify({ idToken: idToken }) });
  if (!r.ok) return r.status === 400 ? recusou() : '';
  const u = ((await r.json().catch(() => ({}))).users || [])[0];
  if (!u || !u.email || u.emailVerified !== true || u.disabled === true) return recusou();
  const email = String(u.email).toLowerCase();
  if (Object.keys(MEM.quem).length > 200) MEM.quem = {};
  MEM.quem[idToken] = { email: email, ate: Math.min(Date.now() + 10 * 60 * 1000, venceDoToken(idToken)) };
  return email;
}
function venceDoToken(idToken) {
  try {
    const meio = String(idToken).split('.')[1] || '';
    const j = JSON.parse(atob(meio.replace(/-/g, '+').replace(/_/g, '/')));
    if (j && j.exp) return Number(j.exp) * 1000;
  } catch (_) { /* segue */ }
  return Date.now() + 10 * 60 * 1000;
}

/* preco do plano no tipo (mensal/anual), com o de fundador para quem e fundador */
function precoDe(planos, tipo, fundador) {
  const p = planos[PLANO] || {};
  return Math.round(Number(fundador ? p[tipo === 'anual' ? 'fa' : 'fm'] : p[tipo === 'anual' ? 'anual' : 'mensal']) || 0);
}

/* O que a troca faz, sem mexer em nada. acao:
   'marcar'  sem assinatura viva no Asaas (teste gratis, encerrada): so marca a escolha; o proximo pagamento ja e dela
   'proxima' com assinatura: a mesma assinatura muda de valor e ciclo agora, e a cobranca nova vem na proxima fatura
   'igual'   nada muda */
async function decidirTroca(env, email, conta, tipo) {
  if (tipo !== 'mensal' && tipo !== 'anual') return { erro: 'Escolha mensal ou anual.', status: 400 };
  const planos = lerPlanos(env);
  const p = conta.plano || {};
  if (p.status === 'pausado') return { erro: 'Sua conta está pausada. Fale com o Ligeiro.', status: 409 };
  const subId = String(conta.assinaturaAsaas || conta.assinaturaPendente || '');
  const assinatura = subId ? await asaas(env, '/subscriptions/' + encodeURIComponent(subId)).catch((e) => { if (e && e.status === 404) return null; throw e; }) : null;
  const viva = !!assinatura && assinatura.deleted !== true && String(assinatura.status || 'ACTIVE') === 'ACTIVE';
  if (!viva) {
    const valor = precoDe(planos, tipo, p.fundador === true);
    if (!(valor > 0)) return { erro: 'Esse plano não está à venda.', status: 400 };
    return { acao: 'marcar', tipo: tipo, valorNovo: valor, fundador: p.fundador === true, assinaturaMorta: subId };
  }
  if (p.status === 'cancelado') return { erro: 'Sua assinatura está encerrada. Reative em Minha conta antes de trocar.', status: 409 };
  const valorAtual = Math.round(Number(assinatura.value || 0) * 100);
  /* fundador: o de sempre, ou quem assinou pelo link de fundador e ainda nao pagou a primeira (o preco trava no pagamento) */
  const fundador = p.fundador === true || (!p.ultimoPagamentoEm && descobrirPlano(env, valorAtual).preco === 'fundador');
  const valorNovo = precoDe(planos, tipo, fundador);
  if (!(valorNovo > 0)) return { erro: 'Esse plano não está à venda.', status: 400 };
  const cicloAssinatura = assinatura.cycle === 'YEARLY' ? 'anual' : 'mensal';
  const nada = cicloAssinatura === tipo && valorAtual === valorNovo && String(p.tipo || cicloAssinatura) === tipo;
  return {
    acao: nada ? 'igual' : 'proxima', tipo: tipo, valorNovo: valorNovo, fundador: fundador, sub: subId, valorAtual: valorAtual, cicloAssinatura: cicloAssinatura,
    proxima: /^\d{4}-\d{2}-\d{2}$/.test(String(assinatura.nextDueDate || '')) ? String(assinatura.nextDueDate) : '',
  };
}
/* o que o site mostra (sem ids do Asaas) */
function resumoDaTroca(d) {
  return { acao: d.acao, tipo: d.tipo, valorNovo: d.valorNovo, proxima: d.proxima || '' };
}

async function executarTroca(env, fb, email, conta, d) {
  const agora = new Date().toISOString();
  const caminho = 'contas/' + encodeURIComponent(email);
  if (d.acao === 'igual') return { status: 200, corpo: Object.assign({ ok: true }, resumoDaTroca(d)) };
  /* a mesma assinatura no valor e no ciclo novos (as faturas pendentes mudam junto). Se o Asaas recusar, nada foi gravado */
  if (d.sub && (d.valorAtual !== d.valorNovo || d.cicloAssinatura !== d.tipo)) {
    await asaas(env, '/subscriptions/' + encodeURIComponent(d.sub), 'PUT', { value: d.valorNovo / 100, cycle: d.tipo === 'anual' ? 'YEARLY' : 'MONTHLY', updatePendingPayments: true });
  }
  /* a assinatura volta como estava (troca que nao foi gravada nunca deixa o cartao cobrando outro valor) */
  const desfazer = () => (d.sub && (d.valorAtual !== d.valorNovo || d.cicloAssinatura !== d.tipo)
    ? asaas(env, '/subscriptions/' + encodeURIComponent(d.sub), 'PUT', { value: d.valorAtual / 100, cycle: d.cicloAssinatura === 'anual' ? 'YEARLY' : 'MONTHLY', updatePendingPayments: true }).catch((e) => console.error('volta da assinatura', e && e.message || e))
    : Promise.resolve());
  /* outra troca no mesmo instante (outra aba): se a escolha mudou no meio, a assinatura volta para a escolha que ficou e o
     dono confere (nunca fica cobrando um valor que ninguem escolheu) */
  const agoraConta = (await fb.get(caminho, true)) || {};
  const pa = conta.plano || {}, pb = agoraConta.plano || {};
  /* um pagamento adotou outra assinatura no meio: a troca nao vale (o dono tenta de novo, ja com a assinatura certa) */
  if (String(agoraConta.assinaturaAsaas || '') !== String(conta.assinaturaAsaas || '') || String(agoraConta.assinaturaPendente || '') !== String(conta.assinaturaPendente || '')) {
    await desfazer();
    return { status: 409, corpo: { ok: false, erro: 'Um pagamento acabou de entrar. Confira em Minha conta e tente de novo.' } };
  }
  /* pentest 27/11/2026: escolher o que ja esta escolhido nao grava nada (cada gravacao refazia a copia nas lojas e apagava
     a copia da borda: dava para gastar a cota do dia tocando sem parar) */
  if (d.acao === 'marcar' && !d.assinaturaMorta && String(pb.tipo || '') === d.tipo && String(pb.planoId || '') === PLANO) return { status: 200, corpo: Object.assign({ ok: true }, resumoDaTroca(d)) };
  const campos = { 'plano.planoId': PLANO, 'plano.tipo': d.tipo, atualizadoEm: agora };
  if (d.acao === 'marcar' && d.assinaturaMorta) {
    if (d.assinaturaMorta === String(agoraConta.assinaturaPendente || '')) campos.assinaturaPendente = '';
    else if (d.assinaturaMorta === String(agoraConta.assinaturaAsaas || '')) campos.assinaturaAsaas = '';
    campos.assinaturasAntigas = juntar(agoraConta.assinaturasAntigas, d.assinaturaMorta);
  }
  if (String(pa.tipo || '') !== String(pb.tipo || '')) {
    const valorFica = precoDe(lerPlanos(env), pb.tipo === 'anual' ? 'anual' : 'mensal', !!d.fundador);
    if (d.sub && valorFica > 0 && valorFica !== d.valorNovo) {
      await asaas(env, '/subscriptions/' + encodeURIComponent(d.sub), 'PUT', { value: valorFica / 100, cycle: pb.tipo === 'anual' ? 'YEARLY' : 'MONTHLY', updatePendingPayments: true }).catch((e) => console.error('volta da assinatura', e && e.message || e));
    }
    return { status: 409, corpo: { ok: false, erro: 'Outra troca foi feita agora mesmo. Confira em Minha conta.' } };
  }
  try { await fb.gravarJuntos([{ caminho: caminho, campos: campos, versao: agoraConta._versao }]); } catch (e) {
    if (!(e && e.conflito)) throw e;
    await desfazer();
    return { status: 409, corpo: { ok: false, erro: 'A conta mudou agora mesmo. Confira em Minha conta e tente de novo.' } };
  }
  /* a copia nas lojas sai do que esta gravado agora (um pagamento no meio ja pode ter mudado o pagoAte) */
  const depois = (await fb.get(caminho)) || {};
  await espelharPlano(env, fb, email, Object.assign({}, depois.plano || pb, { planoId: PLANO, tipo: d.tipo }));
  return { status: 200, corpo: Object.assign({ ok: true }, resumoDaTroca(d)) };
}

/* Encerrar: cancela a assinatura no Asaas (nenhuma cobranca nova, nem a fatura pendente) e a conta fica no ar ate o fim
   do que ja pagou. Se o Asaas falhar agora, o Cron de todo dia tenta de novo, e cobranca que cair antes e devolvida */
async function encerrarAssinatura(env, fb, email, conta) {
  if ((conta.plano || {}).status === 'pausado') return { status: 409, corpo: { ok: false, erro: 'Sua conta está pausada. Fale com o Ligeiro.' } };
  const caminho = 'contas/' + encodeURIComponent(email);
  /* com trava: um pagamento que grave no meio (uma assinatura nova adotada) faz reler e cancelar essa tambem. Antes, a
     gravacao apagava a referencia a ela e ela seguia cobrando solta, e reativava a conta de quem encerrou */
  let feito = null;
  for (let vez = 0; vez < 4 && !feito; vez++) {
    const c = await fb.get(caminho, true);
    if (!c || !c.plano) return { status: 404, corpo: { ok: false, erro: 'Não achamos a sua conta. Entre de novo.' } };
    const p = c.plano;
    if (p.status === 'pausado') return { status: 409, corpo: { ok: false, erro: 'Sua conta está pausada. Fale com o Ligeiro.' } };
    const agora = new Date().toISOString();
    const sub = String(c.assinaturaAsaas || '');
    const cancelou = sub ? await apagarAssinatura(env, sub) : true;
    const pendente = String(c.assinaturaPendente || '');
    const cancelouPendente = pendente ? await apagarAssinatura(env, pendente) : true;
    const canceladoEm = p.status === 'cancelado' && p.canceladoEm ? p.canceladoEm : agora;
    /* encerrou, perdeu o preco de fundador (os termos: "travado enquanto voce nao cancelar"). Quem volta, volta no normal */
    const campos = { 'plano.status': 'cancelado', 'plano.canceladoEm': canceladoEm, 'plano.fundador': false, atualizadoEm: agora };
    let antigas = c.assinaturasAntigas;
    if (sub && cancelou) { campos.assinaturaAsaas = ''; antigas = juntar(antigas, sub); campos.faturaAsaas = null; }
    if (pendente && cancelouPendente) { campos.assinaturaPendente = ''; antigas = juntar(antigas, pendente); campos.faturaAsaas = null; }
    /* a assinatura extra (a de quem assinou com o mesmo e-mail) tambem para: senao ela cobrava e reativava a conta */
    const extras = Array.isArray(c.assinaturasExtras) ? c.assinaturasExtras.map(String) : [];
    const ficam = [];
    for (const x of extras) { if (await apagarAssinatura(env, x)) antigas = juntar(antigas, x); else ficam.push(x); }
    if (extras.length) campos.assinaturasExtras = ficam;
    if (antigas !== c.assinaturasAntigas) campos.assinaturasAntigas = antigas;
    try {
      await fb.gravarJuntos([{ caminho: caminho, campos: campos, versao: c._versao }]);
      feito = { canceladoEm: canceladoEm, cancelada: !!sub && cancelou, p: p };
    } catch (e) { if (!(e && e.conflito)) throw e; }
  }
  if (!feito) return { status: 409, corpo: { ok: false, erro: 'Um pagamento está entrando agora. Tente de novo em instantes.' } };
  const depois = (await fb.get(caminho)) || {};
  await espelharPlano(env, fb, email, Object.assign({}, depois.plano || feito.p, { status: 'cancelado', canceladoEm: feito.canceladoEm, fundador: false }));
  return { status: 200, corpo: { ok: true, cancelada: feito.cancelada } };
}

/* O plano da conta copiado em cada loja e na vitrine; a copia da loja na borda sai (a proxima visita ja le a nova) */
async function espelharPlano(env, fb, email, p) {
  const agora = new Date().toISOString();
  /* os mesmos campos da copia do site (js/dados.js, espelhoDoPlano): a regra do banco compara as duas */
  const espelho = { status: p.status || 'teste', tipo: p.tipo || 'mensal', planoId: p.planoId || 'uma', planoPago: p.planoPago || '', fundador: p.fundador === true, desde: p.desde || agora, pagoAte: p.pagoAte || '', avisoPagamentoEm: p.avisoPagamentoEm || '', avisoValor: Number(p.avisoValor) || 0 };
  const lojas = await fb.query('lojas', 'donoEmail', email);
  for (const slug of lojas) {
    await fb.merge('lojas/' + slug, { plano: espelho, atualizadoEm: agora });
    await fb.merge('vitrine/' + slug, { plano: espelho, atualizadoEm: agora });
    if (env.CARDAPIO) await env.CARDAPIO.delete('loja:' + slug).catch(() => {});
  }
  if (env.CARDAPIO && lojas.length) await env.CARDAPIO.delete('vitrine').catch(() => {});
  return lojas;
}

/* conta encerrada por fora (Central ou site antigo) com a assinatura ainda viva no Asaas: o Cron cancela */
async function sincronizarEncerradas(env) {
  const fb = await firebase(env);
  const contas = await fb.consultarEm('contas', 'plano.status', ['cancelado']);
  let canceladas = 0;
  for (const lida of contas) {
    const precisa = !!lida.assinaturaAsaas || (Array.isArray(lida.assinaturasExtras) && lida.assinaturasExtras.length) || (lida.plano && lida.plano.fundador === true);
    if (!precisa) continue;
    /* le de novo, com a versao: se um pagamento reativou a conta no meio, nada e gravado (fica para amanha) */
    const caminho = 'contas/' + encodeURIComponent(String(lida._id));
    const c = await fb.get(caminho, true);
    if (!c || !c.plano || c.plano.status !== 'cancelado') continue;
    const campos = {};
    let antigas = c.assinaturasAntigas;
    const sub = String(c.assinaturaAsaas || '');
    if (sub && (await apagarAssinatura(env, sub))) { campos.assinaturaAsaas = ''; antigas = juntar(antigas, sub); campos.faturaAsaas = null; canceladas++; }
    /* as extras (alguem assinou com o mesmo e-mail) tambem param */
    const extras = Array.isArray(c.assinaturasExtras) ? c.assinaturasExtras.map(String) : [];
    if (extras.length) {
      const ficam = [];
      for (const x of extras) { if (await apagarAssinatura(env, x)) { antigas = juntar(antigas, x); canceladas++; } else ficam.push(x); }
      campos.assinaturasExtras = ficam;
    }
    if (antigas !== c.assinaturasAntigas) campos.assinaturasAntigas = antigas;
    /* encerrada pela Central ou pelo site: o preco de fundador acaba (igual ao encerrar pelo mensageiro) */
    if (c.plano.fundador === true) campos['plano.fundador'] = false;
    if (!Object.keys(campos).length) continue;
    campos.atualizadoEm = new Date().toISOString();
    await fb.gravarJuntos([{ caminho: caminho, campos: campos, versao: c._versao }]).catch((e) => { if (!(e && e.conflito)) throw e; });
  }
  /* a pendente de conta encerrada fica: pode ser a de quem esta voltando (assinou de novo e ainda nao pagou) */
  return { ok: true, encerradas: contas.length, canceladas: canceladas };
}

/* no Asaas: cancelar assinatura e devolver. Ja apagada (404) conta como feito; outro erro vai pro log */
async function apagarAssinatura(env, id) {
  try { await asaas(env, '/subscriptions/' + encodeURIComponent(id), 'DELETE'); return true; } catch (e) {
    if (e && e.status === 404) return true;
    /* ja cancelada antes (o Asaas pode responder 400 em vez de 404): confere lendo, para o Cron nao tentar todo dia */
    const a = await asaas(env, '/subscriptions/' + encodeURIComponent(id)).catch((x) => (x && x.status === 404 ? { deleted: true } : null));
    if (a && (a.deleted === true || (a.status && String(a.status) !== 'ACTIVE'))) return true;
    console.error('apagar assinatura', e && e.message || e);
    return false;
  }
}
/* cartao e Pix devolvem pela API; boleto nao (volta false e o admin e avisado) */
async function estornar(env, id, motivo) {
  try { await asaas(env, '/payments/' + encodeURIComponent(id) + '/refund', 'POST', { description: motivo }); return true; } catch (e) { console.error('estorno', e && e.message || e); return false; }
}

/* e-mail para o admin (pelo mesmo Apps Script dos lembretes); sem ele configurado, fica so no registro */
async function avisarAdmin(env, assunto, texto) {
  console.error('admin: ' + assunto);
  if (!env.EMAIL_URL || !env.EMAIL_TOKEN) return false;
  return mandarEmail(env, ADMIN, { assunto: 'Ligeiro: ' + assunto, texto: texto, html: '<p style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1F2937;">' + esc(texto) + '</p>' }).catch(() => false);
}

function juntar(lista, item) {
  const l = Array.isArray(lista) ? lista.map(String) : [];
  if (item && l.indexOf(String(item)) < 0) l.push(String(item));
  return l.slice(-10);
}
function reais(centavos) {
  const v = Math.round(Number(centavos) || 0);
  return 'R$ ' + String(Math.floor(v / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + String(v % 100).padStart(2, '0');
}

/* compara o token sem parar na primeira letra diferente (ninguem descobre o token pelo tempo da resposta) */
function igual(a, b) {
  a = String(a); b = String(b);
  let dif = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) dif |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return dif === 0;
}

function lerPlanos(env) {
  if (!env || env.PRECOS == null || env.PRECOS === '') return PRECOS_PADRAO;
  try { return JSON.parse(env.PRECOS) || {}; } catch (_) { return {}; }
}
/* os precos com sentido: os 4 precos em centavos, mensal de R$ 10 para cima, anual maior que o mensal e o de
   fundador ate o normal. Digitado errado, qualquer pagamento valia um ano (o valor caia no "acima de 2 meses") */
function planosCertos(env) {
  const p = lerPlanos(env)[PLANO];
  if (!p || typeof p !== 'object') return false;
  const v = ['mensal', 'anual', 'fm', 'fa'].map((k) => Number(p[k]));
  if (!v.every((x) => Number.isInteger(x) && x > 0)) return false;
  return v[0] >= 1000 && v[1] > v[0] && v[2] <= v[0] && v[3] <= v[1] && v[3] > v[2];
}
/* Qual foi pago: pelo valor (bate com PLANOS). preco: 'cheio', 'fundador' ou '' (valor que nao bate: vale proporcional ao
   mensal). comMulta: cobranca de assinatura, que pode vir com multa e juros de atraso */
function descobrirPlano(env, centavos, comMulta) {
  const p = lerPlanos(env)[PLANO] || {};
  const precos = [['mensal', 'mensal', 'cheio'], ['anual', 'anual', 'cheio'], ['fm', 'mensal', 'fundador'], ['fa', 'anual', 'fundador']];
  for (const [campo, tipo, preco] of precos) {
    if (Number(p[campo]) === centavos) return { id: PLANO, tipo: tipo, preco: preco };
  }
  /* pago com multa e juros de atraso (ate 10% acima de um preco do plano): e aquele preco. O originalValue do Asaas ja
     resolve; isto e a rede, se ele nao vier. As faixas nao se encostam (79 a 86,90; 89 a 97,90; 790 a 869; 890 a 979) */
  if (comMulta) {
    for (const [campo, tipo, preco] of precos) {
      const v = Number(p[campo]) || 0;
      if (v > 0 && centavos > v && centavos <= Math.floor(v * 1.1)) return { id: PLANO, tipo: tipo, preco: preco };
    }
  }
  /* valor sem preco: proporcional ao mensal (ver processarPagamento) */
  return { id: PLANO, tipo: 'mensal', preco: '' };
}

/* o Asaas exige o User-Agent nas contas novas (sem ele, responde 400 a tudo; o fetch da Cloudflare nao manda nenhum).
   O motivo que o Asaas der vai para o registro do Cloudflare (nunca para a resposta): o proximo erro se le de primeira */
async function asaas(env, caminho, metodo, corpo) {
  const cab = { access_token: String(env.ASAAS_KEY || '').trim(), accept: 'application/json', 'User-Agent': 'Ligeiro/1.0 (ligeiropedidos.com.br)' };
  if (corpo) cab['Content-Type'] = 'application/json';
  const r = await fetch('https://api.asaas.com/v3' + caminho, { method: metodo || 'GET', headers: cab, body: corpo ? JSON.stringify(corpo) : undefined });
  if (!r.ok) {
    const motivo = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    const e = new Error('Asaas ' + r.status + ' em ' + caminho + (motivo ? ': ' + motivo : '')); e.status = r.status; throw e;
  }
  return r.json();
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
}
/* um mes (ou um ano) de calendario a partir de ms, no mesmo dia; 31 de janeiro + 1 mes = 28 (ou 29) de fevereiro */
function somarPeriodo(ms, tipo) {
  const d = new Date(ms), dia = d.getUTCDate();
  if (tipo === 'anual') d.setUTCFullYear(d.getUTCFullYear() + 1); else d.setUTCMonth(d.getUTCMonth() + 1);
  if (d.getUTCDate() !== dia) d.setUTCDate(0);
  return d.getTime();
}

/* ---------------- Firestore pela REST, autenticado com a conta de servico (JWT RS256) ---------------- */
async function firebase(env) {
  const sa = JSON.parse(env.FIREBASE_SA);
  /* a chave do Google vale 1 hora: fica guardada 45 minutos (antes, cada pedido gastava uma ida ao Google so para isso) */
  let token = MEM.fb && MEM.fb.sa === env.FIREBASE_SA && Date.now() < MEM.fb.ate ? MEM.fb.token : '';
  if (!token) {
    token = await tokenDaContaDeServico(sa);
    MEM.fb = { sa: env.FIREBASE_SA, token: token, ate: Date.now() + 45 * 60 * 1000 };
  }
  const base = 'https://firestore.googleapis.com/v1/projects/' + sa.project_id + '/databases/(default)/documents/';
  const cab = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  return {
    /* comVersao: guarda em _versao a hora da ultima mudanca do documento (a trava da gravacao em lote) */
    async get(caminho, comVersao) {
      const r = await fetch(base + caminho, { headers: cab });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('Firestore get ' + r.status);
      const doc = await r.json();
      const dados = deFirestore(doc.fields || {});
      if (comVersao) Object.defineProperty(dados, '_versao', { value: doc.updateTime || '', enumerable: false });
      return dados;
    },
    /* varias gravacoes de uma vez, tudo ou nada. Cada uma: caminho, campos (com ponto mexe dentro do mapa, como no
       mergeCampos), versao (so grava se o documento nao mudou desde a leitura) ou novo (so se ainda nao existe).
       Trava que nao bate: erro com conflito = true, e nada foi gravado */
    async gravarJuntos(escritas) {
      const nome = 'projects/' + sa.project_id + '/databases/(default)/documents/';
      const writes = escritas.map((w) => {
        const x = { update: { name: nome + w.caminho.split('/').map(decodeURIComponent).join('/'), fields: camposFirestore(aninhar(w.campos)) }, updateMask: { fieldPaths: Object.keys(w.campos) } };
        if (w.versao) x.currentDocument = { updateTime: w.versao };
        else if (w.novo) x.currentDocument = { exists: false };
        return x;
      });
      const r = await fetch(base.replace(/\/$/, '') + ':commit', { method: 'POST', headers: cab, body: JSON.stringify({ writes: writes }) });
      if (!r.ok) {
        const t = (await r.text()).slice(0, 300);
        const e = new Error('Firestore commit ' + r.status + ' ' + t);
        if (r.status === 409 || r.status === 412 || /FAILED_PRECONDITION|ABORTED|ALREADY_EXISTS/.test(t)) e.conflito = true;
        throw e;
      }
    },
    cab: cab,
    projeto: sa.project_id,
    /* os documentos de uma colecao pequena (ate 100), com _id */
    async listar(colecao) {
      const r = await fetch(base + colecao + '?pageSize=100', { headers: cab });
      if (!r.ok) throw new Error('Firestore list ' + r.status);
      const j = await r.json();
      return (j.documents || []).map((d) => Object.assign(deFirestore(d.fields || {}), { _id: decodeURIComponent(d.name.split('/').pop()) }));
    },
    async apagar(caminho) {
      const r = await fetch(base + caminho, { method: 'DELETE', headers: cab });
      if (!r.ok && r.status !== 404) throw new Error('Firestore delete ' + r.status);
    },
    async merge(caminho, dados) {
      const campos = Object.keys(dados);
      const mask = campos.map((c) => 'updateMask.fieldPaths=' + encodeURIComponent(c)).join('&');
      const r = await fetch(base + caminho + '?' + mask, { method: 'PATCH', headers: cab, body: JSON.stringify({ fields: camposFirestore(dados) }) });
      if (!r.ok) throw new Error('Firestore patch ' + r.status + ' ' + (await r.text()).slice(0, 200));
    },
    /* grava so os campos dados, e caminho com ponto mexe dentro do mapa ('plano.pagoAte'), sem apagar o resto dele:
       o pagamento nao desfaz a escolha de plano que o dono fez no mesmo instante */
    async mergeCampos(caminho, campos) {
      const aninhado = aninhar(campos);
      const mask = Object.keys(campos).map((c) => 'updateMask.fieldPaths=' + encodeURIComponent(c)).join('&');
      const r = await fetch(base + caminho + '?' + mask, { method: 'PATCH', headers: cab, body: JSON.stringify({ fields: camposFirestore(aninhado) }) });
      if (!r.ok) throw new Error('Firestore patch ' + r.status + ' ' + (await r.text()).slice(0, 200));
    },
    /* documentos inteiros (com _id) em que o campo e um dos valores: 1 leitura por documento achado */
    async consultarEm(colecao, campo, valores) {
      const q = { structuredQuery: { from: [{ collectionId: colecao }], where: { fieldFilter: { field: { fieldPath: campo }, op: 'IN', value: { arrayValue: { values: valores.map((v) => ({ stringValue: v })) } } } }, limit: 500 } };
      const r = await fetch(base.replace(/\/$/, '') + ':runQuery', { method: 'POST', headers: cab, body: JSON.stringify(q) }); /* documents:runQuery, sem a barra */
      if (!r.ok) throw new Error('Firestore query ' + r.status);
      const linhas = await r.json();
      return linhas.filter((l) => l.document).map((l) => Object.assign(deFirestore(l.document.fields || {}), { _id: decodeURIComponent(l.document.name.split('/').pop()) }));
    },
    /* documentos inteiros (com _id) em que o campo, que e texto, esta entre os dois valores (os dois contam) */
    async consultarEntre(colecao, campo, de, ate) {
      const filtro = (op, v) => ({ fieldFilter: { field: { fieldPath: campo }, op: op, value: { stringValue: v } } });
      const q = { structuredQuery: { from: [{ collectionId: colecao }], where: { compositeFilter: { op: 'AND', filters: [filtro('GREATER_THAN_OR_EQUAL', de), filtro('LESS_THAN_OR_EQUAL', ate)] } }, limit: 200 } };
      const r = await fetch(base.replace(/\/$/, '') + ':runQuery', { method: 'POST', headers: cab, body: JSON.stringify(q) });
      if (!r.ok) throw new Error('Firestore query ' + r.status);
      const linhas = await r.json();
      return linhas.filter((l) => l.document).map((l) => Object.assign(deFirestore(l.document.fields || {}), { _id: decodeURIComponent(l.document.name.split('/').pop()) }));
    },
    async query(colecao, campo, valor) {
      const q = { structuredQuery: { from: [{ collectionId: colecao }], where: { fieldFilter: { field: { fieldPath: campo }, op: 'EQUAL', value: { stringValue: valor } } }, select: { fields: [{ fieldPath: 'slug' }] } } };
      const r = await fetch(base.replace(/\/$/, '') + ':runQuery', { method: 'POST', headers: cab, body: JSON.stringify(q) }); /* documents:runQuery, sem a barra */
      if (!r.ok) throw new Error('Firestore query ' + r.status);
      const linhas = await r.json();
      return linhas.filter((l) => l.document).map((l) => l.document.name.split('/').pop());
    },
  };
}

/* { 'plano.pagoAte': x, email: y } -> { plano: { pagoAte: x }, email: y } (o corpo da gravacao com mascara) */
function aninhar(campos) {
  const aninhado = {};
  Object.keys(campos).forEach((k) => {
    const partes = k.split('.');
    let o = aninhado;
    partes.slice(0, -1).forEach((x) => { if (!o[x] || typeof o[x] !== 'object') o[x] = {}; o = o[x]; });
    o[partes[partes.length - 1]] = campos[k];
  });
  return aninhado;
}
/* documento = mapa de campos tipados (sem o envelope mapValue no topo) */
function camposFirestore(obj) { const f = {}; Object.keys(obj || {}).forEach((k) => { f[k] = paraFirestore(obj[k]); }); return f; }
function paraFirestore(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(paraFirestore) } };
  if (typeof v === 'object') {
    const fields = {};
    Object.keys(v).forEach((k) => { fields[k] = paraFirestore(v[k]); });
    return { mapValue: { fields: fields } };
  }
  return { stringValue: String(v) };
}
/* no topo (um documento) recebe o mapa "fields"; dentro, cada valor tipado */
function deFirestore(fields) {
  const o = {};
  Object.keys(fields || {}).forEach((k) => { o[k] = valorDe(fields[k]); });
  return o;
}
function valorDe(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(valorDe);
  if ('mapValue' in v) return deFirestore(v.mapValue.fields || {});
  return null;
}

async function tokenDaContaDeServico(sa) {
  const agora = Math.floor(Date.now() / 1000);
  const cabecalho = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const corpo = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit', aud: 'https://oauth2.googleapis.com/token', iat: agora, exp: agora + 3600 }));
  const chave = await crypto.subtle.importKey('pkcs8', pemParaDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const assinatura = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, new TextEncoder().encode(cabecalho + '.' + corpo)));
  const jwt = cabecalho + '.' + corpo + '.' + b64url(assinatura);
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + jwt });
  if (!r.ok) throw new Error('token Google ' + r.status);
  return (await r.json()).access_token;
}
function pemParaDer(pem) {
  const b64 = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
function b64url(dados) {
  let bin = '';
  if (typeof dados === 'string') bin = unescape(encodeURIComponent(dados));
  else { for (let i = 0; i < dados.length; i++) bin += String.fromCharCode(dados[i]); }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/* =====================================================================================================================
 * Loja do Ligeiro: servicos que o Ligeiro vende para as lojas (fotos do cardapio, logo, video promocional, design
 * exclusivo). Nada disso toca o Firestore no dia a dia: pedido, lista da loja, lista da Central e os videos moram no KV
 * (o mesmo CARDAPIO do ligeiro-mp). O banco so e lido quando a borda ainda nao conhece o dono de uma loja.
 *
 *   Dono logado (Authorization: Bearer <token do Google>), sempre da PROPRIA loja:
 *     POST /servicos/meus          {loja}                        pedidos, videos e qual esta no site
 *     POST /servicos/comprar       {loja, servico, whatsapp, termos, documento?}   cria a cobranca no Asaas (link)
 *     POST /servicos/video         {loja, video|null}            escolhe o video do site (ou tira)
 *     POST /servicos/apagar-video  {loja, video}                 apaga um video (libera espaco)
 *   Central (so o e-mail do admin):
 *     POST /servicos/central       {}                            todos os pedidos
 *     POST /servicos/criar         {loja, servico, whatsapp, documento?}   pedido que chegou pelo WhatsApp: gera o link
 *     POST /servicos/etapa         {id}                          material chegou: vai para producao (prazo conta daqui)
 *     POST /servicos/subir?pedido=<id>&tipo=video&dur=<s>  (corpo = o MP4)   /  &tipo=capa&id=<video> (corpo = o JPG)
 *     POST /servicos/entregar      {id, titulo?, video?, noSite?, avisar?}
 *     POST /servicos/reembolsar    {id, valor?, motivo, manual?} devolve pelo Asaas (tudo ou parte)
 *   Publico:
 *     GET  /servicos/v/<id>        o video (com Range, para o iPhone tocar)       GET /servicos/c/<id>  a capa
 *
 * O preco vem SO daqui (o site nunca manda valor). A cobranca leva externalReference "srv:<id>": o aviso do Asaas desse
 * pagamento vem para avisoDeServico e nunca vira dias de plano.
 * =================================================================================================================== */
const TERMOS_SERVICOS = '2026-09-26';
const SERVICOS = {
  fotos: { nome: 'Fotos do cardápio', valor: 6900, dias: 3 },
  logo: { nome: 'Logo', valor: 11900, dias: 5 },
  video: { nome: 'Vídeo promocional', valor: 14900, dias: 5 },
  design: { nome: 'Design exclusivo', valor: 39900, dias: 10 },
};
const SRV_ABERTOS = 3;                 /* pedidos esperando pagamento por loja (link vale 3 dias) */
const SRV_VIDEOS = 10;                 /* videos guardados por loja */
const SRV_VIDEO_MAX = 15 * 1024 * 1024; /* o video vem comprimido (ferramentas/comprimir-video.bat): 20 s dao 2 a 6 MB */
const SRV_CAPA_MAX = 400 * 1024;
const SRV_LISTA_LOJA = 30;
const SRV_LISTA_CENTRAL = 300;
const ID_SRV = /^[a-z0-9]{20}$/;
const SLUG_SRV = /^[a-z0-9-]{1,60}$/;
const ROTAS_DONO = ['/servicos/meus', '/servicos/comprar', '/servicos/video', '/servicos/apagar-video', '/servicos/renomear-video'];
const SRV_TROCAS_DIA = 30; /* trocas do video que aparece no site, por loja por dia (cada uma sao 3 gravacoes no KV) */
const SRV_RENOMES_DIA = 20; /* trocas de nome de video por loja por dia (cada uma e uma gravacao no KV) */
const ROTAS_ADMIN = ['/servicos/central', '/servicos/criar', '/servicos/etapa', '/servicos/subir', '/servicos/entregar', '/servicos/reembolsar'];

async function rotaServicos(request, env, caminho) {
  const origem = request.headers.get('Origin') || '';
  const cors = { Vary: 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' };
  if (ORIGENS.indexOf(origem) >= 0) cors['Access-Control-Allow-Origin'] = origem;
  const resp = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }, cors) });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method === 'GET' || request.method === 'HEAD') {
    const m = /^\/servicos\/(v|c)\/([a-z0-9]{20})$/.exec(caminho);
    return m ? servirMidia(request, env, m[1], m[2]) : new Response('404', { status: 404 });
  }
  if (request.method !== 'POST') return resp({ ok: false, erro: 'Use POST.' }, 405);
  const ehDono = ROTAS_DONO.indexOf(caminho) >= 0, ehAdmin = ROTAS_ADMIN.indexOf(caminho) >= 0;
  if (!ehDono && !ehAdmin) return resp({ ok: false, erro: 'Rota que não existe.' }, 404);
  if (!env.CARDAPIO) return resp({ ok: false, erro: 'A Loja do Ligeiro ainda não está ligada.' }, 503);
  try {
    const fb = await firebase(env);
    const email = await quemChamou(fb, request);
    if (!email) return resp({ ok: false, erro: 'Entre de novo na sua conta e tente outra vez.' }, 401);
    if (EMAIL_EQUIPE.test(email)) return resp({ ok: false, erro: 'Só o dono da loja usa a Loja do Ligeiro.' }, 403);
    const admin = email === ADMIN;
    if (ehAdmin && !admin) return resp({ ok: false, erro: 'Só a Central do Ligeiro faz isso.' }, 403);
    /* pentest 27/11/2026: 60 pedidos por conta a cada 10 minutos (a lista de videos e de pedidos le o KV, que e de todos) */
    if (!admin && !(await folego('srv:' + email, 60, 10 * 60 * 1000))) return resp({ ok: false, erro: 'Muitos pedidos seguidos. Espere uns minutos e tente de novo.' }, 429);
    if (caminho === '/servicos/subir') { const r = await srvSubir(request, env); return resp(r.corpo, r.status); }
    const texto = await request.text();
    if (texto.length > 8000) return resp({ ok: false, erro: 'Pedido grande demais.' }, 413);
    let corpo = {};
    try { corpo = JSON.parse(texto || '{}'); } catch (_) { corpo = {}; }
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) corpo = {};
    let r;
    if (caminho === '/servicos/meus') r = await srvMeus(env, fb, email, admin, corpo);
    else if (caminho === '/servicos/comprar' || caminho === '/servicos/criar') {
      if (!umPorVez('srv:' + email)) return resp({ ok: false, erro: 'Um instante: o pedido anterior ainda está terminando.' }, 429);
      try { r = await srvComprar(env, fb, email, caminho === '/servicos/criar', corpo); } finally { delete MEM.vez['srv:' + email]; }
    }
    else if (caminho === '/servicos/video') r = await srvEscolherVideo(env, fb, email, admin, corpo);
    else if (caminho === '/servicos/apagar-video') r = await srvApagarVideo(env, fb, email, admin, corpo);
    else if (caminho === '/servicos/renomear-video') r = await srvRenomearVideo(env, fb, email, admin, corpo);
    else if (caminho === '/servicos/central') r = { status: 200, corpo: { ok: true, pedidos: (await kvJson(env, 'srv:idx')) || [], servicos: SERVICOS, termos: TERMOS_SERVICOS, recursos: ['fora'] } }; /* recursos: a Central so mostra o que este mensageiro ja sabe fazer */
    else if (caminho === '/servicos/etapa') r = await srvEtapa(env, corpo);
    else if (caminho === '/servicos/entregar') r = await srvEntregar(env, corpo);
    else r = await srvReembolsar(env, corpo);
    return resp(r.corpo, r.status);
  } catch (e) {
    console.error('servicos', caminho, e && e.message || e);
    return resp({ ok: false, erro: 'Não deu agora. Tente de novo em instantes.' }, 500);
  }
}

/* ---------- pecas ---------- */
async function kvJson(env, chave) { try { return await env.CARDAPIO.get(chave, 'json'); } catch (_) { return null; } }
function idSrv() {
  const b = new Uint8Array(20); crypto.getRandomValues(b);
  const letras = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = ''; for (let i = 0; i < b.length; i++) s += letras[b[i] % 36];
  return s;
}
function textoLimpo(t, max) { return String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max); }
function falha(status, erro, extra) { return { status: status, corpo: Object.assign({ ok: false, erro: erro }, extra || {}) }; }
function certo(corpo) { return { status: 200, corpo: Object.assign({ ok: true }, corpo || {}) }; }
/* dia util (seg a sex) n dias depois de um dia (AAAA-MM-DD) */
function maisDiasUteis(dia, n) {
  const d = new Date(dia + 'T12:00:00Z');
  let faltam = n;
  while (faltam > 0) { d.setUTCDate(d.getUTCDate() + 1); const s = d.getUTCDay(); if (s !== 0 && s !== 6) faltam--; }
  return d.toISOString().slice(0, 10);
}
function cpfValido(c) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
function cnpjValido(c) {
  if (!/^\d{14}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const dv = (n) => { const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * pesos[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
/* o dono da loja: pela etiqueta da copia no KV (feita pelo ligeiro-mp); sem ela, 1 leitura do banco */
async function lojaDoServico(env, fb, slug) {
  /* pentest 27/11/2026: so texto (uma lista com o endereco dentro passava na conferencia e ia para a memoria como chave) */
  if (typeof slug !== 'string' || !SLUG_SRV.test(slug)) return null;
  const mem = MEM.srvDono && MEM.srvDono[slug];
  if (mem && Date.now() - mem.em < 5 * 60 * 1000) return mem;
  let dono = '', nome = '';
  try {
    const g = await env.CARDAPIO.getWithMetadata('loja:' + slug, { type: 'stream' });
    if (g && g.value && g.value.cancel) g.value.cancel().catch(() => {});
    if (g && g.metadata && g.metadata.dono) { dono = String(g.metadata.dono).toLowerCase(); nome = String(g.metadata.nome || ''); }
  } catch (_) { /* segue para o banco */ }
  if (!dono) {
    const doc = await fb.get('lojas/' + slug);
    if (!doc) return null;
    dono = String(doc.donoEmail || '').toLowerCase(); nome = String(doc.nome || '');
  }
  if (!dono) return null;
  MEM.srvDono = MEM.srvDono || {};
  if (Object.keys(MEM.srvDono).length > 200) MEM.srvDono = {};
  const item = { slug: slug, dono: dono, nome: textoLimpo(nome, 80) || slug, em: Date.now() };
  MEM.srvDono[slug] = item;
  return item;
}
async function lojaPermitida(env, fb, email, admin, slug) {
  const loja = await lojaDoServico(env, fb, slug);
  if (!loja) return { erro: falha(404, 'Loja não encontrada.') };
  if (!admin && loja.dono !== email) return { erro: falha(403, 'Só o dono da loja entra na Loja do Ligeiro dela.') };
  return { loja: loja };
}
function resumoServico(p) {
  const r = {};
  ['id', 'loja', 'lojaNome', 'servico', 'nome', 'titulo', 'valor', 'status', 'criadoEm', 'venceEm', 'pagoEm', 'materialEm', 'prazoAte', 'entregueEm', 'forma', 'whatsapp', 'origem', 'video'].forEach((k) => { if (p[k] !== undefined && p[k] !== null) r[k] = p[k]; });
  if (p.status === 'aguardando_pagamento' && p.asaas && p.asaas.link) r.link = p.asaas.link;
  if (p.reembolso) r.reembolso = { valor: p.reembolso.valor, motivo: p.reembolso.motivo, em: p.reembolso.em };
  return r;
}
async function lerListaDaLoja(env, slug) {
  const l = (await kvJson(env, 'srv:loja:' + slug)) || {};
  return { pedidos: Array.isArray(l.pedidos) ? l.pedidos : [], videos: Array.isArray(l.videos) ? l.videos : [], noSite: l.noSite || null, renomes: l.renomes || null, trocas: l.trocas || null };
}
/* grava o pedido e as duas listas (a da loja e a da Central), com o resumo novo no lugar do velho */
async function gravarServico(env, p) {
  await env.CARDAPIO.put('srv:p:' + p.id, JSON.stringify(p));
  const r = resumoServico(p);
  const l = await lerListaDaLoja(env, p.loja);
  l.pedidos = [r].concat(l.pedidos.filter((x) => x && x.id !== p.id)).slice(0, SRV_LISTA_LOJA);
  await env.CARDAPIO.put('srv:loja:' + p.loja, JSON.stringify(l));
  const idx = (await kvJson(env, 'srv:idx')) || [];
  await env.CARDAPIO.put('srv:idx', JSON.stringify([r].concat(idx.filter((x) => x && x.id !== p.id)).slice(0, SRV_LISTA_CENTRAL)));
}

/* ---------- dono ---------- */
async function srvMeus(env, fb, email, admin, corpo) {
  const ok = await lojaPermitida(env, fb, email, admin, corpo.loja);
  if (ok.erro) return ok.erro;
  const l = await lerListaDaLoja(env, ok.loja.slug);
  return certo({ pedidos: l.pedidos, videos: l.videos, noSite: l.noSite, maxVideos: SRV_VIDEOS, termos: TERMOS_SERVICOS });
}

/* cliente no Asaas pelo e-mail da conta; o Asaas so cobra quem tem CPF ou CNPJ (pede uma vez, depois ele lembra).
   semAvisos (a assinatura): o cliente fica sem as notificacoes do Asaas, que sao cobradas por cobranca. Quem lembra o dono
   e o proprio Ligeiro (o painel e os e-mails de lembrarFaturas, de graca) */
async function clienteDoServico(env, email, nome, whats, documento, semAvisos, preferido) {
  const doc = String(documento || '').replace(/\D/g, '');
  if (doc && !cpfValido(doc) && !cnpjValido(doc)) return { erro: 'CPF ou CNPJ inválido. Confira os números.' };
  const lista = await asaas(env, '/customers?email=' + encodeURIComponent(email) + '&limit=10');
  const deles = (lista && Array.isArray(lista.data) ? lista.data : []).filter((c) => c && !c.deleted && String(c.email || '').toLowerCase() === email);
  /* o cliente ja anotado na conta vem primeiro (com dois cadastros do mesmo e-mail, e sempre o mesmo) */
  const c = (preferido && deles.find((x) => String(x.id) === String(preferido))) || deles.find((x) => x.cpfCnpj) || deles[0];
  const calar = semAvisos ? { notificationDisabled: true } : {};
  if (c && c.cpfCnpj) {
    if (semAvisos && c.notificationDisabled !== true) await asaas(env, '/customers/' + encodeURIComponent(c.id), 'POST', calar).catch((e) => console.error('avisos do cliente', e && e.message || e));
    return { id: String(c.id) };
  }
  if (!doc) return { precisaDocumento: true };
  if (c) { await asaas(env, '/customers/' + encodeURIComponent(c.id), 'POST', Object.assign({ cpfCnpj: doc }, calar)); return { id: String(c.id) }; }
  const novo = await asaas(env, '/customers', 'POST', Object.assign({ name: nome || email, email: email, cpfCnpj: doc }, whats ? { mobilePhone: whats } : {}, calar));
  return { id: String(novo.id) };
}

async function srvComprar(env, fb, email, pelaCentral, corpo) {
  const ok = await lojaPermitida(env, fb, email, pelaCentral, corpo.loja);
  if (ok.erro) return ok.erro;
  const loja = ok.loja;
  const tipo = String(corpo.servico || '');
  const s = Object.prototype.hasOwnProperty.call(SERVICOS, tipo) ? SERVICOS[tipo] : null;
  if (!s) return falha(400, 'Esse serviço não existe.');
  if (!pelaCentral && corpo.termos !== TERMOS_SERVICOS) return falha(400, 'Leia e aceite os termos da Loja do Ligeiro para continuar.', { termos: TERMOS_SERVICOS });
  /* combinado por fora (so a Central): o dono do Ligeiro ja acertou com a loja; sem cobranca no Asaas, o pedido nasce
     em producao e segue o caminho normal da entrega (mesmas gravacoes de uma entrega, nada no banco) */
  if (pelaCentral && corpo.fora === true) {
    const valorFora = corpo.valor == null || corpo.valor === '' ? 0 : Math.round(Number(corpo.valor));
    if (!Number.isInteger(valorFora) || valorFora < 0 || valorFora > 1000000) return falha(400, 'Valor inválido: de R$ 0 a R$ 10.000.');
    const whatsFora = String(corpo.whatsapp || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    const agoraFora = new Date().toISOString();
    const pf = {
      id: idSrv(), loja: loja.slug, lojaNome: loja.nome, email: loja.dono, servico: tipo, nome: s.nome, valor: valorFora,
      status: 'producao', criadoEm: agoraFora, pagoEm: agoraFora, materialEm: agoraFora, prazoAte: diaDeBrasilia(),
      forma: 'FORA', whatsapp: /^[1-9]\d{9,10}$/.test(whatsFora) ? whatsFora : '', origem: 'fora',
    };
    await gravarServico(env, pf);
    return certo({ pedido: resumoServico(pf) });
  }
  const whats = String(corpo.whatsapp || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (!/^[1-9]\d{9,10}$/.test(whats)) return falha(400, 'Confira o WhatsApp, com o DDD.');
  const lista = await lerListaDaLoja(env, loja.slug);
  if (lista.pedidos.filter((x) => x && x.status === 'aguardando_pagamento').length >= SRV_ABERTOS) return falha(429, 'Você já tem pedidos esperando pagamento. Pague um deles ou espere o link vencer (3 dias).');
  const cli = await clienteDoServico(env, loja.dono, loja.nome, whats, corpo.documento);
  if (cli.erro) return falha(400, cli.erro);
  if (cli.precisaDocumento) return falha(200, 'Para gerar a cobrança, o Asaas pede o CPF ou o CNPJ de quem paga. É só na primeira vez.', { precisaDocumento: true });
  const id = idSrv();
  const agora = new Date();
  const vence = diaDeBrasilia(new Date(agora.getTime() + 3 * 864e5));
  const cob = await asaas(env, '/payments', 'POST', { customer: cli.id, billingType: 'UNDEFINED', value: s.valor / 100, dueDate: vence, description: 'Loja do Ligeiro: ' + s.nome + ' para ' + loja.nome, externalReference: 'srv:' + id });
  const link = /^https:\/\/(www\.|sandbox\.)?asaas\.com\//.test(String(cob.invoiceUrl || '')) ? String(cob.invoiceUrl) : '';
  const p = {
    id: id, loja: loja.slug, lojaNome: loja.nome, email: loja.dono, servico: tipo, nome: s.nome, valor: s.valor,
    status: 'aguardando_pagamento', criadoEm: agora.toISOString(), venceEm: vence, whatsapp: whats,
    origem: pelaCentral ? 'whatsapp' : 'site',
    termos: pelaCentral ? { versao: TERMOS_SERVICOS, em: null, via: 'link' } : { versao: TERMOS_SERVICOS, em: agora.toISOString() },
    asaas: { id: String(cob.id), link: link },
  };
  await gravarServico(env, p);
  return certo({ pedido: resumoServico(p), link: link });
}

/* o video do site: vai na copia da loja do KV (o site ja le essa copia; nenhuma leitura a mais por visita) e numa chave
   pequena que o ligeiro-mp junta quando refaz a copia */
async function videoNoSite(env, slug, v) {
  const publico = v ? { id: v.id, titulo: v.titulo, dur: v.dur, capa: !!v.capa } : null;
  if (publico) await env.CARDAPIO.put('srv:video:' + slug, JSON.stringify(publico)); else await env.CARDAPIO.delete('srv:video:' + slug);
  try {
    const g = await env.CARDAPIO.getWithMetadata('loja:' + slug, { type: 'text' });
    if (g && g.value) {
      const j = JSON.parse(g.value);
      if (j && j.loja) {
        if (publico) j.loja.video = publico; else delete j.loja.video;
        await env.CARDAPIO.put('loja:' + slug, JSON.stringify(j), { metadata: g.metadata || {} });
      }
    }
  } catch (_) { /* a copia se refaz sozinha (ligeiro-mp) e ja junta o video */ }
}
async function srvEscolherVideo(env, fb, email, admin, corpo) {
  const ok = await lojaPermitida(env, fb, email, admin, corpo.loja);
  if (ok.erro) return ok.erro;
  const l = await lerListaDaLoja(env, ok.loja.slug);
  const id = corpo.video == null ? null : String(corpo.video);
  const v = id ? l.videos.find((x) => x && x.id === id) : null;
  if (id && !v) return falha(404, 'Esse vídeo não é desta loja.');
  /* escolher o que ja esta escolhido nao grava nada (as gravacoes do KV sao poucas por dia e de todos) */
  if ((l.noSite || null) === (v ? v.id : null)) return certo({ noSite: l.noSite || null });
  /* pentest 27/11/2026: por e tirar o video do site sem parar gastava as gravacoes do dia do KV (que e de todas as lojas) */
  const hoje = diaDeBrasilia();
  const t = l.trocas && l.trocas.dia === hoje ? l.trocas : { dia: hoje, n: 0 };
  if (t.n >= SRV_TROCAS_DIA) return falha(429, 'Chegou ao limite de ' + SRV_TROCAS_DIA + ' trocas do vídeo do site hoje. Amanhã libera de novo.');
  l.trocas = { dia: hoje, n: t.n + 1 };
  l.noSite = v ? v.id : null;
  await env.CARDAPIO.put('srv:loja:' + ok.loja.slug, JSON.stringify(l));
  await videoNoSite(env, ok.loja.slug, v);
  return certo({ noSite: l.noSite });
}
async function srvApagarVideo(env, fb, email, admin, corpo) {
  const ok = await lojaPermitida(env, fb, email, admin, corpo.loja);
  if (ok.erro) return ok.erro;
  const l = await lerListaDaLoja(env, ok.loja.slug);
  const id = String(corpo.video || '');
  if (!l.videos.some((x) => x && x.id === id)) return falha(404, 'Esse vídeo não é desta loja.');
  l.videos = l.videos.filter((x) => x && x.id !== id);
  const tirouDoSite = l.noSite === id;
  if (tirouDoSite) l.noSite = null;
  await env.CARDAPIO.put('srv:loja:' + ok.loja.slug, JSON.stringify(l));
  if (tirouDoSite) await videoNoSite(env, ok.loja.slug, null);
  await env.CARDAPIO.delete('srv:v:' + id).catch(() => {});
  await env.CARDAPIO.delete('srv:c:' + id).catch(() => {});
  return certo({ videos: l.videos, noSite: l.noSite });
}

/* o dono troca o nome de um video (ex.: "Combo da semana" vira "Promocao de sabado"); o pedido guarda o nome original.
   Se o video esta no site, o nome muda la tambem. Ate SRV_RENOMES_DIA trocas por loja por dia. */
async function srvRenomearVideo(env, fb, email, admin, corpo) {
  const ok = await lojaPermitida(env, fb, email, admin, corpo.loja);
  if (ok.erro) return ok.erro;
  const titulo = textoLimpo(corpo.titulo, 60);
  if (titulo.length < 2) return falha(400, 'Escreva o nome do vídeo.');
  const l = await lerListaDaLoja(env, ok.loja.slug);
  const v = l.videos.find((x) => x && x.id === String(corpo.video || ''));
  if (!v) return falha(404, 'Esse vídeo não é desta loja.');
  if (v.titulo === titulo) return certo({ videos: l.videos, noSite: l.noSite });
  const hoje = diaDeBrasilia();
  const r = l.renomes && l.renomes.dia === hoje ? l.renomes : { dia: hoje, n: 0 };
  if (r.n >= SRV_RENOMES_DIA) return falha(429, 'Chegou ao limite de ' + SRV_RENOMES_DIA + ' trocas de nome hoje. Amanhã libera de novo.');
  v.titulo = titulo;
  l.renomes = { dia: hoje, n: r.n + 1 };
  await env.CARDAPIO.put('srv:loja:' + ok.loja.slug, JSON.stringify(l));
  if (l.noSite === v.id) await videoNoSite(env, ok.loja.slug, v);
  return certo({ videos: l.videos, noSite: l.noSite });
}

/* ---------- Central ---------- */
async function srvPedido(env, id) { return ID_SRV.test(String(id || '')) ? kvJson(env, 'srv:p:' + id) : null; }
const PAGOS_SRV = ['material', 'producao', 'entregue'];
async function srvEtapa(env, corpo) {
  const p = await srvPedido(env, corpo.id);
  if (!p) return falha(404, 'Pedido não encontrado.');
  if (p.status !== 'material') return falha(409, 'Esse pedido não está esperando o material.');
  const hoje = diaDeBrasilia();
  p.status = 'producao'; p.materialEm = new Date().toISOString(); p.prazoAte = maisDiasUteis(hoje, (SERVICOS[p.servico] || {}).dias || 5);
  await gravarServico(env, p);
  return certo({ pedido: resumoServico(p) });
}
/* o arquivo entregue: o video (MP4 com "ftyp", ate 15 MB) ou a capa dele (JPG) */
async function srvSubir(request, env) {
  const u = new URL(request.url);
  const tipo = u.searchParams.get('tipo');
  const p = await srvPedido(env, u.searchParams.get('pedido'));
  if (!p) return falha(404, 'Pedido não encontrado.');
  if (p.servico !== 'video' || PAGOS_SRV.indexOf(p.status) < 0) return falha(409, 'Esse pedido não recebe vídeo.');
  const max = tipo === 'capa' ? SRV_CAPA_MAX : SRV_VIDEO_MAX;
  const tamanho = Number(request.headers.get('Content-Length') || 0);
  if (tamanho > max) return falha(413, tipo === 'capa' ? 'A capa passou de 400 KB.' : 'O vídeo passou de 15 MB. Comprima antes (ferramentas/comprimir-video.bat).');
  const dados = new Uint8Array(await request.arrayBuffer());
  if (!dados.length || dados.length > max) return falha(413, 'Arquivo vazio ou grande demais.');
  if (tipo === 'video') {
    const ftyp = String.fromCharCode(dados[4], dados[5], dados[6], dados[7]) === 'ftyp';
    if (!ftyp) return falha(415, 'Mande o vídeo em MP4 (o comprimir-video.bat já gera assim).');
    const dur = Math.round(Number(u.searchParams.get('dur')) || 0);
    if (!(dur > 0 && dur <= 30)) return falha(400, 'O vídeo tem que ter até 20 segundos.');
    const id = idSrv();
    await env.CARDAPIO.put('srv:v:' + id, dados, { metadata: { pedido: p.id, loja: p.loja, bytes: dados.length, dur: dur } });
    return certo({ id: id, bytes: dados.length, dur: dur });
  }
  if (tipo === 'capa') {
    const id = String(u.searchParams.get('id') || '');
    if (!ID_SRV.test(id)) return falha(400, 'Falta o vídeo da capa.');
    const g = await env.CARDAPIO.getWithMetadata('srv:v:' + id, { type: 'stream' }).catch(() => null);
    if (g && g.value && g.value.cancel) g.value.cancel().catch(() => {});
    if (!g || !g.metadata || g.metadata.pedido !== p.id) return falha(404, 'Esse vídeo não é deste pedido.');
    if (!(dados[0] === 0xff && dados[1] === 0xd8 && dados[2] === 0xff)) return falha(415, 'A capa tem que ser JPG.');
    await env.CARDAPIO.put('srv:c:' + id, dados, { metadata: { pedido: p.id, bytes: dados.length } });
    return certo({ id: id });
  }
  return falha(400, 'Tipo de arquivo desconhecido.');
}
async function srvEntregar(env, corpo) {
  const p = await srvPedido(env, corpo.id);
  if (!p) return falha(404, 'Pedido não encontrado.');
  if (['material', 'producao'].indexOf(p.status) < 0) return falha(409, 'Esse pedido não está em produção.');
  const titulo = textoLimpo(corpo.titulo, 60);
  let video = null;
  if (p.servico === 'video') {
    const id = String(corpo.video || '');
    if (!ID_SRV.test(id)) return falha(400, 'Mande o vídeo antes de entregar.');
    const g = await env.CARDAPIO.getWithMetadata('srv:v:' + id, { type: 'stream' }).catch(() => null);
    if (g && g.value && g.value.cancel) g.value.cancel().catch(() => {});
    if (!g || !g.metadata || g.metadata.pedido !== p.id) return falha(404, 'Esse vídeo não é deste pedido.');
    const c = await env.CARDAPIO.getWithMetadata('srv:c:' + id, { type: 'stream' }).catch(() => null);
    if (c && c.value && c.value.cancel) c.value.cancel().catch(() => {});
    if (!titulo) return falha(400, 'Dê um nome ao vídeo (a loja vê).');
    const l = await lerListaDaLoja(env, p.loja);
    if (l.videos.length >= SRV_VIDEOS && !l.videos.some((x) => x.id === id)) return falha(409, 'A loja já tem 10 vídeos. Apague um antes de entregar este.');
    video = { id: id, titulo: titulo, dur: Number(g.metadata.dur) || 0, bytes: Number(g.metadata.bytes) || 0, capa: !!(c && c.metadata), em: new Date().toISOString(), pedido: p.id };
    l.videos = [video].concat(l.videos.filter((x) => x && x.id !== id));
    if (corpo.noSite === true) l.noSite = id;
    await env.CARDAPIO.put('srv:loja:' + p.loja, JSON.stringify(l));
    if (corpo.noSite === true) await videoNoSite(env, p.loja, video);
    p.video = id;
  }
  p.status = 'entregue'; p.entregueEm = new Date().toISOString();
  if (titulo) p.titulo = titulo;
  await gravarServico(env, p);
  let avisado = false;
  if (corpo.avisar !== false && env.EMAIL_URL && env.EMAIL_TOKEN) {
    const onde = p.servico === 'video' ? 'Ele já está em Minha loja, Vídeos da loja' + (corpo.noSite === true ? ', e aparecendo no site da sua loja.' : '.') : 'Os arquivos chegam pelo WhatsApp.';
    avisado = await mandarEmail(env, p.email, emailDoServico(p.nome + ' pronto', 'Pronto: ' + p.nome + (titulo ? ' (' + titulo + ')' : '') + ' para a ' + p.lojaNome + '. ' + onde, SITE + '/painel/' + p.loja)).catch(() => false);
  }
  return certo({ pedido: resumoServico(p), avisado: avisado });
}
async function srvReembolsar(env, corpo) {
  const p = await srvPedido(env, corpo.id);
  if (!p) return falha(404, 'Pedido não encontrado.');
  if (PAGOS_SRV.indexOf(p.status) < 0) return falha(409, 'Só dá para reembolsar pedido pago.');
  const motivo = textoLimpo(corpo.motivo, 300);
  if (motivo.length < 5) return falha(400, 'Escreva o motivo (a loja vê).');
  const pago = Number(p.valorPago || p.valor) || 0;
  const ja = Number(p.reembolso && p.reembolso.valor) || 0;
  const valor = corpo.valor == null ? pago - ja : Math.round(Number(corpo.valor));
  if (!Number.isInteger(valor) || valor <= 0 || valor > pago - ja) return falha(400, 'Valor inválido: dá para devolver até ' + reais(pago - ja) + '.');
  if (corpo.manual !== true && (p.origem === 'fora' || !p.asaas)) return falha(409, 'Esse foi combinado por fora: o dinheiro não passou pelo Asaas. Devolva por fora e marque "Já devolvi por fora".', { manual: true });
  if (corpo.manual !== true) {
    try { await asaas(env, '/payments/' + encodeURIComponent(p.asaas.id) + '/refund', 'POST', { value: valor / 100, description: motivo }); } catch (e) {
      console.error('reembolso servico', e && e.message || e);
      return falha(409, 'O Asaas não devolveu (boleto não volta sozinho). Devolva por Pix para a loja e marque "Já devolvi por fora".', { manual: true });
    }
  }
  const total = ja + valor;
  p.reembolso = { valor: total, motivo: motivo, em: new Date().toISOString(), manual: corpo.manual === true };
  if (total >= pago) p.status = 'reembolsado';
  await gravarServico(env, p);
  if (env.EMAIL_URL && env.EMAIL_TOKEN) await mandarEmail(env, p.email, emailDoServico('Reembolso da Loja do Ligeiro', 'Devolvemos ' + reais(valor) + ' do pedido ' + p.nome + ' da ' + p.lojaNome + '. Motivo: ' + motivo + ' No Pix, o valor volta para a conta de quem pagou; no cartão, aparece como estorno na fatura.', SITE + '/servicos/' + p.loja + '/meus')).catch(() => false);
  return certo({ pedido: resumoServico(p) });
}

/* ---------- aviso do Asaas de uma cobranca de servico ---------- */
async function avisoDeServico(env, pag, evento) {
  const id = String(pag.externalReference || '').slice(4);
  if (!ID_SRV.test(id)) return json({ ok: true, ignorado: 'referencia de servico torta' });
  /* sem o KV nao ha como achar o pedido. Erro aqui seria para sempre, e a fila do Asaas (sequencial) pararia com as
     mensalidades de todo mundo atras: responde 200 e o admin recebe e-mail para marcar na mao */
  if (!env.CARDAPIO) {
    await avisarAdmin(env, 'Pagamento de serviço sem o KV', 'Chegou o aviso da cobrança ' + String(pag.id) + ' (Loja do Ligeiro, srv:' + id + '), mas o ligeiro-asaas está sem o KV CARDAPIO ligado. Ligue em Settings > Bindings (Variable name CARDAPIO) e confira o pedido na Central.');
    return json({ ok: true, ignorado: 'sem KV' });
  }
  /* quem manda e o Asaas: a cobranca e lida de novo pela chave da API */
  const real = await asaas(env, '/payments/' + encodeURIComponent(pag.id)).catch((e) => { if (e && e.status === 404) return null; throw e; });
  if (!real || String(real.externalReference || '') !== 'srv:' + id) return json({ ok: true, ignorado: 'cobranca desconhecida' });
  const p = await srvPedido(env, id);
  if (!p) {
    /* o KV leva ate 1 minuto para espalhar: aviso de cobranca nova ainda sem o pedido, o Asaas tenta de novo */
    const criada = Date.parse(real.dateCreated || '') || 0;
    if (criada && Date.now() - criada < 10 * 60 * 1000) return json({ ok: false, erro: 'pedido ainda chegando' }, 500);
    await avisarAdmin(env, 'Cobrança de serviço sem pedido', 'A cobrança ' + String(real.id) + ' (srv:' + id + ') não tem pedido na Loja do Ligeiro. Confira no Asaas.');
    return json({ ok: true, ignorado: 'pedido desconhecido' });
  }
  if (!p.asaas || p.asaas.id !== String(real.id)) return json({ ok: true, ignorado: 'outra cobranca' });
  const st = String(real.status || '');
  if (['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].indexOf(st) >= 0) {
    if (p.status !== 'aguardando_pagamento' && p.status !== 'cancelado') return json({ ok: true, repetido: true });
    /* o valor pago tem que cobrir o preco do pedido (cobranca mexida no Asaas para menos nao libera o servico) */
    const pagoCentavos = Math.round(Number(real.value || 0) * 100) || 0;
    if (p.valor > 0 && pagoCentavos < p.valor) {
      await avisarAdmin(env, 'Pagamento menor que o pedido', 'A cobrança ' + String(real.id) + ' de ' + p.nome + ' (' + p.lojaNome + ') foi paga com ' + reais(pagoCentavos) + ', mas o pedido é de ' + reais(p.valor) + '. O pedido não foi liberado. Confira no Asaas.');
      return json({ ok: true, ignorado: 'valor menor que o pedido' });
    }
    p.status = 'material'; p.pagoEm = new Date().toISOString(); p.forma = String(real.billingType || ''); p.valorPago = Math.round(Number(real.value || 0) * 100) || p.valor;
    await gravarServico(env, p);
    await avisarAdmin(env, 'Pedido pago na Loja do Ligeiro', p.nome + ' para ' + p.lojaNome + ' (' + reais(p.valorPago) + ', ' + (p.forma || 'Asaas') + '). WhatsApp: ' + p.whatsapp + '. Chame para pegar o material.');
    if (env.EMAIL_URL && env.EMAIL_TOKEN) await mandarEmail(env, p.email, emailDoServico('Pagamento confirmado', 'Recebemos o pagamento de ' + p.nome + ' para a ' + p.lojaNome + '. A gente chama você no WhatsApp para pegar o material. O prazo começa quando o material chega.', SITE + '/servicos/' + p.loja + '/meus')).catch(() => false);
    return json({ ok: true, servico: 'pago' });
  }
  if (['REFUNDED', 'REFUND_IN_PROGRESS'].indexOf(st) >= 0) {
    if (p.status === 'reembolsado') return json({ ok: true, repetido: true });
    p.status = 'reembolsado';
    p.reembolso = p.reembolso || { valor: p.valorPago || p.valor, motivo: 'Estorno pelo Asaas.', em: new Date().toISOString() };
    await gravarServico(env, p);
    return json({ ok: true, servico: 'reembolsado' });
  }
  if (/^CHARGEBACK|AWAITING_CHARGEBACK/.test(st)) {
    if (p.status !== 'contestado') { p.status = 'contestado'; await gravarServico(env, p); await avisarAdmin(env, 'Contestação na Loja do Ligeiro', p.nome + ' da ' + p.lojaNome + ': o pagador contestou no cartão. Veja no Asaas e, se for o vídeo, tire da loja pela Central enquanto a contestação não termina.'); }
    return json({ ok: true, servico: 'contestado' });
  }
  if ((evento === 'PAYMENT_OVERDUE' || evento === 'PAYMENT_DELETED' || st === 'OVERDUE' || real.deleted) && p.status === 'aguardando_pagamento') {
    p.status = 'cancelado'; await gravarServico(env, p);
    return json({ ok: true, servico: 'link vencido' });
  }
  return json({ ok: true, ignorado: 'status ' + st });
}
function emailDoServico(assunto, texto, link, tom) {
  /* os e-mails da Loja do Ligeiro no mesmo modelo dos outros */
  return emailMarca({
    assunto: 'Ligeiro: ' + assunto, tom: tom || 'pago', titulo: assunto, sub: ['Loja do Ligeiro'], ola: 'Olá!', texto: texto,
    botao: link ? { texto: 'Abrir no Ligeiro', url: link } : null, fecho: 'Dúvida? É só responder este e-mail.',
  });
}

/* ---------- o video e a capa, para o site (Range: o iPhone so toca video que responde por pedacos) ---------- */
async function servirMidia(request, env, qual, id) {
  if (!env.CARDAPIO) return new Response('404', { status: 404 });
  const g = await env.CARDAPIO.getWithMetadata('srv:' + qual + ':' + id, { type: 'arrayBuffer', cacheTtl: 86400 }).catch(() => null);
  if (!g || !g.value) return new Response('404', { status: 404 });
  const tudo = new Uint8Array(g.value);
  const cab = { 'Content-Type': qual === 'v' ? 'video/mp4' : 'image/jpeg', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' };
  const faixa = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') || '');
  if (faixa && qual === 'v') {
    let ini = faixa[1] === '' ? NaN : Number(faixa[1]);
    let fim = faixa[2] === '' ? NaN : Number(faixa[2]);
    if (isNaN(ini)) { ini = Math.max(0, tudo.length - (fim || 0)); fim = tudo.length - 1; }
    if (isNaN(fim) || fim >= tudo.length) fim = tudo.length - 1;
    if (ini > fim || ini >= tudo.length) return new Response(null, { status: 416, headers: Object.assign({ 'Content-Range': 'bytes */' + tudo.length }, cab) });
    const pedaco = tudo.slice(ini, fim + 1);
    return new Response(request.method === 'HEAD' ? null : pedaco, { status: 206, headers: Object.assign({ 'Content-Range': 'bytes ' + ini + '-' + fim + '/' + tudo.length, 'Content-Length': String(pedaco.length) }, cab) });
  }
  return new Response(request.method === 'HEAD' ? null : tudo, { status: 200, headers: Object.assign({ 'Content-Length': String(tudo.length) }, cab) });
}
