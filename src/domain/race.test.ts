import { expect, it } from 'vitest'
import { positionTone, RACE_POINT_UNIT, trackScale } from './race'

it('przydziela kolory według punktów, w tym dokładnej średniej grupy remisującej', () => {
  expect([0,2,4,7,10].map((points)=>positionTone(points*RACE_POINT_UNIT))).toEqual([0,1,2,3,4])
  const tied = RACE_POINT_UNIT*(7+10+10)/3
  expect(positionTone(tied)).toBe(4)
})

it('skaluje tor dla jednakowych, dodatnich i skrajnie rozłożonych pozycji', () => {
  for (const positions of [[21,21,21],[14,16,19,23],[-87,1,2,140]]) {
    const scale=trackScale(positions)
    if(positions[0]===positions.at(-1)) expect(scale.percent(positions[0])).toBe(50)
    else {
      expect(scale.percent(positions[0])).toBe(4)
      expect(scale.percent(positions.at(-1)!)).toBe(96)
    }
    expect(new Set(scale.ticks).size).toBe(scale.ticks.length)
    if(positions[0]>0) expect(Math.min(...scale.ticks)).toBeGreaterThan(0)
  }
})
