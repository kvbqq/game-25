import { estimatedServerTime, monotonicNow } from '../domain/server-clock'
import type { ServerClock } from '../domain/server-clock'
import { useEffect, useState } from 'react'
import type { GameSnapshot } from '../domain/engine'
import { FRUITS, MARKET_CHANGE_MS, formatMoney, formatPrice, fruitIcons, fruitLabels } from '../domain/market'
import type { Fruit, MarketChange, MarketOffer, MarketPlace, MarketRound, MarketSeller, MarketSnapshot } from '../domain/market'
import { usePhaseSeconds } from './GameClock'
import { ActionDialog, ActionDisclosure } from './ActionDisclosure'
import { phaseLabels, rankingPoints } from './TournamentGame'
import { ShowHeader, ShowIcon, ShowIntro, ShowProgress } from './ShowStage'

function FruitName({ fruit }: { fruit: Fruit }) {
  return <><span className="market-fruit-icon" aria-hidden="true">{fruitIcons[fruit]}</span> {fruitLabels[fruit]}</>
}

function useLiveChanges(changes: readonly MarketChange[], clock: ServerClock | null) {
  const [now, setNow] = useState(() => monotonicNow())
  useEffect(() => {
    if (!changes.length) return
    const interval = window.setInterval(() => setNow(monotonicNow()), 200)
    return () => window.clearInterval(interval)
  }, [changes.length])
  return changes.filter(({ at }) => estimatedServerTime(clock, now) - Date.parse(at) < MARKET_CHANGE_MS)
}

function ChangeBanner({ changes, tv }: { changes: readonly MarketChange[]; tv: boolean }) {
  if (!changes.length) return null
  return <div className={tv ? 'market-changes market-changes--tv' : 'market-changes'} aria-live="polite" data-count={changes.length}>
    {changes.map(({ id, name, from, to }) => <p key={id} className="market-change">
      <strong>ZMIANA!</strong>{' '}<span>{name}</span>{' '}
      <span className="market-change-route"><FruitName fruit={from} /> → <FruitName fruit={to} /></span>
    </p>)}
  </div>
}

function OfferRow({ offer }: { offer: MarketOffer }) {
  return <li data-winner={offer.winner}>
    <span className="market-person">{offer.name}</span>
    <span className="market-offer-price" aria-label="Cena">{offer.price === null ? '—' : formatPrice(offer.price)}</span>
    <strong className="market-offer-earned" aria-label={offer.winner ? 'Zarobek z najkorzystniejszej oferty' : 'Zarobek'}>{formatMoney(offer.earned)}</strong>
  </li>
}

function MarketGrid({ roster, round, tv, changes = [] }: {
  roster: readonly MarketSeller[]; round?: MarketRound; tv: boolean; changes?: readonly MarketChange[]
}) {
  const cards = FRUITS.flatMap((fruit) => {
    const result = round?.markets.find((market) => market.fruit === fruit)
    if (round && !result) return []
    const sellers = roster.filter((seller) => seller.fruits.includes(fruit))
    const count = result ? result.offers?.length ?? 0 : sellers.length
    const columns = tv && count > 7 ? 2 : 1
    const longNames = (result ? result.offers ?? [] : sellers).filter(({ name }) => name.length > 21).length
    return [{ fruit, result, sellers, count, columns, longNames }]
  })
  const weight = (group: typeof cards) => Math.max(6, ...group.map(({ count, columns, longNames }) =>
    Math.ceil(count / columns) + (columns === 2 ? 3 + Math.ceil(longNames / 3) : Math.ceil(longNames / 2)))) + 4
  const rows = tv ? { gridTemplateRows: `minmax(0, ${weight(cards.slice(0, 3))}fr) minmax(0, ${weight(cards.slice(3))}fr)` } : undefined
  const names = new Map(roster.map(({ id, name }) => [id, name]))
  const changedMarkets = new Set(changes.flatMap(({ from, to }) => [from, to]))
  const entrants = new Set(changes.map(({ participant, to }) => `${participant}:${to}`))

  return <div className="market-board">
    <div className="market-grid" style={rows}>
      {cards.map(({ fruit, result, sellers, count, columns, longNames }) => {
        const hidden = result?.secret && !result.offers
        return <section className="market-card" key={fruit} data-fruit={fruit} data-columns={columns}
          data-changed={changedMarkets.has(fruit)} data-secret={hidden || undefined} data-dense={longNames >= 7 || undefined}
          aria-label={fruitLabels[fruit]}>
          <h3><span><FruitName fruit={fruit} /></span>{!hidden && <span className="market-count">{count}</span>}</h3>
          {hidden ? <p className="market-secret"><ShowIcon name="lock"/>SEKRET · wyniki utajnione</p> : result ? <>
            <p className="market-result-label">{result.lowest == null ? 'Brak ofert' : <>
              <span>Najniższa cena <strong>{formatPrice(result.lowest)}</strong></span>
              <span>Wartość rynku <strong>{formatPrice(result.value ?? 0)}</strong></span></>}</p>
            <ul className="market-offers" aria-label="Sprzedawcy, ceny i zarobki">{result.offers?.map((offer) => <OfferRow key={offer.id} offer={offer} />)}</ul>
            {Boolean(result.authors?.length) && <p className="market-secret">SEKRET · {result.authors?.map((author) => names.get(author)).filter(Boolean).join(', ')}</p>}
          </> : <ul className="market-sellers">{sellers.map(({ id, name }) =>
            <li className="market-person" data-entrant={entrants.has(`${id}:${fruit}`)} key={id}>{name}</li>)}</ul>}
        </section>
      })}
    </div>
  </div>
}

