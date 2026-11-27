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
  Brain,
  Image,
  Layers,
  LayoutGrid,
  MessagesSquare,
  Mic,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

import type { ModelCategory } from './model-category'

const categories = [
  { id: 'all', label: 'All models', icon: LayoutGrid },
  { id: 'chat', label: 'Conversation', icon: MessagesSquare },
  { id: 'reasoning', label: 'Reasoning', icon: Brain },
  { id: 'image', label: 'Images', icon: Image },
  { id: 'audio', label: 'Audio', icon: Mic },
  { id: 'embedding', label: 'Embeddings', icon: Layers },
] as const

export function MiuixCategories(props: {
  value: ModelCategory
  onChange: (value: ModelCategory) => void
}) {
  const { t } = useTranslation()
  return (
    <ToggleGroup
      value={[props.value]}
      onValueChange={(values) => {
        const selected = categories.find(
          (category) => category.id === values[0]
        )
        if (selected) props.onChange(selected.id)
      }}
      spacing={2}
      className='miuix-category-row'
      aria-label={t('Capabilities')}
    >
      {categories.map((category) => (
        <ToggleGroupItem
          key={category.id}
          value={category.id}
          className='miuix-category-button'
        >
          <category.icon aria-hidden className='size-4' />
          {t(category.label)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
