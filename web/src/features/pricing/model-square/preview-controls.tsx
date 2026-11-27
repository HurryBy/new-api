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
import { useTranslation } from 'react-i18next'

import { DataTableViewModeToggle } from '@/components/data-table'
import { getSortLabels, type ViewMode } from '@/features/pricing/constants'
import type { TokenUnit } from '@/features/pricing/types'
import {
  INTERFACE_LANGUAGE_OPTIONS,
  normalizeInterfaceLanguage,
} from '@/i18n/languages'

import { PreviewDropdown, type PreviewMenuEntry } from './preview-dropdown'

export function PreviewLanguage() {
  const { t, i18n } = useTranslation()
  return (
    <div className='miuix-language-select'>
      <PreviewDropdown
        label={t('Change language')}
        value={normalizeInterfaceLanguage(i18n.language)}
        options={INTERFACE_LANGUAGE_OPTIONS.map((language) => ({
          value: language.code,
          label: language.label,
        }))}
        onChange={(language) => void i18n.changeLanguage(language)}
      />
    </div>
  )
}

interface DisplayControlsProps {
  sort: string
  onSortChange: (value: string) => void
  tokenUnit: TokenUnit
  onTokenUnitChange: (value: TokenUnit) => void
  showRechargePrice: boolean
  onRechargePriceChange: (value: boolean) => void
  viewMode: ViewMode
  onViewModeChange: (value: ViewMode) => void
}

export function PreviewDisplayControls(props: DisplayControlsProps) {
  return <MiuixDisplayControls {...props} demo />
}

export function MiuixDisplayControls(
  props: DisplayControlsProps & { demo?: boolean }
) {
  const { t } = useTranslation()
  const sortLabels = getSortLabels(t)
  const sortOptions: PreviewMenuEntry[] = [
    ...(props.demo ? [{ value: 'recommended', label: t('Recommended') }] : []),
    { value: 'name', label: sortLabels.name },
    {
      id: 'input-price',
      label: t('Input price'),
      options: [
        { value: 'input-price-low', label: sortLabels['input-price-low'] },
        { value: 'input-price-high', label: sortLabels['input-price-high'] },
      ],
    },
    {
      id: 'output-price',
      label: t('Output price'),
      options: [
        { value: 'output-price-low', label: sortLabels['output-price-low'] },
        { value: 'output-price-high', label: sortLabels['output-price-high'] },
      ],
    },
    {
      id: 'request-price',
      label: t('Price per request'),
      options: [
        { value: 'request-price-low', label: sortLabels['request-price-low'] },
        {
          value: 'request-price-high',
          label: sortLabels['request-price-high'],
        },
      ],
    },
    ...(props.demo
      ? [{ value: 'latency', label: t('Lowest demo latency') }]
      : []),
  ]

  return (
    <>
      <div className='miuix-price-control'>
        <PreviewDropdown
          label={t('Price display mode')}
          value={props.showRechargePrice ? 'recharge' : 'standard'}
          options={[
            { value: 'standard', label: t('Standard') },
            { value: 'recharge', label: t('Recharge') },
          ]}
          onChange={(value) =>
            props.onRechargePriceChange(value === 'recharge')
          }
        />
      </div>
      <div className='miuix-unit-control'>
        <PreviewDropdown
          label={t('Token unit')}
          value={props.tokenUnit}
          options={[
            { value: 'M', label: '1M' },
            { value: 'K', label: '1K' },
          ]}
          onChange={(value) => {
            if (value === 'M' || value === 'K') props.onTokenUnitChange(value)
          }}
        />
      </div>
      <div className='miuix-sort-control'>
        <PreviewDropdown
          label={t('Sort by')}
          value={props.sort}
          options={sortOptions}
          onChange={props.onSortChange}
        />
      </div>
      <DataTableViewModeToggle
        value={props.viewMode}
        onChange={props.onViewModeChange}
      />
    </>
  )
}
