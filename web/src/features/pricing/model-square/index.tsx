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

import { Filter, Star } from 'lucide-react'
import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { PublicLayout } from '@/components/layout'
import { Footer } from '@/components/layout/components/footer'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible'
import { Switch } from '@/components/ui/switch'
import { EmptyState } from '@/features/pricing/components/empty-state'
import { LoadingSkeleton } from '@/features/pricing/components/loading-skeleton'
import { ModelCardGrid } from '@/features/pricing/components/model-card-grid'
import { PricingSidebar } from '@/features/pricing/components/pricing-sidebar'
import { SearchBar } from '@/features/pricing/components/search-bar'
import { EXCLUDED_GROUPS, FILTER_ALL } from '@/features/pricing/constants'
import { useFilters } from '@/features/pricing/hooks/use-filters'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import type { PricingModel } from '@/features/pricing/types'
import { useMediaQuery } from '@/hooks/use-media-query'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { MiuixModelDetails } from './live-details'
import { MiuixDisplayControls } from './preview-controls'

import '@/styles/model-square.css'

const PricingTable = lazy(() =>
  import('@/features/pricing/components/pricing-table').then((module) => ({
    default: module.PricingTable,
  }))
)

export function ModelSquare() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const data = usePricingData()
  const filters = useFilters(data.models)
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [selectedModelName, setSelectedModelName] = useState<string | null>(
    null
  )
  const detailsTrigger = useRef<HTMLElement | null>(null)
  const desktop = useMediaQuery('(min-width: 901px)')
  const selectedModel =
    data.models.find((model) => model.model_name === selectedModelName) ?? null
  const availableGroups = useMemo(
    () =>
      Object.keys(data.usableGroup).filter(
        (group) => !EXCLUDED_GROUPS.includes(group)
      ),
    [data.usableGroup]
  )
  const models = useMemo(
    () =>
      favoritesOnly
        ? filters.filteredModels.filter((model) =>
            favorites.has(model.model_name)
          )
        : filters.filteredModels,
    [filters.filteredModels, favoritesOnly, favorites]
  )
  const hasFilters =
    filters.hasActiveFilters || Boolean(filters.searchInput) || favoritesOnly
  const selectedGroup =
    filters.groupFilter === FILTER_ALL
      ? undefined
      : data.usableGroup[filters.groupFilter]
  const description =
    typeof selectedGroup === 'string' ? selectedGroup : selectedGroup?.desc

  const openDetails = useCallback((modelName: string) => {
    detailsTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    setSelectedModelName(modelName)
  }, [])
  const resetFilters = () => {
    filters.clearFilters()
    filters.clearSearch()
    setFavoritesOnly(false)
  }
  const renderModelCard = useCallback(
    (model: PricingModel, card: ReactNode) => (
      <article
        className='miuix-model-article miuix-live-model'
        aria-label={model.model_name}
      >
        <div className='miuix-shared-model-card'>{card}</div>
        <Button
          variant='ghost'
          size='icon'
          className={cn(
            'miuix-favorite',
            favorites.has(model.model_name) && 'is-favorite'
          )}
          aria-label={t('Favorite {{model}}', { model: model.model_name })}
          aria-pressed={favorites.has(model.model_name)}
          onClick={() =>
            setFavorites((current) => {
              const next = new Set(current)
              if (next.has(model.model_name)) next.delete(model.model_name)
              else next.add(model.model_name)
              return next
            })
          }
        >
          <Star
            aria-hidden
            className={cn(
              'size-4',
              favorites.has(model.model_name) && 'fill-current'
            )}
          />
        </Button>
      </article>
    ),
    [favorites, t]
  )

  let content: ReactNode
  if (data.isLoading) {
    content = (
      <div role='status' aria-label={t('Loading...')}>
        <LoadingSkeleton viewMode={filters.viewMode} />
      </div>
    )
  } else if (data.error) {
    content = (
      <ErrorState
        title={t('Failed to load models')}
        onRetry={() => void data.refetch()}
      />
    )
  } else if (!models.length) {
    content = (
      <EmptyState
        searchQuery={filters.searchInput}
        hasActiveFilters={hasFilters}
        onClearFilters={resetFilters}
      />
    )
  } else if (filters.viewMode === 'card') {
    content = (
      <ModelCardGrid
        models={models}
        onModelClick={openDetails}
        priceRate={data.priceRate}
        usdExchangeRate={data.usdExchangeRate}
        tokenUnit={filters.tokenUnit}
        showRechargePrice={filters.showRechargePrice}
        selectedGroup={filters.groupFilter}
        gridClassName='miuix-model-grid'
        renderCard={renderModelCard}
      />
    )
  } else {
    content = (
      <div className='miuix-live-table'>
        <Suspense fallback={<LoadingState />}>
          <PricingTable
            models={models}
            onModelClick={openDetails}
            priceRate={data.priceRate}
            usdExchangeRate={data.usdExchangeRate}
            tokenUnit={filters.tokenUnit}
            showRechargePrice={filters.showRechargePrice}
            selectedGroup={filters.groupFilter}
          />
        </Suspense>
      </div>
    )
  }

  return (
    <div className='miuix-preview miuix-live'>
      <PublicLayout showMainContainer={false}>
        <main className='miuix-page'>
          <section className='miuix-hero' aria-labelledby='miuix-heading'>
            <div className='miuix-hero-copy'>
              <div className='miuix-heading-row'>
                <h1 id='miuix-heading'>{t('Model Square')}</h1>
              </div>
              <p className='miuix-hero-description'>
                {t(
                  'Discover curated AI models, compare pricing and capabilities, and choose the right model for every scenario.'
                )}
              </p>
            </div>
            {!data.isLoading && !data.error && (
              <div className='miuix-hero-stats'>
                <span>
                  <strong>{formatNumber(data.models.length, locale)}</strong>
                  {t('Models')}
                </span>
                <span>
                  <strong>{formatNumber(data.vendors.length, locale)}</strong>
                  {t('Providers')}
                </span>
              </div>
            )}
          </section>
          <section
            className='miuix-search-section'
            aria-label={t('Search models')}
          >
            <SearchBar
              value={filters.searchInput}
              onChange={filters.setSearchInput}
              onClear={filters.clearSearch}
              placeholder={t(
                'Search model name, provider, endpoint, or tag...'
              )}
              className='miuix-live-search'
            />
            <Button
              variant='secondary'
              className='miuix-mobile-filters'
              aria-expanded={desktop || filtersOpen}
              aria-controls='miuix-provider-filters'
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <Filter aria-hidden className='size-4' />
              {t('Filters')}
            </Button>
          </section>
          <div className='miuix-catalog-layout'>
            <Collapsible open={desktop || filtersOpen} className='contents'>
              <CollapsibleContent
                id='miuix-provider-filters'
                render={<aside aria-label={t('Filters')} />}
                className='miuix-live-sidebar'
              >
                <div className='miuix-live-filter-card'>
                  <PricingSidebar
                    models={data.models}
                    vendors={data.vendors}
                    groups={availableGroups}
                    groupRatios={data.groupRatio}
                    tags={filters.availableTags}
                    vendorFilter={filters.vendorFilter}
                    groupFilter={filters.groupFilter}
                    quotaTypeFilter={filters.quotaTypeFilter}
                    endpointTypeFilter={filters.endpointTypeFilter}
                    tagFilter={filters.tagFilter}
                    onVendorChange={filters.setVendorFilter}
                    onGroupChange={filters.setGroupFilter}
                    onQuotaTypeChange={filters.setQuotaTypeFilter}
                    onEndpointTypeChange={filters.setEndpointTypeFilter}
                    onTagChange={filters.setTagFilter}
                    hasActiveFilters={hasFilters}
                    onClearFilters={resetFilters}
                    className='miuix-shared-sidebar border-0 bg-transparent p-0 shadow-none'
                  />
                  <div className='miuix-favorites-filter'>
                    <label htmlFor='miuix-favorites'>
                      {t('Favorites only')}
                    </label>
                    <Switch
                      id='miuix-favorites'
                      checked={favoritesOnly}
                      onCheckedChange={setFavoritesOnly}
                    />
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
            <section className='miuix-results' aria-label={t('Models')}>
              <div className='miuix-results-toolbar'>
                <div className='miuix-result-summary' role='status'>
                  <div className='miuix-result-count'>
                    <span>
                      {t('{{count}} models', { count: models.length })}
                    </span>
                    {hasFilters && (
                      <span>/ {formatNumber(data.models.length, locale)}</span>
                    )}
                  </div>
                  {selectedGroup !== undefined && (
                    <p className='miuix-group-description'>
                      <strong>{t('Group description')}</strong>{' '}
                      <span>
                        {description?.trim() || t('No description available.')}
                      </span>
                    </p>
                  )}
                </div>
                <div className='miuix-result-controls'>
                  <MiuixDisplayControls
                    sort={filters.sortBy}
                    onSortChange={filters.setSortBy}
                    tokenUnit={filters.tokenUnit}
                    onTokenUnitChange={filters.setTokenUnit}
                    showRechargePrice={filters.showRechargePrice}
                    onRechargePriceChange={filters.setShowRechargePrice}
                    viewMode={filters.viewMode}
                    onViewModeChange={filters.setViewMode}
                  />
                </div>
              </div>
              {content}
            </section>
          </div>
        </main>
        <Footer />
        <MiuixModelDetails
          model={selectedModel}
          triggerRef={detailsTrigger}
          onClose={() => setSelectedModelName(null)}
          groupRatio={data.groupRatio}
          usableGroup={data.usableGroup}
          endpointMap={data.endpointMap}
          autoGroups={data.autoGroups}
          priceRate={data.priceRate}
          usdExchangeRate={data.usdExchangeRate}
          tokenUnit={filters.tokenUnit}
          showRechargePrice={filters.showRechargePrice}
        />
      </PublicLayout>
    </div>
  )
}
