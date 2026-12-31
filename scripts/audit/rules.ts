import { expeditions } from '../../src/domain/mutiny.ts'
import type { Expedition } from '../../src/domain/mutiny.ts'
import { cardDistance } from '../../src/domain/race.ts'
import type { RaceCard } from '../../src/domain/race.ts'
import type { DictatorRole, Law } from '../../src/domain/dictator.ts'

export const point = 360_360
export const maxRanking = 10 * point
export const players = Array.from({ length: 14 }, (_, index) => index)
export const zeros = () => players.map(() => 0)
export const ranking = (scores: readonly number[]) => scores.map((score) =>
  1 + scores.filter((other) => other > score).length)

export function unitsFor(size: number, place: number, last: number) {
  return Math.trunc(maxRanking * (2 * size - place - last) / (2 * (size - 1)))
}

export function ranked(scores: readonly number[], market = false, recipient: number | null = null) {
  return ranking(scores).map((place, index) => ({
    score: scores[index], place,
    units: market && (place === 1 || recipient === index) ? maxRanking :
      unitsFor(scores.length, place, place - 1 + scores.filter((score) => score === scores[index]).length),
  }))
}

export function minority(votes: readonly (number | null)[]) {
  const counts = [0, 0, 0]
  for (const vote of votes) if (vote !== null) counts[vote]++
  const occupied = counts.filter(Boolean)
  const smallest = Math.min(...occupied)
  const winner = occupied.length >= 2 && occupied.filter((count) => count === smallest).length === 1
    ? counts.indexOf(smallest) : null
  const points = winner === null ? 0 : Math.max(1, Math.floor(occupied.reduce((a, b) => a + b, 0) / 3) - smallest + 1)
  return { counts, winner, points, scores: votes.map((vote) => winner !== null && vote === winner ? points : 0) }
}

export function sumInto(target: number[], values: readonly number[]) {
  values.forEach((value, index) => { target[index] += value })
}

export interface Offer { actor: number; price: number | null }
export function marketRound(markets: readonly (readonly Offer[])[], size = players.length) {
  const scores = Array<number>(size).fill(0)
  for (const offers of markets) {
    const valid = offers.filter(({ price }) => price !== null)
    if (!valid.length) continue
    const lowest = Math.min(...valid.map(({ price }) => price!))
    const winners = valid.filter(({ price }) => price === lowest)
    for (const { actor } of winners) scores[actor] += lowest * point * offers.length / winners.length
  }
  return scores
}

export function rewardRecipient(scores: readonly number[], decisions: ReadonlyMap<number, number | null>) {
  const winner = Math.max(...scores)
  const choices = scores.map((_,i) => i).filter((id) => scores[id] === winner).map((id) => decisions.get(id))
  const recipient = choices[0]
  return recipient != null && scores[recipient] < winner && choices.every((choice) => choice === recipient) ? recipient : null
}

export interface Move { card: RaceCard; direction: 1 | -1; target: number }
export function moveRace(positions: number[], moves: readonly Move[]) {
  for (const { card, direction, target } of moves) positions[target] += cardDistance(card) * direction
}

const raceTables: Record<number, number[]> = {
  10: [0,1,3,6,10,10,6,3,1,0],
  11: [0,1,2,4,7,10,7,4,2,1,0],
  12: [0,1,2,4,7,10,10,7,4,2,1,0],
  13: [0,1,2,3,5,7,10,7,5,3,2,1,0],
  14: [0,1,2,3,5,7,10,10,7,5,3,2,1,0],
  15: [0,1,2,3,4,5,7,10,7,5,4,3,2,1,0],
}
export function raceScores(positions: readonly number[], allies: readonly number[]) {
  const racePoints = raceTables[positions.length]
  const own = ranking(positions).map((place, index) => {
    const tied = positions.filter((position) => position === positions[index]).length
    return point * racePoints.slice(place - 1, place - 1 + tied).reduce((a, b) => a + b, 0) / tied
  })
  return own.map((units, id) => units + own[allies[id]])
}

export function mutinyShare(expedition: Expedition, size: number, rebels: number, rebel: boolean) {
  const { minimum, treasure } = expeditions[expedition]
  if (size < minimum) return 0
  if (rebels * 2 > size) return rebel ? point * treasure / rebels : 0
  return rebel ? 0 : point * treasure / size
}

export const faction = (role: DictatorRole) => {
  if (['politician', 'fascist', 'dictator'].includes(role)) return 'fascist'
  if (role === 'agent' || role === 'maverick') return 'neutral'
  return 'democrat'
}

export interface Attack { actor: number; target: number; round: number; blocked: boolean }
export function dictatorScores(roles: readonly DictatorRole[], winner: Law, attacks: readonly Attack[]) {
  return roles.map((role, id) => {
    if (role === 'agent') return attacks.reduce((total, attack) =>
      attack.actor !== id || attack.blocked ? total : total + (['politician', 'fascist'].includes(roles[attack.target]) ? 2 : -1),
    Number(winner === 'democrat'))
    if (role === 'maverick') return Math.max(0, 7 - (attacks.find(({ target, blocked }) => target === id && !blocked)?.round ?? 7))
    return faction(role) === winner ? winner === 'democrat' ? 3 : 4 : 0
  })
}

export function finalDictatorWinner(roles: readonly DictatorRole[], votes: readonly (number | null)[]): Law {
  const counts = roles.map(() => 0)
  for (const [actor, target] of votes.entries()) if (target !== null && faction(roles[actor]) === 'democrat') counts[target]++
  const identity = roles.indexOf('dictator')
  return counts[identity] > 0 && counts.every((count, id) => id === identity || count < counts[identity]) ? 'democrat' : 'fascist'
}
