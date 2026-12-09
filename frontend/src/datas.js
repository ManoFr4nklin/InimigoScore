// Datas sempre no fuso local do aparelho (Brasil). toISOString() usa UTC e,
// depois das 21h, já devolve o dia seguinte — foi isso que impedia o
// "Encerrar Pelada" de achar a pelada do dia.
export function dataLocal(d = new Date()) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dia = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dia}`
}

// '2026-12-07' → '07/12/2026'
export function formatarData(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}