function MarketPlaces({ entries, awarded, ownId, tv, final = false }: {
  entries: readonly MarketPlace[]; awarded: string | null; ownId?: string; tv: boolean; final?: boolean
}) {
  const table = (places: readonly MarketPlace[]) => <table className="roster ranking-table market-positions">
    <thead><tr><th scope="col">Miejsce</th><th scope="col">Uczestnik</th><th scope="col">Zarobki</th>
      <th scope="col">{final ? 'Punkty rankingowe' : 'Podstawowe punkty rankingowe'}</th></tr></thead>
    <tbody>{places.map(({ id, name, place, score, standardUnits, units }) =>
      <tr key={id} className={id === ownId ? 'ranking-self' : undefined} data-awarded={id === awarded}>
        <td>{place}</td><th scope="row">{name}
          {id === awarded && <span className="market-award">Nagroda</span>}</th>
        <td>{formatMoney(score)}</td><td>{rankingPoints(final ? units ?? standardUnits : standardUnits)}</td>
      </tr>)}</tbody>
  </table>
  const cut = Math.ceil(entries.length / 2)
  return tv ? <div className="tv-ranking-columns">{table(entries.slice(0, cut))}{table(entries.slice(cut))}</div> : table(entries)
}

function SecretCards({ market, rounds }: { market: MarketSnapshot; rounds: readonly MarketRound[] }) {
  const [detail, setDetail] = useState<{ number: number; fruit: Fruit } | null>(null)
  const names = new Map(market.roster.map(({ id, name }) => [id, name]))
  const selected = rounds.find(({ number }) => number === detail?.number)
  const selectedMarket = selected?.markets.find(({ fruit }) => fruit === detail?.fruit)
  return <section className="market-seal" aria-label="Tajemnice Targu">
    <h3><ShowIcon name="lock"/>Tajemnice Targu</h3>
    <ul className="market-seal-grid">{rounds.flatMap(({ number, markets }) => markets.flatMap(({ fruit, authors }) =>
      (authors ?? []).map((author) => <li key={`${number}:${fruit}:${author}`}>
        <button type="button" className="market-seal-card" onClick={() => setDetail({ number, fruit })}>
          <span>{number === 0 ? 'Próba' : `Runda ${number}`}<small>SEKRET</small></span>
          <strong><FruitName fruit={fruit}/></strong>
          <b>{names.get(author) ?? 'Uczestnik'}</b>
        </button>
      </li>)))}</ul>
    {selected && selectedMarket && <ActionDialog title={`${fruitLabels[selectedMarket.fruit]} · ${selected.number === 0 ? 'Próba' : `Runda ${selected.number}`}`}
      close={() => setDetail(null)}>
      <div className="market-seal-details">
        <MarketGrid roster={market.roster} round={{ ...selected, markets: [selectedMarket] }} tv={false}/>
      </div>
    </ActionDialog>}
  </section>
}

