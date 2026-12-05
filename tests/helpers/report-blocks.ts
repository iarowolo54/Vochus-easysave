// Finding blocks in a ReportModel for tests.
import type { Block, Cell, ReportModel } from '../../src/lib/reports/model'

type Table = Extract<Block, { k: 'table' }>
type Tiles = Extract<Block, { k: 'tiles' }>

export function allBlocks(m: ReportModel | Block[]): Block[] {
  const list = Array.isArray(m) ? m : m.blocks
  return list.flatMap((b) => (b.k === 'cols' ? allBlocks(b.blocks) : [b]))
}

export function findTable(m: ReportModel, title: string): Table {
  const t = allBlocks(m).find((b): b is Table => b.k === 'table' && b.title === title)
  if (!t) throw new Error(`No table "${title}" in ${allBlocks(m).filter((b) => b.k === 'table').map((b) => (b as Table).title).join(', ')}`)
  return t
}

export function tiles(m: ReportModel): Tiles {
  const t = allBlocks(m).find((b): b is Tiles => b.k === 'tiles')
  if (!t) throw new Error('No tiles')
  return t
}

export function moneyOf(c: Cell): number {
  if (c.t === 'money') return c.signed ? 0 - c.v || 0 : c.v
  if (c.t === 'int') return c.v
  throw new Error(`Not a number cell: ${JSON.stringify(c)}`)
}
