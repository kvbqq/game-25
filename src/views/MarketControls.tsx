import { useState } from 'react'
import { lobbyRpc } from '../data/lobby-api'
import type { LobbyClient } from '../data/lobby-api'
import { useAction } from '../data/lobby-hooks'
import type { GameSnapshot } from '../domain/engine'
import { FRUITS, formatPrice, fruitIcons, fruitLabels, priceTicks } from '../domain/market'
import type { Fruit, MarketAction, MarketOptions, MarketSnapshot } from '../domain/market'
import { LobbyErrorNotice } from '../ui/LobbyFeedback'
import { ActionDisclosure } from '../ui/ActionDisclosure'
import { rankingPoints } from '../ui/TournamentGame'

type Submit = (action: MarketAction, options: MarketOptions) => Promise<void>
type Own = NonNullable<MarketSnapshot['own']>

function FruitSelect({ label, fruits, value, change, none }: {
  label: string; fruits: readonly Fruit[]; value: Fruit | ''; change: (fruit: Fruit | '') => void; none: string
}) {
  return <label>{label}<select value={value} onChange={(event) => change(event.target.value as Fruit | '')}>
    <option value="">{none}</option>
    {fruits.map((fruit) => <option value={fruit} key={fruit}>{fruitIcons[fruit]} {fruitLabels[fruit]}</option>)}
  </select></label>
}

function ChangeForm({ own, locked, submit }: { own: Own; locked: boolean; submit: Submit }) {
  const [from, setFrom] = useState<Fruit | ''>('')
  const [to, setTo] = useState<Fruit | ''>('')
  if (!own.canChange) return null
  const available = FRUITS.filter((fruit) => !own.fruits.includes(fruit))
  return <ActionDisclosure title="Użyj ZMIANY" icon="⇄">
    <form className="form-stack" onSubmit={(event) => {
      event.preventDefault()
      if (from && to && window.confirm(`Zamienić ${fruitLabels[from]} na ${fruitLabels[to]}? Utracisz możliwość użycia SEKRETU.`)) {
        void submit('change', { from, to })
      }
    }}>
      <FruitSelect label="Opuszczasz rynek" fruits={own.fruits} value={from} change={setFrom} none="Wybierz produkt" />
      <FruitSelect label="Wchodzisz na rynek" fruits={available} value={to} change={setTo} none="Wybierz produkt" />
      {from && to && <p>{fruitLabels[from]} → {fruitLabels[to]}. Po zatwierdzeniu utracisz możliwość użycia SEKRETU.</p>}
      <button className="button button--secondary" disabled={locked || !from || !to}>Zatwierdź ZMIANĘ</button>
    </form>
  </ActionDisclosure>
}

function PricesForm({ own, locked, submit }: { own: Own; locked: boolean; submit: Submit }) {
  const [prices, setPrices] = useState<Partial<Record<Fruit, string>>>({})
  const [secret, setSecret] = useState<Fruit | ''>('')
  const [first, second] = own.fruits
  const firstPrice = priceTicks(prices[first] ?? '')
  const secondPrice = priceTicks(prices[second] ?? '')
  function setPrice(fruit: Fruit, value: string) {
    setPrices((current) => ({ ...current, [fruit]: value }))
  }
  function setTicks(fruit: Fruit, ticks: number) {
    setPrice(fruit, (Math.min(50, Math.max(0, ticks)) / 10).toFixed(2).replace('.', ','))
  }
  return <form className="form-stack" onSubmit={(event) => {
    event.preventDefault()
    if (firstPrice !== undefined && secondPrice !== undefined) {
      void submit('prices', { prices: { [first]: firstPrice, [second]: secondPrice }, secret: secret || null })
    }
  }}>
    <div className="market-prices">{own.fruits.map((fruit) => {
      const name = fruitLabels[fruit]
      const ticks = priceTicks(prices[fruit] ?? '')
      return <fieldset key={fruit} disabled={locked}>
        <legend>{fruitIcons[fruit]} {name}</legend>
        <div className="market-price-stepper">
          <button type="button" className="button button--secondary" aria-label={`Obniż cenę — ${name}`}
            disabled={ticks === 0} onClick={() => setTicks(fruit, (ticks ?? 0) - 1)}>−</button>
          <input inputMode="decimal" placeholder="—" maxLength={4} aria-label={`Cena — ${name}`}
            value={prices[fruit] ?? ''} onChange={(event) => setPrice(fruit, event.target.value)} />
          <button type="button" className="button button--secondary" aria-label={`Podnieś cenę — ${name}`}
            disabled={ticks === 50} onClick={() => setTicks(fruit, (ticks ?? 0) + 1)}>+</button>
        </div>
        <input type="range" min="0" max="50" step="1" value={ticks ?? 0} aria-label={`Ustaw cenę — ${name}`}
          aria-valuetext={ticks === undefined ? 'Cena niewybrana' : formatPrice(ticks)}
          onChange={(event) => setTicks(fruit, event.currentTarget.valueAsNumber)}
          onPointerUp={(event) => { if (ticks === undefined) setTicks(fruit, event.currentTarget.valueAsNumber) }} />
      </fieldset>
    })}</div>
    {!own.ability && <FruitSelect label="SEKRET" fruits={FRUITS} value={secret} change={setSecret} none="Zachowaj zdolność" />}
    <button className="button" disabled={locked || firstPrice === undefined || secondPrice === undefined}>Zatwierdź ceny</button>
  </form>
}