function SecretDisclosure({ market, tv }: { market: MarketSnapshot; tv: boolean }) {
  const secrets = market.rounds.map((round) => ({ ...round, markets: round.markets.filter(({ secret, offers }) => secret && offers) }))
    .filter(({ markets }) => markets.length)
  if (!secrets.length) return null
  if (tv) return <SecretCards market={market} rounds={secrets}/>
  return <ActionDisclosure title="Ujawnione SEKRETY">
    {secrets.map((round) => <div key={round.number}>
      <h3>{round.number === 0 ? 'Próba' : `Runda ${round.number}`}</h3>
      <MarketGrid roster={market.roster} round={round} tv={false} />
    </div>)}
  </ActionDisclosure>
}

function MarketFinal({ market, announcement, tv, ownId }: { market: MarketSnapshot; announcement: boolean; tv: boolean; ownId?: string }) {
  const recipient = market.positions?.find(({ id }) => id === market.rewardRecipient)
  const winners = market.positions?.filter(({ place }) => place === 1) ?? []
  if (announcement) return <section className="market-prize" aria-label="Nagroda zwycięzcy">
    <ShowIcon name="coin"/>
    <h3>Nagroda zwycięzcy</h3>
    {recipient ? <>
      <p>{winners.length === 1 ? `${winners[0].name} postanowił przyznać nagrodę.` : 'Współzwycięzcy jednogłośnie przyznali nagrodę.'}</p>
      <strong className="market-prize-person">{recipient.name}</strong>
      <p className="market-prize-points"><strong>10</strong> punktów</p>
      <p>Łącznie 10 pkt rankingowych w miejsce {rankingPoints(recipient.standardUnits)} pkt podstawowych.</p>
    </> : <strong className="market-prize-person">Nagroda zwycięzcy nie została przyznana.</strong>}
  </section>
  return <>
    <p className="market-winner">
      {recipient && <ShowIcon name="coin"/>}
      {recipient ? `Nagroda zwycięzcy · ${recipient.name} otrzymuje łącznie 10 punktów rankingowych` : 'Nagroda zwycięzcy nie została przyznana.'}
    </p>
    <MarketPlaces entries={market.positions ?? []} awarded={market.rewardRecipient} tv={tv} ownId={ownId} final/>
    {!tv && <SecretDisclosure market={market} tv={false} />}
  </>
}

