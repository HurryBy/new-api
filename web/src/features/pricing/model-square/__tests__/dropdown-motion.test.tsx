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
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Button } from '@/components/ui/button'
import type { TokenUnit } from '@/features/pricing/types'

import { placeMiuixMenu } from '../dropdown-placement'
import { PreviewDisplayControls, PreviewLanguage } from '../preview-controls'

type BrowserAnimation = {
  element: HTMLElement
  frames: Keyframe[]
  currentTime: number
  duration: number
  playState: string
  finished: Promise<Animation>
  finish: () => void
  cancel: () => void
}

const animations: BrowserAnimation[] = []
const originalAnimate = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'animate'
)
const originalGetAnimations = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

function runningAnimation(
  element: HTMLElement,
  property: keyof Keyframe
): BrowserAnimation {
  for (let index = animations.length - 1; index >= 0; index -= 1) {
    const item = animations[index]
    if (
      item.element === element &&
      item.playState === 'running' &&
      property in item.frames[0]
    ) {
      return item
    }
  }
  throw new Error(`Missing ${property} animation on ${element.className}`)
}

async function finishAnimations(): Promise<void> {
  await act(async () => {
    for (const animation of animations.filter(
      (item) => item.playState === 'running'
    )) {
      animation.finish()
    }
    await Promise.resolve()
  })
}

function menuLayer(menu: HTMLElement, selector: string): HTMLElement {
  const element = menu.querySelector<HTMLElement>(selector)
  if (!element) throw new Error(`Missing menu layer ${selector}`)
  return element
}

function DropdownFixture() {
  const [sort, setSort] = useState('recommended')
  const [unit, setUnit] = useState<TokenUnit>('M')
  const [recharge, setRecharge] = useState(false)
  return (
    <>
      <PreviewDisplayControls
        sort={sort}
        onSortChange={setSort}
        tokenUnit={unit}
        onTokenUnitChange={setUnit}
        showRechargePrice={recharge}
        onRechargePriceChange={setRecharge}
        viewMode='card'
        onViewModeChange={() => {}}
      />
      <Button>Outside</Button>
      <output aria-label='Current sort'>{sort}</output>
    </>
  )
}

