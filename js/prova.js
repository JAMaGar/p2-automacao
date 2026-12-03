/* Página do aluno: entrada (RM + senha própria) → iniciar → responder (salvamento automático) → enviar → recibo/resultado. */
(function () {
  "use strict";
  var $ = P2.$, $$ = P2.$$, esc = P2.esc;
  var sessao = null;            // {token, aluno:{rm,nome,versao}}
  var prova = null;             // prova pública (sem gabarito)
  var prazo = 0, desvio = 0;    // prazo_ms do servidor; desvio = relógio do servidor − relógio local
  var resp = {};                // respostas atuais
  var sujo = false, salvando = false, tSalvar = null, tRelogio = null, tEspera = null;
  var enviando = false, saidas = 0, enviadoAuto = false;
  var envioId = "", inicioAtual = "";

  /* ── utilidades ─────────────────────────────────────────────────────── */
  function aviso(html, tipo) { $("#msg").innerHTML = html ? '<div class="' + (tipo || "aviso") + '">' + html + "</div>" : ""; }
  function tela(id) {
    ["entrada", "antes", "prova", "recibo"].forEach(function (t) { $("#tela-" + t).hidden = t !== id; });
    $("#barra").hidden = id !== "prova";
    document.body.classList.toggle("com-barra", id === "prova");
  }
  function chaveLocal() { return "p2aut:" + (sessao ? sessao.aluno.rm : "") + ":" + inicioAtual; }
  function guardarLocal() { if (inicioAtual) try { localStorage.setItem(chaveLocal(), JSON.stringify({ t: agoraServ(), r: resp })); } catch (e) {} }
  function lerLocal() { try { return JSON.parse(localStorage.getItem(chaveLocal()) || "null"); } catch (e) { return null; } }
  function agoraServ() { return Date.now() + desvio; }
  function acertarRelogio(j) { if (j && j.agora_ms) desvio = j.agora_ms - Date.now(); }

  function api(corpo, tent) {
    if (sessao && corpo.acao !== "entrar") corpo.token = sessao.token;
    return P2.chamar(corpo, tent).then(function (j) {
      if (!j.ok && j.status === 401 && corpo.acao !== "entrar") {
        sair(j.erro && /redefinida/.test(j.erro) ? j.erro : "Sua sessão expirou. Entre de novo com o RM e a senha: suas respostas estão guardadas.");
      }
      return j;
    });
  }

  function confirmar(txt) {
    return new Promise(function (ok) {
      $("#dlg-txt").innerHTML = txt; $("#dlg").hidden = false;
      $("#dlg-sim").onclick = function () { $("#dlg").hidden = true; ok(true); };
      $("#dlg-nao").onclick = function () { $("#dlg").hidden = true; ok(false); };
    });
  }

  function sair(msg) {
    clearInterval(tRelogio); clearTimeout(tSalvar); clearTimeout(tEspera);
    sessao = null; prova = null;
    try { sessionStorage.removeItem("p2aut:sessao"); } catch (e) {}
    tela("entrada"); modo(false);
    $("#msg-entrada").innerHTML = msg ? '<div class="aviso">' + esc(msg) + "</div>" : "";
  }

  /* ── entrada ────────────────────────────────────────────────────────── */
  var criando = false;
  function modo(criar) {
    criando = criar;
    $("#modo-entrar").classList.toggle("on", !criar); $("#modo-criar").classList.toggle("on", criar);
    $("#blk-senha2").hidden = !criar; $("#dica-criar").hidden = !criar;
    $("#senha2").required = criar; $("#senha2").value = "";
    $("#rot-senha").textContent = criar ? "Crie uma senha" : "Senha";
    $("#senha").autocomplete = criar ? "new-password" : "current-password";
    $("#btn-entrar").textContent = criar ? "Criar senha e entrar" : "Entrar";
    $("#msg-entrada").innerHTML = "";
  }
  $("#modo-entrar").onclick = function () { modo(false); };
  $("#modo-criar").onclick = function () { modo(true); };

  $("#form-entrada").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var senha = $("#senha").value;
    if (criando && senha !== $("#senha2").value) { $("#msg-entrada").innerHTML = '<div class="erro">As duas senhas não são iguais.</div>'; return; }
    if (criando && senha.length < 6) { $("#msg-entrada").innerHTML = '<div class="erro">A senha deve ter pelo menos 6 caracteres.</div>'; return; }
    var b = $("#btn-entrar"); b.disabled = true;
    $("#msg-entrada").innerHTML = '<div class="info">Conferindo…</div>';
    P2.chamar({ acao: "entrar", rm: $("#rm").value, senha: senha, criar: criando }, 3).then(function (j) {
      b.disabled = false;
      if (!j.ok) {
        if (j.primeiro_acesso) modo(true);                      // troca para «Primeiro acesso» (limpa a mensagem) e só depois explica
        $("#msg-entrada").innerHTML = '<div class="erro">' + esc(j.erro) + "</div>";
        return;
      }
      sessao = { token: j.token, aluno: j.aluno, criada: !!j.criada };
      try { sessionStorage.setItem("p2aut:sessao", JSON.stringify(sessao)); } catch (e) {}
      $("#msg-entrada").innerHTML = ""; $("#senha").value = ""; $("#senha2").value = "";
      seguir(j.estado);
    });
  });
  $("#sair1").onclick = $("#sair2").onclick = function (e) { e.preventDefault(); sair(""); };

  /* Decide a tela a partir do estado devolvido pelo servidor. */
  function seguir(est) {
    aviso("");
    if (!est || est.estado === "nao_iniciada") return mostrarAntes(est || {});
    if (est.estado === "em_andamento") return retomar();
    mostrarRecibo(est);
  }

  function mostrarAntes(est) {
    tela("antes");
    $("#a-nome").textContent = sessao.aluno.nome.split(" ")[0];
    $("#a-aviso-senha").innerHTML = sessao.criada
      ? '<div class="pessoa">Senha criada para <b>' + esc(sessao.aluno.nome) + "</b> (RM " + esc(sessao.aluno.rm) +
        "). Se este <b>não é o seu nome</b>, saia e avise o professor agora.</div>" : "";
    clearTimeout(tEspera);
    if (est.aberta) {
      $("#a-situacao").innerHTML = '<div class="ok">A prova está aberta. Quando estiver pronto, clique abaixo.</div>';
      $("#btn-iniciar").hidden = false;
    } else {
      $("#a-situacao").innerHTML = '<div class="info">A prova ainda não foi aberta pelo professor. Esta página confere sozinha a cada 20 segundos.</div>';
      $("#btn-iniciar").hidden = true;
      tEspera = setTimeout(function () {
        api({ acao: "estado" }).then(function (j) { if (j.ok && sessao) seguir(j.estado); else if (sessao) mostrarAntes(est); });
      }, 20000);
    }
  }

  $("#btn-iniciar").addEventListener("click", function () {
    confirmar("Iniciar a prova agora? O cronômetro de <b>90 minutos</b> começa no clique e não pode ser pausado.").then(function (sim) {
      if (!sim) return;
      $("#btn-iniciar").disabled = true;
      retomar().then(function () { $("#btn-iniciar").disabled = false; });
    });
  });

  /* iniciar_ no servidor: cria a prova (1ª vez) ou devolve a que está em andamento. */
  function retomar() {
    aviso('<div class="info">Carregando a prova…</div>', "");
    return api({ acao: "iniciar" }, 4).then(function (j) {
      if (!j.ok) { aviso(esc(j.erro), "erro"); if (j.status !== 401) mostrarAntes({ aberta: false }); return; }
      aviso("");
      if (!j.prova) return seguir(j.estado);
      prova = j.prova; prazo = j.estado.prazo_ms; acertarRelogio(j.estado);
      resp = j.rascunho || {}; inicioAtual = String(j.estado.inicio || "");
      var loc = lerLocal();          // alteração feita neste aparelho depois do último salvamento no servidor
      if (loc && loc.r && loc.t > (j.salvo_ms || 0) && JSON.stringify(loc.r) !== JSON.stringify(resp)) {
        resp = loc.r; sujo = true;
      }
      envioId = "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      desenhar();
      tela("prova");
      $("#b-aluno").textContent = sessao.aluno.nome + " · RM " + sessao.aluno.rm;
      $("#b-salvo").textContent = j.salvo_em ? "salvo " + j.salvo_em.slice(11, 16) : "nada salvo ainda";
      clearInterval(tRelogio); tRelogio = setInterval(tique, 500); tique();
      if (sujo) agendarSalvar(500);
    });
  }

  /* ── desenho da prova ───────────────────────────────────────────────── */
  function desenhar() {
    var h = "";
    h += '<div class="cartao cab-prova"><h1>' + esc(prova.titulo) + '</h1><p>' + prova.questoes.length + " questões objetivas · Total: 10,0 pontos · Duração: " +
         prova.duracao_min + " minutos</p></div>";
    prova.questoes.forEach(function (q, n) {
      h += '<article class="cartao questao" id="q-' + q.id + '"><div class="q-cab"><span class="q-num">' + (n + 1) +
           '</span><span class="q-aula">' + esc(q.aula) + '</span><span class="q-pts">' + P2.pts(q.pontos) + " pt</span></div>";
      h += '<div class="q-enun">' + q.enunciado + "</div><div class=\"alts\">";
      q.alternativas.forEach(function (a, i) {
        h += '<label class="alt"><input type="radio" name="' + q.id + '" value="' + i + '"' +
             (String(resp[q.id]) === String(i) ? " checked" : "") + '><span class="alt-l">' + P2.letra(i) +
             ')</span><span>' + a + "</span></label>";
      });
      h += '</div><button class="btn-limpar" data-q="' + q.id + '" type="button">limpar resposta</button></article>';
    });
    $("#questoes").innerHTML = h;
    $$("#questoes input[type=radio]").forEach(function (el) {
      el.addEventListener("change", function () { resp[el.name] = Number(el.value); mudou(); });
    });
    $$(".btn-limpar").forEach(function (b) {
      b.addEventListener("click", function () {
        $$('input[name="' + b.dataset.q + '"]').forEach(function (r) { r.checked = false; });
        delete resp[b.dataset.q]; mudou();
      });
    });
  }

  /* ── salvamento automático ─────────────────────────────────────────── */
  function mudou() { sujo = true; guardarLocal(); $("#b-salvo").textContent = "alterado…"; agendarSalvar(3000); }
  function agendarSalvar(ms) { clearTimeout(tSalvar); tSalvar = setTimeout(salvar, ms); }
  function salvar() {
    if (!sujo || enviando || !sessao) return;
    if (salvando) return agendarSalvar(1500);
    salvando = true; sujo = false;
    var copia = JSON.parse(JSON.stringify(resp));
    api({ acao: "salvar", respostas: copia, saidas: saidas }, 2).then(function (j) {
      salvando = false;
      if (j.ok && j.encerrada) return encerradaPeloServidor(j.estado);
      if (j.ok) {
        acertarRelogio(j); if (j.prazo_ms) prazo = j.prazo_ms;
        $("#b-salvo").textContent = "salvo " + String(j.salvo_em).slice(11, 16);
        $("#b-salvo").classList.remove("ruim");
      } else {
        sujo = true;
        $("#b-salvo").textContent = j.rede ? "sem internet — guardado no aparelho" : "não salvou: " + j.erro;
        $("#b-salvo").classList.add("ruim");
        if (j.status !== 401) agendarSalvar(10000);
      }
    });
  }
  setInterval(function () { if (sujo && !salvando && prova) salvar(); }, 30000);
  document.addEventListener("visibilitychange", function () {
    if (!prova || enviando) return;
    if (document.visibilityState === "hidden") { saidas++; sujo = true; salvar(); }
  });

  /* ── cronômetro ─────────────────────────────────────────────────────── */
  function tique() {
    var falta = prazo - agoraServ();
    $("#b-relogio").textContent = P2.relogio(falta);
    var al = $("#b-alerta");
    $("#barra").classList.toggle("urgente", falta <= 5 * 60000);
    if (falta <= 0) {
      al.hidden = false; al.textContent = "Tempo esgotado — enviando a prova…";
      if (!enviando && !enviadoAuto) { enviadoAuto = true; enviar(true); }
    } else if (falta <= 5 * 60000) {
      al.hidden = false; al.textContent = "Faltam menos de 5 minutos. A prova será enviada automaticamente quando o tempo acabar.";
    } else al.hidden = true;
  }

  /* ── envio ──────────────────────────────────────────────────────────── */
  function faltando() {
    var n = 0;
    prova.questoes.forEach(function (q) { if (resp[q.id] === undefined) n++; });
    return n;
  }
  function pedirEnvio() {
    var n = faltando();
    confirmar((n ? "<b>" + n + " resposta(s) em branco.</b><br>" : "") + "Enviar a prova agora? Depois do envio não é possível alterar.")
      .then(function (sim) { if (sim) enviar(false); });
  }
  $("#b-enviar").addEventListener("click", pedirEnvio);
  $("#btn-enviar-fim").addEventListener("click", pedirEnvio);

  function enviar(auto) {
    enviando = true; clearTimeout(tSalvar);
    $$("#b-enviar, #btn-enviar-fim").forEach(function (b) { b.disabled = true; });
    guardarLocal();
    aviso("Enviando…", "info");
    api({ acao: "enviar", respostas: JSON.parse(JSON.stringify(resp)), envio_id: envioId, auto: !!auto, saidas: saidas }, 6)
      .then(function (j) {
        if (j.ok) { clearInterval(tRelogio); aviso(""); return mostrarRecibo(j.estado); }
        enviando = false;
        $$("#b-enviar, #btn-enviar-fim").forEach(function (b) { b.disabled = false; });
        aviso("Não foi possível enviar: " + esc(j.erro) + ". " + (auto ?
              "Suas respostas salvas valem; tentando de novo em 15 s." : "Tente de novo."), "erro");
        if (auto) setTimeout(function () { enviadoAuto = false; }, 15000);
      });
  }

  function encerradaPeloServidor(est) {
    clearInterval(tRelogio); enviando = true;
    mostrarRecibo(est);
    aviso("O tempo da prova terminou e ela foi enviada automaticamente com as respostas salvas.", "aviso");
  }

  /* ── recibo e resultado ─────────────────────────────────────────────── */
  function mostrarRecibo(est) {
    tela("recibo"); prova = null; clearTimeout(tEspera);
    if (inicioAtual) try { localStorage.removeItem(chaveLocal()); } catch (e) {}
    $("#r-dados").innerHTML = '<table class="tab-recibo"><tr><th>Aluno</th><td>' + esc(sessao.aluno.nome) + " (RM " + esc(sessao.aluno.rm) +
      ')</td></tr><tr><th>Protocolo</th><td><b class="protocolo">' + esc(est.protocolo) + "</b></td></tr><tr><th>Recebida em</th><td>" +
      esc(est.enviado_em) + "</td></tr><tr><th>Situação</th><td>" + esc(P2.ESTADOS[est.estado] || est.estado) + "</td></tr></table>" +
      "<p>Anote o protocolo. Você pode fechar esta página.</p>";
    if (!est.notas_liberadas || !est.resultado) {
      $("#r-resultado").innerHTML = '<div class="info">A nota e a correção aparecem aqui quando o professor liberar. Entre de novo mais tarde.</div>';
      return;
    }
    $("#r-resultado").innerHTML = resultadoHtml(est.resultado);
  }

  function resultadoHtml(r) {
    var h = '<div class="nota-final">Nota: <b>' + P2.pts(r.nota) + "</b> / 10,00</div>";
    if (r.comentario) h += '<div class="comentario"><b>Comentário do professor:</b><br>' + esc(r.comentario).replace(/\n/g, "<br>") + "</div>";
    h += '<table class="tab-res"><tr><th>Questão</th><th>Sua resposta</th><th>Gabarito</th><th>Pontos</th></tr>';
    r.gabarito.forEach(function (g, n) {
      var it = r.itens[g.id] || {}, m = r.respostas[g.id];
      h += "<tr><td>" + (n + 1) + "</td><td>" + (m === undefined ? "—" : P2.letra(m) + ")") + "</td><td>" + P2.letra(g.correta) +
           ")</td><td>" + P2.pts(it.pontos || 0) + " / " + P2.pts(it.max || 0) + "</td></tr>";
      h += '<tr class="expl"><td></td><td colspan="3">' + g.explicacao + "</td></tr>";
    });
    return h + "</table>";
  }

  $("#btn-atualizar").addEventListener("click", function () {
    api({ acao: "estado" }, 2).then(function (j) { if (j.ok) seguir(j.estado); else aviso(esc(j.erro), "erro"); });
  });

  window.addEventListener("beforeunload", function (e) {
    if (prova && sujo && !enviando) { guardarLocal(); e.preventDefault(); e.returnValue = ""; }
  });

  /* ── início ─────────────────────────────────────────────────────────── */
  if (!P2.configurado()) aviso("O sistema ainda não foi configurado pelo professor.", "erro");
  try { sessao = JSON.parse(sessionStorage.getItem("p2aut:sessao") || "null"); } catch (e) { sessao = null; }
  if (sessao) {
    tela("antes"); $("#a-nome").textContent = sessao.aluno.nome.split(" ")[0];
    $("#a-situacao").innerHTML = '<div class="info">Conferindo a situação da prova…</div>';
    api({ acao: "estado" }, 3).then(function (j) { if (j.ok) seguir(j.estado); else if (sessao) sair(j.erro); });
  } else { tela("entrada"); modo(false); }

  window.P2_TESTE = { estado: function () { return { resp: resp, prazo: prazo, desvio: desvio, sujo: sujo, saidas: saidas }; },
                      tique: tique, salvar: salvar };
})();
