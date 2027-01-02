'use strict';
/**
 * Modo de uso (Culto x Pessoal), tela de boas-vindas e teste pré-culto
 * (v0.11.0) — lógica pura, compartilhada PC/celular e testável fora do
 * Electron. Quem coleta os fatos (monitores, celular, internet,
 * atualização) é o processo principal; aqui só se decide o resultado
 * de cada item do checklist, em PT-BR, sem travar o uso se algo falhar.
 *
 * Padrão seguro: modo "culto" (o programa nasceu para a igreja e quem já
 * usa está nesse uso) e boas-vindas aparecendo ao abrir (é onde fica o
 * QR Code e o teste). Trocar para "pessoal" não apaga nada: só muda o
 * destaque da tela inicial; o teste continua disponível nos dois modos.
 */
(function (root) {
  const USE_MODES = ['culto', 'pessoal'];

  function normalizeUseMode(mode) {
    return USE_MODES.includes(mode) ? mode : 'culto';
  }

  /** Ajustes novos com padrão seguro; não mexe nos demais ajustes. */
  function normalizeUseSettings(settings) {
    const s = settings || {};
    return {
      useMode: normalizeUseMode(s.useMode),
      // Só some se a pessoa desmarcar de propósito.
      showWelcomeOnStart: s.showWelcomeOnStart !== false,
    };
  }

  function shouldShowWelcome(settings) {
    return normalizeUseSettings(settings).showWelcomeOnStart;
  }

  /** Celular "conectado" = acessou o controle há pouco (ele consulta
   *  /api/state a cada poucos segundos enquanto está aberto). */
  function phoneConnected(lastSeenAt, now, windowMs) {
    const last = Number(lastSeenAt) || 0;
    if (!last) return false;
    return (Number(now) || Date.now()) - last <= (windowMs || 20000);
  }

  function agoText(lastSeenAt, now) {
    const last = Number(lastSeenAt) || 0;
    if (!last) return 'ainda não acessou desde que o programa abriu';
    const sec = Math.max(0, Math.round(((Number(now) || Date.now()) - last) / 1000));
    if (sec < 5) return 'agora mesmo';
    if (sec < 60) return `há ${sec} segundos`;
    const min = Math.round(sec / 60);
    return min === 1 ? 'há 1 minuto' : `há ${min} minutos`;
  }

  const item = (id, label, status, detail, hint) => ({
    id, label, status, detail: detail || '', hint: hint || '',
  });

  /**
   * Avalia o checklist pré-culto a partir dos fatos coletados.
   * status: 'pass' (passou) | 'fail' (falhou) | 'warn' (atenção) |
   *         'pending' (ainda não testado/confirmado)
   * input = {
   *   displays: { count, projectionOpen },
   *   testScreen: { shown, confirmed: true|false|null },
   *   sound: { played, confirmed: true|false|null },
   *   phone: { lastSeenAt, now, remoteError },
   *   internet: { checked, ok },
   *   update: { state, version, current },
   * }
   */
  function evaluatePreflight(input) {
    const inp = input || {};
    const out = [];

    // (a) Segundo monitor / projeção aberta nele.
    const d = inp.displays || {};
    if (!d.count) {
      out.push(item('monitor', 'Segundo monitor (telão/TV)', 'pending',
        'Ainda não conferido.', 'Toque em "Rodar testes".'));
    } else if (d.count >= 2 && d.projectionOpen) {
      out.push(item('monitor', 'Segundo monitor (telão/TV)', 'pass',
        `${d.count} telas detectadas e a projeção está aberta na tela da igreja.`));
    } else if (d.count >= 2) {
      out.push(item('monitor', 'Segundo monitor (telão/TV)', 'warn',
        `${d.count} telas detectadas, mas a projeção ainda não abriu.`,
        'Toque em "Testar projeção" aqui embaixo: ela abre sozinha na segunda tela.'));
    } else {
      out.push(item('monitor', 'Segundo monitor (telão/TV)', 'fail',
        'Só 1 tela detectada: o telão/TV não foi reconhecido pelo PC.',
        'Confira o cabo HDMI, ligue o projetor/TV e, no Windows, aperte Win+P e escolha "Estender". Depois rode os testes de novo.'));
    }

    // (b) Tela/vídeo de teste projetado de verdade (confirmação visual).
    const t = inp.testScreen || {};
    if (t.confirmed === true) {
      out.push(item('test-screen', 'Imagem saindo na projeção', 'pass',
        'Você confirmou que viu a tela de teste no telão/TV.'));
    } else if (t.confirmed === false) {
      out.push(item('test-screen', 'Imagem saindo na projeção', 'fail',
        'A tela de teste não apareceu no telão/TV.',
        'Confira: projeção aberta, projetor/TV na entrada certa (HDMI 1/2) e Win+P em "Estender" (não "Somente tela do PC").'));
    } else if (t.shown) {
      out.push(item('test-screen', 'Imagem saindo na projeção', 'pending',
        'Tela de teste projetada. Olhe para o telão/TV e confirme aqui: viu "TESTE DE PROJEÇÃO"?',
        'Use os botões "Vi no telão" / "Não vi".'));
    } else {
      out.push(item('test-screen', 'Imagem saindo na projeção', 'pending',
        'Ainda não testado.',
        'Toque em "Testar projeção": aparece uma tela bem visível no telão, sem depender de internet nem do YouTube.'));
    }

    // (c) Som (tom de teste + confirmação de quem ouve).
    const s = inp.sound || {};
    if (s.confirmed === true) {
      out.push(item('sound', 'Som', 'pass', 'Você confirmou que ouviu o som de teste.'));
    } else if (s.confirmed === false) {
      out.push(item('sound', 'Som', 'fail',
        'O som de teste não foi ouvido.',
        'Confira o volume do PC e da mesa/caixa, se a saída de som certa está escolhida no Windows e se nada está no mudo.'));
    } else if (s.played) {
      out.push(item('sound', 'Som', 'pending',
        'Som de teste tocado neste PC. Ouviu aí na igreja?',
        'Use os botões "Ouvi" / "Não ouvi". Se o som sai pelo HDMI do telão, confirme que ele está ligado.'));
    } else {
      out.push(item('sound', 'Som', 'pending', 'Ainda não testado.',
        'Toque em "Testar som": toca um tom curto neste PC.'));
    }

    // (d) Celular conectado (último acesso ao controle).
    const ph = inp.phone || {};
    if (ph.remoteError) {
      out.push(item('phone', 'Celular conectado', 'fail',
        'O controle pelo celular não ligou neste PC.',
        'Feche e abra o Adorador. Se continuar, outro programa pode estar usando a porta do controle (4780).'));
    } else if (phoneConnected(ph.lastSeenAt, ph.now)) {
      out.push(item('phone', 'Celular conectado', 'pass',
        `Celular acessou o controle ${agoText(ph.lastSeenAt, ph.now)}.`));
    } else if (ph.lastSeenAt) {
      out.push(item('phone', 'Celular conectado', 'warn',
        `O celular acessou ${agoText(ph.lastSeenAt, ph.now)}, mas não está falando com o PC agora.`,
        'Abra o controle no celular de novo (QR Code aqui do lado), com celular e PC na mesma rede Wi-Fi.'));
    } else {
      out.push(item('phone', 'Celular conectado', 'pending',
        'Nenhum celular acessou o controle ainda.',
        'Escaneie o QR Code aqui do lado, com celular e PC na mesma rede Wi-Fi. Se o Wi-Fi da igreja isola os aparelhos, use o ponto de acesso móvel do PC (ajuda em "Controlar pelo celular").'));
    }

    // (e) Internet / YouTube.
    const net = inp.internet || {};
    if (!net.checked) {
      out.push(item('internet', 'Internet / YouTube', 'pending',
        'Ainda não conferido.', 'Toque em "Rodar testes".'));
    } else if (net.ok) {
      out.push(item('internet', 'Internet / YouTube', 'pass',
        'O PC alcançou o YouTube agora: os hinos devem carregar.'));
    } else {
      out.push(item('internet', 'Internet / YouTube', 'fail',
        'O PC não alcançou o YouTube agora.',
        'Confira o Wi-Fi/cabo do PC. Sem internet, vídeos do YouTube não tocam; arquivos deste PC, Bíblia já baixada e telas de espera continuam funcionando.'));
    }

    // (f) Atualização disponível (não é falha: é aviso).
    const up = inp.update || {};
    if (up.state === 'available') {
      out.push(item('update', 'Atualização do Adorador', 'warn',
        `Tem versão nova: v${up.version} (você está na v${up.current || ''}).`,
        'Melhor atualizar depois do culto, com calma: o aviso fica no topo da tela do operador.'));
    } else if (up.state === 'downloaded') {
      out.push(item('update', 'Atualização do Adorador', 'warn',
        `A v${up.version} já está baixada e pronta para instalar.`,
        'Instale depois do culto pelo aviso no topo da tela do operador.'));
    } else if (up.state === 'downloading' || up.state === 'checking') {
      out.push(item('update', 'Atualização do Adorador', 'pending',
        'Conferindo/baixando atualização…'));
    } else if (up.state === 'none') {
      out.push(item('update', 'Atualização do Adorador', 'pass',
        `Você já está na versão mais nova${up.current ? ' (v' + up.current + ')' : ''}.`));
    } else if (up.state === 'error') {
      out.push(item('update', 'Atualização do Adorador', 'warn',
        'Não consegui conferir atualização agora (sem internet?).',
        'Não impede o culto. Confira depois em Atualizações.'));
    } else {
      out.push(item('update', 'Atualização do Adorador', 'pending',
        'Ainda não conferido.', 'Toque em "Rodar testes".'));
    }

    return out;
  }

  /** Resumo curto para a tela: quantos passaram/falharam/faltam. */
  function preflightSummary(results) {
    const list = results || [];
    const count = (status) => list.filter((r) => r.status === status).length;
    const summary = {
      total: list.length, pass: count('pass'), fail: count('fail'),
      warn: count('warn'), pending: count('pending'),
    };
    summary.ready = summary.fail === 0 && summary.pending === 0;
    summary.text = summary.ready
      ? (summary.warn
        ? 'Tudo testado. Só ficou aviso (não impede o culto) — pode começar.'
        : 'Tudo certo nos testes — pode começar. Bom culto!')
      : `Testes: ${summary.pass} ok, ${summary.fail} com problema, ` +
        `${summary.pending} faltando confirmar. Dá para começar mesmo assim; nada aqui trava o uso.`;
    return summary;
  }

  const api = {
    USE_MODES, normalizeUseMode, normalizeUseSettings, shouldShowWelcome,
    phoneConnected, agoText, evaluatePreflight, preflightSummary,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AdoradorPreflight = api;
})(typeof window !== 'undefined' ? window : null);