describe('miuix layered dropdown', () => {
  it('expands a price category into a second layer and applies its chosen direction', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Sort by' })
    await user.click(trigger)
    const category = await screen.findByRole('menuitem', {
      name: 'Input price',
    })
    expect(category).toHaveAttribute('aria-expanded', 'false')
    await user.click(category)
    const child = await screen.findByRole('menu', { name: 'Input price' })
    expect(
      within(child).getByRole('menuitem', { name: 'Back: Input price' })
    ).toBeVisible()
    await user.click(
      within(child).getByRole('menuitemradio', {
        name: 'Input Price: High to Low',
      })
    )
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    )
    expect(screen.getByLabelText('Current sort')).toHaveTextContent(
      'input-price-high'
    )
    expect(trigger).toHaveTextContent('Input Price: High to Low')
    expect(trigger).toHaveFocus()
  })

  it('returns to the parent on the first Escape and closes the root on the second Escape', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Sort by' })
    await user.click(trigger)
    const category = await screen.findByRole('menuitem', {
      name: 'Output price',
    })
    category.focus()
    await user.keyboard('{ArrowRight}')
    await screen.findByRole('menu', { name: 'Output price' })
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(
        screen.queryByRole('menu', { name: 'Output price' })
      ).not.toBeInTheDocument()
    )
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(category).toHaveFocus()
    expect(screen.getByLabelText('Current sort')).toHaveTextContent(
      'recommended'
    )
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    )
    expect(trigger).toHaveFocus()
  })

  it('collapses only one layer on an outside press without applying a selection', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Sort by' })
    await user.click(trigger)
    await user.click(
      await screen.findByRole('menuitem', { name: 'Price per request' })
    )
    await screen.findByRole('menu', { name: 'Price per request' })
    await user.click(screen.getByRole('button', { name: 'Outside' }))
    await waitFor(() =>
      expect(
        screen.queryByRole('menu', { name: 'Price per request' })
      ).not.toBeInTheDocument()
    )
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('Current sort')).toHaveTextContent(
      'recommended'
    )
  })

  it('collapses the secondary when its dimmed parent is clicked without activating the covered options', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Sort by' })
    await user.click(trigger)
    const root = await screen.findByRole('menu', { name: 'Sort by' })
    await user.click(screen.getByRole('menuitem', { name: 'Input price' }))
    await screen.findByRole('menu', { name: 'Input price' })
    await user.click(menuLayer(root, '.miuix-parent-mask'))
    await waitFor(() =>
      expect(
        screen.queryByRole('menu', { name: 'Input price' })
      ).not.toBeInTheDocument()
    )
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('Current sort')).toHaveTextContent(
      'recommended'
    )
  })

  it('dismisses only the secondary on a touch outside and the primary on the next touch', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Sort by' })
    await user.pointer({ keys: '[TouchA]', target: trigger })
    await user.pointer({
      keys: '[TouchA]',
      target: await screen.findByRole('menuitem', { name: 'Output price' }),
    })
    await screen.findByRole('menu', { name: 'Output price' })
    const outside = document.querySelector<HTMLElement>(
      '.miuix-dropdown-backdrop'
    )
    if (!outside) throw new Error('The window dim is missing')
    await user.pointer({ keys: '[TouchA]', target: outside })
    await waitFor(() =>
      expect(
        screen.queryByRole('menu', { name: 'Output price' })
      ).not.toBeInTheDocument()
    )
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await user.pointer({ keys: '[TouchA]', target: outside })
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    )
  })

  it('retains the checked choice after navigating back and opening a category again', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Sort by' })
    await user.click(trigger)
    await user.click(
      await screen.findByRole('menuitem', { name: 'Input price' })
    )
    await user.click(
      await screen.findByRole('menuitemradio', {
        name: 'Input Price: Low to High',
      })
    )
    await waitFor(() =>
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
    )
    await user.click(trigger)
    await user.click(
      await screen.findByRole('menuitem', { name: 'Input price' })
    )
    expect(
      await screen.findByRole('menuitemradio', {
        name: 'Input Price: Low to High',
      })
    ).toHaveAttribute('aria-checked', 'true')
    await user.click(
      screen.getByRole('menuitem', { name: 'Back: Input price' })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('menu', { name: 'Input price' })
      ).not.toBeInTheDocument()
    )
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
  })

  it('leaves the menu with Tab instead of trapping focus back at its trigger', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Token unit' })
    await user.click(trigger)
    await screen.findByRole('menu', { name: 'Token unit' })
    await user.tab()
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    )
    expect(screen.getByRole('button', { name: 'Sort by' })).toHaveFocus()
  })

  it('allows Tab to leave both open layers without returning focus to a covered parent row', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    await user.click(screen.getByRole('button', { name: 'Sort by' }))
    const category = await screen.findByRole('menuitem', {
      name: 'Input price',
    })
    category.focus()
    await user.keyboard('{ArrowRight}')
    await screen.findByRole('menu', { name: 'Input price' })
    await user.tab()
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    )
    expect(screen.getByRole('button', { name: 'Card view' })).toHaveFocus()
  })

  it('snaps open and closed without scheduling native animations when reduced motion is requested', async () => {
    const animate = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      value: animate,
    })
    try {
      const user = userEvent.setup()
      render(<DropdownFixture />)
      await user.click(screen.getByRole('button', { name: 'Sort by' }))
      await user.click(
        await screen.findByRole('menuitem', { name: 'Input price' })
      )
      expect(
        await screen.findByRole('menu', { name: 'Input price' })
      ).toBeVisible()
      await user.keyboard('{Escape}{Escape}')
      await waitFor(() =>
        expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      )
      expect(animate).not.toHaveBeenCalled()
    } finally {
      if (originalAnimate) {
        Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate)
      } else Reflect.deleteProperty(HTMLElement.prototype, 'animate')
    }
  })

  it('uses the same popup for the language picker instead of a native select without miuix motion', async () => {
    const user = userEvent.setup()
    render(<PreviewLanguage />)
    await user.click(screen.getByRole('button', { name: 'Change language' }))
    const menu = await screen.findByRole('menu', { name: 'Change language' })
    expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(7)
    expect(
      within(menu).getByRole('menuitemradio', { name: 'English' })
    ).toHaveAttribute('aria-checked', 'true')
    await user.keyboard('{Escape}')
  })
})

