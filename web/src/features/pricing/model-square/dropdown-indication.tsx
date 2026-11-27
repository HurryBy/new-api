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
import { useLayoutEffect, useRef } from 'react'

import { useMediaQuery } from '@/hooks/use-media-query'

import {
  MIUIX_HOVER_ENTER,
  MIUIX_HOVER_EXIT,
  MIUIX_PRESS_ENTER,
  MIUIX_PRESS_EXIT,
  MiuixMotionTrack,
} from './dropdown-motion'

export function MiuixIndication(props: { held?: boolean }) {
  const overlay = useRef<HTMLSpanElement>(null)
  const setHeld = useRef<(held: boolean) => void>(() => {})
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')

  useLayoutEffect(() => {
    const element = overlay.current
    const parent = element?.parentElement
    if (!parent || !element) return
    const track = new MiuixMotionTrack(element, 0, (value) => ({
      opacity: String(value),
    }))
    const state = {
      hovered: false,
      focused: false,
      pressed: false,
      held: false,
    }
    let entering = false
    let resting: { target: number; spec: typeof MIUIX_PRESS_ENTER } | null =
      null

    const update = (spec: typeof MIUIX_PRESS_ENTER, released = false): void => {
      const target =
        (state.hovered ? 0.06 : 0) +
        (state.focused ? 0.08 : 0) +
        (state.pressed || state.held ? 0.1 : 0)
      if (reduced) {
        track.snap(target)
        return
      }
      // A quick tap still completes its press-in before the resting spring fades it out.
      if (released || target === 0) {
        if (entering) resting = { target, spec }
        else track.animate(target, spec)
        return
      }
      entering = true
      resting = null
      track.animate(target, spec, () => {
        entering = false
        if (!resting) return
        track.animate(resting.target, resting.spec)
        resting = null
      })
    }

    setHeld.current = (held): void => {
      if (state.held === held) return
      state.held = held
      update(held ? MIUIX_PRESS_ENTER : MIUIX_PRESS_EXIT, !held)
    }
    const enter = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      state.hovered = true
      update(MIUIX_HOVER_ENTER)
    }
    const leave = (): void => {
      state.hovered = false
      update(MIUIX_HOVER_EXIT)
      release()
    }
    const down = (): void => {
      state.pressed = true
      update(MIUIX_PRESS_ENTER)
    }
    const release = (): void => {
      if (!state.pressed) return
      state.pressed = false
      update(MIUIX_PRESS_EXIT, true)
    }
    const focusIn = (): void => {
      if (!parent.matches(':focus-visible')) return
      state.focused = true
      update(MIUIX_HOVER_ENTER)
    }
    const blur = (): void => {
      state.focused = false
      update(MIUIX_HOVER_EXIT)
      release()
    }
    const keyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Enter' || event.key === ' ') down()
    }
    parent.addEventListener('pointerenter', enter)
    parent.addEventListener('pointerleave', leave)
    parent.addEventListener('pointerdown', down)
    parent.addEventListener('pointercancel', release)
    parent.addEventListener('focusin', focusIn)
    parent.addEventListener('focusout', blur)
    parent.addEventListener('keydown', keyDown)
    parent.addEventListener('keyup', release)
    parent.ownerDocument.addEventListener('pointerup', release)
    return () => {
      parent.removeEventListener('pointerenter', enter)
      parent.removeEventListener('pointerleave', leave)
      parent.removeEventListener('pointerdown', down)
      parent.removeEventListener('pointercancel', release)
      parent.removeEventListener('focusin', focusIn)
      parent.removeEventListener('focusout', blur)
      parent.removeEventListener('keydown', keyDown)
      parent.removeEventListener('keyup', release)
      parent.ownerDocument.removeEventListener('pointerup', release)
      track.stop()
      setHeld.current = () => {}
    }
  }, [reduced])

  useLayoutEffect(() => {
    setHeld.current(Boolean(props.held))
  }, [props.held, reduced])

  return <span ref={overlay} aria-hidden='true' className='miuix-indication' />
}
