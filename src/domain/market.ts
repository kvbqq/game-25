export const FRUITS = ['apple', 'banana', 'strawberry', 'grape', 'watermelon', 'pineapple'] as const
export type Fruit = typeof FRUITS[number]

export const fruitLabels: Record<Fruit, string> = {
  apple: 'Jabłka', banana: 'Banany', strawberry: 'Truskawki', grape: 'Winogrona', watermelon: 'Arbuzy', pineapple: 'Ananasy',
}
export const fruitIcons: Record<Fruit, string> = {
  apple: '🍎', banana: '🍌', strawberry: '🍓', grape: '🍇', watermelon: '🍉', pineapple: '🍍',
}

export interface MarketSeller { readonly id: string; readonly name: string; readonly fruits: readonly [Fruit, Fruit] }
export interface MarketOffer {
  readonly id: string
  readonly name: string
  readonly price: number | null
  readonly earned: number
  readonly winner: boolean
}
export interface MarketResult {
  readonly fruit: Fruit
  readonly secret: boolean
  readonly lowest?: number | null
  readonly value?: number
  readonly offers?: readonly MarketOffer[]
  readonly authors?: readonly string[]
}
export interface MarketRound { readonly number: number; readonly markets: readonly MarketResult[]; readonly reason: string | null }
export interface MarketChange {
  readonly id: number
  readonly participant: string
  readonly name: string
  readonly from: Fruit
  readonly to: Fruit
  readonly round: number
  readonly at: string
}
export interface MarketPlace {
  readonly id: string
  readonly name: string
  readonly place: number
  readonly score: number
  readonly standardUnits: number
  readonly units: number | null
}
export interface MarketSnapshot {
  readonly roster: readonly MarketSeller[]
  readonly rounds: readonly MarketRound[]
  readonly changes: readonly MarketChange[]
  readonly positions: readonly MarketPlace[] | null
  readonly own: {
    readonly fruits: readonly [Fruit, Fruit]
    readonly ability: 'secret' | 'change' | null
    readonly canChange: boolean
    readonly canAward: boolean
    readonly prices: Partial<Record<Fruit, number>> | null
    readonly secret: Fruit | null
  } | null
  readonly rewardRecipient: string | null
}
export type MarketAction = 'prices' | 'change' | 'reward'
export type MarketOptions =
  | { prices: Partial<Record<Fruit, number>>; secret: Fruit | null }
  | { from: Fruit; to: Fruit }
  | { recipient: string | null }

const currency = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN' })
export const formatMoney = (units: number) => currency.format(units / 3_603_600)
export const formatPrice = (ticks: number) => currency.format(ticks / 10)

export function priceTicks(value: string): number | undefined {
  if (!/^(?:[0-4](?:[.,]\d(?:0)?)?|5(?:[.,]00?)?)$/.test(value)) return
  return Math.round(Number(value.replace(',', '.')) * 10)
}
export const MARKET_CHANGE_MS = 5_000