describe('miuix native animation lifecycle', () => {
  beforeEach(() => {
    animations.length = 0
    const matchMedia = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...matchMedia(query),
      matches: false,
    }))
    const rect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains('miuix-dropdown-category')) {
          return new DOMRect(100, 200, 200, 46)
        }
        if (this.classList.contains('miuix-dropdown-trigger')) {
          return new DOMRect(300, 100, 100, 40)
        }
        return rect.call(this)
      }
    )
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
      function (this: HTMLElement) {
        return this.classList.contains('miuix-cascade-popup') ? 240 : 200
      }
    )
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains('miuix-cascade-header')) return 54
        return this.classList.contains('miuix-cascade-popup') ? 164 : 300
      }
    )
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      value(
        this: HTMLElement,
        frames: Keyframe[],
        options: KeyframeAnimationOptions
      ): Animation {
        let resolveCompletion = (_value: Animation): void => {}
        let rejectCompletion = (_error: DOMException): void => {}
        const finished = new Promise<Animation>((resolve, reject) => {
          resolveCompletion = resolve
          rejectCompletion = reject
        })
        const animation: BrowserAnimation = {
          element: this,
          frames,
          currentTime: 0,
          duration: Number(options.duration),
          playState: 'running',
          finished,
          finish() {
            if (animation.playState !== 'running') return
            animation.currentTime = animation.duration
            animation.playState = 'finished'
            resolveCompletion(animation as unknown as Animation)
          },
          cancel() {
            animation.playState = 'idle'
            rejectCompletion(new DOMException('Canceled', 'AbortError'))
          },
        }
        animations.push(animation)
        return animation as unknown as Animation
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value(this: HTMLElement): Animation[] {
        return animations.filter(
          (item) => item.element === this && item.playState === 'running'
        ) as unknown as Animation[]
      },
    })
  })

  afterEach(() => {
    if (originalAnimate) {
      Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate)
    } else Reflect.deleteProperty(HTMLElement.prototype, 'animate')
    if (originalGetAnimations) {
      Object.defineProperty(
        HTMLElement.prototype,
        'getAnimations',
        originalGetAnimations
      )
    } else Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
    vi.restoreAllMocks()
  })

  it('reveals the root from its spawn corner and removes it after the fade, not the longer spring', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    await user.click(screen.getByRole('button', { name: 'Token unit' }))
    const menu = await screen.findByRole('menu', { name: 'Token unit' })
    const surface = menuLayer(menu, '.miuix-popup-reveal')
    const reveal = runningAnimation(surface, 'clipPath')
    expect(reveal.frames[0]).toMatchObject({
      transform: 'scale(0.15)',
      clipPath: 'inset(0% 0% 100% 0% round 16px)',
    })
    expect(reveal.frames.at(-1)).toMatchObject({
      transform: 'scale(1)',
      clipPath: 'inset(0% 0% 0% 0% round 16px)',
    })
    const middle = reveal.frames.find(
      (frame) => Number(frame.offset) * reveal.duration >= 100
    )
    expect(Number(String(middle?.transform).slice(6, -1))).toBeGreaterThan(0.65)
    expect(Number(String(middle?.transform).slice(6, -1))).toBeLessThan(0.8)
    expect(runningAnimation(surface, 'opacity').duration).toBe(200)
    await finishAnimations()
    await user.keyboard('{Escape}')
    const retreat = runningAnimation(surface, 'clipPath')
    const fade = runningAnimation(surface, 'opacity')
    expect(menu).toBeInTheDocument()
    expect(fade.duration).toBe(150)
    await act(async () => {
      fade.finish()
      await fade.finished
    })
    await waitFor(() => expect(menu).not.toBeInTheDocument())
    expect(retreat.playState).toBe('idle')
    expect(screen.getByRole('button', { name: 'Token unit' })).toHaveFocus()
  })

  it('morphs from the exact clicked row, rotates its header and keeps the child until its collapse finishes', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    await user.click(screen.getByRole('button', { name: 'Sort by' }))
    const root = await screen.findByRole('menu', { name: 'Sort by' })
    await finishAnimations()
    const category = screen.getByRole('menuitem', { name: 'Input price' })
    await user.click(category)
    const child = await screen.findByRole('menu', { name: 'Input price' })
    const reveal = menuLayer(child, '.miuix-cascade-reveal')
    const arrow = menuLayer(child, '.miuix-cascade-arrow')
    expect(runningAnimation(reveal, 'clipPath').frames[0].clipPath).toBe(
      'inset(0px 40px 118px 0px round 0px 0px 0px 0px)'
    )
    expect(runningAnimation(reveal, 'clipPath').frames.at(-1)?.clipPath).toBe(
      'inset(0px 0px 0px 0px round 16px 16px 16px 16px)'
    )
    expect(runningAnimation(arrow, 'transform').frames.at(-1)?.transform).toBe(
      'rotate(-90deg)'
    )
    expect(
      runningAnimation(
        menuLayer(root, '.miuix-popup-depth'),
        'transform'
      ).frames.at(-1)?.transform
    ).toBe('scale(0.95)')
    await finishAnimations()
    await user.click(
      within(child).getByRole('menuitem', { name: 'Back: Input price' })
    )
    expect(child).toBeInTheDocument()
    const collapse = runningAnimation(reveal, 'clipPath')
    await act(async () => {
      collapse.finish()
      await collapse.finished
    })
    await waitFor(() => expect(child).not.toBeInTheDocument())
    expect(root).toBeVisible()
    expect(category).toHaveFocus()
  })

  it('reverses an unfinished exit without jumping to zero or letting an old completion remove the reopened menu', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Sort by' })
    await user.click(trigger)
    const menu = await screen.findByRole('menu', { name: 'Sort by' })
    const surface = menuLayer(menu, '.miuix-popup-reveal')
    await finishAnimations()
    await user.keyboard('{Escape}')
    const exit = runningAnimation(surface, 'opacity')
    exit.currentTime = 75
    await user.click(trigger)
    const enter = runningAnimation(surface, 'opacity')
    expect(exit.playState).toBe('idle')
    expect(Number(enter.frames[0].opacity)).toBeGreaterThan(0)
    expect(Number(enter.frames[0].opacity)).toBeLessThan(1)
    await finishAnimations()
    expect(screen.getByRole('menu', { name: 'Sort by' })).toBe(menu)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
  })

  it('does not replay the entry animation when a viewport resize changes the placement direction', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    await user.click(screen.getByRole('button', { name: 'Sort by' }))
    const menu = await screen.findByRole('menu', { name: 'Sort by' })
    const surface = menuLayer(menu, '.miuix-popup-reveal')
    await finishAnimations()
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(240)
    fireEvent.resize(window)
    await waitFor(() =>
      expect(menu).toHaveAttribute('data-miuix-direction', 'center')
    )
    expect(surface.style.opacity).toBe('1')
    expect(surface.style.transform).toBe('scale(1)')
  })

  it('keeps the exit anchored and does not restart its fade when layout changes during dismissal', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    await user.click(screen.getByRole('button', { name: 'Sort by' }))
    const menu = await screen.findByRole('menu', { name: 'Sort by' })
    await finishAnimations()
    await user.keyboard('{Escape}')
    const fade = runningAnimation(
      menuLayer(menu, '.miuix-popup-reveal'),
      'opacity'
    )
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(180)
    fireEvent.resize(window)
    expect(fade.playState).toBe('running')
    await act(async () => {
      fade.finish()
      await fade.finished
    })
    await waitFor(() => expect(menu).not.toBeInTheDocument())
  })

  it('recomputes the row-to-panel morph after the open child is constrained by a narrower viewport', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    await user.click(screen.getByRole('button', { name: 'Sort by' }))
    await finishAnimations()
    await user.click(screen.getByRole('menuitem', { name: 'Input price' }))
    const child = await screen.findByRole('menu', { name: 'Input price' })
    const reveal = menuLayer(child, '.miuix-cascade-reveal')
    await finishAnimations()
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(180)
    fireEvent.resize(window)
    await user.click(
      within(child).getByRole('menuitem', { name: 'Back: Input price' })
    )
    expect(runningAnimation(reveal, 'clipPath').frames.at(-1)?.clipPath).toBe(
      'inset(0px -132px 118px 88px round 0px 0px 0px 0px)'
    )
  })

  it('reverses a child collapse before it finishes and never removes the newly reopened branch', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    await user.click(screen.getByRole('button', { name: 'Sort by' }))
    await finishAnimations()
    const category = screen.getByRole('menuitem', { name: 'Output price' })
    await user.click(category)
    const child = await screen.findByRole('menu', { name: 'Output price' })
    const reveal = menuLayer(child, '.miuix-cascade-reveal')
    await finishAnimations()
    await user.click(
      within(child).getByRole('menuitem', { name: 'Back: Output price' })
    )
    const collapse = runningAnimation(reveal, 'clipPath')
    collapse.currentTime = 70
    await user.click(category)
    const expand = runningAnimation(reveal, 'clipPath')
    expect(collapse.playState).toBe('idle')
    expect(expand.frames[0].clipPath).not.toBe(expand.frames.at(-1)?.clipPath)
    await finishAnimations()
    expect(screen.getByRole('menu', { name: 'Output price' })).toBe(child)
    expect(category).toHaveAttribute('aria-expanded', 'true')
  })

  it('applies an animated leaf selection and removes both layers without leaving an overlay or stealing focus', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Sort by' })
    await user.click(trigger)
    await finishAnimations()
    await user.click(
      screen.getByRole('menuitem', { name: 'Price per request' })
    )
    await finishAnimations()
    await user.click(
      screen.getByRole('menuitemradio', {
        name: 'Per-request Price: High to Low',
      })
    )
    expect(screen.getByLabelText('Current sort')).toHaveTextContent(
      'request-price-high'
    )
    await finishAnimations()
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    )
    expect(
      document.querySelector('.miuix-dropdown-backdrop')
    ).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('closes the root on a second Escape while the secondary collapse is still running', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Sort by' })
    await user.click(trigger)
    await finishAnimations()
    await user.click(screen.getByRole('menuitem', { name: 'Input price' }))
    await finishAnimations()
    await user.keyboard('{Escape}{Escape}')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await finishAnimations()
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    )
    expect(trigger).toHaveFocus()
  })

  it('keeps the trigger pressed through the popup exit and releases it only after the popup is gone', async () => {
    const user = userEvent.setup()
    render(<DropdownFixture />)
    const trigger = screen.getByRole('button', { name: 'Token unit' })
    await user.click(trigger)
    await user.unhover(trigger)
    await finishAnimations()
    await finishAnimations()
    const indication = menuLayer(trigger, '.miuix-indication')
    expect(Number(indication.style.opacity)).toBeGreaterThanOrEqual(0.1)
    await user.keyboard('{Escape}')
    expect(Number(indication.style.opacity)).toBeGreaterThanOrEqual(0.1)
    await finishAnimations()
    await user.click(screen.getByRole('button', { name: 'Outside' }))
    await finishAnimations()
    await finishAnimations()
    expect(indication.style.opacity).toBe('0')
  })
})

describe('miuix directional positioning', () => {
  it.each([
    {
      top: 100,
      viewportHeight: 800,
      expected: { top: 148, direction: 'below', origin: 'right top' },
    },
    {
      top: 640,
      viewportHeight: 800,
      expected: { top: 332, direction: 'above', origin: 'right bottom' },
    },
    {
      top: 180,
      viewportHeight: 400,
      expected: { top: 50, direction: 'center', origin: 'right center' },
    },
  ])(
    'expands $expected.direction with the anchor corner kept fixed',
    ({ top, viewportHeight, expected }) => {
      expect(
        placeMiuixMenu(
          { left: 400, top, width: 100, height: 40 },
          { width: 240, height: 300 },
          { width: 800, height: viewportHeight }
        )
      ).toMatchObject({ left: 260, ...expected })
    }
  )

  it('keeps an upward child inside a narrow viewport without moving its frozen source row', () => {
    expect(
      placeMiuixMenu(
        { left: 160, top: 480, width: 188, height: 46 },
        { width: 320, height: 180 },
        { width: 360, height: 600 },
        true
      )
    ).toMatchObject({
      left: 28,
      top: 346,
      width: 320,
      height: 180,
      direction: 'above',
    })
  })
})
