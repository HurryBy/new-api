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
import { ArrowRight01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useCallback, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'

import { MiuixCascadeSurface } from './dropdown-cascade-surface'
import { MiuixIndication } from './dropdown-indication'
import {
  miuixPositionerStyle,
  useMiuixMenuPlacement,
  type CascadeAnchor,
  type MenuPlacement,
} from './dropdown-placement'
import type {
  ActiveMenuBranch,
  MenuActions,
  PreviewMenuBranch,
} from './preview-dropdown'

export function PreviewDropdownBranch(props: {
  branch: PreviewMenuBranch
  value: string
  onChange: (value: string) => void
  rootOpen: boolean
  rootPlacement: MenuPlacement | null
  reduced: boolean
  activeChild: RefObject<ActiveMenuBranch | null>
  onBranchChange: (branch: ActiveMenuBranch | null) => void
  onBranchClosed: (id: string) => void
  onOutsideDismiss: (event: Event) => void
  first: boolean
  last: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [popup, setPopup] = useState<HTMLDivElement | null>(null)
  const trigger = useRef<HTMLDivElement>(null)
  const anchor = useRef<CascadeAnchor | null>(null)
  const actions = useRef<MenuActions | null>(null)
  const openRef = useRef(false)
  const placement = useMiuixMenuPlacement(popup, trigger, anchor)
  const close = useCallback((): void => {
    actions.current?.close()
  }, [])
  const branchId = props.branch.id
  const onBranchClosed = props.onBranchClosed
  const closed = useCallback((): void => {
    if (openRef.current) return
    actions.current?.unmount()
    onBranchClosed(branchId)
  }, [branchId, onBranchClosed])

  return (
    <DropdownMenuSub
      open={open}
      actionsRef={actions}
      onOpenChange={(next, details) => {
        if (next && trigger.current) {
          // Keep the row rect fixed while the parent surface scales beneath it.
          if (!popup) {
            const rect = trigger.current.getBoundingClientRect()
            anchor.current = {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
              paddingTop:
                Number.parseFloat(
                  getComputedStyle(trigger.current).paddingTop
                ) || 12,
              last: props.last,
            }
          }
          props.onBranchChange({
            id: props.branch.id,
            trigger: trigger.current,
            close,
          })
        }
        if (!next) {
          details.preventUnmountOnClose()
          if (details.reason === 'outside-press') {
            props.onOutsideDismiss(details.event)
            trigger.current?.focus({ preventScroll: true })
          }
          if (props.activeChild.current?.id === props.branch.id) {
            props.onBranchChange(null)
          }
        }
        openRef.current = next
        setOpen(next)
      }}
    >
      <DropdownMenuSubTrigger
        ref={trigger}
        openOnHover={false}
        className='miuix-dropdown-option miuix-dropdown-category'
        data-first={props.first || undefined}
        data-last={props.last || undefined}
      >
        <MiuixIndication held={open} />
        {props.branch.label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        ref={setPopup}
        aria-label={props.branch.label}
        finalFocus={trigger}
        className='miuix-dropdown-menu miuix-motion-popup miuix-cascade-popup'
        positionerProps={{
          positionMethod: 'fixed',
          style: miuixPositionerStyle(placement),
          className: 'miuix-menu-positioner miuix-child-positioner',
          disableAnchorTracking: true,
        }}
        render={(elementProps) => (
          <MiuixCascadeSurface
            elementProps={elementProps}
            open={open}
            rootOpen={props.rootOpen}
            rootPlacement={props.rootPlacement}
            reduced={props.reduced}
            placement={placement}
            anchor={anchor.current}
            onClosed={closed}
          />
        )}
      >
        <DropdownMenuItem
          closeOnClick={false}
          aria-label={`${t('Back')}: ${props.branch.label}`}
          onClick={close}
          className='miuix-dropdown-option miuix-cascade-header'
        >
          <MiuixIndication />
          <span className='miuix-cascade-heading'>
            <span>{props.branch.label}</span>
            <span className='miuix-cascade-arrow'>
              <HugeiconsIcon
                icon={ArrowRight01Icon}
                aria-hidden='true'
                strokeWidth={2}
              />
            </span>
          </span>
        </DropdownMenuItem>
        <div className='miuix-cascade-choices'>
          <DropdownMenuSeparator className='miuix-dropdown-divider' />
          <DropdownMenuRadioGroup
            aria-label={props.branch.label}
            value={props.value}
            onValueChange={props.onChange}
          >
            {props.branch.options.map((option, index) => (
              <DropdownMenuRadioItem
                key={option.value}
                value={option.value}
                closeOnClick
                className='miuix-dropdown-option'
                data-last={
                  index === props.branch.options.length - 1 || undefined
                }
              >
                <MiuixIndication />
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </div>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
