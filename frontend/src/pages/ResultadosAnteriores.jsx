import { useState, useEffect } from 'react'
import { apiFetch } from '../api.js'
import { formatarData } from '../datas.js'
import { ConfrontosLista } from './Resultados.jsx'
import './Resultados.css'
import './ResultadosAnteriores.css'

// Ranking completo: nota → gols → assistências → menos falhas → nome
function ordenarJogadores(lista) {
  return [...lista]
    .map(p => ({ ...p, nome: p.nome.trim() }))
    .sort((a, b) =>
      b.nota - a.nota ||
      b.gols - a.gols ||
      b.assistencias - a.assistencias ||
      a.falhas - b.falhas ||
      a.nome.localeCompare(b.nome)
    )
}

// Times: pontos (3 por vitória, 1 por empate) → vitórias → saldo
function ordenarTimes(lista) {
  return lista
    .map(t => ({ ...t, pontos: t.vitorias * 3 + t.empates }))
    .sort((a, b) => b.pontos - a.pontos || b.vitorias - a.vitorias || b.saldo_gols - a.saldo_gols)
}

// Todos os jogadores empatados no maior valor do campo (ignora zero)
function lideres(jogadores, campo) {
  const max = Math.max(0, ...jogadores.map(p => p[campo]))
  if (max === 0) return null
  return { valor: max, nomes: jogadores.filter(p => p[campo] === max).map(p => p.nome) }
}

function sinal(n) {
  return n > 0 ? `+${n}` : `${n}`
}

function textoWhatsApp(data, dia, jogadores, times, destaques) {
  const linhas = [`⚽ *PELADA ${formatarData(data)}*`]
  if (dia) linhas.push(`${dia.confrontos} confrontos · ${dia.jogadores} jogadores`)
  linhas.push('', '🏆 *RANKING DOS JOGADORES*')
  jogadores.forEach((p, i) => {
    const extras = [p.gols > 0 && `${p.gols}G`, p.assistencias > 0 && `${p.assistencias}A`].filter(Boolean).join(' ')
    linhas.push(`${i + 1}º ${p.nome} (${p.posicao}) — ${p.nota.toFixed(1)}${extras ? ` · ${extras}` : ''}`)
  })
  if (times.length) {
    linhas.push('', '🏟️ *RANKING DOS TIMES*')
    times.forEach((t, i) => {
      linhas.push(`${i + 1}º ${t.nome_time} — ${t.pontos} pts (${t.vitorias}V ${t.empates}E ${t.derrotas}D · saldo ${sinal(t.saldo_gols)})`)
    })
  }
  const d = []
  if (destaques.gols)     d.push(`⚽ Artilharia: ${destaques.gols.nomes.join(', ')} (${destaques.gols.valor})`)
  if (destaques.assist)   d.push(`🎯 Assistências: ${destaques.assist.nomes.join(', ')} (${destaques.assist.valor})`)
  if (destaques.desarmes) d.push(`🛡️ Desarmes: ${destaques.desarmes.nomes.join(', ')} (${destaques.desarmes.valor})`)
  if (d.length) linhas.push('', '⭐ *DESTAQUES*', ...d)
  return linhas.join('\n')
}

