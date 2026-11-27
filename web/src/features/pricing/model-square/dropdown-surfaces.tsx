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
import { useLayoutEffect, useRef, type ComponentPropsWithRef } from 'react'

import { DropdownMenuBackdrop } from '@/components/ui/dropdown-menu'

import {
  MIUIX_COLLAPSE_SPRING,
  MIUIX_EXPAND_SPRING,
  MIUIX_POPUP_SPRING,
  MiuixMotionTrack,
  popupRevealStyle,
} from './dropdown-motion'
import type { MenuPlacement } from './dropdown-placement'

export type SurfaceProps = {
  elementProps: ComponentPropsWithRef<'div'>
  open: boolean
  reduced: boolean
  placement: MenuPlacement | null
  onClosed: () => void
}

export function MiuixRootSurface(
  props: SurfaceProps & { childOpen: boolean; childVisible: boolean }
) {
  const reveal = useRef<HTMLDivElement>(null)
  const depth = useRef<HTMLDivElement>(null)
  const mask = useRef<HTMLDivElement>(null)
  const tracks = useRef<MiuixMotionTrack[]>([])
  const direction = props.placement?.direction ?? 'below'
  const currentDirection = useRef(direction)
  const onClosed = props.onClosed
  const ready = Boolean(props.placement)

  useLayoutEffect(() => {
    currentDirection.current = direction
  }, [direction])
  useLayoutEffect(() => {
    if (!reveal.current || !depth.current || !mask.current) return
    tracks.current = [
      new MiuixMotionTrack(reveal.current, 0, (value) =>
        popupRevealStyle(value, currentDirection.current)
      ),
      new MiuixMotionTrack(reveal.current, 0, (value) => ({
        opacity: String(value),
      })),
      new MiuixMotionTrack(depth.current, 1, (value) => ({
        transform: `scale(${value})`,
      })),
      new MiuixMotionTrack(mask.current, 0, (value) => ({
        opacity: String(value),
      })),
    ]
    return () => {
      tracks.current.forEach((track) => track.stop())
    }
  }, [])

  useLayoutEffect(() => {
    if (!ready) return
    const alpha = tracks.current[1]
    if (!alpha) return
    if (props.reduced) {
      alpha.snap(props.open ? 1 : 0)
      if (!props.open) onClosed()
      return
    }
    alpha.animate(
      props.open ? 1 : 0,
      { duration: props.open ? 200 : 150, easing: 'alpha' },
      props.open ? undefined : onClosed
    )
  }, [props.open, props.reduced, ready, onClosed])

  useLayoutEffect(() => {
    if (!ready) return
    const fraction = tracks.current[0]
    if (props.reduced) fraction?.snap(props.open ? 1 : 0)
    else fraction?.animate(props.open ? 1 : 0, MIUIX_POPUP_SPRING)
  }, [props.open, props.reduced, ready, direction])

  useLayoutEffect(() => {
    const spec = props.childOpen ? MIUIX_EXPAND_SPRING : MIUIX_COLLAPSE_SPRING
    const [, , scale, dim] = tracks.current
    if (props.reduced) {
      scale?.snap(props.childOpen ? 0.95 : 1)
      dim?.snap(props.childOpen ? 1 : 0)
    } else {
      scale?.animate(props.childOpen ? 0.95 : 1, spec)
      dim?.animate(props.childOpen ? 1 : 0, spec)
    }
  }, [props.childOpen, props.reduced, direction])

  return (
    <div {...props.elementProps} data-miuix-direction={direction}>
      <div
        ref={reveal}
        className='miuix-popup-reveal'
        style={{ transformOrigin: props.placement?.origin }}
      >
        <div
          ref={depth}
          className='miuix-popup-depth'
          style={{ transformOrigin: props.placement?.origin }}
        >
          <div className='miuix-dropdown-scroll'>
            {props.elementProps.children}
          </div>
          <div
            ref={mask}
            aria-hidden='true'
            className='miuix-parent-mask'
            data-visible={props.childVisible || undefined}
            data-active={props.childOpen || undefined}
          />
        </div>
      </div>
    </div>
  )
}

export function MiuixWindowDim(props: { open: boolean; reduced: boolean }) {
  const element = useRef<HTMLSpanElement>(null)
  const track = useRef<MiuixMotionTrack | null>(null)
  useLayoutEffect(() => {
    if (!element.current) return
    track.current = new MiuixMotionTrack(element.current, 0, (value) => ({
      opacity: String(value),
    }))
    return () => track.current?.stop()
  }, [])
  useLayoutEffect(() => {
    if (props.reduced) track.current?.snap(props.open ? 1 : 0)
    else {
      track.current?.animate(props.open ? 1 : 0, {
        duration: props.open ? 300 : 150,
        easing: 'dim',
      })
    }
  }, [props.open, props.reduced])
  return (
    <DropdownMenuBackdrop className='miuix-dropdown-backdrop'>
      <span ref={element} className='miuix-window-dim' />
    </DropdownMenuBackdrop>
  )
}
