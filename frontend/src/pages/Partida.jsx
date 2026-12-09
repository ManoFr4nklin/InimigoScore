import { useState, useEffect } from 'react'
import './Partida.css'
import { apiFetch } from '../api.js'
import { enqueue, flushQueue, getQueueLength } from '../sync.js'
import { dataLocal } from '../datas.js'

const PARTIDA_STATE_KEY = 'inis_partida_state'

// Diferença máxima de jogos entre o time que ficaria em quadra e o time da fila
// com menos jogos. Ao atingir o teto, o vencedor sai mesmo ganhando.
const TETO_DIFERENCA_JOGOS = 3

function readSaved() {
  try { return JSON.parse(localStorage.getItem(PARTIDA_STATE_KEY)) ?? null }
  catch { return null }
}

function getStat(stats, jId, campo) {
  return (stats[jId] || {})[campo] || 0
}

function setStat(prev, jId, campo, val) {
  const curr = prev[jId] || { gols: 0, assists: 0, falhas: 0, desarmes: 0, faltas: 0, amarelos: 0, vermelhos: 0, dribles: 0 }
  return { ...prev, [jId]: { ...curr, [campo]: Math.max(0, val) } }
}

export default function Partida({ times, setTimes, goleiros = [], testMode = false, abrirResultados }) {
  const [partidaId, setPartidaId]           = useState(() => readSaved()?.partidaId     ?? null)
  const [partidaData, setPartidaData]       = useState(() => readSaved()?.partidaData   ?? null)
  const [jogosTime, setJogosTime]           = useState(() => readSaved()?.jogosTime     ?? [0, 0, 0, 0])
  const [sequencia, setSequencia]           = useState(() => readSaved()?.sequencia     ?? 1)
  const [jogando, setJogando]               = useState(() => readSaved()?.jogando       ?? null)
  const [fila, setFila]                     = useState(() => readSaved()?.fila          ?? [])
  const [stats, setStats]                   = useState(() => readSaved()?.stats         ?? {})
  const [goleirosAtivos, setGoleirosAtivos] = useState(() => readSaved()?.goleirosAtivos ?? { 0: null, 1: null })
  const [vitorias, setVitorias]             = useState(() => readSaved()?.vitorias      ?? [0, 0, 0, 0])
  const [totalVitorias, setTotalVitorias]   = useState(() => readSaved()?.totalVitorias ?? [0, 0, 0, 0])
  const [fase, setFase]                     = useState(() => readSaved()?.fase          ?? 'inicio')
  const [resultado, setResultado]           = useState(() => readSaved()?.resultado     ?? null)
  const [iniciando, setIniciando]           = useState([])
  const [proximoJogando, setProximoJogando] = useState(() => readSaved()?.proximoJogando ?? [])
  const [syncPending, setSyncPending] = useState(() => getQueueLength() > 0)
  const [resumoFinal, setResumoFinal] = useState(null)
  const [encerrando, setEncerrando] = useState(false)

  useEffect(() => {
    async function handleOnline() {
      const remaining = await flushQueue()
      setSyncPending(remaining > 0)
    }
    handleOnline()
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [])

  // ─── Persistência do estado da partida (sobrevive ao fechar/voltar) ─────────
  useEffect(() => {
    if (fase === 'inicio') {
      localStorage.removeItem(PARTIDA_STATE_KEY)
      return
    }
    localStorage.setItem(PARTIDA_STATE_KEY, JSON.stringify({
      partidaId, partidaData, sequencia, jogando, fila, stats,
      goleirosAtivos, vitorias, totalVitorias, jogosTime, fase,
      resultado, proximoJogando
    }))
  }, [partidaId, partidaData, sequencia, jogando, fila, stats, goleirosAtivos, vitorias, totalVitorias, jogosTime, fase, resultado, proximoJogando])

  // ─── TELA: Resumo do encerramento (top5 / piores5 com gols e assistências) ──
  if (resumoFinal) {
    const ranking = [...resumoFinal.jogadores].sort((a, b) => b.nota - a.nota)
    const top5 = ranking.slice(0, 5)
    const bot5 = ranking.length > 5 ? ranking.slice(-5).reverse() : []

    const linha = (p, idx, posAbs) => (
      <div key={p.id} className="resumo-item">
        <span className="resumo-pos">#{posAbs}</span>
        <div className="resumo-info">
          <span className="resumo-nome">{p.nome}</span>
          <span className={`pos-badge pos-${(p.posicao || '').toLowerCase()}`}>{p.posicao}</span>
        </div>
        <div className="resumo-stats">
          <span className="resumo-nota">{p.nota.toFixed(1)}</span>
          <span className="resumo-ga">⚽{p.gols} 🤝{p.assistencias}</span>
        </div>
        <span className={`resumo-delta${p.delta >= 0 ? ' pos' : ' neg'}`}>
          {p.delta >= 0 ? '+' : ''}{p.delta}
        </span>
      </div>
    )

    return (
      <div className="partida-page">
        <div className="resultado-card">
          <h2 className="step-title">🏁 Pelada Encerrada!</h2>
          <p className="res-msg">Firepower atualizado para {ranking.length} jogadores</p>

          <div className="resumo-secao">
            <div className="resumo-titulo top">🏆 TOP 5 DO DIA</div>
            <div className="resumo-lista">
              {top5.map((p, i) => linha(p, i, i + 1))}
            </div>
          </div>

          {bot5.length > 0 && (
            <div className="resumo-secao">
              <div className="resumo-titulo bot">💀 PIORES 5</div>
              <div className="resumo-lista">
                {bot5.map((p, i) => linha(p, i, ranking.length - i))}
              </div>
            </div>
          )}

          <button
            className="btn-proximo"
            onClick={() => { setResumoFinal(null); abrirResultados?.(resumoFinal.data) }}
          >
            VER RESULTADOS COMPLETOS →
          </button>
        </div>
      </div>
    )
  }

  if (!times) {
    return (
      <div className="partida-page">
        {syncPending && (
          <div className="sync-banner">⏳ Confrontos pendentes — sincronizando ao voltar a internet...</div>
        )}
        <div className="empty-state">Faça o sorteio de times na aba Sorteio primeiro.</div>
      </div>
    )
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────
  function getTeamJogs(slot) {
    if (!jogando) return []
    const gol  = goleirosAtivos[slot]
    const time = times[jogando[slot]]
    return [...(gol ? [gol] : []), ...time.jogadores]
  }

  function teamGoals(slot, currentStats = stats) {
    return getTeamJogs(slot).reduce((sum, j) => sum + getStat(currentStats, j.id, 'gols'), 0)
  }

  function computePlacar(currentStats = stats) {
    return [teamGoals(0, currentStats), teamGoals(1, currentStats)]
  }

  // ─── Stats ─────────────────────────────────────────────────────────────────
  function addGol(jId, slot) {
    if (teamGoals(slot) >= 2) return
    setStats(prev => setStat(prev, jId, 'gols', getStat(prev, jId, 'gols') + 1))
  }
  function removeGol(jId) {
    setStats(prev => setStat(prev, jId, 'gols', getStat(prev, jId, 'gols') - 1))
  }
  function addAssist(jId, slot) {
    const playerGoals = getStat(stats, jId, 'gols')
    const maxAssists  = teamGoals(slot) - playerGoals
    if (getStat(stats, jId, 'assists') >= maxAssists) return
    setStats(prev => setStat(prev, jId, 'assists', getStat(prev, jId, 'assists') + 1))
  }
  function removeAssist(jId) {
    setStats(prev => setStat(prev, jId, 'assists', getStat(prev, jId, 'assists') - 1))
  }
  function addFalha(jId)    { setStats(prev => setStat(prev, jId, 'falhas',   getStat(prev, jId, 'falhas')   + 1)) }
  function removeFalha(jId) { setStats(prev => setStat(prev, jId, 'falhas',   getStat(prev, jId, 'falhas')   - 1)) }
  function addDesarme(jId)    { setStats(prev => setStat(prev, jId, 'desarmes', getStat(prev, jId, 'desarmes') + 1)) }
  function removeDesarme(jId) { setStats(prev => setStat(prev, jId, 'desarmes', getStat(prev, jId, 'desarmes') - 1)) }
  function addFalta(jId)    { setStats(prev => setStat(prev, jId, 'faltas',   getStat(prev, jId, 'faltas')   + 1)) }
  function removeFalta(jId) { setStats(prev => setStat(prev, jId, 'faltas',   getStat(prev, jId, 'faltas')   - 1)) }
  function addAmarelo(jId)    { setStats(prev => setStat(prev, jId, 'amarelos', getStat(prev, jId, 'amarelos') + 1)) }
  function removeAmarelo(jId) { setStats(prev => setStat(prev, jId, 'amarelos', getStat(prev, jId, 'amarelos') - 1)) }
  function addVermelho(jId)    { setStats(prev => setStat(prev, jId, 'vermelhos', getStat(prev, jId, 'vermelhos') + 1)) }
  function removeVermelho(jId) { setStats(prev => setStat(prev, jId, 'vermelhos', getStat(prev, jId, 'vermelhos') - 1)) }
  function addDrible(jId)    { setStats(prev => setStat(prev, jId, 'dribles', getStat(prev, jId, 'dribles') + 1)) }
  function removeDrible(jId) { setStats(prev => setStat(prev, jId, 'dribles', getStat(prev, jId, 'dribles') - 1)) }

  // ─── Iniciar ───────────────────────────────────────────────────────────────
  async function iniciar() {
    if (iniciando.length !== 2) return
    // A pelada fica presa à data em que começou, mesmo que termine depois da meia-noite
    const dia = partidaData ?? dataLocal()
    setPartidaData(dia)
    let pId = partidaId
    if (!pId) {
      try {
        const res = await apiFetch('/partidas', {
          method: 'POST',
          body: JSON.stringify({ data: dia, is_test: testMode })
        })
        const d   = await res.json()
        pId = d.id
        setPartidaId(pId)
      } catch { console.warn('Offline: partida será criada ao sincronizar') }
    }
    const fora = [0, 1, 2, 3].filter(i => !iniciando.includes(i))
    setJogando(iniciando)
    setFila(fora)
    setStats({})
    setGoleirosAtivos({ 0: null, 1: null })
    setFase(goleiros.length > 0 ? 'selecionandoGoleiros' : 'jogando')
  }

  // ─── Encerrar confronto ────────────────────────────────────────────────────
  function encerrar(vencedorSlot) {
    const placarFinal     = computePlacar()
    const currentStats    = { ...stats }
    const currentGoleiros = { ...goleirosAtivos }
    const [iA, iB]        = jogando
    const novasVit        = [...vitorias]
    const novosJogos      = [...jogosTime]
    novosJogos[iA] += 1; novosJogos[iB] += 1
    let fica = null, saem, msg, resDB

    if (vencedorSlot === null) {
      resDB = 'EMPATE'
      novasVit[iA] = 0; novasVit[iB] = 0
      saem  = [iA, iB]
      msg   = 'Empate! Ambos os times saem.'
    } else {
      const vIdx = vencedorSlot === 0 ? iA : iB
      const pIdx = vencedorSlot === 0 ? iB : iA
      resDB      = vencedorSlot === 0 ? 'A' : 'B'
      novasVit[vIdx] += 1
      novasVit[pIdx]  = 0
      setTotalVitorias(prev => { const n = [...prev]; n[vIdx]++; return n })

      const menosJogosFila = Math.min(...fila.map(i => novosJogos[i]))
      if (novasVit[vIdx] >= 2) {
        novasVit[vIdx] = 0
        saem = [pIdx, vIdx]
        msg  = `${times[vIdx].nome} ganhou 2 seguidas! Ambos saem.`
      } else if (novosJogos[vIdx] - menosJogosFila >= TETO_DIFERENCA_JOGOS) {
        // Teto de diferença: o vencedor já jogou demais em relação a quem espera
        novasVit[vIdx] = 0
        saem = [pIdx, vIdx]
        msg  = `${times[vIdx].nome} venceu, mas já tem ${novosJogos[vIdx] - menosJogosFila} jogos a mais que a fila. Ambos saem.`
      } else {
        fica = vIdx
        saem = [pIdx]
        msg  = `${times[vIdx].nome} venceu!`
      }
    }

    // Quem entra: os times da fila com menos jogos (empate → quem está há mais tempo na fila)
    const vagas       = fica === null ? 2 : 1
    const entrarIdxs  = [...fila]
      .sort((a, b) => novosJogos[a] - novosJogos[b] || fila.indexOf(a) - fila.indexOf(b))
      .slice(0, vagas)
    const novoJogando = fica === null ? entrarIdxs : [fica, entrarIdxs[0]]
    const novaFila    = [...fila.filter(i => !entrarIdxs.includes(i)), ...saem]
    const sairIdxs    = saem

    setJogosTime(novosJogos)
    setResultado({ msg, sairIdxs, entrarIdxs, novoJogando, novaFila, novasVit, placarFinal })
    setProximoJogando(novoJogando)
    setFase('resultado')
    salvar(placarFinal, resDB, currentStats, currentGoleiros)
  }

  // ─── Salvar no DB ──────────────────────────────────────────────────────────
  function buildPayload(currentStats, currentGoleiros, iA, iB) {
    const payload = []
    const addTime = (time, slot, letra) => {
      const gol   = currentGoleiros[slot]
      const todos = [...(gol ? [gol] : []), ...time.jogadores]
      todos.forEach(j => {
        const s = currentStats[j.id] || {}
        payload.push({
          fk_jogador:   j.id,
          time:         letra,
          gols:         s.gols      || 0,
          assistencias: s.assists   || 0,
          falhas:       s.falhas    || 0,
          desarmes:     s.desarmes  || 0,
          faltas:       s.faltas    || 0,
          amarelos:     s.amarelos  || 0,
          vermelhos:    s.vermelhos || 0,
          dribles:      s.dribles   || 0
        })
      })
    }
    addTime(times[iA], 0, 'A')
    addTime(times[iB], 1, 'B')
    return payload
  }

  async function salvar(placarFinal, resDB, currentStats, currentGoleiros) {
    const [iA, iB]      = jogando
    const today         = partidaData ?? dataLocal()
    const confrontoData = {
      sequencia,
      placar_a:    placarFinal[0],
      placar_b:    placarFinal[1],
      resultado:   resDB,
      nome_time_a: times[iA].nome,
      nome_time_b: times[iB].nome,
    }
    const jogadoresPayload = buildPayload(currentStats, currentGoleiros, iA, iB)

    try {
      let pId = partidaId
      if (!pId) {
        const r = await apiFetch('/partidas', {
          method: 'POST',
          body: JSON.stringify({ data: today, is_test: testMode })
        })
        if (!r.ok) throw new Error('partida')
        const d = await r.json()
        pId = d.id
        setPartidaId(pId)
      }
      const rc = await apiFetch('/partidas/confrontos', {
        method: 'POST',
        body: JSON.stringify({ fk_partida: pId, ...confrontoData })
      })
      if (!rc.ok) throw new Error('confronto')
      const { id: confrontoId } = await rc.json()
      const jr = await apiFetch(`/partidas/confrontos/${confrontoId}/jogadores`, {
        method: 'POST',
        body: JSON.stringify(jogadoresPayload)
      })
      if (!jr.ok) throw new Error('jogadores')
    } catch {
      enqueue({
        data:       today,
        is_test:    testMode,
        partida_id: typeof partidaId === 'number' ? partidaId : null,
        confronto:  confrontoData,
        jogadores:  jogadoresPayload,
      })
      setSyncPending(true)
    }
  }

  // ─── Próximo confronto ─────────────────────────────────────────────────────
  function proximo() {
    const { novasVit } = resultado
    // Mantém a ordem da fila calculada no resultado (antes ela era reordenada por índice,
    // o que favorecia sempre os primeiros times). Se houve troca manual, quem foi tirado
    // da quadra entra no fim da fila.
    const ordem    = [...resultado.novaFila, ...resultado.novoJogando, ...times.map((_, i) => i)]
    const novaFila = ordem.filter((i, k) => !proximoJogando.includes(i) && ordem.indexOf(i) === k)
    setJogando(proximoJogando)
    setFila(novaFila)
    setVitorias(novasVit)
    setStats({})
    setGoleirosAtivos({ 0: null, 1: null })
    setResultado(null)
    setSequencia(s => s + 1)
    setFase(goleiros.length > 0 ? 'selecionandoGoleiros' : 'jogando')
  }

  function toggleProximoTime(idx) {
    setProximoJogando(prev => {
      if (prev.includes(idx)) {
        if (prev.length <= 1) return prev
        return prev.filter(i => i !== idx)
      }
      if (prev.length >= 2) return [...prev.slice(1), idx]
      return [...prev, idx]
    })
  }

  function limparEstadoPartida() {
    localStorage.removeItem(PARTIDA_STATE_KEY)
    setTimes(null)
    setPartidaId(null); setPartidaData(null); setSequencia(1); setJogando(null); setFila([])
    setStats({}); setGoleirosAtivos({ 0: null, 1: null })
    setVitorias([0, 0, 0, 0]); setTotalVitorias([0, 0, 0, 0]); setJogosTime([0, 0, 0, 0])
    setFase('inicio'); setIniciando([])
  }

  // "Refazer Sorteio" — só reseta o estado local, não mexe no firepower
  async function refazerSorteio() {
    limparEstadoPartida()
    await flushQueue()
    setSyncPending(getQueueLength() > 0)
  }

  // "Encerrar Pelada" — sincroniza, fecha o dia (aplica firepower) e mostra o resumo
  async function encerrarPelada() {
    setEncerrando(true)
    // Sincroniza fila antes de encerrar o dia (confrontos pendentes precisam entrar na conta)
    await flushQueue()
    setSyncPending(getQueueLength() > 0)

    // Usa a data em que a pelada começou, não a de agora
    const dia = partidaData ?? dataLocal()
    let resumo = null, erroMsg = null
    try {
      const res = await apiFetch(`/dia/${dia}/encerrar`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (res.ok) resumo = json
      else erroMsg = json.error
    } catch { erroMsg = 'Sem conexão.' }

    limparEstadoPartida()
    setEncerrando(false)

    if (resumo?.jogadores?.length) {
      setResumoFinal(resumo)
    } else {
      if (erroMsg) alert(`Não foi possível encerrar agora (${erroMsg}). Dá para encerrar depois pela aba Anteriores.`)
      abrirResultados?.(dia)
    }
  }

  // ─── TELA: Selecionar goleiros ─────────────────────────────────────────────
  if (fase === 'selecionandoGoleiros' && jogando) {
    const [iA, iB] = jogando
    return (
      <div className="partida-page">
        <div className="step-header">
          <h2 className="step-title">Escolher Goleiros</h2>
          <span className="step-count">Confronto #{sequencia}</span>
        </div>

        <div className="goleiros-selecao">
          {[0, 1].map(slot => {
            const time = times[jogando[slot]]
            return (
              <div key={slot} className="gol-sel-card" style={{ borderColor: time.cor + '55' }}>
                <div className="gol-sel-title" style={{ color: time.cor }}>{time.nome}</div>
                <select
                  className="inp sel-gol"
                  value={goleirosAtivos[slot]?.id || ''}
                  onChange={e => {
                    const gol = goleiros.find(g => g.id === parseInt(e.target.value)) || null
                    setGoleirosAtivos(prev => ({ ...prev, [slot]: gol }))
                  }}
                >
                  <option value="">🚫 Sem goleiro</option>
                  {goleiros.map(g => (
                    <option key={g.id} value={g.id}>🥅 {g.nome}</option>
                  ))}
                </select>
              </div>
            )
          })}
        </div>

        <button className="btn-sortear" onClick={() => setFase('jogando')}>
          INICIAR CONFRONTO
        </button>
      </div>
    )
  }

  // ─── TELA: Resultado ───────────────────────────────────────────────────────
  if (fase === 'resultado' && resultado) {
    const { msg, placarFinal } = resultado
    const [iA, iB] = jogando
    return (
      <div className="partida-page">
        <div className="resultado-card">
          <div className="res-placar">
            <span className="res-time-nome" style={{ color: times[iA].cor }}>{times[iA].nome}</span>
            <span className="res-nums">{placarFinal[0]} × {placarFinal[1]}</span>
            <span className="res-time-nome" style={{ color: times[iB].cor }}>{times[iB].nome}</span>
          </div>
          <p className="res-msg">{msg}</p>

          <div className="placar-geral">
            {times.map((t, i) => (
              <div key={i} className="pg-item">
                <span className="pg-nome" style={{ color: t.cor }}>{t.nome}</span>
                <span className="pg-num">{totalVitorias[i]}</span>
                <span className="pg-label">V</span>
              </div>
            ))}
          </div>

          <div className="proximo-selecao">
            <p className="proximo-label">PRÓXIMO CONFRONTO — toque para trocar</p>
            <div className="proximo-grid">
              {times.map((t, i) => {
                const sel = proximoJogando.includes(i)
                return (
                  <div
                    key={i}
                    className={`proximo-card${sel ? ' proximo-sel' : ''}`}
                    style={sel ? { borderColor: t.cor, background: t.cor + '18' } : {}}
                    onClick={() => toggleProximoTime(i)}
                  >
                    <span className="proximo-card-nome" style={{ color: t.cor }}>{t.nome}</span>
                    <span className="proximo-card-vit">
                      {jogosTime[i]}J{totalVitorias[i] > 0 ? ` · ${totalVitorias[i]}V` : ''}
                    </span>
                    <span className="proximo-card-status">{sel ? '▶ JOGA' : 'fila'}</span>
                  </div>
                )
              })}
            </div>
          </div>

          <button className="btn-proximo" onClick={proximo} disabled={proximoJogando.length !== 2}>
            INICIAR PRÓXIMO →
          </button>
          <button className="btn-reset" onClick={encerrarPelada} disabled={encerrando}>
            {encerrando ? 'ENCERRANDO...' : 'Encerrar Pelada'}
          </button>
        </div>
      </div>
    )
  }

  // ─── TELA: Confronto em andamento ──────────────────────────────────────────
  if (fase === 'jogando' && jogando) {
    const [iA, iB] = jogando
    const timeA    = times[iA]
    const timeB    = times[iB]
    const placar   = computePlacar()

    const renderTime = (time, slot) => {
      const jogs   = getTeamJogs(slot).filter(j => j.posicao !== 'GOL')
      const tGoals = teamGoals(slot)
      return (
        <div className="time-jogo-card" style={{ '--cor': time.cor }}>
          <h4 className="time-jogo-title" style={{ color: time.cor }}>{time.nome}</h4>
          {jogs.map(j => {
            const g   = getStat(stats, j.id, 'gols')
            const a   = getStat(stats, j.id, 'assists')
            const f   = getStat(stats, j.id, 'falhas')
            const d   = getStat(stats, j.id, 'desarmes')
            const dr  = getStat(stats, j.id, 'dribles')
            const ft  = getStat(stats, j.id, 'faltas')
            const am  = getStat(stats, j.id, 'amarelos')
            const ve  = getStat(stats, j.id, 'vermelhos')
            const maxA = tGoals - g
            return (
              <div key={j.id} className="player-stat-row">
                <span className={`pos-badge pos-${j.posicao.toLowerCase()}`}>{j.posicao}</span>
                <span className="psr-nome">{j.nome}</span>
                <div className="psr-counters">
                  <div className="counter-group">
                    <span className="ctr-label">gols</span>
                    <div className="ctr-row">
                      <button className="ctr-btn" onClick={() => removeGol(j.id)} disabled={g <= 0}>−</button>
                      <span className="ctr-val">{g}</span>
                      <button className="ctr-btn" onClick={() => addGol(j.id, slot)} disabled={placar[slot] >= 2}>+</button>
                    </div>
                  </div>
                  <div className="counter-group">
                    <span className="ctr-label">assist</span>
                    <div className="ctr-row">
                      <button className="ctr-btn" onClick={() => removeAssist(j.id)} disabled={a <= 0}>−</button>
                      <span className="ctr-val">{a}</span>
                      <button className="ctr-btn" onClick={() => addAssist(j.id, slot)} disabled={a >= maxA}>+</button>
                    </div>
                  </div>
                  <div className="counter-group">
                    <span className="ctr-label">falhas</span>
                    <div className="ctr-row">
                      <button className="ctr-btn" onClick={() => removeFalha(j.id)} disabled={f <= 0}>−</button>
                      <span className="ctr-val">{f}</span>
                      <button className="ctr-btn" onClick={() => addFalha(j.id)}>+</button>
                    </div>
                  </div>
                  <div className="counter-group">
                    <span className="ctr-label">desarm</span>
                    <div className="ctr-row">
                      <button className="ctr-btn" onClick={() => removeDesarme(j.id)} disabled={d <= 0}>−</button>
                      <span className="ctr-val">{d}</span>
                      <button className="ctr-btn" onClick={() => addDesarme(j.id)}>+</button>
                    </div>
                  </div>
                  <div className="counter-group">
                    <span className="ctr-label">drible</span>
                    <div className="ctr-row">
                      <button className="ctr-btn" onClick={() => removeDrible(j.id)} disabled={dr <= 0}>−</button>
                      <span className="ctr-val">{dr}</span>
                      <button className="ctr-btn" onClick={() => addDrible(j.id)}>+</button>
                    </div>
                  </div>
                  <div className="counter-group">
                    <span className="ctr-label">faltas</span>
                    <div className="ctr-row">
                      <button className="ctr-btn" onClick={() => removeFalta(j.id)} disabled={ft <= 0}>−</button>
                      <span className="ctr-val">{ft}</span>
                      <button className="ctr-btn" onClick={() => addFalta(j.id)}>+</button>
                    </div>
                  </div>
                  <div className="counter-group">
                    <span className="ctr-label">amarelo</span>
                    <div className="ctr-row">
                      <button className="ctr-btn" onClick={() => removeAmarelo(j.id)} disabled={am <= 0}>−</button>
                      <span className="ctr-val">{am}</span>
                      <button className="ctr-btn" onClick={() => addAmarelo(j.id)}>+</button>
                    </div>
                  </div>
                  <div className="counter-group">
                    <span className="ctr-label">vermelho</span>
                    <div className="ctr-row">
                      <button className="ctr-btn" onClick={() => removeVermelho(j.id)} disabled={ve <= 0}>−</button>
                      <span className="ctr-val">{ve}</span>
                      <button className="ctr-btn" onClick={() => addVermelho(j.id)}>+</button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )
    }

    return (
      <div className="partida-page">
        {syncPending && (
          <div className="sync-banner">⏳ Sem internet — dados salvos localmente</div>
        )}
        <div className="confronto-header">
          <span className="seq-badge">Confronto #{sequencia}</span>
          <div className="fila-chips">
            <span className="fila-label">Na fila:</span>
            {fila.map(i => (
              <span key={i} className="fila-chip" style={{ color: times[i].cor, borderColor: times[i].cor + '55' }}>
                {times[i].nome} · {jogosTime[i]}J{totalVitorias[i] > 0 ? ` · ${totalVitorias[i]}V` : ''}
              </span>
            ))}
          </div>
        </div>

        <div className="placar-row">
          <div className="pl-time">
            <span className="pl-nome" style={{ color: timeA.cor }}>{timeA.nome}</span>
            {totalVitorias[iA] > 0 && <span className="pl-vits">{totalVitorias[iA]}V</span>}
          </div>
          <div className="pl-display">
            <span className="pl-num" style={placar[0] >= 2 ? { color: timeA.cor } : {}}>{placar[0]}</span>
            <span className="pl-x">×</span>
            <span className="pl-num" style={placar[1] >= 2 ? { color: timeB.cor } : {}}>{placar[1]}</span>
          </div>
          <div className="pl-time pl-time-right">
            <span className="pl-nome" style={{ color: timeB.cor }}>{timeB.nome}</span>
            {totalVitorias[iB] > 0 && <span className="pl-vits">{totalVitorias[iB]}V</span>}
          </div>
        </div>

        <div className="times-jogando">
          {renderTime(timeA, 0)}
          {renderTime(timeB, 1)}
        </div>

        <div className="action-btns">
          <button className="btn-vitoria" style={{ '--vcor': timeA.cor }} onClick={() => encerrar(0)}>
            ← {timeA.nome}
          </button>
          <button className="btn-empate" onClick={() => encerrar(null)}>EMPATE</button>
          <button className="btn-vitoria" style={{ '--vcor': timeB.cor }} onClick={() => encerrar(1)}>
            {timeB.nome} →
          </button>
        </div>
      </div>
    )
  }

  // ─── TELA: Início ──────────────────────────────────────────────────────────
  return (
    <div className="partida-page">
      <div className="step-header">
        <h2 className="step-title">Nova Pelada</h2>
        <span className="step-count">Selecione 2 times para começar</span>
      </div>

      <div className="inicio-grid">
        {times.map((time, idx) => {
          const sel = iniciando.includes(idx)
          return (
            <div
              key={idx}
              className={`inicio-card${sel ? ' selecionado' : ''}`}
              style={{ borderColor: sel ? time.cor : undefined }}
              onClick={() => setIniciando(prev =>
                prev.includes(idx) ? prev.filter(i => i !== idx) : prev.length < 2 ? [...prev, idx] : prev
              )}
            >
              <div className="inicio-card-header">
                <h3 className="inicio-time-nome" style={{ color: time.cor }}>{time.nome}</h3>
                {totalVitorias[idx] > 0 && (
                  <span className="inicio-vits" style={{ color: time.cor }}>{totalVitorias[idx]}V</span>
                )}
              </div>
              <div className="inicio-players">
                {time.jogadores.map(j => <span key={j.id} className="inicio-player">{j.nome}</span>)}
              </div>
            </div>
          )
        })}
      </div>

      <button className="btn-sortear" disabled={iniciando.length !== 2} onClick={iniciar}>
        INICIAR CONFRONTO
      </button>

      <button className="btn-reset" onClick={refazerSorteio}>
        Refazer Sorteio
      </button>

      {testMode && (
        <button
          className="btn-reset btn-reset-teste"
          onClick={async () => {
            await apiFetch('/partidas/reset-test', { method: 'DELETE' })
            alert('Dados de teste removidos.')
          }}
        >
          Limpar dados de teste
        </button>
      )}
    </div>
  )
}