export function MarketPresentation({ game, market, clock, tv, ownId }: {
  game: GameSnapshot; market: MarketSnapshot; clock: ServerClock | null; tv: boolean; ownId?: string
}) {
  const changes = useLiveChanges(market.changes, clock)
  const current = market.rounds.find(({ number }) => number === game.round?.number)
  const showRoster = ['negotiation', 'voting'].includes(game.phase) && market.roster.length > 0
  const showChanges = showRoster || game.phase === 'revealed'
  const pending = game.readiness?.filter(({ submitted }) => !submitted) ?? []
  const winners = market.positions?.filter(({ place }) => place === 1) ?? []
  const winnerLabel = winners.length > 1 ? `Wygrywa ${winners.length} uczestników ex aequo` : winners[0] && `Wygrywa ${winners[0].name}`
  const completed = tv && game.phase === 'completed'
  const seconds = usePhaseSeconds(completed ? game.timerEnd : null, completed ? game.timerRemainingMs : 0, clock)
  const standingsSeconds = game.config.standingsSeconds ?? 60
  const awardBoundary = game.config.awardSeconds === undefined ? Math.max(0, standingsSeconds - 5) : standingsSeconds
  const announcement = completed && seconds > awardBoundary
  const headerGame = announcement ? {
    ...game,
    timerEnd: game.timerEnd ? new Date(Date.parse(game.timerEnd) - awardBoundary * 1000).toISOString() : null,
    timerRemainingMs: Math.max(0, game.timerRemainingMs - awardBoundary * 1000),
  } : game

  return <section className={tv ? 'market-stage market-stage--tv' : 'panel panel-stack market-stage'} aria-label="Targ" data-phase={game.phase}>
    <ShowHeader className="market-head" title="Targ" phase={game.phase==='voting'?'Ustalanie cen':phaseLabels[game.phase]}
      round={game.round && ['negotiation','voting','revealed'].includes(game.phase) &&
        (game.round.number===0?'Runda próbna':`Runda ${game.round.number} z ${game.config.rounds}`)}
      game={headerGame} clock={clock} progress={tv && (game.phase==='voting' || game.phase==='reward') &&
        <ShowProgress className="market-decision-count" submitted={game.round?.submitted ?? 0} total={game.round?.eligible ?? 0}/>}/>
    {game.phase === 'rules' && tv && <ShowIntro className="market-intro" title={<>Negocjuj. Sprzedawaj. <em>Zarabiaj.</em></>}
      visual={<div className="market-intro-fruits">{FRUITS.map((fruit)=><span key={fruit} data-fruit={fruit}><FruitName fruit={fruit}/></span>)}</div>}
      items={[
        {mark:'◆',title:'Handlujesz dwoma rodzajami owoców.'},
        {mark:'↓',title:'Najniższa cena wygrywa rynek.'},
        {mark:'↔',title:'Współpracuj z konkurencją albo ją przechytrz.'},
        {mark:'◉',title:'Wykorzystaj ZMIANĘ lub SEKRET we właściwym momencie.'},
      ]}/>}
    {showChanges && <ChangeBanner changes={changes} tv={tv} />}
    {showRoster && <>
      {market.own && game.phase === 'negotiation' && <ul className="market-own-sellers" aria-label="Twoje rynki">
        {market.own.fruits.map((fruit) => <li key={fruit}>
          <strong><FruitName fruit={fruit} /></strong>
          <span>{market.roster.filter(({ fruits }) => fruits.includes(fruit)).map(({ name }) => name).join(', ')}</span>
        </li>)}
      </ul>}
      {market.own?.ability && <p className="muted">{market.own.ability === 'secret' ? 'Wykorzystano SEKRET' : 'Wykorzystano ZMIANĘ'}</p>}
      {tv ? <MarketGrid roster={market.roster} tv changes={changes} /> :
        <ActionDisclosure title="Składy sześciu rynków">
          <MarketGrid roster={market.roster} tv={false} changes={changes} />
        </ActionDisclosure>}
      {game.phase === 'voting' && tv && pending.length > 0 && <div className="market-pending">
        <strong>Oczekujemy na</strong><ul aria-label="Uczestnicy bez decyzji">{pending.map(({ id, name }) => <li key={id}>{name}</li>)}</ul>
      </div>}
    </>}
    {game.phase === 'revealed' && current && <>
      <MarketGrid roster={market.roster} round={current} tv={tv} changes={changes} />
      {current.reason && <p className="muted">{current.reason}</p>}
    </>}
    {game.phase === 'market_summary' && <>
      <div className="market-summary-meta">
        <p className="market-winner">{winnerLabel}</p>
        <p className="market-points-note">Ostateczne punkty pokażemy po rozstrzygnięciu nagrody.</p>
      </div>
      <MarketPlaces entries={market.positions ?? []} awarded={null} tv={tv} ownId={ownId}/>
      <SecretDisclosure market={market} tv={tv} />
    </>}
    {game.phase === 'reward' && <>
      <p className="market-winner">{winnerLabel}</p>
      <p>{market.own?.canAward ? 'Wybierz osobę, która otrzyma 10 punktów rankingowych.' :
        game.yourVoted ? 'Decyzja zapisana.' : 'Trwa wybór nagrody zwycięzcy.'}</p>
      <p className="market-points-note">Ostateczne punkty pokażemy po rozstrzygnięciu nagrody.</p>
      {tv ? <MarketPlaces entries={market.positions ?? []} awarded={null} tv/> : <>
        <ActionDisclosure title="Klasyfikacja przed nagrodą">
          <MarketPlaces entries={market.positions ?? []} awarded={null} tv={false} ownId={ownId}/>
        </ActionDisclosure>
        <SecretDisclosure market={market} tv={false}/>
      </>}
    </>}
    {game.phase === 'completed' && <MarketFinal market={market} announcement={announcement} tv={tv} ownId={ownId} />}
  </section>
}
