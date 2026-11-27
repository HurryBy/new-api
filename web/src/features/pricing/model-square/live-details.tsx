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
import { lazy, Suspense, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import type { ModelDetailsContentProps } from '@/features/pricing/components/model-details'
import type { PricingModel } from '@/features/pricing/types'

const DetailContent = lazy(() =>
  import('@/features/pricing/components/model-details').then((module) => ({
    default: module.ModelDetailsContent,
  }))
)

export function MiuixModelDetails(
  props: Omit<ModelDetailsContentProps, 'model'> & {
    model: PricingModel | null
    onClose: () => void
    triggerRef: RefObject<HTMLElement | null>
  }
) {
  const { t } = useTranslation()
  const titleRef = useRef<HTMLSpanElement>(null)
  return (
    <Dialog
      open={props.model !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={
        <span ref={titleRef} tabIndex={-1}>
          {props.model?.model_name ?? t('Model details')}
        </span>
      }
      initialFocus={titleRef}
      finalFocus={props.triggerRef}
      description={t('Model details')}
      contentClassName='miuix-preview-dialog sm:max-w-4xl'
      bodyClassName='miuix-details-content'
      footer={<Button onClick={props.onClose}>{t('Close')}</Button>}
    >
      {props.model && (
        <Suspense fallback={<LoadingState />}>
          <DetailContent
            key={props.model.model_name}
            model={props.model}
            groupRatio={props.groupRatio}
            usableGroup={props.usableGroup}
            endpointMap={props.endpointMap}
            autoGroups={props.autoGroups}
            priceRate={props.priceRate}
            usdExchangeRate={props.usdExchangeRate}
            tokenUnit={props.tokenUnit}
            showRechargePrice={props.showRechargePrice}
          />
        </Suspense>
      )}
    </Dialog>
  )
}
