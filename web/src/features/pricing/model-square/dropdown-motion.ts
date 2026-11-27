/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { cubicBezier, spring } from 'motion'

/*!
Miuix motion adapted for React / Web Animations from compose-miuix-ui/miuix.
Copyright 2026, compose-miuix-ui contributors. Licensed under Apache-2.0.
Source revision: fa6f5b50dc5d307028947acf71571a508af377ae.
*/
// Motion parameters from compose-miuix-ui/miuix fa6f5b5:
// ListPopupDefaults, CascadingListPopupLayout and MiuixIndication.
export const MIUIX_POPUP_SPRING = { stiffness: 362.5, dampingRatio: 0.82 }
export const MIUIX_EXPAND_SPRING = { response: 0.45, dampingRatio: 0.99 }
export const MIUIX_COLLAPSE_SPRING = { response: 0.2, dampingRatio: 0.95 }
export const MIUIX_ARROW_ENTER = { response: 0.2, dampingRatio: 0.95 }
export const MIUIX_ARROW_EXIT = { response: 0.3, dampingRatio: 0.95 }
export const MIUIX_PRESS_ENTER = { response: 0.2, dampingRatio: 1 }
export const MIUIX_PRESS_EXIT = { response: 0.35, dampingRatio: 0.95 }
export const MIUIX_HOVER_ENTER = { response: 0.6, dampingRatio: 1 }
export const MIUIX_HOVER_EXIT = { response: 0.2, dampingRatio: 0.96 }

const fastOutSlowIn = cubicBezier(0.4, 0, 0.2, 1)
const FRAME_MS = 1000 / 120

type MotionSpec =
  | { stiffness: number; dampingRatio: number }
  | { response: number; dampingRatio: number }
  | { duration: number; easing: 'alpha' | 'dim' }
type MotionStyle = Record<string, string>

/** A reversible scalar track, sampled into native animations without React frame renders. */
export class MiuixMotionTrack {
  private animation: Animation | null = null
  private sample: ((time: number) => number) | null = null
  private value: number
  private velocity = 0
  private duration = 0

  constructor(
    private readonly element: HTMLElement,
    value: number,
    private readonly style: (value: number) => MotionStyle
  ) {
    this.value = value
    this.apply(value)
  }

  private apply(value: number): void {
    Object.assign(this.element.style, this.style(value))
  }

  stop(): void {
    if (!this.animation || !this.sample) return
    const time = Math.min(
      Number(this.animation.currentTime ?? 0),
      this.duration
    )
    this.value = this.sample(time)
    const before = Math.max(0, time - 1)
    const after = time + 1
    this.velocity =
      time >= this.duration
        ? 0
        : ((this.sample(after) - this.sample(before)) * 1000) / (after - before)
    this.apply(this.value)
    this.animation.cancel()
    this.animation = null
  }

  snap(value: number): void {
    this.stop()
    this.value = value
    this.velocity = 0
    this.apply(value)
  }

  animate(to: number, spec: MotionSpec, complete?: () => void): void {
    this.stop()
    const from = this.value
    if (
      typeof this.element.animate !== 'function' ||
      (from === to && Math.abs(this.velocity) < 0.001)
    ) {
      this.snap(to)
      complete?.()
      return
    }

    if ('duration' in spec) {
      this.duration = spec.duration
      this.sample = (time) => {
        const progress = Math.max(0, Math.min(1, time / spec.duration))
        const eased =
          spec.easing === 'dim'
            ? Math.sin((progress * Math.PI) / 2)
            : fastOutSlowIn(progress)
        return from + (to - from) * eased
      }
    } else {
      const stiffness =
        'stiffness' in spec
          ? spec.stiffness
          : ((2 * Math.PI) / spec.response) ** 2
      const threshold = 'stiffness' in spec ? 0.0001 : 0.01
      const curve = spring({
        keyframes: [from, to],
        stiffness,
        damping: 2 * spec.dampingRatio * Math.sqrt(stiffness),
        mass: 1,
        velocity: this.velocity,
        restDelta: threshold,
        restSpeed: threshold * 62.5,
      })
      this.duration = FRAME_MS
      while (this.duration < 5000 && !curve.next(this.duration).done) {
        this.duration += FRAME_MS
      }
      this.sample = (time) => curve.next(time).value
    }

    const frames: Keyframe[] = []
    for (let time = 0; time < this.duration; time += FRAME_MS) {
      frames.push({
        ...this.style(this.sample(time)),
        offset: time / this.duration,
      })
    }
    frames.push({ ...this.style(to), offset: 1 })
    const animation = this.element.animate(frames, {
      duration: this.duration,
      fill: 'both',
      easing: 'linear',
    })
    this.animation = animation
    void animation.finished.then(
      () => {
        if (this.animation !== animation) return
        this.value = to
        this.velocity = 0
        this.apply(to)
        this.animation = null
        animation.cancel()
        complete?.()
      },
      () => {}
    )
  }
}

export type PopupDirection = 'below' | 'above' | 'center'

export function popupRevealStyle(
  progress: number,
  direction: PopupDirection
): MotionStyle {
  const hidden = (1 - Math.max(0, Math.min(1, progress))) * 100
  let top = 0
  let bottom = hidden
  if (direction === 'above') {
    top = hidden
    bottom = 0
  } else if (direction === 'center') {
    top = hidden / 2
    bottom = hidden / 2
  }
  return {
    transform: `scale(${0.15 + 0.85 * progress})`,
    clipPath: `inset(${top}% 0% ${bottom}% 0% round 16px)`,
  }
}
