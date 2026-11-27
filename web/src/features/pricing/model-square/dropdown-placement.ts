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
import {
  useLayoutEffect,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react'

import type { PopupDirection } from './dropdown-motion'

export type MenuRect = {
  left: number
  top: number
  width: number
  height: number
}
export type MenuPlacement = MenuRect & {
  direction: PopupDirection
  origin: string
}
export type CascadeAnchor = MenuRect & { paddingTop: number; last: boolean }

// Unlike a side-by-side submenu, miuix expands a child from its actual parent row.
export function placeMiuixMenu(
  anchor: MenuRect,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  nested = false,
  rtl = false
): MenuPlacement {
  const margin = 12
  const width = Math.min(size.width, Math.max(0, viewport.width - margin * 2))
  const height = Math.min(
    size.height,
    Math.max(0, viewport.height - margin * 2)
  )
  const right = anchor.left + anchor.width
  const bottom = anchor.top + anchor.height
  const alignStart = nested !== rtl
  const left = Math.max(
    margin,
    Math.min(
      alignStart ? anchor.left : right - width,
      viewport.width - margin - width
    )
  )
  const below = nested ? anchor.top : bottom + 8
  const above = nested ? bottom - height : anchor.top - height - 8
  let top = below
  let direction: PopupDirection = 'below'
  if (below + height > viewport.height - margin) {
    if (above >= margin) {
      top = above
      direction = 'above'
    } else {
      top = nested ? anchor.top : anchor.top + (anchor.height - height) / 2
      direction = 'center'
    }
  }
  top = Math.max(margin, Math.min(top, viewport.height - margin - height))
  let verticalOrigin = 'top'
  if (direction === 'above') verticalOrigin = 'bottom'
  if (direction === 'center') verticalOrigin = 'center'
  const horizontalOrigin =
    Math.abs(anchor.left - left) < Math.abs(right - left - width)
      ? 'left'
      : 'right'
  return {
    left,
    top,
    width,
    height,
    direction,
    origin: `${horizontalOrigin} ${verticalOrigin}`,
  }
}

export function useMiuixMenuPlacement(
  popup: HTMLElement | null,
  trigger: RefObject<HTMLElement | null>,
  frozenAnchor?: RefObject<CascadeAnchor | null>
): MenuPlacement | null {
  const [placement, setPlacement] = useState<MenuPlacement | null>(null)
  useLayoutEffect(() => {
    if (!popup || !trigger.current) {
      setPlacement(null)
      return
    }
    const element = trigger.current
    const view = element.ownerDocument.defaultView
    if (!view) return
    const update = (): void => {
      const anchor = frozenAnchor?.current ?? element.getBoundingClientRect()
      const next = placeMiuixMenu(
        anchor,
        {
          width: popup.offsetWidth || 200,
          height: popup.offsetHeight,
        },
        { width: view.innerWidth, height: view.innerHeight },
        Boolean(frozenAnchor),
        view.getComputedStyle(element).direction === 'rtl'
      )
      setPlacement((previous) => {
        if (
          previous &&
          Object.keys(next).every(
            (key) =>
              previous[key as keyof MenuPlacement] ===
              next[key as keyof MenuPlacement]
          )
        ) {
          return previous
        }
        return next
      })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(popup)
    observer.observe(element)
    view.addEventListener('resize', update)
    view.addEventListener('scroll', update, true)
    return () => {
      observer.disconnect()
      view.removeEventListener('resize', update)
      view.removeEventListener('scroll', update, true)
    }
  }, [popup, trigger, frozenAnchor])
  return placement
}

export function miuixPositionerStyle(
  placement: MenuPlacement | null
): CSSProperties {
  return {
    position: 'fixed',
    left: placement?.left ?? 0,
    top: placement?.top ?? 0,
    transform: 'none',
    visibility: placement ? 'visible' : 'hidden',
  }
}
