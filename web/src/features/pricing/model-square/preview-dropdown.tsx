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
import { UnfoldMoreIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useCallback, useRef, useState, type ComponentProps } from 'react'

import { DataTableRowActionMenu } from '@/components/data-table'
import { Button } from '@/components/ui/button'
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu'
import { useMediaQuery } from '@/hooks/use-media-query'

import { MiuixIndication } from './dropdown-indication'
import {
  miuixPositionerStyle,
  useMiuixMenuPlacement,
} from './dropdown-placement'
import { MiuixRootSurface, MiuixWindowDim } from './dropdown-surfaces'
import { PreviewDropdownBranch } from './preview-dropdown-branch'

export type PreviewMenuOption = { value: string; label: string }
export type PreviewMenuBranch = {
  id: string
  label: string
  options: PreviewMenuOption[]
}
export type PreviewMenuEntry = PreviewMenuOption | PreviewMenuBranch
export type MenuActions = { unmount: () => void; close: () => void }
export type ActiveMenuBranch = {
  id: string
  close: () => void
  trigger: HTMLElement
}

export function PreviewDropdown(props: {
  label: string
  value: string
  options: PreviewMenuEntry[]
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [childOpen, setChildOpen] = useState(false)
  const [visibleChild, setVisibleChild] = useState<string | null>(null)
  const [popup, setPopup] = useState<HTMLDivElement | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const actions = useRef<MenuActions | null>(null)
  const activeChild = useRef<ActiveMenuBranch | null>(null)
  const openRef = useRef(false)
  const dismissedEvent = useRef<Event | null>(null)
  const suppressChildDismissal = useRef(false)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const placement = useMiuixMenuPlacement(popup, trigger)
  const options = props.options.flatMap((entry) =>
    'options' in entry ? entry.options : [entry]
  )
  const current = options.find((option) => option.value === props.value)

  const closed = useCallback((): void => {
    if (openRef.current) return
    actions.current?.unmount()
    activeChild.current = null
    setMounted(false)
    setChildOpen(false)
    setVisibleChild(null)
  }, [])

  const onBranchChange = useCallback(
    (branch: ActiveMenuBranch | null): void => {
      activeChild.current = branch
      setChildOpen(Boolean(branch))
      if (branch) setVisibleChild(branch.id)
    },
    []
  )

  const onBranchClosed = useCallback((id: string): void => {
    setVisibleChild((currentId) => (currentId === id ? null : currentId))
  }, [])

  const onOpenChange: NonNullable<
    ComponentProps<typeof DataTableRowActionMenu>['onOpenChange']
  > = (next, details) => {
    if (
      !next &&
      (details.reason === 'outside-press' || details.reason === 'focus-out')
    ) {
      const child =
        details.reason === 'outside-press' ? activeChild.current : null
      if (
        child ||
        dismissedEvent.current === details.event ||
        suppressChildDismissal.current
      ) {
        details.cancel()
        if (child) {
          details.event.preventDefault()
          dismissedEvent.current = details.event
          suppressChildDismissal.current = true
          child.close()
          child.trigger.focus({ preventScroll: true })
          queueMicrotask(() => {
            suppressChildDismissal.current = false
          })
        }
        return
      }
    }
    if (!next) details.preventUnmountOnClose()
    openRef.current = next
    setOpen(next)
    if (next) setMounted(true)
    else setChildOpen(false)
  }

  const dismissBranch = useCallback((event: Event): void => {
    event.preventDefault()
    dismissedEvent.current = event
    suppressChildDismissal.current = true
    queueMicrotask(() => {
      suppressChildDismissal.current = false
    })
  }, [])

  return (
    <DataTableRowActionMenu
      ariaLabel={props.label}
      modal={false}
      open={open}
      onOpenChange={onOpenChange}
      actionsRef={actions}
      contentClassName='miuix-dropdown-menu miuix-motion-popup'
      contentProps={{
        ref: setPopup,
        'aria-label': props.label,
        finalFocus: trigger,
        positionerProps: {
          positionMethod: 'fixed',
          style: miuixPositionerStyle(placement),
          className: 'miuix-menu-positioner',
          disableAnchorTracking: true,
        },
        backdrop: <MiuixWindowDim open={open} reduced={reduced} />,
        render: (elementProps) => (
          <MiuixRootSurface
            elementProps={elementProps}
            open={open}
            childOpen={childOpen}
            childVisible={Boolean(visibleChild)}
            reduced={reduced}
            placement={placement}
            onClosed={closed}
          />
        ),
      }}
      trigger={
        <Button
          ref={trigger}
          type='button'
          variant='ghost'
          className='miuix-dropdown-trigger'
          title={current?.label}
        >
          <MiuixIndication held={mounted} />
          <span className='miuix-dropdown-value'>{current?.label}</span>
          <HugeiconsIcon
            icon={UnfoldMoreIcon}
            aria-hidden='true'
            className='miuix-dropdown-arrow'
            strokeWidth={2}
          />
        </Button>
      }
    >
      <DropdownMenuRadioGroup
        aria-label={props.label}
        value={props.value}
        onValueChange={props.onChange}
      >
        {props.options.map((entry, index) => {
          if ('options' in entry) {
            return (
              <PreviewDropdownBranch
                key={entry.id}
                branch={entry}
                value={props.value}
                onChange={props.onChange}
                rootOpen={open}
                rootPlacement={placement}
                reduced={reduced}
                activeChild={activeChild}
                onBranchChange={onBranchChange}
                onBranchClosed={onBranchClosed}
                onOutsideDismiss={dismissBranch}
                first={index === 0}
                last={index === props.options.length - 1}
              />
            )
          }
          return (
            <DropdownMenuRadioItem
              key={entry.value}
              value={entry.value}
              closeOnClick
              className='miuix-dropdown-option'
              data-first={index === 0 || undefined}
              data-last={index === props.options.length - 1 || undefined}
            >
              <MiuixIndication />
              {entry.label}
            </DropdownMenuRadioItem>
          )
        })}
      </DropdownMenuRadioGroup>
    </DataTableRowActionMenu>
  )
}
