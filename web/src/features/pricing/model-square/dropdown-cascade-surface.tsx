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

import {
  MIUIX_ARROW_ENTER,
  MIUIX_ARROW_EXIT,
  MIUIX_COLLAPSE_SPRING,
  MIUIX_EXPAND_SPRING,
  MIUIX_POPUP_SPRING,
  MiuixMotionTrack,
} from './dropdown-motion'
import type { CascadeAnchor, MenuPlacement } from './dropdown-placement'
import type { SurfaceProps } from './dropdown-surfaces'

export function MiuixCascadeSurface(
  props: SurfaceProps & {
    anchor: CascadeAnchor | null
    rootOpen: boolean
    rootPlacement: MenuPlacement | null
  }
) {
  const entry = useRef<HTMLDivElement>(null)
  const reveal = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const tracks = useRef<MiuixMotionTrack[]>([])
  const arrowTrack = useRef<MiuixMotionTrack | null>(null)
  const entryTracks = useRef<MiuixMotionTrack[]>([])
  const ready = Boolean(props.placement && props.anchor)
  const onClosed = props.onClosed
  const geometry = useRef({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    anchorWidth: 0,
    anchorHeight: 0,
    headerHeight: 0,
    paddingDelta: 0,
    last: false,
    unionLeft: 0,
    unionTop: 0,
    unionRight: 0,
    unionBottom: 0,
    unionHeight: 0,
    direction: props.rootPlacement?.direction ?? 'below',
  })

  useLayoutEffect(() => {
    const placement = props.placement
    const anchor = props.anchor
    if (!placement || !anchor || !content.current || !reveal.current) return
    const x = anchor.left - placement.left
    const y = anchor.top - placement.top
    const root = props.rootPlacement ?? placement
    const unionTop = Math.min(root.top, placement.top)
    const unionBottom = Math.max(
      root.top + root.height,
      placement.top + placement.height
    )
    geometry.current = {
      x,
      y,
      width: placement.width,
      height: placement.height,
      anchorWidth: anchor.width,
      anchorHeight: anchor.height,
      headerHeight:
        content.current.querySelector<HTMLElement>('.miuix-cascade-header')
          ?.offsetHeight ?? anchor.height + 8,
      paddingDelta: anchor.paddingTop - 20,
      last: anchor.last,
      unionLeft: Math.min(root.left, placement.left) - placement.left,
      unionRight:
        placement.left +
        placement.width -
        Math.max(root.left + root.width, placement.left + placement.width),
      unionTop: unionTop - placement.top,
      unionBottom: placement.top + placement.height - unionBottom,
      unionHeight: unionBottom - unionTop,
      direction: root.direction,
    }
    // Include the source row even when the secondary must unfold upward.
    reveal.current.style.setProperty(
      '--miuix-union-left',
      `${Math.min(0, x)}px`
    )
    reveal.current.style.setProperty('--miuix-union-top', `${Math.min(0, y)}px`)
    reveal.current.style.setProperty(
      '--miuix-union-right',
      `${Math.min(0, placement.width - x - anchor.width)}px`
    )
    reveal.current.style.setProperty(
      '--miuix-union-bottom',
      `${Math.min(0, placement.height - y - anchor.height)}px`
    )
  }, [props.placement, props.anchor, props.rootPlacement])

  useLayoutEffect(() => {
    if (!ready || !reveal.current || !content.current || !entry.current) return
    const header = content.current.querySelector<HTMLElement>(
      '.miuix-cascade-header'
    )
    const headerLabel = content.current.querySelector<HTMLElement>(
      '.miuix-cascade-heading'
    )
    const choices = content.current.querySelector<HTMLElement>(
      '.miuix-cascade-choices'
    )
    const arrow = content.current.querySelector<HTMLElement>(
      '.miuix-cascade-arrow'
    )
    tracks.current = [
      new MiuixMotionTrack(reveal.current, 0, (value) => {
        const bounds = geometry.current
        const left = bounds.x * (1 - value)
        const top = bounds.y * (1 - value)
        const right =
          (bounds.width - bounds.x - bounds.anchorWidth) * (1 - value)
        const bottom =
          (bounds.height - bounds.y - bounds.anchorHeight) * (1 - value)
        const radius = 16 * Math.max(0, Math.min(1, value))
        const bottomRadius = bounds.last ? 16 : radius
        return {
          clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px ${radius}px ${bottomRadius}px ${bottomRadius}px)`,
        }
      }),
      new MiuixMotionTrack(content.current, 0, (value) => ({
        transform: `translate(${geometry.current.x * (1 - value)}px, ${geometry.current.y * (1 - value)}px)`,
      })),
    ]
    if (header) {
      tracks.current.push(
        new MiuixMotionTrack(header, 0, (value) => ({
          clipPath: `inset(0 0 ${(geometry.current.headerHeight - geometry.current.anchorHeight) * (1 - value)}px 0)`,
        }))
      )
    }
    if (headerLabel) {
      tracks.current.push(
        new MiuixMotionTrack(headerLabel, 0, (value) => ({
          transform: `translateY(${geometry.current.paddingDelta * (1 - value)}px)`,
        }))
      )
    }
    if (choices) {
      tracks.current.push(
        new MiuixMotionTrack(choices, 0, (value) => ({
          transform: `translateY(${(geometry.current.anchorHeight - geometry.current.headerHeight) * (1 - value)}px)`,
        }))
      )
    }
    if (arrow) {
      const degrees =
        getComputedStyle(content.current).direction === 'rtl' ? 90 : -90
      arrowTrack.current = new MiuixMotionTrack(arrow, 0, (value) => ({
        transform: `rotate(${degrees < 0 ? -value : value}deg)`,
      }))
    }
    entryTracks.current = [
      new MiuixMotionTrack(entry.current, 1, (value) => {
        const bounds = geometry.current
        const hidden =
          bounds.unionHeight * (1 - Math.max(0, Math.min(1, value)))
        let top = bounds.unionTop
        let bottom = bounds.unionBottom
        if (bounds.direction === 'above') top += hidden
        else if (bounds.direction === 'below') bottom += hidden
        else {
          top += hidden / 2
          bottom += hidden / 2
        }
        return {
          transform: `scale(${0.15 + 0.85 * value})`,
          clipPath: `inset(${top}px ${bounds.unionRight}px ${bottom}px ${bounds.unionLeft}px round 16px)`,
        }
      }),
      new MiuixMotionTrack(entry.current, 1, (value) => ({
        opacity: String(value),
      })),
    ]
    return () => {
      ;[...tracks.current, ...entryTracks.current].forEach((track) =>
        track.stop()
      )
      arrowTrack.current?.stop()
    }
  }, [ready])

  useLayoutEffect(() => {
    if (!ready) return
    const target = props.open ? 1 : 0
    const spec = props.open ? MIUIX_EXPAND_SPRING : MIUIX_COLLAPSE_SPRING
    for (let index = 0; index < tracks.current.length; index += 1) {
      const track = tracks.current[index]
      if (props.reduced) track.snap(target)
      else {
        track.animate(
          target,
          spec,
          index === 0 && !props.open ? onClosed : undefined
        )
      }
    }
    if (props.reduced) arrowTrack.current?.snap(target * 90)
    else {
      arrowTrack.current?.animate(
        target * 90,
        props.open ? MIUIX_ARROW_ENTER : MIUIX_ARROW_EXIT
      )
    }
    if (props.reduced && !props.open) onClosed()
  }, [
    props.open,
    props.reduced,
    props.placement,
    props.anchor,
    onClosed,
    ready,
  ])

  useLayoutEffect(() => {
    if (!ready) return
    const [fraction, alpha] = entryTracks.current
    if (!fraction || !alpha) return
    if (props.reduced) {
      fraction.snap(props.rootOpen ? 1 : 0)
      alpha.snap(props.rootOpen ? 1 : 0)
    } else {
      fraction.animate(props.rootOpen ? 1 : 0, MIUIX_POPUP_SPRING)
      alpha.animate(props.rootOpen ? 1 : 0, {
        duration: props.rootOpen ? 200 : 150,
        easing: 'alpha',
      })
    }
  }, [
    props.rootOpen,
    props.reduced,
    props.rootPlacement,
    props.placement,
    ready,
  ])

  let origin: string | undefined
  if (props.rootPlacement && props.placement) {
    const root = props.rootPlacement
    let x = root.left
    let y = root.top
    if (root.origin.startsWith('right')) x += root.width
    if (root.direction === 'above') y += root.height
    if (root.direction === 'center') y += root.height / 2
    origin = `${x - props.placement.left}px ${y - props.placement.top}px`
  }
  return (
    <div
      {...props.elementProps}
      data-miuix-direction={props.placement?.direction}
    >
      <div
        ref={entry}
        className='miuix-cascade-entry'
        style={{ transformOrigin: origin }}
      >
        <div ref={reveal} className='miuix-cascade-reveal'>
          <div aria-hidden='true' className='miuix-cascade-surface' />
          <div ref={content} className='miuix-cascade-content'>
            {props.elementProps.children}
          </div>
        </div>
      </div>
    </div>
  )
}