function RewardForm({ places, locked, submit }: { places: MarketSnapshot['positions']; locked: boolean; submit: Submit }) {
  const [recipient, setRecipient] = useState('')
  return <form className="form-stack" onSubmit={(event) => {
    event.preventDefault()
    if (recipient) void submit('reward', { recipient: recipient === 'none' ? null : recipient })
  }}>
    <label>Nagroda zwycięzcy<select aria-label="Nagroda zwycięzcy" value={recipient} disabled={locked} onChange={(event) => setRecipient(event.target.value)}>
      <option value="">Wybierz decyzję</option>
      <option value="none">Nie nagradzam nikogo</option>
      {places?.filter(({ place }) => place > 1).map(({ id, name, standardUnits }) =>
        <option value={id} key={id}>{name} · {rankingPoints(standardUnits)} pkt</option>)}
    </select></label>
    <button className="button" disabled={locked || !recipient}>Zatwierdź nagrodę</button>
  </form>
}

export function MarketControls({ client, tournament, game, disabled, refresh }: {
  client: LobbyClient; tournament: string; game: GameSnapshot; disabled: boolean; refresh: () => void
}) {
  const mutation = useAction()
  const own = game.market?.own
  const locked = disabled || game.paused || mutation.pending
  if (!own || !['negotiation', 'voting', 'reward'].includes(game.phase)) return null

  async function submit(action: MarketAction, options: MarketOptions) {
    await mutation.run(JSON.stringify([action, options]), () => lobbyRpc(client, 'game25_market_decide', {
      p_tournament: tournament, p_game: game.id, p_round: action === 'reward' ? null : game.round?.id ?? null,
      p_action: action, p_options: options,
    }))
    refresh()
  }

  if (game.phase === 'negotiation' && !own.canChange && !mutation.error) return null
  if (game.phase === 'reward' && !own.canAward && !mutation.error) return null
  return <section className="panel panel-stack market-controls" aria-label="Decyzja w Targu">
    {game.phase === 'negotiation' && <ChangeForm own={own} locked={locked} submit={submit} />}
    {game.phase === 'voting' && (game.yourVoted ? <p role="status">Ceny zapisane. Poczekaj na pozostałych.
      {own.prices && ` Twój wybór: ${own.fruits.map((fruit) => `${fruitLabels[fruit]} ${formatPrice(own.prices?.[fruit] ?? 0)}`).join(' · ')}.`}</p> :
      <PricesForm own={own} locked={locked} submit={submit} />)}
    {game.phase === 'reward' && own.canAward && <RewardForm places={game.market?.positions ?? null} locked={locked} submit={submit} />}
    <LobbyErrorNotice error={disabled || game.yourVoted ? null : mutation.error} />
  </section>
}