async function copiarTexto(texto) {
  try {
    await navigator.clipboard.writeText(texto)
    return true
  } catch {
    // Fallback para navegadores sem clipboard API (ex.: http em rede local)
    const ta = document.createElement('textarea')
    ta.value = texto
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

export default function ResultadosAnteriores({ dataInicial = null }) {
  const [dias, setDias]                 = useState([])
  const [data, setData]                 = useState(dataInicial)
  const [jogadores, setJogadores]       = useState([])
  const [times, setTimes]               = useState([])
  const [confrontos, setConfrontos]     = useState([])
  const [carregandoDias, setCarregandoDias] = useState(true)
  const [carregando, setCarregando]     = useState(false)
  const [erro, setErro]                 = useState(null)
  const [aviso, setAviso]               = useState(null)
  const [copiado, setCopiado]           = useState(false)
  const [encerrando, setEncerrando]     = useState(false)

  function carregarPelada(d) {
    setData(d)
    if (!d) return
    setCarregando(true)
    setErro(null)
    setCopiado(false)
    Promise.all([
      apiFetch(`/dia/${d}`).then(r => r.json()),
      apiFetch(`/dia/${d}/times`).then(r => r.json()),
      apiFetch(`/dia/${d}/confrontos`).then(r => r.json()),
    ])
      .then(([rank, ts, confs]) => {
        setJogadores(ordenarJogadores(Array.isArray(rank) ? rank : []))
        setTimes(ordenarTimes(Array.isArray(ts) ? ts : []))
        setConfrontos(Array.isArray(confs) ? confs : [])
      })
      .catch(() => setErro('Sem conexão — não foi possível carregar essa pelada.'))
      .finally(() => setCarregando(false))
  }

  // Busca a lista de peladas; com `abrir`, carrega também uma delas
  function buscarDias(abrir) {
    return apiFetch('/dias')
      .then(r => r.json())
      .then(lista => {
        const arr = Array.isArray(lista) ? lista : []
        setDias(arr)
        if (abrir !== undefined) carregarPelada(abrir ?? arr[0]?.data ?? null)
      })
      .catch(() => setErro('Sem conexão — não foi possível carregar o histórico.'))
      .finally(() => setCarregandoDias(false))
  }

  function atualizar() {
    setCarregandoDias(true)
    buscarDias(data)
  }

  // Abre direto na data pedida (ex.: logo após encerrar) ou na pelada mais recente
  useEffect(() => { buscarDias(dataInicial) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const dia = dias.find(d => d.data === data)
  const destaques = {
    gols:     lideres(jogadores, 'gols'),
    assist:   lideres(jogadores, 'assistencias'),
    desarmes: lideres(jogadores, 'desarmes'),
  }

  async function copiar() {
    const ok = await copiarTexto(textoWhatsApp(data, dia, jogadores, times, destaques))
    setCopiado(ok)
    if (!ok) setErro('Não foi possível copiar. Tente pelo navegador do celular.')
  }

  async function encerrarDia() {
    if (!confirm(`Encerrar a pelada de ${formatarData(data)} e aplicar o Firepower dos jogadores?`)) return
    setEncerrando(true)
    setAviso(null)
    try {
      const res  = await apiFetch(`/dia/${data}/encerrar`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setErro(json.error || 'Erro ao encerrar a pelada.')
      else setAviso(`Pelada encerrada — Firepower atualizado para ${json.jogadores?.length ?? 0} jogadores.`)
      await buscarDias()
    } catch {
      setErro('Sem conexão — tente encerrar de novo quando a internet voltar.')
    } finally {
      setEncerrando(false)
    }
  }

  if (carregandoDias) return <div className="resultados-page"><div className="empty-state">Carregando...</div></div>

  return (
    <div className="resultados-page">
      <div className="res-top-row">
        <h2 className="ant-titulo">Resultados anteriores</h2>
        <button className="btn-atualizar" onClick={atualizar}>↺ Atualizar</button>
      </div>

      {erro  && <div className="erro-banner"><span>{erro}</span><button onClick={() => setErro(null)}>✕</button></div>}
      {aviso && <div className="ant-aviso">{aviso}</div>}

      {dias.length === 0 ? (
        <div className="empty-state">Nenhuma pelada registrada ainda.</div>
      ) : (
        <>
          <div className="ant-dias">
            {dias.map(d => (
              <button
                key={d.data}
                className={`ant-dia${d.data === data ? ' ativo' : ''}`}
                onClick={() => carregarPelada(d.data)}
              >
                <span className="ant-dia-data">{formatarData(d.data).slice(0, 5)}</span>
                <span className={`ant-dia-status${d.encerrado ? ' ok' : ''}`}>
                  {d.encerrado ? '✓ encerrada' : 'aberta'}
                </span>
              </button>
            ))}
          </div>

          {carregando ? (
            <div className="empty-state">Carregando...</div>
          ) : (
            <>
              <div className="ant-resumo">
                <div>
                  <div className="ant-resumo-data">{formatarData(data)}</div>
                  {dia && <div className="ant-resumo-info">{dia.confrontos} confrontos · {dia.jogadores} jogadores</div>}
                </div>
                <div className="ant-acoes">
                  <button className="ant-btn" onClick={copiar} disabled={!jogadores.length}>
                    {copiado ? '✓ Copiado!' : '📋 Copiar p/ WhatsApp'}
                  </button>
                  {dia && !dia.encerrado && (
                    <button className="ant-btn ant-btn-encerrar" onClick={encerrarDia} disabled={encerrando}>
                      {encerrando ? 'Encerrando...' : 'Encerrar e aplicar Firepower'}
                    </button>
                  )}
                </div>
              </div>

              {(destaques.gols || destaques.assist || destaques.desarmes) && (
                <div className="ant-destaques">
                  {destaques.gols && (
                    <div className="ant-dest"><span>⚽ Artilharia</span><b>{destaques.gols.nomes.join(', ')}</b><em>{destaques.gols.valor}</em></div>
                  )}
                  {destaques.assist && (
                    <div className="ant-dest"><span>🎯 Assistências</span><b>{destaques.assist.nomes.join(', ')}</b><em>{destaques.assist.valor}</em></div>
                  )}
                  {destaques.desarmes && (
                    <div className="ant-dest"><span>🛡️ Desarmes</span><b>{destaques.desarmes.nomes.join(', ')}</b><em>{destaques.desarmes.valor}</em></div>
                  )}
                </div>
              )}

              {times.length > 0 && (
                <>
                  <div className="res-section-title">Ranking dos Times</div>
                  <div className="times-rank-table com-pts">
                    <div className="times-rank-header">
                      <span></span><span>Time</span><span>J</span><span>V</span><span>E</span><span>D</span><span>Saldo</span><span>Pts</span>
                    </div>
                    {times.map((t, i) => (
                      <div key={t.nome_time} className="times-rank-row">
                        <span className="tr-pos">#{i + 1}</span>
                        <span className="tr-nome">{t.nome_time}</span>
                        <span className="tr-jog">{t.jogos}</span>
                        <span className="tr-vit">{t.vitorias}</span>
                        <span className="tr-emp">{t.empates}</span>
                        <span className="tr-der">{t.derrotas}</span>
                        <span className={`tr-saldo${t.saldo_gols > 0 ? ' pos' : t.saldo_gols < 0 ? ' neg' : ''}`}>
                          {sinal(t.saldo_gols)}
                        </span>
                        <span className="tr-pts">{t.pontos}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              <div className="res-section-title">Ranking dos Jogadores</div>
              <div className="ant-rank">
                <div className="ant-rank-row ant-rank-header">
                  <span>#</span><span>Jogador</span><span>Nota</span><span>J</span><span>G</span><span>A</span><span>Des</span><span>Dri</span>
                </div>
                {jogadores.map((p, i) => (
                  <div key={p.id} className={`ant-rank-row${i < 3 ? ' podio' : ''}`}>
                    <span className="ant-pos">{i + 1}</span>
                    <span className="ant-nome">
                      <span className="ant-nome-txt">{p.nome}</span>
                      <span className={`pos-badge pos-${p.posicao.toLowerCase()}`}>{p.posicao}</span>
                    </span>
                    <span className="ant-nota">{p.nota.toFixed(1)}</span>
                    <span className="ant-num dim">{p.partidas}</span>
                    <span className="ant-num">{p.gols || '·'}</span>
                    <span className="ant-num">{p.assistencias || '·'}</span>
                    <span className="ant-num">{p.desarmes || '·'}</span>
                    <span className="ant-num">{p.dribles || '·'}</span>
                  </div>
                ))}
              </div>

              {confrontos.length > 0 && (
                <details className="ant-confrontos">
                  <summary className="res-section-title">Confrontos ({confrontos.length})</summary>
                  <ConfrontosLista confrontos={confrontos} />
                </details>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
